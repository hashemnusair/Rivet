/**
 * Card payments for a gym's RIVET subscription through Polar.
 *
 * - `startCardCheckout` (gym owner, same permission as sending payment
 *   details): opens a Polar checkout for the invoice on the payment page, or
 *   saves the card for the next renewal date when nothing is owed, and
 *   returns its URL. The redirect back is never proof of payment.
 * - `openCardPortal`: a Polar customer-portal link to change the card or
 *   stop auto-pay.
 * - `applyWebhookEvent`: the only path that settles anything or changes the
 *   card auto-pay state. `http.ts` verifies the signature and hands over the
 *   few fields RIVET needs; this mutation dedupes by delivery id and applies
 *   one event atomically.
 * - `syncCardSubscription`: keeps the Polar subscription in step with RIVET
 *   (price after a plan change, renewal date after an upgrade or a late
 *   payment, revoked after a lockout, a duplicate or a failed term paid
 *   another way). Scheduled by the webhook, by settlements and by the hourly
 *   job; it only calls Polar when something differs.
 *
 * Everything is inert until the environment is configured (`polarModel.ts`).
 * See docs/12 for the setup and docs/19 for the owner decisions.
 */
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { domainError, publicOrganizationId, publicUserId, requireBillingActor } from "./security";
import { canPayPlatformInvoices, cardPaymentView, checkoutInvoiceRow } from "./platformCommerce";
import { settlementBlocker, settlePlatformInvoicePayment } from "./domain";
import { notifyPlatformAdmins } from "./notificationDelivery";
import { systemMessage } from "../src/lib/i18n/system-messages";
import { enqueueOperationalEmail } from "./operationalEmail";
import { intervalOf, invoiceCardCharge, loadPlanPrices, recurringCardCharge, renewalCycleKey, renewalInvoiceData } from "./renewalInvoice";
import { submittedPayment } from "./subscriptionInvoiceProtection";
import { cardEndedManualDueAt, cardLockoutAt, cardTermsAgreed, reactivationFeeOf, renewalBoundaryOf, withoutReactivationFee } from "./subscriptionTerm";
import { CARD_PAYMENT_TERMS_VERSION } from "./legalAgreementText";
import {
  CARD_CHARGE_CURRENCY_CODE,
  POLAR_API_VERSION,
  billingReturnUrls,
  cardAutoPayFromSubscription,
  cardSubscriptionSyncPlan,
  checkoutRequestBody,
  isLiveCardState,
  cardPaymentsOpenTo,
  orderAmountMatches,
  parsePolarEvent,
  polarConfig,
  polarProductFor,
  recurringPriceKey,
  recurringProductRequestBody,
  type CardCharge,
  type CardCheckoutMode,
  type CardSyncPlan,
  type PolarOrderFacts,
  type PolarSubscriptionFacts,
} from "./polarModel";

const REQUEST_TIMEOUT_MS = 15_000;
const SYSTEM_ACTOR = { actorPublicId: "system:polar", actorName: "Polar card payments" } as const;
/** platformSettings row holding the recurring products RIVET created for changed prices. */
const RECURRING_PRODUCTS_KEY = "polarRecurringProducts";

const actionArgs = {
  input: v.any(),
  organizationId: v.optional(v.string()),
  correlationId: v.optional(v.string()),
};

type Data = Record<string, unknown>;
type ReadCtx = QueryCtx | MutationCtx;

function record(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
}

function text(value: unknown, max = 200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** The billing workspace the request is for, as the billing operations read it. */
function billingRequest(args: { input: unknown; organizationId?: string; correlationId?: string }) {
  const input = record(args.input);
  const organizationId = typeof input.organizationId === "string" ? input.organizationId : args.organizationId;
  return { ...(organizationId ? { organizationId } : {}), ...(args.correlationId ? { correlationId: args.correlationId } : {}) };
}

function externalError(message: string): never {
  throw new ConvexError({ code: "EXTERNAL_SERVICE_ERROR", message } as never);
}

class PolarRequestError extends Error {
  constructor(readonly status: number | undefined, readonly path: string) {
    super(`Polar ${path} failed${status ? ` with HTTP ${status}` : ""}.`);
  }
}

async function polarRequest(baseUrl: string, accessToken: string, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: Record<string, unknown>): Promise<Data> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", "Polar-Version": POLAR_API_VERSION },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new PolarRequestError(undefined, path);
  }
  if (!response.ok) {
    // The status only: Polar's error body can echo request details.
    console.error(`[polar] ${method} ${path.split("?")[0]!.replace(/\/[0-9a-f-]{20,}/gi, "/:id")} failed with HTTP ${response.status}.`);
    throw new PolarRequestError(response.status, path);
  }
  return record(await response.json().catch(() => ({})));
}

async function polarPost(baseUrl: string, accessToken: string, path: string, body: Record<string, unknown>): Promise<Data> {
  try {
    return await polarRequest(baseUrl, accessToken, "POST", path, body);
  } catch {
    externalError("Card payments are not reachable right now. Try again in a few minutes, or pay by CliQ or bank transfer.");
  }
}

async function organizationInvoices(ctx: ReadCtx, organizationId: Id<"organizations">): Promise<Doc<"domainRecords">[]> {
  return await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "platformInvoice")).collect();
}

const renewalBoundary = renewalBoundaryOf;

// ---------------------------------------------------------------- Starting a card payment

type CheckoutContext = {
  organizationId: Id<"organizations">;
  organizationPublicId: string;
  mode: CardCheckoutMode;
  invoiceId?: string;
  cycleKey: string;
  productId: string;
  charge: CardCharge;
  trialDays: number;
  customerEmail?: string;
  customerName: string;
  locale: "en" | "ar";
};

