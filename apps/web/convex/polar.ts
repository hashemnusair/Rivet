/**
 * Card auto-pay for a gym's RIVET subscription through Polar.
 *
 * - `startCardCheckout` (gym owner, same permission as sending payment
 *   details): opens a Polar checkout for the gym's plain renewal invoice and
 *   returns its URL. The redirect back is never proof of payment.
 * - `openCardPortal`: a Polar customer-portal link to change the card or stop
 *   auto-renew.
 * - `applyWebhookEvent`: the only path that settles anything. `http.ts`
 *   verifies the signature and hands over the few fields RIVET needs; this
 *   mutation dedupes by delivery id and applies one event atomically.
 *
 * Everything is inert until the environment is configured (`polarModel.ts`).
 * See docs/12 for the setup and docs/19 for the open owner decisions.
 */
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { domainError, publicOrganizationId, publicUserId, requireBillingActor } from "./security";
import { canPayPlatformInvoices, cardPaymentView, checkoutInvoiceRow } from "./platformCommerce";
import { settlePlatformInvoicePayment } from "./domain";
import { notifyPlatformAdmins } from "./notificationDelivery";
import { intervalOf, loadPlanPrices, renewalCycleKey, renewalInvoiceData } from "./renewalInvoice";
import { submittedPayment } from "./subscriptionInvoiceProtection";
import {
  CARD_CHARGE_CURRENCY_CODE,
  POLAR_API_VERSION,
  billingReturnUrls,
  cardAutoPayFromSubscription,
  checkoutRequestBody,
  filsToUsdCents,
  orderAmountMatches,
  polarConfig,
  polarProductFor,
  type PolarOrderFacts,
  type PolarSubscriptionFacts,
} from "./polarModel";

const REQUEST_TIMEOUT_MS = 15_000;
const SYSTEM_ACTOR = { actorPublicId: "system:polar", actorName: "Polar card payments" } as const;

const actionArgs = {
  input: v.any(),
  organizationId: v.optional(v.string()),
  correlationId: v.optional(v.string()),
};

type Data = Record<string, unknown>;

function record(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
}

function text(value: unknown, max = 200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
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

async function polarPost(baseUrl: string, accessToken: string, path: string, body: Record<string, unknown>): Promise<Data> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", "Polar-Version": POLAR_API_VERSION },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    externalError("Card payments are not reachable right now. Try again in a few minutes, or pay by CliQ or bank transfer.");
  }
  if (!response.ok) {
    // The status only: Polar's error body can echo request details.
    console.error(`[polar] POST ${path} failed with HTTP ${response.status}.`);
    externalError("Card payments are not reachable right now. Try again in a few minutes, or pay by CliQ or bank transfer.");
  }
  return record(await response.json().catch(() => ({})));
}

// ---------------------------------------------------------------- Starting card auto-pay

type CheckoutContext = {
  organizationId: Id<"organizations">;
  organizationPublicId: string;
  invoiceId: string;
  cycleKey: string;
  productId: string;
  amountCents: number;
  customerEmail?: string;
  customerName: string;
  locale: "en" | "ar";
};