export const checkoutContext = internalQuery({
  args: { invoiceId: v.optional(v.string()), setup: v.optional(v.boolean()), organizationId: v.optional(v.string()), correlationId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CheckoutContext> => {
    const actor = await requireBillingActor(ctx, { organizationId: args.organizationId, correlationId: args.correlationId });
    if (!canPayPlatformInvoices(actor)) domainError("FORBIDDEN", "Only the gym owner can set up card payments.", { correlationId: actor.correlationId });
    const organization = await ctx.db.get(actor.organization._id);
    if (!organization) domainError("NOT_FOUND", "Gym not found.", { correlationId: actor.correlationId });
    // A gym outside the card pilot is treated exactly as if card were off.
    if (!cardPaymentsOpenTo(polarConfig(process.env), publicOrganizationId(organization))) domainError("CONFLICT", "Card payment is not available for this invoice. Pay by CliQ or bank transfer.", { correlationId: actor.correlationId, details: { reason: "not_configured" } });
    // The card payment terms (US dollars, automatic renewal, the 3-day rule)
    // bind only a gym that agreed to them: agreement 1.4 or later, or the
    // acceptance `startCardCheckout` records first. Never a checkout without.
    if (!cardTermsAgreed(organization)) domainError("CONFLICT", "Accept the card payment terms before you pay by card.", { correlationId: actor.correlationId, message: { key: "apiErrors.cardTermsRequired" }, details: { reason: "card_terms_required", termsVersion: CARD_PAYMENT_TERMS_VERSION } });
    const row = await checkoutInvoiceRow(ctx, organization);
    const unpaid = row && ["open", "past_due", "failed"].includes(text(record(row.data).status));
    // Only the invoice the payment page offers, so card never pays a
    // different invoice than the one the owner is looking at.
    if (args.setup ? unpaid : !row || row.publicId !== args.invoiceId) domainError("CONFLICT", "This invoice cannot be paid by card. Refresh the payment page.", { correlationId: actor.correlationId });
    const card = await cardPaymentView(ctx, organization, args.setup ? undefined : row, true);
    const mode = card.mode as CardCheckoutMode | undefined;
    if (!card.available || !mode || card.amountCents === undefined || (args.setup ? mode !== "setup" : mode === "setup")) {
      domainError("CONFLICT", "Card payment is not available for this invoice. Pay by CliQ or bank transfer.", { correlationId: actor.correlationId, details: { reason: card.reason ?? "unavailable" } });
    }
    const config = polarConfig(process.env);
    const interval = intervalOf(organization.billingInterval);
    const productId = mode === "one_time" ? config.productIds.oneTime : polarProductFor(config, interval);
    if (!productId) domainError("CONFLICT", "Card payment is not available for this invoice. Pay by CliQ or bank transfer.", { correlationId: actor.correlationId });
    let cycleKey = text(record(row?.data).cycleKey, 500);
    if (mode === "setup") {
      const boundary = renewalBoundary(organization);
      if (boundary === undefined) domainError("CONFLICT", "There is no renewal date to pay by card yet.", { correlationId: actor.correlationId });
      cycleKey = renewalCycleKey(organization, interval, boundary);
    }
    return {
      organizationId: organization._id,
      organizationPublicId: publicOrganizationId(organization),
      mode,
      ...(mode === "setup" ? {} : { invoiceId: row!.publicId }),
      cycleKey,
      productId,
      charge: { baseCents: Number(card.baseCents ?? card.amountCents), feeCents: Number(card.feeCents ?? 0), totalCents: card.amountCents, listPriced: card.listPriced === true },
      trialDays: typeof card.trialDays === "number" ? card.trialDays : 0,
      ...(actor.user.email ? { customerEmail: actor.user.email } : {}),
      customerName: organization.name,
      locale: organization.defaultLanguage === "ar" ? "ar" : "en",
    };
  },
});

export const recordCheckoutStarted = internalMutation({
  args: {
    invoiceId: v.optional(v.string()),
    checkoutId: v.string(),
    mode: v.string(),
    baseCents: v.number(),
    feeCents: v.number(),
    amountCents: v.number(),
    trialDays: v.number(),
    organizationId: v.optional(v.string()),
    correlationId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<void> => {
    const actor = await requireBillingActor(ctx, { organizationId: args.organizationId, correlationId: args.correlationId });
    const now = Date.now();
    const cardCheckout = {
      provider: "polar", checkoutId: args.checkoutId, mode: args.mode, currency: CARD_CHARGE_CURRENCY_CODE,
      baseMinor: args.baseCents, feeMinor: args.feeCents, amountMinor: args.amountCents,
      ...(args.trialDays > 0 ? { firstChargeAt: iso(now + args.trialDays * 86_400_000) } : {}),
      startedAt: iso(now), startedBy: publicUserId(actor.user),
    };
    let entity = { type: "platform_gym", id: publicOrganizationId(actor.organization), label: actor.organization.name };
    if (args.invoiceId) {
      const row = await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", args.invoiceId!)).unique();
      if (!row || row.organizationId !== actor.organization._id) domainError("NOT_FOUND", "Invoice not found.", { correlationId: actor.correlationId });
      await ctx.db.patch(row._id, { data: { ...record(row.data), cardCheckout, updatedAt: iso(now) }, updatedAt: now });
      entity = { type: "platform_invoice", id: row.publicId, label: row.publicId };
    }
    await ctx.db.insert("platformAuditEvents", {
      publicId: crypto.randomUUID(),
      actorUserId: actor.user._id,
      actorPublicId: publicUserId(actor.user),
      actorName: actor.user.fullName,
      action: "invoice.card_checkout_started",
      entityType: entity.type,
      entityPublicId: entity.id,
      entityLabel: entity.label,
      summary: args.invoiceId ? `${actor.organization.name} opened card payment for ${args.invoiceId}` : `${actor.organization.name} opened card auto-pay for its next renewal`,
      after: cardCheckout,
      correlationId: actor.correlationId,
      occurredAt: now,
    });
  },
});

/**
 * Records that the gym accepted the card payment terms (agreement 1.4,
 * section 4, third paragraph: US dollars, the 2% fee, automatic renewal and
 * the 3-day rule after a failed card renewal) before its first card checkout.
 * For a gym whose signed agreement is older than 1.4. Who, when and which
 * terms version go on the organization and into an immutable audit event in
 * both the gym's activity log and the platform log. The first acceptance
 * stands; a repeat changes nothing.
 */
export const acceptCardPaymentTerms = internalMutation({
  args: { termsVersion: v.string(), organizationId: v.optional(v.string()), correlationId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const actor = await requireBillingActor(ctx, { organizationId: args.organizationId, correlationId: args.correlationId });
    if (!canPayPlatformInvoices(actor)) domainError("FORBIDDEN", "Only the gym owner can set up card payments.", { correlationId: actor.correlationId });
    const organization = await ctx.db.get(actor.organization._id);
    if (!organization) domainError("NOT_FOUND", "Gym not found.", { correlationId: actor.correlationId });
    // Only a gym that may start card payments accepts the card terms here.
    if (!cardPaymentsOpenTo(polarConfig(process.env), publicOrganizationId(organization))) domainError("CONFLICT", "Card payment is not available for this invoice. Pay by CliQ or bank transfer.", { correlationId: actor.correlationId, details: { reason: "not_configured" } });
    if (cardTermsAgreed(organization)) return;
    // The owner must have been shown the terms this server enforces.
    if (args.termsVersion !== CARD_PAYMENT_TERMS_VERSION) domainError("CONFLICT", "The card payment terms have changed. Refresh the payment page and read them again.", { correlationId: actor.correlationId, message: { key: "apiErrors.cardTermsChanged" }, details: { reason: "card_terms_version", termsVersion: CARD_PAYMENT_TERMS_VERSION } });
    const now = Date.now();
    const acceptance = { termsVersion: CARD_PAYMENT_TERMS_VERSION, source: "card_checkout" as const, acceptedAt: now, acceptedByUserId: actor.user._id, acceptedByName: actor.user.fullName };
    await ctx.db.patch(organization._id, { cardPaymentTerms: acceptance, updatedAt: now });
    const after = { termsVersion: CARD_PAYMENT_TERMS_VERSION, source: "card_checkout", acceptedAt: iso(now), acceptedBy: publicUserId(actor.user), acceptedByName: actor.user.fullName, acceptedByRole: actor.role };
    const summary = `${actor.user.fullName} accepted the card payment terms (agreement ${CARD_PAYMENT_TERMS_VERSION}, section 4) for ${organization.name}`;
    await ctx.db.insert("auditEvents", {
      organizationId: organization._id,
      publicId: `audit-${crypto.randomUUID()}`,
      actorUserId: actor.user._id,
      actorPublicId: publicUserId(actor.user),
      actorName: actor.user.fullName,
      actorRole: actor.role,
      category: "legal",
      action: "legal.card_terms.accept",
      entityType: "platform_gym",
      entityPublicId: publicOrganizationId(organization),
      entityLabel: organization.name,
      summary,
      before: { cardPaymentTerms: null },
      after,
      correlationId: actor.correlationId,
      occurredAt: now,
    });
    await ctx.db.insert("platformAuditEvents", {
      publicId: crypto.randomUUID(),
      actorUserId: actor.user._id,
      actorPublicId: publicUserId(actor.user),
      actorName: actor.user.fullName,
      action: "subscription.card_terms.accepted",
      entityType: "platform_gym",
      entityPublicId: publicOrganizationId(organization),
      entityLabel: organization.name,
      summary,
      before: { cardPaymentTerms: null },
      after,
      correlationId: actor.correlationId,
      occurredAt: now,
    });
  },
});

/**
 * Opens a Polar checkout and returns where to send the owner. With
 * `input.setup`, saves the card for the next renewal date instead of paying
 * an invoice. A gym that has not agreed to the card payment terms must send
 * `acceptCardTerms: true` with the `cardTermsVersion` it was shown; the
 * acceptance is recorded before the checkout context is checked.
 */
export const startCardCheckout = action({
  args: actionArgs,
  returns: v.object({ checkoutUrl: v.string() }),
  handler: async (ctx, args): Promise<{ checkoutUrl: string }> => {
    const config = polarConfig(process.env);
    if (!config.checkoutReady || !config.accessToken) throw new ConvexError({ code: "CONFIGURATION_ERROR", message: "Card payments are not set up yet. Pay by CliQ or bank transfer." } as never);
    const request = billingRequest(args);
    const input = record(args.input);
    const setup = input.setup === true;
    const invoiceId = text(input.invoiceId, 80);
    if (input.acceptCardTerms === true) await ctx.runMutation(internal.polar.acceptCardPaymentTerms, { termsVersion: text(input.cardTermsVersion, 80), ...request });
    const context: CheckoutContext = await ctx.runQuery(internal.polar.checkoutContext, { ...(setup ? { setup: true } : { invoiceId }), ...request });
    const urls = billingReturnUrls(process.env.RIVET_SITE_URL ?? "https://www.rivetjo.com");
    const checkout = await polarPost(config.baseUrl, config.accessToken, "/checkouts/", checkoutRequestBody({
      mode: context.mode,
      productId: context.productId,
      charge: context.charge,
      organizationPublicId: context.organizationPublicId,
      ...(context.invoiceId ? { invoiceId: context.invoiceId } : {}),
      cycleKey: context.cycleKey,
      trialDays: context.trialDays,
      customerEmail: context.customerEmail,
      customerName: context.customerName,
      successUrl: urls.successUrl,
      returnUrl: urls.returnUrl,
      locale: context.locale,
    }));
    const checkoutUrl = text(checkout.url, 2_000);
    const checkoutId = text(checkout.id, 80);
    if (!checkoutUrl.startsWith("https://") || !checkoutId) externalError("Card payment could not be opened. Try again, or pay by CliQ or bank transfer.");
    await ctx.runMutation(internal.polar.recordCheckoutStarted, {
      ...(context.invoiceId ? { invoiceId: context.invoiceId } : {}),
      checkoutId, mode: context.mode, baseCents: context.charge.baseCents, feeCents: context.charge.feeCents, amountCents: context.charge.totalCents, trialDays: context.trialDays,
      ...request,
    });
    return { checkoutUrl };
  },
});

export const portalContext = internalQuery({
  args: { organizationId: v.optional(v.string()), correlationId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ organizationPublicId: string }> => {
    const actor = await requireBillingActor(ctx, { organizationId: args.organizationId, correlationId: args.correlationId });
    if (!canPayPlatformInvoices(actor)) domainError("FORBIDDEN", "Only the gym owner can manage card payments.", { correlationId: actor.correlationId });
    const organization = await ctx.db.get(actor.organization._id);
    if (!organization) domainError("NOT_FOUND", "Gym not found.", { correlationId: actor.correlationId });
    const card = await cardPaymentView(ctx, organization, undefined, true);
    if (!card.canManage) domainError("CONFLICT", "This gym does not pay by card.", { correlationId: actor.correlationId });
    return { organizationPublicId: publicOrganizationId(organization) };
  },
});

/** A short-lived Polar customer-portal link: change the card or stop auto-pay. */
export const openCardPortal = action({
  args: actionArgs,
  returns: v.object({ portalUrl: v.string() }),
  handler: async (ctx, args): Promise<{ portalUrl: string }> => {
    const config = polarConfig(process.env);
    if (!config.accessToken) throw new ConvexError({ code: "CONFIGURATION_ERROR", message: "Card payments are not set up yet." } as never);
    const context: { organizationPublicId: string } = await ctx.runQuery(internal.polar.portalContext, billingRequest(args));
    const urls = billingReturnUrls(process.env.RIVET_SITE_URL ?? "https://www.rivetjo.com");
    const session = await polarPost(config.baseUrl, config.accessToken, "/customer-sessions/", { external_customer_id: context.organizationPublicId, return_url: urls.portalReturnUrl });
    const portalUrl = text(session.customer_portal_url, 2_000);
    if (!portalUrl.startsWith("https://")) externalError("The card portal could not be opened. Try again.");
    return { portalUrl };
  },
});

// ---------------------------------------------------------------- Webhook

const orderValidator = v.object({
  id: v.string(),
  status: v.string(),
  paid: v.boolean(),
  billingReason: v.string(),
  currency: v.string(),
  subtotalAmount: v.number(),
  discountAmount: v.number(),
  netAmount: v.number(),
  taxAmount: v.number(),
  totalAmount: v.number(),
  customerId: v.string(),
  externalCustomerId: v.optional(v.string()),
  subscriptionId: v.optional(v.string()),
  productId: v.optional(v.string()),
  metadataOrganizationId: v.optional(v.string()),
  metadataInvoiceId: v.optional(v.string()),
  metadataCycleKey: v.optional(v.string()),
  createdAt: v.number(),
});

const subscriptionValidator = v.object({
  id: v.string(),
  status: v.string(),
  cancelAtPeriodEnd: v.boolean(),
  currentPeriodEnd: v.optional(v.number()),
  customerId: v.string(),
  externalCustomerId: v.optional(v.string()),
  productId: v.optional(v.string()),
  metadataOrganizationId: v.optional(v.string()),
  metadataInvoiceId: v.optional(v.string()),
  metadataCycleKey: v.optional(v.string()),
  currency: v.string(),
  amount: v.optional(v.number()),
  modifiedAt: v.number(),
});

type Outcome = { outcome: "applied" | "ignored" | "rejected" | "duplicate"; detail?: string };
type EventBase = { webhookId: string; eventType: string; receivedAt: number };

async function recordEvent(ctx: MutationCtx, input: { webhookId: string; eventType: string; receivedAt: number; outcome: "applied" | "ignored" | "rejected"; detail?: string; providerObjectId?: string; organizationId?: Id<"organizations">; invoicePublicId?: string }): Promise<Outcome> {
  await ctx.db.insert("paymentProviderEvents", { provider: "polar", ...input });
  return { outcome: input.outcome, ...(input.detail ? { detail: input.detail } : {}) };
}

/** Something a person at RIVET must look at: money may have moved without settling an invoice. */
async function alertOperators(ctx: MutationCtx, input: { webhookId: string; detail: string; providerObjectId?: string; organization?: Doc<"organizations"> | null }): Promise<void> {
  // Ids and a reason only; never names, emails or secrets in the log.
  console.error(`[polar] needs review: ${input.detail} (object ${input.providerObjectId ?? "none"}, delivery ${input.webhookId}).`);
  await notifyPlatformAdmins(ctx, {
    kind: "platform_card_payment_attention",
    title: "Card payment needs a look",
    body: `${input.organization?.name ?? "Unknown gym"} · ${input.detail} · Polar ${input.providerObjectId ?? ""}`.trim(),
    href: "/platform/billing",
    dedupeKey: `polar-attention:${input.webhookId}`,
  });
}

async function organizationByPublicId(ctx: MutationCtx, publicId: string | undefined): Promise<Doc<"organizations"> | null> {
  if (!publicId) return null;
  return await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", publicId)).unique();
}

async function recurringProducts(ctx: ReadCtx): Promise<Record<string, string>> {
  const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", RECURRING_PRODUCTS_KEY)).unique();
  const data = record(row?.data);
  return Object.fromEntries(Object.entries(data).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** Products a subscription may be on: the two configured ones and those RIVET created for changed prices. */
async function subscriptionProducts(ctx: ReadCtx): Promise<string[]> {
  const config = polarConfig(process.env);
  return [config.productIds.monthly, config.productIds.annual, ...Object.values(await recurringProducts(ctx))].filter((id): id is string => Boolean(id));
}

async function orderAlreadyApplied(ctx: MutationCtx, orderId: string): Promise<boolean> {
  const rows = await ctx.db.query("paymentProviderEvents").withIndex("by_provider_object", (q) => q.eq("provider", "polar").eq("providerObjectId", orderId)).collect();
  return rows.some((row) => row.outcome === "applied");
}

async function invoiceByPublicId(ctx: MutationCtx, publicId: string): Promise<Doc<"domainRecords"> | null> {
  return await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", publicId)).unique();
}

async function ownerRecipient(ctx: MutationCtx, organizationId: Id<"organizations">): Promise<{ reference: string; email?: string } | null> {
  const memberships = await ctx.db.query("organizationMemberships").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect();
  const owner = memberships.find((membership) => membership.active && membership.role === "owner");
  const user = owner ? await ctx.db.get(owner.userId) : null;
  if (!user || user.status === "deactivated") return null;
  return { reference: user.publicId ?? String(user._id), email: user.email };
}

/** Asks the sync action to bring the Polar subscription in step. Cheap when nothing differs. */
export async function scheduleCardSync(ctx: MutationCtx, organizationId: Id<"organizations">, revokeSubscriptionId?: string): Promise<void> {
  if (!polarConfig(process.env).accessToken) return;
  await ctx.scheduler.runAfter(0, internal.polar.syncCardSubscription, { organizationId, ...(revokeSubscriptionId ? { revokeSubscriptionId } : {}) });
}

/**
 * The renewal invoice for the term starting at `boundary`, raised now if the
 * hourly job has not (a card gym gets none until its card is charged or
 * fails). Same row shape and cycle key as the job's.
 */
export async function ensureCardCycleInvoice(ctx: MutationCtx, input: { organization: Doc<"organizations">; boundary: number; dueAt: number; now: number; issuedBy: string; reason: string; correlationId: string }): Promise<Doc<"domainRecords"> | null> {
  const { organization, boundary, now } = input;
  const interval = intervalOf(organization.billingInterval);
  const cycleKey = renewalCycleKey(organization, interval, boundary);
  const existing = (await organizationInvoices(ctx, organization._id)).find((row) => record(row.data).cycleKey === cycleKey);
  if (existing) return existing;
  const planPrices = await loadPlanPrices(ctx);
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "marketplaceGym")).first();
  const invoiceId = `INV-${crypto.randomUUID()}`;
  const invoice = renewalInvoiceData({ organization, listingPublicId: listing?.publicId, boundary, now, dueAt: input.dueAt, planPrices, onboardingFeeMinor: 0, invoiceId });
  const createdAt = Date.parse(String(invoice.createdAt));
  const id = await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: invoiceId, createdAt, updatedAt: createdAt, data: { ...invoice, issuedBy: input.issuedBy } });
  await ctx.db.insert("platformAuditEvents", {
    publicId: crypto.randomUUID(),
    ...SYSTEM_ACTOR,
    action: "subscription.invoice.created",
    entityType: "platform_invoice",
    entityPublicId: invoiceId,
    entityLabel: invoiceId,
    summary: `Renewal invoice ${invoiceId} raised for ${organization.name} ${input.issuedBy === "card_auto_pay" ? "by its card renewal" : "after its card payment failed"}.`,
    reason: input.reason,
    before: { invoiceStatus: null, cycleKey },
    after: { invoiceId, invoiceStatus: "open", amountMinor: invoice.amountMinor, dueAt: invoice.dueAt, cycleKey },
    correlationId: input.correlationId,
    occurredAt: now,
  });
  return await ctx.db.get(id);
}

const SETTLEABLE = ["draft", "open", "past_due", "failed"];
const ORDER_REASONS = ["purchase", "subscription_create", "subscription_cycle"];

async function applyOrder(ctx: MutationCtx, base: EventBase, order: PolarOrderFacts): Promise<Outcome> {
  const event = { ...base, providerObjectId: order.id };
  if (!order.paid || order.status !== "paid") return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "order_not_paid" });
  if (!ORDER_REASONS.includes(order.billingReason)) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "unsupported_billing_reason" });
  const purchase = order.billingReason === "purchase";
  const create = order.billingReason === "subscription_create";
  const organization = await organizationByPublicId(ctx, order.externalCustomerId ?? order.metadataOrganizationId);
  const reject = async (detail: string, extra: { organizationId?: Id<"organizations">; invoicePublicId?: string } = {}) => {
    await alertOperators(ctx, { webhookId: base.webhookId, detail, providerObjectId: order.id, organization });
    return await recordEvent(ctx, { ...event, outcome: "rejected", detail, ...extra });
  };
  if (!organization) return await reject("unknown_organization");
  const organizationId = organization._id;
  if (order.metadataOrganizationId && order.externalCustomerId && order.metadataOrganizationId !== order.externalCustomerId) return await reject("organization_mismatch", { organizationId });
  const config = polarConfig(process.env);
  const productOk = purchase ? Boolean(order.productId) && order.productId === config.productIds.oneTime : Boolean(order.productId) && (await subscriptionProducts(ctx)).includes(order.productId!);
  if (!productOk) return await reject("unknown_product", { organizationId });
  if (await orderAlreadyApplied(ctx, order.id)) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "order_already_applied", organizationId });
  // A trial's zero order: the card is saved, nothing is paid yet. The
  // subscription event records the schedule.
  if (create && order.subtotalAmount === 0 && order.netAmount === 0 && order.totalAmount === 0) {
    return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "trial_started", organizationId });
  }
  if (organization.archivedAt !== undefined || !["trial", "active", "past_due", "suspended", "pending_payment"].includes(organization.status)) return await reject("gym_status", { organizationId });

  let row: Doc<"domainRecords"> | null = null;
  const now = Date.now();
  if (purchase || create) {
    row = order.metadataInvoiceId ? await invoiceByPublicId(ctx, order.metadataInvoiceId) : null;
    if (!row || row.organizationId !== organizationId) return await reject("unknown_invoice", { organizationId });
    if (text(record(row.data).cycleKey, 500) !== order.metadataCycleKey) return await reject("cycle_mismatch", { organizationId, invoicePublicId: row.publicId });
  } else {
    if (!order.subscriptionId || order.subscriptionId !== organization.polarSubscriptionId) return await reject("subscription_mismatch", { organizationId });
    // The renewal pays the gym's next unpaid term, under the same cycle key
    // the hourly job uses, so the two can never raise the cycle twice.
    const boundary = renewalBoundary(organization);
    if (boundary === undefined) return await reject("no_term", { organizationId });
    const cycleKey = renewalCycleKey(organization, intervalOf(organization.billingInterval), boundary);
    row = (await organizationInvoices(ctx, organizationId)).find((candidate) => record(candidate.data).cycleKey === cycleKey) ?? null;
    if (!row) {
      // Keep a mismatched payment attached to the invoice for operator review.
      const planPrices = await loadPlanPrices(ctx);
      const expected = recurringCardCharge(organization, planPrices);
      row = await ensureCardCycleInvoice(ctx, { organization, boundary, dueAt: now, now, issuedBy: "card_auto_pay", reason: `Polar renewal order ${order.id}.`, correlationId: `polar:${base.webhookId}` });
      if (!row) return await reject("invoice_write_failed", { organizationId });
      if (!expected || !orderAmountMatches(order, expected.totalCents)) {
        // Money moved for a price RIVET no longer bills. The cycle invoice is
        // raised and flagged so the gym is not locked out while a person looks
        // at it (launch review SUB-05); nothing is settled.
        await ctx.db.patch(row._id, { data: { ...record(row.data), cardReview: { orderId: order.id, amountMinor: order.netAmount, currency: order.currency.toUpperCase(), reason: "amount_mismatch", at: iso(now) } }, updatedAt: now });
        return await reject("amount_mismatch", { organizationId, invoicePublicId: row.publicId });
      }
    }
  }

  let invoice = record(row.data);
  const status = text(invoice.status, 40);
  if (status === "paid") return await reject("invoice_already_paid", { organizationId, invoicePublicId: row.publicId });
  if (!SETTLEABLE.includes(status)) return await reject(`invoice_${status || "unknown"}`, { organizationId, invoicePublicId: row.publicId });
  if (invoice.currency !== undefined && invoice.currency !== "JOD") return await reject("invoice_currency", { organizationId, invoicePublicId: row.publicId });
  let expected = invoiceCardCharge(invoice, organization);
  if ((!expected || !orderAmountMatches(order, expected.totalCents)) && reactivationFeeOf(invoice) > 0) {
    // The gym paid what the invoice was before the reactivation fee was added (a
    // Polar retry still alive, or a checkout opened before the suspension). The
    // money is right for the original invoice, so the fee is waived and the
    // invoice settles, instead of leaving a gym that paid locked out.
    const waived = withoutReactivationFee(invoice, iso(now));
    const original = waived ? invoiceCardCharge(waived, organization) : null;
    if (waived && original && orderAmountMatches(order, original.totalCents)) {
      await ctx.db.patch(row._id, { data: waived, updatedAt: now });
      await ctx.db.insert("platformAuditEvents", {
        publicId: crypto.randomUUID(),
        ...SYSTEM_ACTOR,
        action: "invoice.reactivation_fee.waived",
        entityType: "platform_invoice",
        entityPublicId: row.publicId,
        entityLabel: row.publicId,
        summary: "Waived the reactivation fee on a platform invoice",
        reason: `The card payment for the original amount arrived after suspension (Polar order ${order.id}).`,
        before: { amountMinor: invoice.amountMinor, reactivationFeeMinor: invoice.reactivationFeeMinor, status: invoice.status },
        after: { amountMinor: waived.amountMinor, reactivationFeeMinor: 0, status: waived.status },
        correlationId: `polar:${base.webhookId}`,
        occurredAt: now,
      });
      await notifyPlatformAdmins(ctx, {
        kind: "platform_card_payment_attention",
        title: "Reactivation fee waived after a card payment",
        titleMessage: systemMessage("communicationCompletion.notifications.feeWaivedTitle"),
        body: `${organization.name} · ${row.publicId} · paid the original amount by card after suspension`,
        bodyMessage: systemMessage("communicationCompletion.notifications.feeWaivedBody", { gym: organization.name, invoice: row.publicId }),
        href: `/platform/billing?invoice=${row.publicId}`,
        dedupeKey: `polar-fee-waived:${row.publicId}`,
      });
      row = (await ctx.db.get(row._id))!;
      invoice = record(row.data);
      expected = original;
    }
  }
  if (!expected || !orderAmountMatches(order, expected.totalCents)) {
    // Money moved without matching RIVET's bill. Keep the gym out of the
    // lockout while a person looks at it.
    if (!purchase && !create) await ctx.db.patch(row._id, { data: { ...invoice, cardReview: { orderId: order.id, amountMinor: order.netAmount, currency: order.currency.toUpperCase(), reason: "amount_mismatch", at: iso(now) } }, updatedAt: now });
    return await reject("amount_mismatch", { organizationId, invoicePublicId: row.publicId });
  }

  // An upgrade that can no longer settle must never throw here: the throw would
  // roll back the alert and Polar would redeliver the paid order for ever.
  const blocker = await settlementBlocker(ctx, row);
  if (blocker) {
    await ctx.db.patch(row._id, { data: { ...invoice, cardReview: { orderId: order.id, amountMinor: order.netAmount, currency: order.currency.toUpperCase(), reason: "settlement_failed", at: iso(now) } }, updatedAt: now });
    await notifyPlatformAdmins(ctx, {
      kind: "platform_card_payment_attention",
      title: "A card payment could not be applied",
      titleMessage: systemMessage("communicationCompletion.notifications.cardChargeNotAppliedTitle"),
      body: `${organization.name} · ${row.publicId}`,
      bodyMessage: systemMessage("communicationCompletion.notifications.cardChargeNotAppliedBody", { gym: organization.name, invoice: row.publicId }),
      href: `/platform/billing?invoice=${row.publicId}`,
      dedupeKey: `polar-charge-not-applied:${order.id}`,
    });
    return await reject("settlement_failed", { organizationId, invoicePublicId: row.publicId });
  }

  const claimWaiting = submittedPayment(invoice);
  await settlePlatformInvoicePayment(ctx, {
    record: row,
    payer: {
      kind: "card", provider: "polar", orderId: order.id, correlationId: `polar:${base.webhookId}`,
      chargedCurrency: CARD_CHARGE_CURRENCY_CODE, chargedAmountMinor: order.totalAmount, taxAmountMinor: order.taxAmount,
      baseAmountMinor: expected.baseCents, feeAmountMinor: expected.feeCents,
      ...(order.subscriptionId && !purchase ? { subscriptionId: order.subscriptionId } : {}),
    },
    reference: order.id,
    reason: purchase ? "One-time card payment received through Polar." : create ? "Card payment received through Polar." : "Card renewal received through Polar.",
    paidTimestamp: order.createdAt,
    now: iso(now),
  });
  const latest = await ctx.db.get(organizationId);
  if (latest) {
    const ownSubscription = !purchase && order.subscriptionId !== undefined;
    const startsAutoPay = create && (latest.cardAutoPay === undefined || latest.cardAutoPay === "ended" || latest.polarSubscriptionId !== order.subscriptionId);
    const recovers = !purchase && !create && (latest.cardAutoPay === "failed" || latest.cardAutoPay === "scheduled");
    await ctx.db.patch(organizationId, {
      polarCustomerId: order.customerId,
      ...(ownSubscription ? { polarSubscriptionId: order.subscriptionId } : {}),
      ...(startsAutoPay || recovers ? { cardAutoPay: "active" as const, cardAutoPayEndedReason: undefined } : {}),
      ...(startsAutoPay ? { cardAutoPayAmountCents: expected.totalCents } : {}),
      ...(ownSubscription ? { cardAutoPayFailedBoundary: undefined } : {}),
      cardAutoPayUpdatedAt: now,
      updatedAt: now,
    });
  }
  if (claimWaiting) {
    // The gym paid twice, by transfer and by card: one task to give the transfer back.
    await alertOperators(ctx, { webhookId: base.webhookId, detail: "card_paid_with_transfer_claim_waiting", providerObjectId: order.id, organization });
    await notifyPlatformAdmins(ctx, {
      kind: "platform_card_payment_attention",
      title: "Give a transfer back",
      titleMessage: systemMessage("communicationCompletion.notifications.transferToReturnTitle"),
      body: `${organization.name} · ${row.publicId}`,
      bodyMessage: systemMessage("communicationCompletion.notifications.transferToReturnBody", { gym: organization.name, invoice: row.publicId }),
      href: `/platform/billing?invoice=${row.publicId}`,
      dedupeKey: `polar-return-transfer:${row.publicId}`,
    });
  }
  await scheduleCardSync(ctx, organizationId);
  return await recordEvent(ctx, { ...event, outcome: "applied", organizationId, invoicePublicId: row.publicId });
}