export const checkoutContext = internalQuery({
  args: { invoiceId: v.string(), organizationId: v.optional(v.string()), correlationId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CheckoutContext> => {
    const actor = await requireBillingActor(ctx, { organizationId: args.organizationId, correlationId: args.correlationId });
    if (!canPayPlatformInvoices(actor)) domainError("FORBIDDEN", "Only the gym owner can set up card payments.", { correlationId: actor.correlationId });
    const organization = await ctx.db.get(actor.organization._id);
    if (!organization) domainError("NOT_FOUND", "Gym not found.", { correlationId: actor.correlationId });
    const row = await checkoutInvoiceRow(ctx, organization);
    // Only the invoice the payment page offers, so card never pays a
    // different invoice than the one the owner is looking at.
    if (!row || row.publicId !== args.invoiceId) domainError("CONFLICT", "This invoice cannot be paid by card. Refresh the payment page.", { correlationId: actor.correlationId });
    const card = await cardPaymentView(ctx, organization, row, true);
    if (!card.available || card.amountCents === undefined) domainError("CONFLICT", "Card payment is not available for this invoice. Pay by CliQ or bank transfer.", { correlationId: actor.correlationId, details: { reason: card.reason ?? "unavailable" } });
    const productId = polarProductFor(polarConfig(process.env), intervalOf(organization.billingInterval));
    if (!productId) domainError("CONFLICT", "Card payment is not available for this invoice. Pay by CliQ or bank transfer.", { correlationId: actor.correlationId });
    return {
      organizationId: organization._id,
      organizationPublicId: publicOrganizationId(organization),
      invoiceId: row.publicId,
      cycleKey: text(record(row.data).cycleKey, 500),
      productId,
      amountCents: card.amountCents,
      ...(actor.user.email ? { customerEmail: actor.user.email } : {}),
      customerName: organization.name,
      locale: organization.defaultLanguage === "ar" ? "ar" : "en",
    };
  },
});

export const recordCheckoutStarted = internalMutation({
  args: { invoiceId: v.string(), checkoutId: v.string(), amountCents: v.number(), organizationId: v.optional(v.string()), correlationId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const actor = await requireBillingActor(ctx, { organizationId: args.organizationId, correlationId: args.correlationId });
    const row = await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", args.invoiceId)).unique();
    if (!row || row.organizationId !== actor.organization._id) domainError("NOT_FOUND", "Invoice not found.", { correlationId: actor.correlationId });
    const now = Date.now();
    const cardCheckout = { provider: "polar", checkoutId: args.checkoutId, currency: CARD_CHARGE_CURRENCY_CODE, amountMinor: args.amountCents, startedAt: new Date(now).toISOString(), startedBy: publicUserId(actor.user) };
    await ctx.db.patch(row._id, { data: { ...record(row.data), cardCheckout, updatedAt: new Date(now).toISOString() }, updatedAt: now });
    await ctx.db.insert("platformAuditEvents", {
      publicId: crypto.randomUUID(),
      actorUserId: actor.user._id,
      actorPublicId: publicUserId(actor.user),
      actorName: actor.user.fullName,
      action: "invoice.card_checkout_started",
      entityType: "platform_invoice",
      entityPublicId: row.publicId,
      entityLabel: row.publicId,
      summary: `${actor.organization.name} opened card payment for ${row.publicId}`,
      after: cardCheckout,
      correlationId: actor.correlationId,
      occurredAt: now,
    });
  },
});

/** Opens a Polar checkout for the gym's renewal invoice and returns where to send the owner. */
export const startCardCheckout = action({
  args: actionArgs,
  returns: v.object({ checkoutUrl: v.string() }),
  handler: async (ctx, args): Promise<{ checkoutUrl: string }> => {
    const config = polarConfig(process.env);
    if (!config.checkoutReady || !config.accessToken) throw new ConvexError({ code: "CONFIGURATION_ERROR", message: "Card payments are not set up yet. Pay by CliQ or bank transfer." } as never);
    const request = billingRequest(args);
    const invoiceId = text(record(args.input).invoiceId, 80);
    const context: CheckoutContext = await ctx.runQuery(internal.polar.checkoutContext, { invoiceId, ...request });
    const urls = billingReturnUrls(process.env.RIVET_SITE_URL ?? "https://www.rivetjo.com");
    const checkout = await polarPost(config.baseUrl, config.accessToken, "/checkouts/", checkoutRequestBody({
      productId: context.productId,
      amountCents: context.amountCents,
      organizationPublicId: context.organizationPublicId,
      invoiceId: context.invoiceId,
      cycleKey: context.cycleKey,
      customerEmail: context.customerEmail,
      customerName: context.customerName,
      successUrl: urls.successUrl,
      returnUrl: urls.returnUrl,
      locale: context.locale,
    }));
    const checkoutUrl = text(checkout.url, 2_000);
    const checkoutId = text(checkout.id, 80);
    if (!checkoutUrl.startsWith("https://") || !checkoutId) externalError("Card payment could not be opened. Try again, or pay by CliQ or bank transfer.");
    await ctx.runMutation(internal.polar.recordCheckoutStarted, { invoiceId: context.invoiceId, checkoutId, amountCents: context.amountCents, ...request });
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

/** A short-lived Polar customer-portal link: change the card or stop auto-renew. */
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
  currency: v.string(),
  amount: v.optional(v.number()),
  modifiedAt: v.number(),
});

type Outcome = { outcome: "applied" | "ignored" | "rejected" | "duplicate"; detail?: string };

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

function configuredProducts(): string[] {
  const config = polarConfig(process.env);
  return [config.productIds.monthly, config.productIds.annual].filter((id): id is string => Boolean(id));
}

async function orderAlreadyApplied(ctx: MutationCtx, orderId: string): Promise<boolean> {
  const rows = await ctx.db.query("paymentProviderEvents").withIndex("by_provider_object", (q) => q.eq("provider", "polar").eq("providerObjectId", orderId)).collect();
  return rows.some((row) => row.outcome === "applied");
}

async function invoiceByPublicId(ctx: MutationCtx, publicId: string): Promise<Doc<"domainRecords"> | null> {
  return await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", publicId)).unique();
}

const SETTLEABLE = ["draft", "open", "past_due", "failed"];

async function applyOrder(ctx: MutationCtx, base: { webhookId: string; eventType: string; receivedAt: number }, order: PolarOrderFacts): Promise<Outcome> {
  const event = { ...base, providerObjectId: order.id };
  if (!order.paid || order.status !== "paid") return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "order_not_paid" });
  const isInitial = order.billingReason === "subscription_create";
  const isRenewal = order.billingReason === "subscription_cycle";
  if (!isInitial && !isRenewal) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "unsupported_billing_reason" });
  const organization = await organizationByPublicId(ctx, order.externalCustomerId ?? order.metadataOrganizationId);
  const reject = async (detail: string, extra: { organizationId?: Id<"organizations">; invoicePublicId?: string } = {}) => {
    await alertOperators(ctx, { webhookId: base.webhookId, detail, providerObjectId: order.id, organization });
    return await recordEvent(ctx, { ...event, outcome: "rejected", detail, ...extra });
  };
  if (!organization) return await reject("unknown_organization");
  const organizationId = organization._id;
  if (order.metadataOrganizationId && order.externalCustomerId && order.metadataOrganizationId !== order.externalCustomerId) return await reject("organization_mismatch", { organizationId });
  if (!order.productId || !configuredProducts().includes(order.productId)) return await reject("unknown_product", { organizationId });
  if (await orderAlreadyApplied(ctx, order.id)) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "order_already_applied", organizationId });
  if (organization.archivedAt !== undefined || !["trial", "active", "past_due", "suspended"].includes(organization.status)) return await reject("gym_status", { organizationId });

  let row: Doc<"domainRecords"> | null = null;
  const now = Date.now();
  if (isInitial) {
    row = order.metadataInvoiceId ? await invoiceByPublicId(ctx, order.metadataInvoiceId) : null;
    if (!row || row.organizationId !== organizationId) return await reject("unknown_invoice", { organizationId });
    if (text(record(row.data).cycleKey, 500) !== order.metadataCycleKey) return await reject("cycle_mismatch", { organizationId, invoicePublicId: row.publicId });
  } else {
    if (!order.subscriptionId || order.subscriptionId !== organization.polarSubscriptionId) return await reject("subscription_mismatch", { organizationId });
    // The renewal pays the gym's next unpaid term, under the same cycle key
    // the hourly job uses, so the two can never raise the cycle twice.
    const boundary = organization.status === "trial" ? organization.trialEndsAt : organization.currentPeriodEndsAt ?? organization.trialEndsAt;
    if (boundary === undefined) return await reject("no_term", { organizationId });
    const interval = intervalOf(organization.billingInterval);
    const cycleKey = renewalCycleKey(organization, interval, boundary);
    const rows = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "platformInvoice")).collect();
    row = rows.find((candidate) => record(candidate.data).cycleKey === cycleKey) ?? null;
    if (!row) {
      const planPrices = await loadPlanPrices(ctx);
      const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "marketplaceGym")).first();
      const invoiceId = `INV-${crypto.randomUUID()}`;
      const invoice = renewalInvoiceData({ organization, listingPublicId: listing?.publicId, boundary, now, dueAt: now, planPrices, onboardingFeeMinor: 0, invoiceId });
      // Check before writing: a charge for a price RIVET no longer bills
      // raises nothing and is left for an operator.
      if (!orderAmountMatches(order, filsToUsdCents(invoice.amountMinor))) return await reject("amount_mismatch", { organizationId });
      const createdAt = Date.parse(String(invoice.createdAt));
      const id = await ctx.db.insert("domainRecords", { organizationId, entityType: "platformInvoice", publicId: invoiceId, createdAt, updatedAt: createdAt, data: { ...invoice, issuedBy: "card_auto_pay" } });
      row = await ctx.db.get(id);
      if (!row) return await reject("invoice_write_failed", { organizationId });
      await ctx.db.insert("platformAuditEvents", {
        publicId: crypto.randomUUID(),
        ...SYSTEM_ACTOR,
        action: "subscription.invoice.created",
        entityType: "platform_invoice",
        entityPublicId: invoiceId,
        entityLabel: invoiceId,
        summary: `Renewal invoice ${invoiceId} raised for ${organization.name} by its card renewal.`,
        reason: `Polar renewal order ${order.id}.`,
        before: { invoiceStatus: null, cycleKey },
        after: { invoiceId, invoiceStatus: "open", amountMinor: invoice.amountMinor, cycleKey },
        correlationId: `polar:${base.webhookId}`,
        occurredAt: now,
      });
    }
  }

  const invoice = record(row.data);
  const status = text(invoice.status, 40);
  if (status === "paid") return await reject("invoice_already_paid", { organizationId, invoicePublicId: row.publicId });
  if (!SETTLEABLE.includes(status)) return await reject(`invoice_${status || "unknown"}`, { organizationId, invoicePublicId: row.publicId });
  if (invoice.currency !== undefined && invoice.currency !== "JOD") return await reject("invoice_currency", { organizationId, invoicePublicId: row.publicId });
  const amountMinor = invoice.amountMinor;
  if (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor) || !orderAmountMatches(order, filsToUsdCents(amountMinor))) return await reject("amount_mismatch", { organizationId, invoicePublicId: row.publicId });

  const claimWaiting = submittedPayment(invoice);
  await settlePlatformInvoicePayment(ctx, {
    record: row,
    payer: { kind: "card", provider: "polar", orderId: order.id, correlationId: `polar:${base.webhookId}`, chargedCurrency: CARD_CHARGE_CURRENCY_CODE, chargedAmountMinor: order.totalAmount, taxAmountMinor: order.taxAmount },
    reference: order.id,
    reason: isInitial ? "Card payment received through Polar." : "Card renewal received through Polar.",
    paidTimestamp: order.createdAt,
    now: new Date(now).toISOString(),
  });
  // Auto-pay starts with its first paid order; subscription events refine it.
  const latest = await ctx.db.get(organizationId);
  if (latest) {
    await ctx.db.patch(organizationId, {
      polarCustomerId: order.customerId,
      ...(order.subscriptionId ? { polarSubscriptionId: order.subscriptionId } : {}),
      ...(isInitial && (latest.cardAutoPay === undefined || latest.cardAutoPay === "ended" || latest.polarSubscriptionId !== order.subscriptionId) ? { cardAutoPay: "active" as const } : {}),
      ...(isRenewal && latest.cardAutoPay === "failed" ? { cardAutoPay: "active" as const } : {}),
      cardAutoPayUpdatedAt: now,
      updatedAt: now,
    });
  }
  if (claimWaiting) {
    await alertOperators(ctx, { webhookId: base.webhookId, detail: "card_paid_with_transfer_claim_waiting", providerObjectId: order.id, organization });
  }
  return await recordEvent(ctx, { ...event, outcome: "applied", organizationId, invoicePublicId: row.publicId });
}