/** The renewal invoice a scheduled subscription will pay, as the checkout named it. */
async function scheduledInvoice(ctx: MutationCtx, organizationId: Id<"organizations">, subscription: PolarSubscriptionFacts): Promise<Doc<"domainRecords"> | null> {
  if (!subscription.metadataInvoiceId) return null;
  const row = await invoiceByPublicId(ctx, subscription.metadataInvoiceId);
  if (!row || row.organizationId !== organizationId) return null;
  const invoice = record(row.data);
  if (!SETTLEABLE.includes(text(invoice.status)) || text(invoice.cycleKey, 500) !== subscription.metadataCycleKey) return null;
  return row;
}

async function applySubscription(ctx: MutationCtx, base: EventBase, subscription: PolarSubscriptionFacts): Promise<Outcome> {
  const event = { ...base, providerObjectId: subscription.id };
  const organization = await organizationByPublicId(ctx, subscription.externalCustomerId ?? subscription.metadataOrganizationId);
  if (!organization) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "unknown_organization" });
  const organizationId = organization._id;
  if (!subscription.productId || !(await subscriptionProducts(ctx)).includes(subscription.productId)) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "unknown_product", organizationId });
  const state = cardAutoPayFromSubscription(subscription, base.eventType);
  if (state === undefined) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: `status_${subscription.status}`, organizationId });
  const current = organization.polarSubscriptionId;
  if (current && current !== subscription.id) {
    if (isLiveCardState(organization.cardAutoPay) && isLiveCardState(state)) {
      // Two checkouts finished for one gym. Keep the first; revoke this one
      // so it never charges, and tell RIVET staff (it may already have).
      await alertOperators(ctx, { webhookId: base.webhookId, detail: "duplicate_subscription", providerObjectId: subscription.id, organization });
      await scheduleCardSync(ctx, organizationId, subscription.id);
      return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "duplicate_subscription", organizationId });
    }
    // Only a new, live subscription replaces one that has ended.
    const replaces = !isLiveCardState(organization.cardAutoPay) && state !== "ended";
    if (!replaces) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "other_subscription", organizationId });
  } else if (current === subscription.id && subscription.modifiedAt < (organization.cardAutoPayProviderUpdatedAt ?? 0)) {
    return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "stale_event", organizationId });
  }
  // RIVET already ended this subscription (lockout or paid elsewhere): Polar's
  // later events for it change nothing but the record of its end.
  if (current === subscription.id && organization.cardAutoPayEndedReason && state !== "ended") {
    return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "ended_by_rivet", organizationId });
  }
  const now = Date.now();
  const previous = current === subscription.id ? organization.cardAutoPay : undefined;
  const boundary = renewalBoundary(organization);
  const before = { cardAutoPay: organization.cardAutoPay ?? null, polarSubscriptionId: current ?? null, cardAutoPayPeriodEndsAt: organization.cardAutoPayPeriodEndsAt ?? null };
  const failedNow = state === "failed" && previous !== "failed";
  const failedBoundary = failedNow && boundary !== undefined ? boundary : organization.cardAutoPayFailedBoundary;
  // RIVET's own reason (a lockout) stands; otherwise Polar ended it after a
  // failed charge, or the owner stopped it.
  const endedReason = current === subscription.id && organization.cardAutoPayEndedReason
    ? organization.cardAutoPayEndedReason
    : state === "ended" ? (previous === "failed" || (failedBoundary !== undefined && failedBoundary === boundary) ? "payment_failed" : "cancelled") : undefined;
  const pendingAmount = organization.cardAutoPayPendingAmountCents;
  await ctx.db.patch(organizationId, {
    polarCustomerId: subscription.customerId,
    polarSubscriptionId: subscription.id,
    cardAutoPay: state,
    ...(subscription.currentPeriodEnd !== undefined ? { cardAutoPayPeriodEndsAt: subscription.currentPeriodEnd } : {}),
    ...(subscription.amount !== undefined ? { cardAutoPayAmountCents: subscription.amount } : {}),
    // Polar moved to the price RIVET asked for.
    ...(pendingAmount !== undefined && subscription.amount === pendingAmount ? { cardAutoPayPendingAmountCents: undefined } : {}),
    ...(failedNow && boundary !== undefined ? { cardAutoPayFailedBoundary: boundary } : {}),
    cardAutoPayEndedReason: endedReason,
    cardAutoPayProviderUpdatedAt: subscription.modifiedAt,
    cardAutoPayUpdatedAt: now,
    updatedAt: now,
  });
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "marketplaceGym")).first();
  const correlationId = `polar:${base.webhookId}`;
  const audit = async (entry: { action: string; entityType: string; entityPublicId: string; entityLabel: string; summary: string; reason: string; before: unknown; after: unknown }) => {
    await ctx.db.insert("platformAuditEvents", { publicId: crypto.randomUUID(), ...SYSTEM_ACTOR, ...entry, correlationId, occurredAt: now });
  };
  if (before.cardAutoPay !== state || before.polarSubscriptionId !== subscription.id) {
    await audit({
      action: `subscription.card_auto_pay.${state}`,
      entityType: "platform_gym",
      entityPublicId: listing?.publicId ?? publicOrganizationId(organization),
      entityLabel: organization.name,
      summary: `Card auto-pay for ${organization.name} is now ${state}.`,
      reason: `Polar ${base.eventType} for subscription ${subscription.id}.`,
      before,
      after: { cardAutoPay: state, polarSubscriptionId: subscription.id, cardAutoPayPeriodEndsAt: subscription.currentPeriodEnd ?? null, ...(endedReason ? { endedReason } : {}) },
    });
  }

  // The card is saved and will be charged on the renewal date: the invoice
  // stays open, but is no longer reminded or marked past due.
  if (state === "scheduled" && previous !== "scheduled") {
    const row = await scheduledInvoice(ctx, organizationId, subscription);
    if (row && !record(row.data).cardSchedule) {
      const invoice = record(row.data);
      const charge = invoiceCardCharge(invoice, organization);
      const chargeAt = subscription.currentPeriodEnd ?? Date.parse(text(invoice.periodStart));
      const cardSchedule = {
        provider: "polar", subscriptionId: subscription.id, chargeAt: iso(chargeAt), currency: CARD_CHARGE_CURRENCY_CODE,
        ...(charge ? { baseMinor: charge.baseCents, feeMinor: charge.feeCents, amountMinor: charge.totalCents } : {}),
        manualDueAt: text(invoice.dueAt), scheduledAt: iso(now),
      };
      await ctx.db.patch(row._id, { data: { ...invoice, cardSchedule, updatedAt: iso(now) }, updatedAt: now });
      await audit({ action: "invoice.card_scheduled", entityType: "platform_invoice", entityPublicId: row.publicId, entityLabel: row.publicId, summary: `${organization.name}'s card will pay ${row.publicId} on its renewal date.`, reason: `Polar ${base.eventType} for subscription ${subscription.id}.`, before: { status: invoice.status, dueAt: invoice.dueAt }, after: { status: invoice.status, cardSchedule } });
    }
  }

  // Stopped before its first charge (or the owner stopped renewals): the
  // invoices it was going to pay go back to the manual rules, with the
  // transitional due date when fewer than 24 days are left.
  if ((state === "ending" || state === "ended") && state !== previous && endedReason !== "payment_failed") {
    for (const row of await organizationInvoices(ctx, organizationId)) {
      const invoice = record(row.data);
      const schedule = record(invoice.cardSchedule);
      if (schedule.subscriptionId !== subscription.id || !SETTLEABLE.includes(text(invoice.status))) continue;
      const periodStart = Date.parse(text(invoice.periodStart));
      if (state === "ending" && subscription.status !== "trialing") continue;
      const previousDue = Date.parse(text(schedule.manualDueAt));
      const dueAt = cardEndedManualDueAt({ boundary: Number.isFinite(periodStart) ? periodStart : now, ...(Number.isFinite(previousDue) ? { previousDueAt: previousDue } : {}), now });
      const { cardSchedule: _cardSchedule, ...rest } = invoice;
      void _cardSchedule;
      const updated = { ...rest, status: "open", dueAt: iso(dueAt), cardScheduleEnded: { subscriptionId: subscription.id, endedAt: iso(now), reason: endedReason ?? "cancelled" }, updatedAt: iso(now) };
      await ctx.db.patch(row._id, { data: updated, updatedAt: now });
      await audit({ action: "invoice.card_schedule_ended", entityType: "platform_invoice", entityPublicId: row.publicId, entityLabel: row.publicId, summary: `${row.publicId} goes back to CliQ or bank transfer: card auto-pay was stopped before the renewal date.`, reason: `Polar ${base.eventType} for subscription ${subscription.id}.`, before: { status: invoice.status, dueAt: invoice.dueAt }, after: { status: "open", dueAt: updated.dueAt } });
    }
  }

  // The renewal charge failed: the gym keeps working, gets an invoice it can
  // pay any way, a warning, and the day its access stops. A gym that has not
  // agreed to the card payment terms (an agreement older than 1.4, and no
  // acceptance in the card panel) is never held to the 3-day rule: its
  // invoice gets the manual due date and its signed agreement's suspension
  // window, and the email says so.
  if (failedNow && boundary !== undefined) {
    const agreed = cardTermsAgreed(organization);
    const existing = (await organizationInvoices(ctx, organizationId)).find((candidate) => record(candidate.data).cycleKey === renewalCycleKey(organization, intervalOf(organization.billingInterval), boundary));
    const previousDue = Date.parse(text(record(record(existing?.data).cardSchedule).manualDueAt) || text(record(existing?.data).dueAt));
    const lockoutAt = cardLockoutAt({ boundary, providerPeriodEndsAt: organization.cardAutoPayPeriodEndsAt });
    const dueAt = agreed ? lockoutAt : cardEndedManualDueAt({ boundary, ...(Number.isFinite(previousDue) ? { previousDueAt: previousDue } : {}), now });
    let row = await ensureCardCycleInvoice(ctx, { organization: { ...organization, polarSubscriptionId: subscription.id }, boundary, dueAt, now, issuedBy: "card_payment_failed", reason: `Polar ${base.eventType} for subscription ${subscription.id}.`, correlationId });
    // The invoice the card was scheduled to pay: no longer waiting for the
    // card, and due on the day access stops (or the manual due date).
    if (row && SETTLEABLE.includes(text(record(row.data).status)) && (text(record(row.data).dueAt) !== iso(dueAt) || record(row.data).cardSchedule !== undefined)) {
      const { cardSchedule: _cardSchedule, ...rest } = record(row.data);
      void _cardSchedule;
      const cardFailed = agreed
        ? { subscriptionId: subscription.id, failedAt: iso(now), lockoutAt: iso(lockoutAt) }
        : { subscriptionId: subscription.id, failedAt: iso(now), manualTerms: true };
      await ctx.db.patch(row._id, { data: { ...rest, dueAt: iso(dueAt), cardFailed, updatedAt: iso(now) }, updatedAt: now });
      row = await ctx.db.get(row._id);
    }
    const recipient = await ownerRecipient(ctx, organizationId);
    if (row && recipient) {
      const invoice = record(row.data);
      await enqueueOperationalEmail(ctx, {
        organizationId,
        kind: "platform_card_payment_failed",
        templateVersion: agreed ? "platform-card-payment-failed-v1" : "platform-card-payment-failed-manual-v1",
        recipientReference: recipient.reference,
        recipientEmail: recipient.email,
        relatedEntityType: "platform_invoice",
        relatedEntityPublicId: row.publicId,
        facts: { type: "invoice", invoiceNumber: row.publicId, amountMinor: Number(invoice.amountMinor ?? 0), currency: text(invoice.currency) || "JOD", periodStart: text(invoice.periodStart) || undefined, periodEnd: text(invoice.periodEnd) || undefined, dueAt: iso(dueAt), ...(agreed ? {} : { cardManualTerms: true }) },
        dedupeKey: `platform-card-payment-failed:${text(invoice.cycleKey, 500)}`,
      });
    }
  }
  return await recordEvent(ctx, { ...event, outcome: "applied", organizationId });
}