async function applySubscription(ctx: MutationCtx, base: { webhookId: string; eventType: string; receivedAt: number }, subscription: PolarSubscriptionFacts): Promise<Outcome> {
  const event = { ...base, providerObjectId: subscription.id };
  const organization = await organizationByPublicId(ctx, subscription.externalCustomerId ?? subscription.metadataOrganizationId);
  if (!organization) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "unknown_organization" });
  const organizationId = organization._id;
  if (!subscription.productId || !configuredProducts().includes(subscription.productId)) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "unknown_product", organizationId });
  const state = cardAutoPayFromSubscription(subscription, base.eventType);
  if (state === undefined) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: `status_${subscription.status}`, organizationId });
  const current = organization.polarSubscriptionId;
  if (current && current !== subscription.id) {
    // Another subscription than the one on record: only a new, live one
    // replaces a subscription that has ended.
    const replaces = (organization.cardAutoPay === undefined || organization.cardAutoPay === "ended") && state !== "ended";
    if (!replaces) return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "other_subscription", organizationId });
  } else if (current === subscription.id && subscription.modifiedAt < (organization.cardAutoPayProviderUpdatedAt ?? 0)) {
    return await recordEvent(ctx, { ...event, outcome: "ignored", detail: "stale_event", organizationId });
  }
  const now = Date.now();
  const before = { cardAutoPay: organization.cardAutoPay ?? null, polarSubscriptionId: current ?? null, cardAutoPayPeriodEndsAt: organization.cardAutoPayPeriodEndsAt ?? null };
  await ctx.db.patch(organizationId, {
    polarCustomerId: subscription.customerId,
    polarSubscriptionId: subscription.id,
    cardAutoPay: state,
    ...(subscription.currentPeriodEnd !== undefined ? { cardAutoPayPeriodEndsAt: subscription.currentPeriodEnd } : {}),
    cardAutoPayProviderUpdatedAt: subscription.modifiedAt,
    cardAutoPayUpdatedAt: now,
    updatedAt: now,
  });
  if (before.cardAutoPay !== state || before.polarSubscriptionId !== subscription.id) {
    const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "marketplaceGym")).first();
    await ctx.db.insert("platformAuditEvents", {
      publicId: crypto.randomUUID(),
      ...SYSTEM_ACTOR,
      action: `subscription.card_auto_pay.${state}`,
      entityType: "platform_gym",
      entityPublicId: listing?.publicId ?? publicOrganizationId(organization),
      entityLabel: organization.name,
      summary: `Card auto-pay for ${organization.name} is now ${state}.`,
      reason: `Polar ${base.eventType} for subscription ${subscription.id}.`,
      before,
      after: { cardAutoPay: state, polarSubscriptionId: subscription.id, cardAutoPayPeriodEndsAt: subscription.currentPeriodEnd ?? null },
      correlationId: `polar:${base.webhookId}`,
      occurredAt: now,
    });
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
  },
  returns: v.object({ outcome: v.union(v.literal("applied"), v.literal("ignored"), v.literal("rejected"), v.literal("duplicate")), detail: v.optional(v.string()) }),
  handler: async (ctx, args): Promise<Outcome> => {
    const duplicate = await ctx.db.query("paymentProviderEvents").withIndex("by_provider_webhook_id", (q) => q.eq("provider", "polar").eq("webhookId", args.webhookId)).unique();
    if (duplicate) return { outcome: "duplicate" };
    const base = { webhookId: args.webhookId, eventType: args.eventType, receivedAt: args.receivedAt };
    if (args.eventType === "order.paid" && args.order) return await applyOrder(ctx, base, args.order);
    if (args.eventType.startsWith("subscription.") && args.subscription) return await applySubscription(ctx, base, args.subscription);
    return await recordEvent(ctx, { ...base, outcome: "ignored", detail: "unhandled_event" });
  },
});