/**
 * Applies one verified Polar webhook delivery. Idempotent by delivery id:
 * a redelivery changes nothing. Each event is applied in this one
 * transaction, so an invoice is never paid without its audit and the
 * gym's new term.
 */
export const applyWebhookEvent = internalMutation({
  args: {
    webhookId: v.string(),
    eventType: v.string(),
    receivedAt: v.number(),
    order: v.optional(orderValidator),
    subscription: v.optional(subscriptionValidator),
    recoveryOrganizationId: v.optional(v.id("organizations")),
  },
  returns: v.object({ outcome: v.union(v.literal("applied"), v.literal("ignored"), v.literal("rejected"), v.literal("duplicate")), detail: v.optional(v.string()) }),
  handler: async (ctx, args): Promise<Outcome> => {
    const duplicate = await ctx.db.query("paymentProviderEvents").withIndex("by_provider_webhook_id", (q) => q.eq("provider", "polar").eq("webhookId", args.webhookId)).unique();
    if (duplicate) return { outcome: "duplicate" };
    const base = { webhookId: args.webhookId, eventType: args.eventType, receivedAt: args.receivedAt };
    if (args.recoveryOrganizationId) {
      // A provider listing is history, not a stream of new payments. In
      // particular a previously rejected order must stay with its review.
      const gym = await ctx.db.get(args.recoveryOrganizationId);
      const order = args.order;
      if (!gym || gym.archivedAt !== undefined || !isLiveCardState(gym.cardAutoPay) || !order?.subscriptionId ||
          order.subscriptionId !== gym.polarSubscriptionId ||
          (order.externalCustomerId ?? order.metadataOrganizationId) !== publicOrganizationId(gym)) {
        return { outcome: "ignored", detail: "recovery_subscription_changed" };
      }
      const seen = await ctx.db.query("paymentProviderEvents").withIndex("by_provider_object", (q) =>
        q.eq("provider", "polar").eq("providerObjectId", order.id)).first();
      if (seen) return { outcome: "duplicate" };
      // A renewal is applied to the next unpaid term. Never assign an old
      // provider order to a later term, even if its event history is missing.
      const boundary = renewalBoundary(gym);
      if (order.billingReason === "subscription_cycle" && (boundary === undefined || order.createdAt < boundary - 86_400_000)) {
        return { outcome: "ignored", detail: "earlier_billing_period" };
      }
    }
    if (args.eventType === "order.paid" && args.order) return await applyOrder(ctx, base, args.order);
    if (args.eventType.startsWith("subscription.") && args.subscription) return await applySubscription(ctx, base, args.subscription);
    return await recordEvent(ctx, { ...base, outcome: "ignored", detail: "unhandled_event" });
  },
});

// ---------------------------------------------------------------- Keeping the Polar subscription in step

type SyncContext = { subscriptionId?: string; state?: string; plan: CardSyncPlan; interval: "monthly" | "annual"; products: Record<string, string> };

/** What the gym's Polar subscription should change, read in one consistent snapshot. */
export async function cardSyncPlanFor(ctx: ReadCtx, organization: Doc<"organizations">, now: number): Promise<CardSyncPlan> {
  const boundary = renewalBoundary(organization);
  const expected = recurringCardCharge(organization, await loadPlanPrices(ctx));
  let failedCyclePaidElsewhere = false;
  if (organization.cardAutoPay === "failed" && organization.cardAutoPayFailedBoundary !== undefined) {
    const cycleKey = renewalCycleKey(organization, intervalOf(organization.billingInterval), organization.cardAutoPayFailedBoundary);
    const row = (await organizationInvoices(ctx, organization._id)).find((candidate) => record(candidate.data).cycleKey === cycleKey);
    failedCyclePaidElsewhere = record(row?.data).status === "paid" || (boundary !== undefined && boundary > organization.cardAutoPayFailedBoundary);
  }
  return cardSubscriptionSyncPlan({
    state: organization.cardAutoPay,
    subscriptionId: organization.polarSubscriptionId,
    organizationStatus: organization.status,
    ...(boundary !== undefined ? { boundary } : {}),
    ...(organization.cardAutoPayPeriodEndsAt !== undefined ? { providerPeriodEndsAt: organization.cardAutoPayPeriodEndsAt } : {}),
    ...(organization.cardAutoPayAmountCents !== undefined ? { providerAmountCents: organization.cardAutoPayAmountCents } : {}),
    ...(organization.cardAutoPayPendingAmountCents !== undefined ? { pendingAmountCents: organization.cardAutoPayPendingAmountCents } : {}),
    ...(expected ? { expectedRecurringCents: expected.totalCents } : {}),
    failedCyclePaidElsewhere,
    endedByRivet: organization.cardAutoPayEndedReason === "payment_failed" && organization.cardAutoPay !== "ended",
    now,
  });
}

export function syncPlanIsEmpty(plan: CardSyncPlan): boolean {
  return !plan.revoke && !plan.product && !plan.period;
}

export const syncContext = internalQuery({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args): Promise<SyncContext> => {
    const organization = await ctx.db.get(args.organizationId);
    if (!organization) return { plan: {}, interval: "monthly", products: {} };
    return {
      ...(organization.polarSubscriptionId ? { subscriptionId: organization.polarSubscriptionId } : {}),
      ...(organization.cardAutoPay ? { state: organization.cardAutoPay } : {}),
      plan: await cardSyncPlanFor(ctx, organization, Date.now()),
      interval: intervalOf(organization.billingInterval),
      products: await recurringProducts(ctx),
    };
  },
});

export const recordSync = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    subscriptionId: v.string(),
    revoked: v.optional(v.string()),
    duplicate: v.optional(v.boolean()),
    pendingAmountCents: v.optional(v.number()),
    periodEndsAt: v.optional(v.number()),
    createdProduct: v.optional(v.object({ key: v.string(), productId: v.string() })),
    failure: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<void> => {
    const organization = await ctx.db.get(args.organizationId);
    if (!organization) return;
    const now = Date.now();
    if (args.createdProduct) {
      const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", RECURRING_PRODUCTS_KEY)).unique();
      const data = { ...record(row?.data), [args.createdProduct.key]: args.createdProduct.productId };
      if (row) await ctx.db.patch(row._id, { data, updatedAt: now });
      else await ctx.db.insert("platformSettings", { key: RECURRING_PRODUCTS_KEY, data, updatedAt: now });
    }
    const ownSubscription = organization.polarSubscriptionId === args.subscriptionId;
    if (ownSubscription && !args.duplicate) {
      await ctx.db.patch(args.organizationId, {
        ...(args.revoked ? { cardAutoPay: "ended" as const, cardAutoPayEndedReason: args.revoked } : {}),
        ...(args.pendingAmountCents !== undefined ? { cardAutoPayPendingAmountCents: args.pendingAmountCents } : {}),
        ...(args.periodEndsAt !== undefined ? { cardAutoPayPeriodEndsAt: args.periodEndsAt } : {}),
        cardAutoPayUpdatedAt: now,
        updatedAt: now,
      });
    }
    const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", args.organizationId).eq("entityType", "marketplaceGym")).first();
    const changed = { ...(args.revoked ? { revoked: args.revoked } : {}), ...(args.pendingAmountCents !== undefined ? { nextAmountCents: args.pendingAmountCents } : {}), ...(args.periodEndsAt !== undefined ? { nextChargeAt: iso(args.periodEndsAt) } : {}) };
    if (args.failure) {
      await notifyPlatformAdmins(ctx, {
        kind: "platform_card_payment_attention",
        title: "Card payment needs a look",
        body: `${organization.name} · card auto-pay could not be updated in Polar (${args.failure}) · Polar ${args.subscriptionId}`,
        href: "/platform/billing",
        dedupeKey: `polar-sync:${args.subscriptionId}:${args.failure}:${new Date(now).toISOString().slice(0, 13)}`,
      });
    }
    if (Object.keys(changed).length === 0 && !args.failure) return;
    await ctx.db.insert("platformAuditEvents", {
      publicId: crypto.randomUUID(),
      ...SYSTEM_ACTOR,
      action: args.failure ? "subscription.card_auto_pay.sync_failed" : args.revoked ? "subscription.card_auto_pay.revoked" : "subscription.card_auto_pay.updated",
      entityType: "platform_gym",
      entityPublicId: listing?.publicId ?? publicOrganizationId(organization),
      entityLabel: organization.name,
      summary: args.failure
        ? `Polar card subscription ${args.subscriptionId} for ${organization.name} could not be updated.`
        : args.revoked
          ? `RIVET stopped Polar card subscription ${args.subscriptionId} for ${organization.name} (${args.revoked}).`
          : `RIVET updated Polar card subscription ${args.subscriptionId} for ${organization.name} to match its RIVET subscription.`,
      reason: args.failure ?? (args.duplicate ? "A second card subscription was started for this gym." : "Keep card charges on RIVET's price and renewal dates."),
      before: { cardAutoPay: organization.cardAutoPay ?? null, cardAutoPayAmountCents: organization.cardAutoPayAmountCents ?? null, cardAutoPayPeriodEndsAt: organization.cardAutoPayPeriodEndsAt ?? null },
      after: changed,
      correlationId: `polar-sync:${args.subscriptionId}`,
      occurredAt: now,
    });
  },
});

/**
 * Brings the gym's Polar subscription in step with RIVET. Each step is one
 * Polar request; a failure is recorded and RIVET staff are told, and the
 * hourly job asks again.
 */
export const syncCardSubscription = internalAction({
  args: { organizationId: v.id("organizations"), revokeSubscriptionId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const config = polarConfig(process.env);
    if (!config.accessToken) return;
    const token = config.accessToken;
    if (args.revokeSubscriptionId) {
      try {
        await polarRequest(config.baseUrl, token, "DELETE", `/subscriptions/${encodeURIComponent(args.revokeSubscriptionId)}`);
        await ctx.runMutation(internal.polar.recordSync, { organizationId: args.organizationId, subscriptionId: args.revokeSubscriptionId, revoked: "duplicate", duplicate: true });
      } catch (error) {
        await ctx.runMutation(internal.polar.recordSync, { organizationId: args.organizationId, subscriptionId: args.revokeSubscriptionId, duplicate: true, failure: `revoke_${error instanceof PolarRequestError ? error.status ?? "network" : "error"}` });
      }
      return;
    }
    const context: SyncContext = await ctx.runQuery(internal.polar.syncContext, { organizationId: args.organizationId });
    const { plan, subscriptionId } = context;
    if (!subscriptionId || syncPlanIsEmpty(plan)) return;
    const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
    const fail = async (step: string, error: unknown) => {
      await ctx.runMutation(internal.polar.recordSync, { organizationId: args.organizationId, subscriptionId, failure: `${step}_${error instanceof PolarRequestError ? error.status ?? "network" : "error"}` });
    };
    if (plan.revoke) {
      try {
        await polarRequest(config.baseUrl, token, "DELETE", path);
        await ctx.runMutation(internal.polar.recordSync, { organizationId: args.organizationId, subscriptionId, revoked: plan.revoke });
      } catch (error) {
        await fail("revoke", error);
      }
      return;
    }
    if (plan.product) {
      const key = recurringPriceKey({ interval: context.interval, totalCents: plan.product.totalCents });
      try {
        let productId = context.products[key];
        if (!productId) {
          const created = await polarRequest(config.baseUrl, token, "POST", "/products/", recurringProductRequestBody({ interval: context.interval, totalCents: plan.product.totalCents }));
          productId = text(created.id, 80);
          if (!productId) throw new PolarRequestError(undefined, "/products/");
          await ctx.runMutation(internal.polar.recordSync, { organizationId: args.organizationId, subscriptionId, createdProduct: { key, productId } });
        }
        await polarRequest(config.baseUrl, token, "PATCH", path, { product_id: productId, proration_behavior: "next_period" });
        await ctx.runMutation(internal.polar.recordSync, { organizationId: args.organizationId, subscriptionId, pendingAmountCents: plan.product.totalCents });
      } catch (error) {
        await fail("price", error);
      }
    }
    if (plan.period) {
      try {
        await polarRequest(config.baseUrl, token, "PATCH", path, { [plan.period.field]: iso(plan.period.at) });
        await ctx.runMutation(internal.polar.recordSync, { organizationId: args.organizationId, subscriptionId, periodEndsAt: plan.period.at });
      } catch (error) {
        await fail("date", error);
      }
    }
  },
});

// ---------------------------------------------------------------- Healing a missed webhook

/** One page of gyms with a live card subscription. */
export const cardOrganizationsPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({ subscriptions: v.array(v.object({ organizationId: v.id("organizations"), subscriptionId: v.string() })), cursor: v.union(v.string(), v.null()), done: v.boolean() }),
  handler: async (ctx, args) => {
    const page = await ctx.db.query("organizations").paginate({ numItems: 20, cursor: args.cursor });
    const subscriptions = page.page
      .filter((organization) => organization.polarSubscriptionId && isLiveCardState(organization.cardAutoPay) && organization.archivedAt === undefined)
      .map((organization) => ({ organizationId: organization._id, subscriptionId: organization.polarSubscriptionId! }));
    return { subscriptions, cursor: page.continueCursor, done: page.isDone };
  },
});

/**
 * Daily: RIVET learns of a card payment only from the `order.paid` webhook, so
 * a webhook that never arrives (Polar's endpoint disabled, an outage) would
 * leave a paid gym unpaid until its lockout. This reads each live card
 * subscription's recent orders from Polar and replays the paid ones through
 * the same idempotent `applyWebhookEvent` (a delivery id of its own, and
 * `orderAlreadyApplied` by order id), so an order already applied changes
 * nothing. Inert without the Polar token. Launch review SUB-05.
 */
export const reconcileCardOrders = internalAction({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ checked: v.number(), replayed: v.number() }),
  handler: async (ctx, args): Promise<{ checked: number; replayed: number }> => {
    const config = polarConfig(process.env);
    if (!config.accessToken) return { checked: 0, replayed: 0 };
    const page: { subscriptions: { organizationId: Id<"organizations">; subscriptionId: string }[]; cursor: string | null; done: boolean } =
      await ctx.runQuery(internal.polar.cardOrganizationsPage, { cursor: args.cursor ?? null });
    if (!page.done && page.cursor) await ctx.scheduler.runAfter(0, internal.polar.reconcileCardOrders, { cursor: page.cursor });
    let replayed = 0;
    let failures = 0;
    for (const { subscriptionId, organizationId } of page.subscriptions) {
      try {
        const response = await polarRequest(config.baseUrl, config.accessToken, "GET", `/orders/?subscription_id=${encodeURIComponent(subscriptionId)}&status=paid&sorting=-created_at&limit=5`);
        if (!Array.isArray(response.items)) { failures += 1; continue; }
        for (const item of [...response.items].reverse()) {
          const row = record(item);
          if (row.subscription_id !== subscriptionId || row.status !== "paid" || row.paid !== true ||
              !["subscription_create", "subscription_cycle"].includes(text(row.billing_reason)) ||
              !Number.isFinite(Date.parse(text(row.created_at))) || Number(row.refunded_amount ?? 0) !== 0) continue;
          const event = parsePolarEvent({ type: "order.paid", data: item });
          if (!event || event.kind !== "order") { failures += 1; continue; }
          const result: Outcome = await ctx.runMutation(internal.polar.applyWebhookEvent, { webhookId: `reconcile:${event.order.id}`.slice(0, 200), eventType: "order.paid", receivedAt: Date.now(), order: event.order, recoveryOrganizationId: organizationId });
          if (result.outcome === "applied") replayed += 1;
        }
      } catch {
        failures += 1;
      }
    }
    // Finish other gyms first. A failed provider call must be visible in the
    // scheduler, without returning any provider response or customer data.
    if (failures) throw new Error(`Card order recovery failed for ${failures} checks.`);
    return { checked: page.subscriptions.length, replayed };
  },
});
