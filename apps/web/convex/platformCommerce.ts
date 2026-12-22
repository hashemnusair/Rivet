import { replaceableSubscriptionInvoice } from "./subscriptionInvoiceProtection";
import { addOnMonthlyPrice, validateAddOns, subscriptionInvoiceLines, EMPTY_ADD_ONS } from "./subscriptionAddOns";
import { effectivePlan } from "./planCapacity";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { domainError, publicOrganizationId, publicUserId, requireBillingActor, requirePlatformAdmin, requireReason, type ActorContext, type RequestArgs } from "./security";
import { gymMonthlyPriceMinor, termPriceMinor } from "./planCatalogue";
import { CARD_PAYMENT_LOCKOUT_DAYS, DAY_MS, MANUAL_PAYMENT_ADVANCE_DAYS, PAYMENT_TERM_DAYS, accessEndsAt, reactivationFeePossible, returnedClaimDeadline, cardRenewalFor, quoteCreditStableUntil, samePaidTerm, cardTermsAgreed, fundedSubscriptionValue, renewalBoundaryOf, upgradeActivation, termChange, termEnd, type BillingInterval, type OutgoingTerm } from "./subscriptionTerm";
import { CARD_CHARGE_CURRENCY_CODE, CARD_FOREIGN_CURRENCY_FEE_BASIS_POINTS, cardCheckoutAvailability, cardPaymentsOpenTo, isLiveCardState, polarConfig, type CardUnavailableReason } from "./polarModel";
import { intervalOf, invoiceCardCharge, loadPlanPrices, recurringCardCharge, renewalCycleKey } from "./renewalInvoice";
import { pendingOnboardingFee } from "./onboardingBilling";
import { CARD_PAYMENT_TERMS_VERSION } from "./legalAgreementText";
import {
  DEFAULT_WEBSITE_PLACES,
  DEFAULT_WEBSITE_PRICE_MINOR,
  PROMO_TARGETS,
  firstPaymentQuote,
  normalizePromoCode,
  paymentNoteReference,
  validPromoCodeShape,
  type PromoCheck,
  type PromoDiscount,
  type PromoTarget,
} from "./firstPayment";
import { notifyPlatformAdmins } from "./notificationDelivery";
import { enforcePromoCheckBudget } from "./publicAbuse";
import { enqueueOperationalEmail, queueOperatorAlert, type OperationalEmailFacts } from "./operationalEmail";
import { systemMessage } from "../src/lib/i18n/system-messages";

/**
 * How a gym pays RIVET, and the launch offers on that first payment.
 *
 * - The website offer and RIVET's payment details live in `platformSettings`.
 * - Promo codes live in `platformPromoCodes`; their uses, and the free website
 *   places, are counted from the invoices that carry them, so voiding an
 *   invoice gives the place or the use back without a counter to repair.
 * - A gym's owner sends payment details from the payment page; a platform
 *   administrator confirms them (`platform.invoice.payment`) or sends them
 *   back with a reason (`platform.invoice.payment_reject`).
 * - A paying gym upgrades its own plan (`billing.plan_change.request`): that
 *   raises an invoice for the new plan less the unused days of the paid term,
 *   and the plan changes when RIVET confirms the payment.
 * - Payment details sent by a gym that can open its workspace become a
 *   support request, so the gym can follow it: sent, confirmed, upgraded.
 */

type ReadContext = QueryCtx | MutationCtx;
type Data = Record<string, unknown>;
type PlatformAdmin = Awaited<ReturnType<typeof requirePlatformAdmin>>;
type PlanName = "Basic" | "Starter" | "Growth" | "Pro" | "Enterprise";

export const COMMERCE_QUERIES = ["public.websiteOffer", "platform.commerce.view", "billing.checkout", "billing.plans"] as const;
export const COMMERCE_MUTATIONS = [
  "public.promo.check",
  "platform.commerce.website_offer.update",
  "platform.commerce.payment_details.update",
  "platform.promo.create",
  "platform.promo.set_active",
  "platform.invoice.payment_reject",
  "platform.invoice.card_review_clear",
  "billing.payment.submit",
  "billing.payment.correction_request",
  "billing.plan_change.request",
  "billing.plan_change.cancel",
  "billing.cancel_request.create",
  "billing.cancel_request.withdraw",
] as const;

const SETTINGS_KEY = "commercial";
const UNPAID_STATUSES = ["open", "past_due", "failed"];
const PLAN_NAMES: readonly PlanName[] = ["Starter", "Basic", "Growth", "Pro", "Enterprise"];
/** Plans a gym can move up to on its own; Enterprise is quoted by RIVET. */
const SELF_SERVE_PLANS: readonly PlanName[] = ["Basic", "Pro"];

export interface WebsiteOfferSettings {
  enabled: boolean;
  places: number;
  priceMinor: number;
}

export interface PaymentDetails {
  cliqAlias: string;
  cliqName: string;
  bankName: string;
  accountName: string;
  iban: string;
  note: string;
}

export interface CommercialSettings {
  websiteOffer: WebsiteOfferSettings;
  paymentDetails: PaymentDetails;
}

function record(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
}

function text(value: unknown, max = 200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function wholeAtLeast(value: unknown, min: number): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min ? value : undefined;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function timestamp(value: unknown): number | undefined {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** The calendar day an instant falls on in a gym's time zone, YYYY-MM-DD. */
export function localDay(ms: number, timeZone = "Asia/Amman"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

function amountLabel(amountMinor: number): string {
  return `JOD ${(amountMinor / 1_000).toFixed(3)}`;
}

async function platformAudit(ctx: MutationCtx, actor: { user: Doc<"users">; correlationId: string }, entry: { action: string; entityType: string; entityPublicId: string; entityLabel: string; summary: string; reason?: string; before?: unknown; after?: unknown }): Promise<void> {
  await ctx.db.insert("platformAuditEvents", {
    publicId: crypto.randomUUID(),
    actorUserId: actor.user._id,
    actorPublicId: publicUserId(actor.user),
    actorName: actor.user.fullName,
    ...entry,
    correlationId: actor.correlationId,
    occurredAt: Date.now(),
  });
}

// ---------------------------------------------------------------- Settings

export async function commercialSettings(ctx: ReadContext): Promise<CommercialSettings> {
  const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY)).unique();
  const stored = record(row?.data);
  const offer = record(stored.websiteOffer);
  const payment = record(stored.paymentDetails);
  return {
    websiteOffer: {
      enabled: typeof offer.enabled === "boolean" ? offer.enabled : true,
      places: Math.min(wholeAtLeast(offer.places, 0) ?? DEFAULT_WEBSITE_PLACES, DEFAULT_WEBSITE_PLACES),
      priceMinor: wholeAtLeast(offer.priceMinor, 0) ?? DEFAULT_WEBSITE_PRICE_MINOR,
    },
    paymentDetails: {
      cliqAlias: text(payment.cliqAlias, 80),
      cliqName: text(payment.cliqName, 120),
      bankName: text(payment.bankName, 120),
      accountName: text(payment.accountName, 120),
      iban: text(payment.iban, 40),
      note: text(payment.note, 500),
    },
  };
}

async function saveCommercialSettings(ctx: MutationCtx, next: CommercialSettings, userId: Id<"users">): Promise<void> {
  const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY)).unique();
  const now = Date.now();
  if (row) await ctx.db.patch(row._id, { data: next, updatedByUserId: userId, updatedAt: now });
  else await ctx.db.insert("platformSettings", { key: SETTINGS_KEY, data: next, updatedByUserId: userId, updatedAt: now });
}

// ---------------------------------------------------------------- Invoices read for counting

async function allPlatformInvoices(ctx: ReadContext): Promise<Doc<"domainRecords">[]> {
  return await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).collect();
}

async function organizationInvoices(ctx: ReadContext, organizationId: Id<"organizations">): Promise<Doc<"domainRecords">[]> {
  return await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "platformInvoice")).collect();
}

export interface WebsitePlaceHolder {
  organizationId: Id<"organizations">;
  gym: string;
  invoiceId: string;
  status: string;
  issuedAt?: string;
}

/**
 * Gyms holding a free website place: an invoice that is not void gave them
 * the website free. A gym holds at most one place; places go in the order
 * the invoices were issued.
 */
function websitePlaceHolders(rows: Doc<"domainRecords">[]): WebsitePlaceHolder[] {
  const byOrganization = new Map<string, WebsitePlaceHolder>();
  for (const row of rows) {
    const invoice = record(row.data);
    if (invoice.websiteFree !== true || invoice.status === "void") continue;
    const issuedAt = typeof invoice.issuedAt === "string" ? invoice.issuedAt : typeof invoice.createdAt === "string" ? invoice.createdAt : undefined;
    const existing = byOrganization.get(row.organizationId);
    if (existing && (existing.issuedAt ?? "") <= (issuedAt ?? "")) continue;
    byOrganization.set(row.organizationId, { organizationId: row.organizationId, gym: text(invoice.gym), invoiceId: row.publicId, status: text(invoice.status), issuedAt });
  }
  return [...byOrganization.values()].sort((left, right) => (left.issuedAt ?? "").localeCompare(right.issuedAt ?? ""));
}

/** The free-website offer as a visitor sees it: the count, never a gym's name. */
export async function websiteOfferView(ctx: ReadContext): Promise<{ enabled: boolean; places: number; claimed: number; priceMinor: number }> {
  const { websiteOffer } = await commercialSettings(ctx);
  const holders = websitePlaceHolders(await allPlatformInvoices(ctx));
  return { enabled: websiteOffer.enabled, places: websiteOffer.places, claimed: Math.min(holders.length, websiteOffer.places), priceMinor: websiteOffer.priceMinor };
}

// ---------------------------------------------------------------- Promo codes

type PromoRow = Doc<"platformPromoCodes">;
type PromoState = "active" | "paused" | "expired" | "used_up";

function promoUses(rows: Doc<"domainRecords">[]): Map<string, number> {
  const uses = new Map<string, number>();
  for (const row of rows) {
    const invoice = record(row.data);
    if (typeof invoice.promoCode !== "string" || invoice.status === "void") continue;
    uses.set(invoice.promoCode, (uses.get(invoice.promoCode) ?? 0) + 1);
  }
  return uses;
}

function promoDiscountOf(row: PromoRow): PromoDiscount {
  return { code: row.code, target: row.target, ...(row.percentOff !== undefined ? { percentOff: row.percentOff } : { amountOffMinor: row.amountOffMinor ?? 0 }) };
}

function promoState(row: PromoRow, uses: number, today: string): PromoState {
  if (!row.active) return "paused";
  if (row.expiresOn && row.expiresOn < today) return "expired";
  if (row.maxRedemptions !== undefined && uses >= row.maxRedemptions) return "used_up";
  return "active";
}

/** Whether a code can be used on an application for this plan, today. */
export async function checkPromo(ctx: ReadContext, rawCode: unknown, plan: PlanName, now: number): Promise<PromoCheck> {
  const code = normalizePromoCode(rawCode);
  if (!validPromoCodeShape(code)) return { valid: false, reason: "not_found" };
  const row = await ctx.db.query("platformPromoCodes").withIndex("by_code", (q) => q.eq("code", code)).unique();
  if (!row) return { valid: false, reason: "not_found" };
  const uses = promoUses(await allPlatformInvoices(ctx)).get(code) ?? 0;
  const state = promoState(row, uses, localDay(now));
  if (state !== "active") return { valid: false, reason: state };
  if (row.plans.length > 0 && !row.plans.includes(plan)) return { valid: false, reason: "plan" };
  return { valid: true, promo: promoDiscountOf(row) };
}

function planName(value: unknown): PlanName | undefined {
  return PLAN_NAMES.includes(value as PlanName) ? value as PlanName : undefined;
}

// ---------------------------------------------------------------- First invoice

async function planPriceMinor(ctx: ReadContext, plan: PlanName): Promise<number> {
  return (await effectivePlan(ctx, plan)).priceMinor;
}

/** What one month costs this gym on a plan: its Enterprise quote, else the catalogue price. */
async function gymPlanPriceMinor(ctx: ReadContext, organization: Pick<Doc<"organizations">, "quotedPriceMinor" | "subscriptionAddOns">, plan: PlanName): Promise<number> {
  return gymMonthlyPriceMinor(plan, await planPriceMinor(ctx, plan), organization.quotedPriceMinor) + addOnMonthlyPrice(validateAddOns(organization.subscriptionAddOns, plan));
}

/**
 * The invoice a newly set-up gym pays before it can open its workspace. Its
 * term dates are provisional: the paid term starts when RIVET confirms the
 * payment. The website price and any promo code are fixed here, so the gym
 * pays what the invoice says even if the offer changes later.
 */
export async function createFirstInvoice(ctx: MutationCtx, admin: PlatformAdmin, input: { organization: Doc<"organizations">; application: Doc<"gymApplications">; listingPublicId: string; now: number }): Promise<void> {
  const { organization, application, now } = input;
  const cycleKey = `first:${organization.publicId ?? organization._id}`;
  // A voided first invoice (a plan corrected before payment) is replaced.
  const existing = (await organizationInvoices(ctx, organization._id)).find((row) => record(row.data).cycleKey === cycleKey && record(row.data).status !== "void");
  if (existing) return;
  const plan = organization.subscriptionPlan ?? application.plan;
  const interval: BillingInterval = organization.billingInterval === "annual" ? "annual" : "monthly";
  const settings = await commercialSettings(ctx);
  const allInvoices = await allPlatformInvoices(ctx);
  const freePlaceOpen = settings.websiteOffer.enabled && websitePlaceHolders(allInvoices).length < settings.websiteOffer.places;
  const promoCheck = application.promoCode ? await checkPromo(ctx, application.promoCode, plan, now) : undefined;
  const quote = firstPaymentQuote({
    subscriptionMinor: termPriceMinor(await gymPlanPriceMinor(ctx, organization, plan), interval),
    onboardingFeeMinor: organization.onboardingFeeMinor ?? 0,
    website: { requested: application.websiteRequested === true, free: freePlaceOpen, priceMinor: settings.websiteOffer.priceMinor },
    promo: promoCheck?.valid ? promoCheck.promo : undefined,
  });
  const invoiceId = `INV-${crypto.randomUUID()}`;
  const invoice: Data = {
    id: invoiceId,
    gymId: input.listingPublicId,
    gym: organization.name,
    amountMinor: quote.totalMinor,
    amount: amountLabel(quote.totalMinor),
    subtotalMinor: quote.subtotalMinor,
    ...(quote.onboardingFeeMinor > 0 ? { onboardingFeeMinor: quote.onboardingFeeMinor } : {}),
    ...(quote.websiteRequested ? { websiteMinor: quote.websiteMinor, websiteListMinor: quote.websiteListMinor, websiteFree: quote.websiteFree } : {}),
    ...(quote.promo ? {
      promoCode: quote.promo.code,
      promoTarget: quote.promo.target,
      ...(quote.promo.percentOff !== undefined ? { promoPercentOff: quote.promo.percentOff } : { promoAmountOffMinor: quote.promo.amountOffMinor }),
      discountMinor: quote.discountMinor,
      subscriptionDiscountMinor: quote.subscriptionDiscountMinor,
    } : {}),
    // A code that stopped working between the application and set-up is
    // kept visible for the platform team rather than silently dropped.
    ...(application.promoCode && !promoCheck?.valid ? { promoNotApplied: { code: normalizePromoCode(application.promoCode), reason: promoCheck?.reason ?? "not_found" } } : {}),
    currency: "JOD",
    date: iso(now),
    issuedAt: iso(now),
    dueAt: iso(now + PAYMENT_TERM_DAYS * DAY_MS),
    periodStart: iso(now),
    periodEnd: iso(termEnd(now, interval)),
    cycleKey,
    firstPayment: true,
    addOns: validateAddOns(organization.subscriptionAddOns, plan),
    lines: subscriptionInvoiceLines(gymMonthlyPriceMinor(plan, await planPriceMinor(ctx, plan), organization.quotedPriceMinor), validateAddOns(organization.subscriptionAddOns, plan), interval),
    billingInterval: interval,
    status: "open",
    createdAt: iso(now),
    updatedAt: iso(now),
  };
  await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: invoiceId, createdAt: now, updatedAt: now, data: invoice });
  await platformAudit(ctx, admin, {
    action: "invoice.first_payment_created",
    entityType: "platform_invoice",
    entityPublicId: invoiceId,
    entityLabel: invoiceId,
    summary: `First payment invoice for ${organization.name}`,
    after: { amountMinor: quote.totalMinor, subtotalMinor: quote.subtotalMinor, onboardingFeeMinor: quote.onboardingFeeMinor, websiteMinor: quote.websiteMinor, websiteFree: quote.websiteFree, promoCode: quote.promo?.code, discountMinor: quote.discountMinor },
  });
}

// ---------------------------------------------------------------- The gym's payment page

function invoiceView(row: Doc<"domainRecords">, gym: string): Data {
  return { id: row.publicId, gym, ...record(row.data) };
}

function canPay(actor: ActorContext): boolean {
  return actor.role === "owner" || actor.permissions.includes("settings.manage");
}

function isPlanChange(invoice: Data): boolean {
  return Boolean(planName(record(invoice.planChange).to));
}

/** The unpaid subscription invoice due first; a plan upgrade the gym asked for is not one. */
function nextUnpaidInvoice(rows: Doc<"domainRecords">[]): Doc<"domainRecords"> | undefined {
  return rows
    .filter((row) => UNPAID_STATUSES.includes(text(record(row.data).status)) && !isPlanChange(record(row.data)))
    .sort((left, right) => text(record(left.data).dueAt).localeCompare(text(record(right.data).dueAt)))[0];
}

/** The plan upgrade waiting for its payment, if the gym asked for one. */
function pendingPlanChange(rows: Doc<"domainRecords">[]): Doc<"domainRecords"> | undefined {
  return rows.find((row) => UNPAID_STATUSES.includes(text(record(row.data).status)) && isPlanChange(record(row.data)));
}

/** The renewal date a card gym's next charge is for. */
const cardBoundary = renewalBoundaryOf;

/**
 * Card payment for this gym and the invoice on its payment page: whether a
 * card checkout can start, how (`mode`), what it charges (dollar price, the
 * 2% fee, the total; tax is added by Polar) and when, and the auto-pay state
 * the provider last reported. The availability rule itself lives in
 * `polarModel.cardCheckoutAvailability`; every amount in
 * `polarModel.cardChargeFor`.
 */
export async function cardPaymentView(ctx: ReadContext, organization: Doc<"organizations">, row: Doc<"domainRecords"> | undefined, allowed: boolean): Promise<Data & { available: boolean; reason?: CardUnavailableReason; amountCents?: number; mode?: string }> {
  const config = polarConfig(process.env);
  // Card is offered only to gyms that may start card payments (the pilot
  // list); a gym already on card keeps its renewal stage and portal below.
  const cardOpen = cardPaymentsOpenTo(config, publicOrganizationId(organization));
  const now = Date.now();
  const invoice = row ? record(row.data) : undefined;
  const recurring = recurringCardCharge(organization, await loadPlanPrices(ctx));
  const invoiceCharge = invoice ? invoiceCardCharge(invoice, organization) : undefined;
  const boundary = cardBoundary(organization);
  // An upgrade whose quote no longer settles is never offered for card payment.
  let quoteStale = false;
  if (invoice && isPlanChange(invoice) && UNPAID_STATUSES.includes(text(invoice.status))) {
    try { await prepareUpgradeActivation(ctx, organization, invoice, now); } catch { quoteStale = true; }
  }
  const availability = cardCheckoutAvailability({
    configured: cardOpen,
    canPay: allowed,
    organizationStatus: organization.status,
    cardAutoPay: organization.cardAutoPay,
    invoice,
    invoiceCharge,
    recurringCharge: recurring,
    ...(boundary !== undefined ? { renewalAt: boundary } : {}),
    quoteStale,
    now,
  });
  const autoPay = organization.cardAutoPay;
  const renewal = cardOpen || isLiveCardState(autoPay) ? cardRenewalFor(organization, now) : { stage: "manual" as const };
  const schedule = invoice ? record(invoice.cardSchedule) : {};
  return {
    available: availability.available,
    ...(availability.available ? {
      mode: availability.mode,
      ...(availability.mode !== "setup" ? { invoiceId: row?.publicId } : {}),
      amountCents: availability.charge.totalCents,
      baseCents: availability.charge.baseCents,
      feeCents: availability.charge.feeCents,
      listPriced: availability.charge.listPriced,
      ...(availability.recurring ? { recurringCents: availability.recurring.totalCents, recurringBaseCents: availability.recurring.baseCents, recurringFeeCents: availability.recurring.feeCents } : {}),
      trialDays: availability.trialDays,
      firstChargeAt: iso(availability.firstChargeAt),
      chargeCurrency: CARD_CHARGE_CURRENCY_CODE,
      feeBasisPoints: CARD_FOREIGN_CURRENCY_FEE_BASIS_POINTS,
    } : { reason: availability.reason }),
    lockoutDays: CARD_PAYMENT_LOCKOUT_DAYS,
    // The card payment terms the owner must accept before a card checkout,
    // when the gym has not agreed to them (an agreement older than 1.4).
    ...(cardOpen ? { termsRequired: !cardTermsAgreed(organization), termsVersion: CARD_PAYMENT_TERMS_VERSION } : {}),
    ...(autoPay ? { autoPay } : {}),
    // The charge the card is waiting for, when this invoice is scheduled.
    ...(typeof schedule.chargeAt === "string" && autoPay === "scheduled" ? { scheduledChargeAt: schedule.chargeAt, ...(typeof schedule.amountMinor === "number" ? { scheduledAmountCents: schedule.amountMinor, scheduledBaseCents: schedule.baseMinor, scheduledFeeCents: schedule.feeMinor } : {}) } : {}),
    ...(organization.cardAutoPayPeriodEndsAt !== undefined && (autoPay === "active" || autoPay === "ending" || autoPay === "scheduled") ? { nextChargeAt: iso(organization.cardAutoPayPeriodEndsAt) } : {}),
    ...(isLiveCardState(autoPay) && organization.cardAutoPayAmountCents !== undefined ? { nextChargeCents: organization.cardAutoPayPendingAmountCents ?? organization.cardAutoPayAmountCents } : {}),
    // Between a failed card charge and the lockout day: the day access stops.
    ...(renewal.stage === "failed" && renewal.lockoutAt !== undefined ? { lockoutAt: iso(renewal.lockoutAt) } : {}),
    // Card auto-pay ended because the renewal stayed unpaid 3 days after the renewal date.
    ...(organization.cardAutoPayEndedReason === "payment_failed" ? { endedReason: "payment_failed" } : {}),
    // The provider's portal is where the card is changed or auto-pay stopped.
    canManage: config.accessToken !== undefined && allowed && Boolean(organization.polarCustomerId) && isLiveCardState(autoPay),
  };
}

/** The invoice the payment page shows: the one the gym should pay next. */
export async function checkoutInvoiceRow(ctx: ReadContext, organization: Doc<"organizations">): Promise<Doc<"domainRecords"> | undefined> {
  const rows = await organizationInvoices(ctx, organization._id);
  // The upgrade the owner just asked for comes first while the gym is in good
  // standing (a waiting renewal is replaced by it once RIVET confirms the
  // payment); a gym behind on its renewal pays that first.
  return (organization.status === "active" ? pendingPlanChange(rows) : undefined) ?? nextUnpaidInvoice(rows) ?? pendingPlanChange(rows);
}

export function canPayPlatformInvoices(actor: ActorContext): boolean {
  return canPay(actor);
}

async function checkoutView(ctx: ReadContext, actor: ActorContext): Promise<Data> {
  const organization = await ctx.db.get(actor.organization._id);
  if (!organization) domainError("NOT_FOUND", "Gym not found.", { correlationId: actor.correlationId });
  const { paymentDetails } = await commercialSettings(ctx);
  const row = await checkoutInvoiceRow(ctx, organization);
  const invoice = row ? record(row.data) : undefined;
  // A card renewal stops access three days after the renewal date (never the
  // manual 21 days); every other invoice keeps the manual rule.
  const renewal = invoice !== undefined && !isPlanChange(invoice) && text(invoice.cycleKey).startsWith("subscription:");
  const accessEndsAtMs = invoice && !isPlanChange(invoice) ? accessEndsAt({ organization, invoice, now: Date.now() }).at : undefined;
  return {
    gym: {
      id: publicOrganizationId(organization),
      name: organization.name,
      status: organization.status,
      plan: organization.subscriptionPlan,
      billingInterval: organization.billingInterval ?? "monthly",
      ...(organization.currentPeriodEndsAt !== undefined ? { currentPeriodEndsAt: iso(organization.currentPeriodEndsAt) } : {}),
      timezone: organization.timezone,
    },
    ...(row ? { invoice: invoiceView(row, organization.name) } : {}),
    paymentDetails,
    canPay: canPay(actor),
    canRequestCorrection: actor.role === "owner",
    // A gym that has never paid has nothing to lose; a paying gym is told
    // the day its access stops if this invoice stays unpaid. For a renewal
    // that counts from the end of the paid term, never from the earlier
    // manual pay-by date.
    // Only an unpaid renewal of an active or past-due gym can be followed by the
    // reactivation fee; a first or upgrade invoice never promises one.
    ...(accessEndsAtMs !== undefined && renewal && invoice && reactivationFeePossible(invoice) && (organization.status === "active" || organization.status === "past_due") ? { accessEndsAt: iso(accessEndsAtMs) } : {}),
    // What the page needs to explain the payment rules in plain words.
    paymentRules: {
      paymentTermDays: PAYMENT_TERM_DAYS,
      manualAdvanceDays: MANUAL_PAYMENT_ADVANCE_DAYS,
      // Kept under its first name for clients already released: the days
      // after the renewal date a card gym has to pay before access stops.
      cardGraceDays: CARD_PAYMENT_LOCKOUT_DAYS,
      ...(invoice && typeof invoice.dueAt === "string" ? { payBy: invoice.dueAt } : {}),
      ...(renewal && invoice && typeof invoice.periodStart === "string" ? { renewalDate: invoice.periodStart } : {}),
    },
    card: await cardPaymentView(ctx, organization, row, canPay(actor)),
  };
}

/** Methods a gym may claim from its payment page. Card is never claimed: only the provider's verified webhook settles it. */
const PAYMENT_METHODS = ["cliq", "bank_transfer"] as const;

async function submitPayment(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const actor = await requireBillingActor(ctx, request);
  if (!canPay(actor)) domainError("FORBIDDEN", "Only the gym owner can send payment details.", { correlationId: actor.correlationId });
  const invoiceId = text(input.invoiceId, 80);
  const row = (await organizationInvoices(ctx, actor.organization._id)).find((candidate) => candidate.publicId === invoiceId);
  if (!row) domainError("NOT_FOUND", "Invoice not found.", { correlationId: actor.correlationId });
  const invoice = record(row.data);
  if (!UNPAID_STATUSES.includes(text(invoice.status))) domainError("CONFLICT", "This invoice is already paid or closed.", { correlationId: actor.correlationId });
  const method = PAYMENT_METHODS.find((candidate) => candidate === input.method);
  const reference = text(input.reference, 80);
  const payerName = text(input.payerName, 120);
  const paidOn = text(input.paidOn, 10);
  const note = text(input.note, 500);
  const fieldErrors: Record<string, string[]> = {};
  if (!method) fieldErrors.method = ["Required"];
  if (reference.length < 3) fieldErrors.reference = ["Required"];
  if (payerName.length < 2) fieldErrors.payerName = ["Required"];
  const today = localDay(Date.now(), actor.organization.timezone || "Asia/Amman");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today) fieldErrors.paidOn = ["Invalid"];
  if (Object.keys(fieldErrors).length > 0) {
    domainError("VALIDATION_ERROR", "Check the payment details and try again.", { fieldErrors, correlationId: actor.correlationId });
  }
  const before = record(invoice.paymentClaim);
  if (before.status === "submitted") {
    if (before.method !== method || before.reference !== reference || before.payerName !== payerName || before.paidOn !== paidOn || text(before.note, 500) !== note) {
      domainError("CONFLICT", "Confirm or return the submitted payment before changing its details.", { correlationId: actor.correlationId });
    }
    return await checkoutView(ctx, actor);
  }
  if (isPlanChange(invoice)) {
    const option = (await planChangeOptions(ctx, actor.organization, Date.now())).find(option => option.plan === record(invoice.planChange).to);
    if (!option || (timestamp(invoice.quoteValidUntil) ?? Infinity) <= Date.now() || invoice.amountMinor !== option.amountMinor || (invoice.creditMinor ?? 0) !== option.creditMinor) domainError("CONFLICT", "This upgrade quote has changed. Refresh the upgrade quote and review the amount before sending payment details.", { correlationId: actor.correlationId });
  }
  const now = Date.now();
  const claim = {
    status: "submitted",
    submissionId: crypto.randomUUID(),
    method,
    reference,
    payerName,
    paidOn,
    ...(note ? { note } : {}),
    amountMinor: typeof invoice.amountMinor === "number" ? invoice.amountMinor : 0,
    submittedAt: iso(now),
    submittedBy: { id: publicUserId(actor.user), name: actor.user.fullName },
  };
  await ctx.db.patch(row._id, { data: { ...invoice, paymentClaim: claim, updatedAt: iso(now) }, updatedAt: now });
  await platformAudit(ctx, actor, {
    action: "invoice.payment_submitted",
    entityType: "platform_invoice",
    entityPublicId: row.publicId,
    entityLabel: row.publicId,
    summary: `${actor.organization.name} sent payment details`,
    before: Object.keys(before).length > 0 ? before : undefined,
    after: claim,
  });
  await notifyPlatformAdmins(ctx, {
    kind: "platform_payment_submitted",
    title: "Gym payment to confirm",
    body: `${actor.organization.name} · ${amountLabel(claim.amountMinor)}`,
    titleMessage: systemMessage("communicationCompletion.notifications.paymentToConfirm"),
    bodyMessage: systemMessage("communicationCompletion.notifications.facts2", { a: actor.organization.name, b: { amountMinor: claim.amountMinor, currency: "JOD" } }),
    href: `/platform/billing?invoice=${row.publicId}`,
    dedupeKey: `payment-claim:${row.publicId}:${claim.submittedAt}`,
  });
  // The owner is told "within one working day", and the gym is locked out until
  // RIVET looks, so this must reach an inbox and not only the console bell.
  await queueOperatorAlert(ctx, {
    kind: "platform_payment_submitted_internal",
    dedupeKey: `payment-claim-internal:${row.publicId}:${claim.submittedAt}`,
    subject: `Gym payment to confirm · ${actor.organization.name}`,
    headline: "A gym sent its payment details",
    paragraphs: [
      `${actor.organization.name} says it paid ${amountLabel(claim.amountMinor)} and is waiting for RIVET to confirm.`,
      "Check the payment in your bank or CliQ app, then confirm or return it in the console.",
    ],
    rows: [
      { label: "Gym", value: actor.organization.name, strong: true },
      { label: "Amount", value: amountLabel(claim.amountMinor), strong: true },
      { label: "Method", value: String(claim.method) },
      { label: "Reference", value: claim.reference, mono: true },
      { label: "Paid by", value: claim.payerName },
      { label: "Paid on", value: claim.paidOn },
      { label: "Invoice", value: row.publicId, mono: true },
    ],
    consolePath: `/platform/billing?invoice=${row.publicId}`,
    buttonLabel: "Open the payment",
    relatedEntityType: "platform_invoice",
    relatedEntityPublicId: row.publicId,
  });
  await openPaymentRequest(ctx, actor, row, claim);
  return await checkoutView(ctx, actor);
}

/** A narrow billing-only path into the existing operator support conversation. */
async function requestPaymentCorrection(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const actor = await requireBillingActor(ctx, request);
  if (actor.role !== "owner") domainError("FORBIDDEN", "Only the gym owner can request a payment correction.");
  const row = (await organizationInvoices(ctx, actor.organization._id)).find(row => row.publicId === text(input.invoiceId, 80));
  if (!row) domainError("NOT_FOUND", "Invoice not found.");
  const invoice = record(row.data);
  const claim = record(invoice.paymentClaim);
  if (!UNPAID_STATUSES.includes(text(invoice.status)) || claim.status !== "submitted") domainError("CONFLICT", "There is no submitted payment to correct.");
  const reason = text(input.reason, 500);
  if (!reason) domainError("VALIDATION_ERROR", "Explain what needs correcting.", { fieldErrors: { reason: ["Required"] } });
  // One immutable request per submitted claim. Retries cannot create new clocks or messages.
  if ((record(invoice.paymentCorrection).claimSubmissionId ?? record(invoice.paymentCorrection).claimSubmittedAt) === (claim.submissionId ?? claim.submittedAt)) return await checkoutView(ctx, actor);
  const now = Date.now();
  const correction = { claimSubmittedAt: claim.submittedAt, ...(typeof claim.submissionId === "string" ? { claimSubmissionId: claim.submissionId } : {}), requestedAt: iso(now), reason };
  await openPaymentRequest(ctx, actor, row, claim, true);
  const current = record((await ctx.db.get(row._id))?.data);
  const caseRow = await supportCaseRow(ctx, text(current.supportCaseId));
  if (!caseRow) domainError("CONFLICT", "The payment support request is unavailable.");
  const messageId = `SUP-MSG-${crypto.randomUUID()}`;
  await ctx.db.insert("domainRecords", { organizationId: actor.organization._id, entityType: "supportMessage", publicId: messageId, createdAt: now, updatedAt: now, data: { id: messageId, caseId: caseRow.publicId, authorType: "gym", authorId: publicUserId(actor.user), authorName: actor.user.fullName, body: reason, createdAt: iso(now) } });
  await ctx.db.patch(row._id, { data: { ...current, paymentCorrection: correction }, updatedAt: now });
  await platformAudit(ctx, actor, { action: "invoice.payment_correction_requested", entityType: "platform_invoice", entityPublicId: row.publicId, entityLabel: row.publicId, summary: "Owner requested return of submitted payment details", reason, after: { ...correction, supportCaseId: caseRow.publicId } });
  await notifyPlatformAdmins(ctx, { kind: "support_gym_reply", title: "New gym reply on support case", body: `${actor.organization.name}: ${reason}`, titleMessage: systemMessage("communicationCompletion.notifications.supportGymReply"), bodyMessage: systemMessage("communicationCompletion.notifications.facts2", { a: actor.organization.name, b: reason }), href: `/platform/support?case=${encodeURIComponent(caseRow.publicId)}`, dedupeKey: `payment-correction:${row.publicId}:${claim.submissionId ?? claim.submittedAt}` });
  return await checkoutView(ctx, actor);
}

async function rejectPayment(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const admin = await requirePlatformAdmin(ctx, request.correlationId);
  requireReason(input.reason, admin.correlationId);
  const reason = input.reason.trim().slice(0, 500);
  const invoiceId = text(input.invoiceId, 80);
  const row = await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", invoiceId)).unique();
  if (!row) domainError("NOT_FOUND", "Invoice not found.", { correlationId: admin.correlationId });
  const invoice = record(row.data);
  const claim = record(invoice.paymentClaim);
  if (claim.status !== "submitted") domainError("CONFLICT", "There are no payment details waiting on this invoice.", { correlationId: admin.correlationId });
  const now = Date.now();
  const updatedClaim = { ...claim, status: "rejected", rejectedAt: iso(now), rejectionReason: reason };
  const updated = { ...invoice, paymentClaim: updatedClaim, updatedAt: iso(now) };
  await ctx.db.patch(row._id, { data: updated, updatedAt: now });
  await platformAudit(ctx, admin, {
    action: "invoice.payment_rejected",
    entityType: "platform_invoice",
    entityPublicId: row.publicId,
    entityLabel: row.publicId,
    summary: "Sent payment details back to the gym",
    reason,
    before: claim,
    after: updatedClaim,
  });
  await updatePaymentRequest(ctx, updated, { state: "returned", returnedAt: iso(now), returnReason: reason }, "waiting");
  // The owner hears straight away, with our message, rather than finding it
  // the next time someone opens the payment page.
  const owner = await gymOwner(ctx, row.organizationId);
  if (owner) {
    await enqueueOperationalEmail(ctx, {
      organizationId: row.organizationId,
      kind: "platform_payment_returned",
      templateVersion: "platform-payment-returned-v1",
      facts: paymentReturnedFacts(row.publicId, invoice, reason, await resendByFor(ctx, row.organizationId, updated, now)),
      recipientReference: publicUserId(owner),
      recipientEmail: owner.email,
      relatedEntityType: "platform_invoice",
      relatedEntityPublicId: row.publicId,
      // One email for each set of details sent back; details sent again and
      // returned again get their own.
      dedupeKey: `platform-payment-returned:${row.publicId}:${text(claim.submittedAt) || iso(now)}`,
    });
  }
  return { id: row.publicId, ...updated };
}

/**
 * Clears the "needs review" flag a card payment that did not match left on an
 * invoice. The flag holds suspension off; once a person has checked the
 * charge (settled it by hand, or refunded it) they clear it with a reason and
 * the normal clock applies again (launch review SUB-03).
 */
async function clearCardReview(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const admin = await requirePlatformAdmin(ctx, request.correlationId);
  requireReason(input.reason, admin.correlationId);
  const reason = input.reason.trim().slice(0, 500);
  const invoiceId = text(input.invoiceId, 80);
  const row = await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", invoiceId)).unique();
  if (!row) domainError("NOT_FOUND", "Invoice not found.", { correlationId: admin.correlationId });
  const invoice = record(row.data);
  if (!invoice.cardReview) domainError("CONFLICT", "No card payment is waiting for review on this invoice.", { correlationId: admin.correlationId });
  const { cardReview, ...rest } = invoice;
  const updated = { ...rest, updatedAt: iso(Date.now()) };
  await ctx.db.patch(row._id, { data: updated, updatedAt: Date.now() });
  await platformAudit(ctx, admin, { action: "invoice.card_review_cleared", entityType: "platform_invoice", entityPublicId: row.publicId, entityLabel: row.publicId, summary: "Cleared the card payment review flag", reason, before: { cardReview }, after: { cardReview: null } });
  return { id: row.publicId, ...updated };
}

async function gymOwner(ctx: MutationCtx, organizationId: Id<"organizations">): Promise<Doc<"users"> | null> {
  const memberships = await ctx.db.query("organizationMemberships").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect();
  const owner = memberships.find((membership) => membership.active && membership.role === "owner");
  const user = owner ? await ctx.db.get(owner.userId) : null;
  return user && user.status !== "deactivated" ? user : null;
}

/** The invoice rows the email repeats, under our message. */
/**
 * The day by which a gym whose details were sent back must send them again:
 * only for the renewal the hourly job can suspend it for (launch review SUB-02).
 */
async function resendByFor(ctx: MutationCtx, organizationId: Id<"organizations">, invoice: Data, now: number): Promise<string | undefined> {
  const organization = await ctx.db.get(organizationId);
  if (!organization || !["trial", "active", "past_due"].includes(organization.status)) return undefined;
  const boundary = renewalBoundaryOf(organization);
  if (boundary === undefined || invoice.cycleKey !== renewalCycleKey(organization, intervalOf(organization.billingInterval), boundary)) return undefined;
  const at = accessEndsAt({ organization, invoice, now }).at;
  return at === undefined ? undefined : iso(at);
}

function paymentReturnedFacts(invoiceId: string, invoice: Data, message: string, resendBy?: string): OperationalEmailFacts {
  const when = (value: unknown) => timestamp(value) !== undefined ? value as string : undefined;
  return {
    type: "invoice",
    invoiceNumber: invoiceId,
    amountMinor: typeof invoice.amountMinor === "number" && Number.isSafeInteger(invoice.amountMinor) ? invoice.amountMinor : 0,
    currency: text(invoice.currency) || "JOD",
    periodStart: when(invoice.periodStart),
    periodEnd: when(invoice.periodEnd),
    dueAt: when(invoice.dueAt),
    ...(resendBy ? { resendBy } : {}),
    message,
  };
}

// ---------------------------------------------------------------- Plan upgrades

export interface PlanChangeOption {
  plan: PlanName;
  /** The plan's list price for one month. */
  monthlyPriceMinor: number;
  /** One term of the new plan at list price. */
  subtotalMinor: number;
  /** What the unused days of the paid term are worth, taken off. */
  creditMinor: number;
  creditDays: number;
  /** Any onboarding fee not billed yet. */
  onboardingFeeMinor: number;
  /** What the gym pays to upgrade. */
  amountMinor: number;
}

function planRank(plan: PlanName | undefined): number {
  return plan ? PLAN_NAMES.indexOf(plan) : -1;
}

/** The paid term an upgrade interrupts, valued at what the gym paid for it. */
function outgoingTerm(organization: Doc<"organizations">, rows: Doc<"domainRecords">[], monthlyPriceMinor: number, interval: BillingInterval, now: number): OutgoingTerm | undefined {
  const periodEndsAt = organization.currentPeriodEndsAt;
  if (organization.status !== "active" || periodEndsAt === undefined) return undefined;
  const invoices = rows.map((row) => record(row.data));
  const newestEndingAt = (end: number) => invoices
    .filter((invoice) => invoice.status !== "void" && (!isPlanChange(invoice) || invoice.status === "paid") && timestamp(invoice.periodEnd) === end)
    .sort((left, right) => text(right.createdAt).localeCompare(text(left.createdAt)))[0];
  const funded = newestEndingAt(periodEndsAt);
  const amountMinor = funded ? fundedSubscriptionValue(funded) : undefined;
  if (amountMinor === undefined) return undefined;
  const periodStartsAt = timestamp(funded?.periodStart);
  // The renewal was paid early: the term in use today is the paid invoice that
  // ends where this one starts, and its unused days are credited too (SUB-07).
  const used = periodStartsAt !== undefined && periodStartsAt > now ? newestEndingAt(periodStartsAt) : undefined;
  const usedStart = timestamp(used?.periodStart);
  const usedAmount = used && used.status === "paid" ? fundedSubscriptionValue(used) : undefined;
  const previous = usedStart !== undefined && usedAmount !== undefined && usedStart < (periodStartsAt ?? 0) ? { periodStartsAt: usedStart, periodEndsAt: periodStartsAt ?? 0, amountMinor: usedAmount } : undefined;
  return { periodEndsAt, periodStartsAt, monthlyPriceMinor, amountMinor, interval, ...(previous ? { previous } : {}) };
}

/** Read-only preflight, including legacy open quotes issued before credit snapshots. */
export async function prepareUpgradeActivation(ctx: ReadContext, organization: Doc<"organizations">, invoice: Data, now: number) {
  const change = record(invoice.planChange);
  if (change.from !== organization.subscriptionPlan) domainError("CONFLICT", "The subscription changed after this quote. Return the payment and review the upgrade first.");
  const interval: BillingInterval = invoice.billingInterval === "annual" ? "annual" : "monthly";
  const basis = record(invoice.creditBasis);
  const rows = await organizationInvoices(ctx, organization._id);
  const outgoing = typeof basis.periodEndsAt === "number"
    ? basis as unknown as OutgoingTerm
    : outgoingTerm(organization, rows, 0, organization.billingInterval === "annual" ? "annual" : "monthly", now);
  if (typeof basis.periodEndsAt === "number" && basis.periodEndsAt !== organization.currentPeriodEndsAt) domainError("CONFLICT", "The paid term changed after this quote. Return the payment and review the upgrade first.");
  if (typeof basis.periodEndsAt === "number") {
    // A quote with the early-paid term in use stays comparable once that term has ended.
    const basisNow = basis.previous && typeof basis.periodStartsAt === "number" ? Math.min(now, basis.periodStartsAt - 1) : now;
    const currentFunding = outgoingTerm({ ...organization, status: "active" }, rows, 0, organization.billingInterval === "annual" ? "annual" : "monthly", basisNow);
    if (currentFunding?.amountMinor !== basis.amountMinor || currentFunding?.periodStartsAt !== basis.periodStartsAt || !samePaidTerm(currentFunding?.previous, basis.previous as OutgoingTerm["previous"])) domainError("CONFLICT", "The paid funding changed after this quote. Return the payment and review the upgrade first.");
  }
  try {
    return { quotedPeriodStart: text(invoice.periodStart), quotedPeriodEnd: text(invoice.periodEnd), ...upgradeActivation({ now, interval, amountMinor: Number(invoice.amountMinor), subtotalMinor: Number(invoice.subtotalMinor ?? Number(invoice.amountMinor) + Number(invoice.creditMinor ?? 0)), onboardingFeeMinor: Number(invoice.onboardingFeeMinor ?? 0), creditMinor: Number(invoice.creditMinor ?? 0), outgoing }) };
  } catch {
    domainError("CONFIGURATION_ERROR", "This upgrade invoice has invalid funding. Review it before confirming payment.");
  }
}

/** What each bigger plan costs this gym today, using the same term change as RIVET's own plan changes. */
async function planChangeOptions(ctx: ReadContext, organization: Doc<"organizations">, now: number): Promise<PlanChangeOption[]> {
  const current = planName(organization.subscriptionPlan);
  const interval: BillingInterval = organization.billingInterval === "annual" ? "annual" : "monthly";
  const rows = await organizationInvoices(ctx, organization._id);
  const outgoing = outgoingTerm(organization, rows, current ? await gymPlanPriceMinor(ctx, organization, current) : 0, interval, now);
  // Carry setup from invoices this upgrade supersedes, including its own
  // pending quote. A paid or retained manual invoice must not bill it twice.
  const invoices = rows.map(row => record(row.data));
  const hasRetainedSetup = invoices.some(invoice => invoice.status !== "void" && Number(invoice.onboardingFeeMinor ?? 0) > 0 && !replaceableSubscriptionInvoice(invoice));
  const carriedSetup = Math.max(0, ...invoices.filter(replaceableSubscriptionInvoice).map(invoice => Number(invoice.onboardingFeeMinor ?? 0)));
  const onboardingFeeMinor = hasRetainedSetup ? 0 : carriedSetup || await pendingOnboardingFee(ctx, organization);
  const options: PlanChangeOption[] = [];
  for (const plan of SELF_SERVE_PLANS) {
    if (planRank(plan) <= planRank(current)) continue;
    const monthlyPriceMinor = await planPriceMinor(ctx, plan);
    if (monthlyPriceMinor <= 0) continue;
    const change = termChange({ now, interval, monthlyPriceMinor, ...(outgoing ? { outgoing } : {}) });
    options.push({ plan, monthlyPriceMinor, subtotalMinor: change.subtotalMinor, creditMinor: change.creditMinor, creditDays: change.creditDays, onboardingFeeMinor, amountMinor: change.amountMinor + onboardingFeeMinor });
  }
  return options;
}

/** Why a gym cannot upgrade right now, if it cannot. */
function planChangeBlock(actor: ActorContext): "owner_only" | "not_active" | undefined {
  if (!canPay(actor)) return "owner_only";
  if (actor.organization.status !== "active") return "not_active";
  return undefined;
}

async function plansView(ctx: ReadContext, actor: ActorContext): Promise<Data> {
  const organization = await ctx.db.get(actor.organization._id);
  if (!organization) domainError("NOT_FOUND", "Gym not found.", { correlationId: actor.correlationId });
  const pending = pendingPlanChange(await organizationInvoices(ctx, organization._id));
  const block = planChangeBlock({ ...actor, organization });
  const current = planName(organization.subscriptionPlan);
  return {
    plan: organization.subscriptionPlan,
    // What this gym pays a month now: its own quote on Enterprise.
    ...(current ? { monthlyPriceMinor: await gymPlanPriceMinor(ctx, organization, current) } : {}),
    billingInterval: organization.billingInterval ?? "monthly",
    status: organization.status,
    ...(organization.currentPeriodEndsAt !== undefined ? { currentPeriodEndsAt: iso(organization.currentPeriodEndsAt) } : {}),
    options: block ? [] : await planChangeOptions(ctx, organization, Date.now()),
    ...(block ? { blockedReason: block } : {}),
    ...(pending ? { pending: invoiceView(pending, organization.name) } : {}),
    // Only the owner asks to cancel, so only the owner is told about it.
    ...(actor.role === "owner" ? { canRequestCancel: organization.status !== "cancelled", ...(await cancelRequestFields(ctx, organization._id)) } : {}),
  };
}

async function requestPlanChange(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const actor = await requireBillingActor(ctx, request);
  const block = planChangeBlock(actor);
  if (block === "owner_only") domainError("FORBIDDEN", "Only the gym owner can change the plan.", { correlationId: actor.correlationId });
  if (block === "not_active") domainError("CONFLICT", "Pay your open RIVET invoice before you change the plan.", { correlationId: actor.correlationId });
  const organization = actor.organization;
  const target = planName(input.plan);
  const now = Date.now();
  const option = (await planChangeOptions(ctx, organization, now)).find((candidate) => candidate.plan === target);
  if (!target || !option) domainError("VALIDATION_ERROR", "Choose a bigger plan. To move to a smaller plan, message RIVET.", { fieldErrors: { plan: ["Invalid"] }, correlationId: actor.correlationId });
  const rows = await organizationInvoices(ctx, organization._id);
  const pending = pendingPlanChange(rows);
  if (pending) {
    const pendingInvoice = record(pending.data);
    if (record(pendingInvoice.paymentClaim).status === "submitted") {
      domainError("CONFLICT", "RIVET is checking your payment for the last plan change. Wait until it is confirmed.", { correlationId: actor.correlationId });
    }
    if (record(pendingInvoice.planChange).to === target && pendingInvoice.amountMinor === option.amountMinor && (pendingInvoice.creditMinor ?? 0) === option.creditMinor && (timestamp(pendingInvoice.quoteValidUntil) ?? Infinity) > now) return await checkoutView(ctx, actor);
    await ctx.db.patch(pending._id, { data: { ...pendingInvoice, status: "void", voidedAt: iso(now), updatedAt: iso(now) }, updatedAt: now });
    await updatePaymentRequest(ctx, pendingInvoice, { state: "cancelled" }, "resolved");
    await platformAudit(ctx, actor, { action: "invoice.void", entityType: "platform_invoice", entityPublicId: pending.publicId, entityLabel: pending.publicId, summary: "Replaced an unsubmitted upgrade quote", before: { status: pendingInvoice.status, amountMinor: pendingInvoice.amountMinor }, after: { status: "void" } });
  }
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "marketplaceGym")).first();
  const interval: BillingInterval = organization.billingInterval === "annual" ? "annual" : "monthly";
  const from = planName(organization.subscriptionPlan);
  const creditBasis = outgoingTerm(organization, rows, from ? await gymPlanPriceMinor(ctx, organization, from) : 0, interval, now);
  const invoiceId = `INV-${crypto.randomUUID()}`;
  const invoice: Data = {
    id: invoiceId,
    gymId: listing?.publicId,
    gym: organization.name,
    amountMinor: option.amountMinor,
    amount: amountLabel(option.amountMinor),
    subtotalMinor: option.subtotalMinor + option.onboardingFeeMinor,
    ...(option.onboardingFeeMinor > 0 ? { onboardingFeeMinor: option.onboardingFeeMinor } : {}),
    ...(option.creditMinor > 0 ? { creditMinor: option.creditMinor, creditDays: option.creditDays } : {}),
    planChange: { from, to: target },
    ...(creditBasis ? { creditBasis } : {}),
    quoteValidUntil: iso(creditBasis && option.creditDays > 0 ? Math.min(now + PAYMENT_TERM_DAYS * DAY_MS, quoteCreditStableUntil(creditBasis, option.creditDays, now)) : now + PAYMENT_TERM_DAYS * DAY_MS),
    addOns: EMPTY_ADD_ONS,
    lines: subscriptionInvoiceLines(option.monthlyPriceMinor, EMPTY_ADD_ONS, interval),
    currency: "JOD",
    date: iso(now),
    issuedAt: iso(now),
    dueAt: iso(now + PAYMENT_TERM_DAYS * DAY_MS),
    // Provisional dates; confirmation values only still-unused credit.
    periodStart: iso(now),
    periodEnd: iso(termEnd(now, interval)),
    cycleKey: `upgrade:${publicOrganizationId(organization)}:${now}`,
    billingInterval: interval,
    status: "open",
    createdAt: iso(now),
    updatedAt: iso(now),
  };
  await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: invoiceId, createdAt: now, updatedAt: now, data: invoice });
  await platformAudit(ctx, actor, {
    action: "plan_change.requested",
    entityType: "platform_invoice",
    entityPublicId: invoiceId,
    entityLabel: invoiceId,
    summary: `${organization.name} asked to upgrade from ${from ?? "its plan"} to ${target}`,
    after: { from, to: target, amountMinor: option.amountMinor, creditMinor: option.creditMinor, creditDays: option.creditDays },
  });
  return await checkoutView(ctx, actor);
}

async function cancelPlanChange(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const actor = await requireBillingActor(ctx, request);
  if (!canPay(actor)) domainError("FORBIDDEN", "Only the gym owner can change the plan.", { correlationId: actor.correlationId });
  const row = (await organizationInvoices(ctx, actor.organization._id)).find((candidate) => candidate.publicId === text(input.invoiceId, 80));
  const invoice = record(row?.data);
  if (!row || !isPlanChange(invoice)) domainError("NOT_FOUND", "Plan change not found.", { correlationId: actor.correlationId });
  if (!UNPAID_STATUSES.includes(text(invoice.status))) domainError("CONFLICT", "This plan change is already paid or closed.", { correlationId: actor.correlationId });
  if (record(invoice.paymentClaim).status === "submitted") domainError("CONFLICT", "RIVET is checking your payment for this plan change.", { correlationId: actor.correlationId });
  const now = Date.now();
  await ctx.db.patch(row._id, { data: { ...invoice, status: "void", voidedAt: iso(now), updatedAt: iso(now) }, updatedAt: now });
  await updatePaymentRequest(ctx, invoice, { state: "cancelled" }, "resolved");
  await platformAudit(ctx, actor, {
    action: "plan_change.cancelled",
    entityType: "platform_invoice",
    entityPublicId: row.publicId,
    entityLabel: row.publicId,
    summary: `${actor.organization.name} cancelled its plan change`,
    before: { status: invoice.status },
    after: { status: "void" },
  });
  return await plansView(ctx, actor);
}

// ---------------------------------------------------------------- A gym asking to cancel its RIVET subscription

const CANCEL_REQUEST = "subscriptionCancelRequest";

/** An owner's open request to cancel, as the owner and RIVET staff see it. */
export interface SubscriptionCancelRequest {
  id: string;
  requestedAt: string;
  requestedByName: string;
  reason: string;
}

async function openCancelRequestRow(ctx: ReadContext, organizationId: Id<"organizations">): Promise<Doc<"domainRecords"> | undefined> {
  const rows = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", CANCEL_REQUEST)).collect();
  return rows.find((row) => record(row.data).status === "open");
}

/** The gym's open request to cancel, if it has one. */
export async function openCancelRequest(ctx: ReadContext, organizationId: Id<"organizations">): Promise<SubscriptionCancelRequest | undefined> {
  const row = await openCancelRequestRow(ctx, organizationId);
  if (!row) return undefined;
  const value = record(row.data);
  return { id: row.publicId, requestedAt: text(value.requestedAt), requestedByName: text(value.requestedByName), reason: text(value.reason, 2_000) };
}

async function cancelRequestFields(ctx: ReadContext, organizationId: Id<"organizations">): Promise<{ cancelRequest?: SubscriptionCancelRequest }> {
  const request = await openCancelRequest(ctx, organizationId);
  return request ? { cancelRequest: request } : {};
}

/** RIVET cancelled the gym: an open request has been answered. */
export async function closeCancelRequest(ctx: MutationCtx, organizationId: Id<"organizations">, now: number): Promise<void> {
  const row = await openCancelRequestRow(ctx, organizationId);
  if (row) await ctx.db.patch(row._id, { data: { ...record(row.data), status: "closed", closedAt: iso(now), updatedAt: iso(now) }, updatedAt: now });
}

/** The console row for this gym: where the audit event points and where RIVET staff are sent. */
async function gymListingId(ctx: ReadContext, organization: Doc<"organizations">): Promise<string> {
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "marketplaceGym")).first();
  return listing?.publicId ?? publicOrganizationId(organization);
}

async function tellRivetStaff(ctx: MutationCtx, organization: Doc<"organizations">, input: { kind: string; title: string; titleKey: "communicationCompletion.notifications.cancelRequested" | "communicationCompletion.notifications.cancelRequestWithdrawn"; requestId: string; gymId: string }): Promise<void> {
  await notifyPlatformAdmins(ctx, {
    kind: input.kind,
    title: input.title,
    body: organization.name,
    titleMessage: systemMessage(input.titleKey),
    href: `/platform/billing?gym=${encodeURIComponent(input.gymId)}`,
    dedupeKey: `${input.kind}:${input.requestId}`,
  });
}

function requireOwner(actor: ActorContext): void {
  // The owner signed the agreement, so only the owner may ask to end it.
  if (actor.role !== "owner") domainError("FORBIDDEN", "Only the gym owner can ask to cancel the RIVET subscription.", { correlationId: actor.correlationId });
}

/**
 * The owner asks RIVET to cancel. Nothing about the subscription changes
 * here: RIVET staff see the request in the console and cancel there, under
 * the agreement's notice terms, after talking to the gym.
 */
async function requestSubscriptionCancel(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const actor = await requireBillingActor(ctx, request);
  requireOwner(actor);
  const organization = actor.organization;
  if (organization.status === "cancelled") domainError("CONFLICT", "This subscription is already cancelled.", { correlationId: actor.correlationId });
  requireReason(input.reason, actor.correlationId);
  const reason = input.reason.trim();
  if (reason.length > 1_000) domainError("VALIDATION_ERROR", "Keep the reason under 1,000 characters.", { fieldErrors: { reason: ["Too long"] }, correlationId: actor.correlationId });
  if (await openCancelRequestRow(ctx, organization._id)) return await plansView(ctx, actor);
  const now = Date.now();
  const id = `CAN-${crypto.randomUUID()}`;
  await ctx.db.insert("domainRecords", {
    organizationId: organization._id,
    entityType: CANCEL_REQUEST,
    publicId: id,
    createdAt: now,
    updatedAt: now,
    data: { id, status: "open", reason, requestedAt: iso(now), requestedById: publicUserId(actor.user), requestedByName: actor.user.fullName, createdAt: iso(now), updatedAt: iso(now) },
  });
  const gymId = await gymListingId(ctx, organization);
  await platformAudit(ctx, actor, {
    action: "subscription.cancel_requested",
    entityType: "platform_gym",
    entityPublicId: gymId,
    entityLabel: organization.name,
    summary: `${organization.name} asked to cancel its RIVET subscription`,
    reason,
    after: { requestId: id, subscriptionStatus: organization.status, plan: organization.subscriptionPlan, ...(organization.currentPeriodEndsAt !== undefined ? { currentPeriodEndsAt: iso(organization.currentPeriodEndsAt) } : {}) },
  });
  await tellRivetStaff(ctx, organization, { kind: "subscription_cancel_requested", title: "A gym asked to cancel", titleKey: "communicationCompletion.notifications.cancelRequested", requestId: id, gymId });
  return await plansView(ctx, actor);
}

/** The owner changed their mind while the request was still open. */
async function withdrawSubscriptionCancel(ctx: MutationCtx, request: RequestArgs): Promise<Data> {
  const actor = await requireBillingActor(ctx, request);
  requireOwner(actor);
  const organization = actor.organization;
  const row = await openCancelRequestRow(ctx, organization._id);
  if (!row) domainError("CONFLICT", "There is no open request to withdraw.", { correlationId: actor.correlationId });
  const now = Date.now();
  const value = record(row.data);
  await ctx.db.patch(row._id, { data: { ...value, status: "withdrawn", withdrawnAt: iso(now), withdrawnById: publicUserId(actor.user), updatedAt: iso(now) }, updatedAt: now });
  const gymId = await gymListingId(ctx, organization);
  await platformAudit(ctx, actor, {
    action: "subscription.cancel_request_withdrawn",
    entityType: "platform_gym",
    entityPublicId: gymId,
    entityLabel: organization.name,
    summary: `${organization.name} withdrew its request to cancel`,
    before: { requestId: row.publicId, status: "open", requestedAt: value.requestedAt },
    after: { requestId: row.publicId, status: "withdrawn" },
  });
  await tellRivetStaff(ctx, organization, { kind: "subscription_cancel_request_withdrawn", title: "A gym withdrew its request to cancel", titleKey: "communicationCompletion.notifications.cancelRequestWithdrawn", requestId: row.publicId, gymId });
  return await plansView(ctx, actor);
}

// ---------------------------------------------------------------- Support requests that follow a payment

/** Where a payment the gym sent has got to, as its support request shows it. */
export type PaymentRequestState = "sent" | "returned" | "confirmed" | "cancelled";

async function supportCaseRow(ctx: ReadContext, caseId: string): Promise<Doc<"domainRecords"> | null> {
  if (!caseId) return null;
  return await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "supportCase").eq("publicId", caseId)).unique();
}

/**
 * A gym that can open its workspace follows a payment it sent in Support:
 * one request per invoice, opened when the details are first sent and moved
 * along as RIVET returns or confirms them. A gym still waiting for its first
 * payment uses the narrow checkout correction request to reach the same queue.
 */
async function openPaymentRequest(ctx: MutationCtx, actor: ActorContext, row: Doc<"domainRecords">, claim: Data, correction = false): Promise<void> {
  if (!correction && actor.organization.status !== "active" && actor.organization.status !== "past_due") return;
  // Read the invoice again: the caller has just written the payment details to it.
  const invoice = record((await ctx.db.get(row._id))?.data);
  const nowIso = text(claim.submittedAt) || iso(Date.now());
  const sent = { state: "sent" as const, method: claim.method, reference: claim.reference, amountMinor: claim.amountMinor, sentAt: nowIso, returnedAt: undefined, returnReason: undefined };
  const existing = await supportCaseRow(ctx, text(invoice.supportCaseId));
  if (existing) {
    const current = record(existing.data);
    await ctx.db.patch(existing._id, { data: { ...current, status: "open", billing: { ...record(current.billing), ...sent }, resolvedAt: undefined, resolutionSummary: undefined, updatedAt: nowIso }, updatedAt: Date.now() });
    return;
  }
  const planChange = record(invoice.planChange);
  const to = planName(planChange.to);
  const caseId = `SUP-${crypto.randomUUID()}`;
  const subject = to ? `Upgrade to ${to}` : `Payment for invoice ${paymentNoteReference(row.publicId)}`;
  const amount = amountLabel(typeof claim.amountMinor === "number" ? claim.amountMinor : 0);
  const now = Date.now();
  await ctx.db.insert("domainRecords", {
    organizationId: actor.organization._id,
    entityType: "supportCase",
    publicId: caseId,
    createdAt: now,
    updatedAt: now,
    data: {
      id: caseId,
      organizationId: publicOrganizationId(actor.organization),
      gymId: publicOrganizationId(actor.organization),
      gym: actor.organization.name,
      creatorId: publicUserId(actor.user),
      creatorName: actor.user.fullName,
      creatorEmail: actor.user.email,
      subject,
      body: `Payment sent: ${amount} by ${claim.method === "cliq" ? "CliQ" : "bank transfer"}, reference ${text(claim.reference)}. Waiting for RIVET to confirm it.`,
      priority: "normal",
      requestType: "billing",
      billing: {
        invoiceId: row.publicId,
        kind: to ? "upgrade" : "payment",
        ...(to ? { planFrom: planName(planChange.from), planTo: to } : {}),
        currency: text(invoice.currency) || "JOD",
        ...sent,
      },
      status: "open",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  });
  await ctx.db.patch(row._id, { data: { ...invoice, supportCaseId: caseId }, updatedAt: now });
}

async function updatePaymentRequest(ctx: MutationCtx, invoice: Data, billing: Data, status: "open" | "waiting" | "resolved", resolution?: string): Promise<void> {
  const row = await supportCaseRow(ctx, text(invoice.supportCaseId));
  if (!row) return;
  const current = record(row.data);
  const nowIso = iso(Date.now());
  await ctx.db.patch(row._id, {
    data: {
      ...current,
      status,
      billing: { ...record(current.billing), ...billing },
      ...(status === "resolved" ? { resolvedAt: nowIso, ...(resolution ? { resolutionSummary: resolution } : {}) } : {}),
      updatedAt: nowIso,
    },
    updatedAt: Date.now(),
  });
}

/** RIVET confirmed the payment: the request is done, and says what changed. */
export async function settlePaymentRequest(ctx: MutationCtx, invoice: Data, confirmedAt: string): Promise<void> {
  const to = planName(record(invoice.planChange).to);
  await updatePaymentRequest(ctx, invoice, { state: "confirmed", confirmedAt }, "resolved", to ? `Payment confirmed. Your plan is now ${to}.` : "Payment confirmed.");
}

// ---------------------------------------------------------------- The workspace notice

export type BillingNotice = {
  state: "last_day" | "overdue" | "payment_sent";
  periodEndsAt: string;
  /** The invoice to pay. There is no notice without one. */
  invoiceId: string;
  amountMinor?: number;
  currency?: string;
  /** The first day access may stop if the invoice stays unpaid. It can already have passed. */
  accessEndsAt?: string;
  /** RIVET sent the last payment details back. */
  paymentReturned?: boolean;
  /** The card charge for this renewal failed; access stops on `accessEndsAt` (3 days after the renewal date) unless it is paid. */
  cardFailed?: boolean;
};

/**
 * What the workspace warns about: the last day of a paid term with the next
 * invoice unpaid, a term that has run out with that invoice still unpaid, or
 * payment details RIVET is still checking. Earlier reminders go by email.
 *
 * A gym is only asked to pay an invoice that exists. When no renewal invoice
 * has been raised (the reconciliation job is off, or an operator voided the
 * cycle) the gym owes nothing yet, so there is nothing to warn about: the
 * old "payment is late, access stops on <a date already past>" notice led to
 * a payment page with nothing to pay.
 */
export async function billingNotice(ctx: ReadContext, organization: Doc<"organizations">, now: number): Promise<BillingNotice | undefined> {
  if (organization.status !== "active" && organization.status !== "past_due") return undefined;
  const end = organization.currentPeriodEndsAt;
  if (end === undefined) return undefined;
  // An unpaid invoice for a term that ended before the date the gym has paid
  // through is stale (a plan-change invoice left open after the renewal was
  // paid): it must not warn a paid-up gym (launch review SUB-04).
  const rows = (await organizationInvoices(ctx, organization._id)).filter((row) => (timestamp(record(row.data).periodEnd) ?? end) >= end);
  // Card auto-pay will pay this renewal on the renewal date: nothing to warn
  // about. Once the card charge has failed, the warning names the day access
  // stops (3 days after the renewal date), not the manual-payment date.
  const card = cardRenewalFor(organization, now);
  if (card.stage === "hold") return undefined;
  const timeZone = organization.timezone || "Asia/Amman";
  const lastDay = now < end && localDay(now, timeZone) === localDay(end - 1, timeZone);
  if (!lastDay && now < end && card.stage !== "failed") return undefined;
  // The warning names the reactivation fee, so only a renewal that can get one is warned about.
  // Filtered before picking: an older unpaid plan-change invoice must not hide the renewal.
  const unpaid = nextUnpaidInvoice(rows.filter((row) => reactivationFeePossible(record(row.data))));
  if (!unpaid) return undefined;
  const invoice = record(unpaid.data);
  const claim = record(invoice.paymentClaim);
  // One rule for the day access stops (`subscriptionTerm.accessEndsAt`): the card lockout
  // for a card renewal, else never earlier than the end of the paid term plus the suspension window.
  const accessEnds = accessEndsAt({ organization, invoice, now, fallbackBoundary: end }).at ?? end;
  if (card.stage === "failed" || card.stage === "lockout") {
    return {
      state: claim.status === "submitted" ? "payment_sent" : "overdue",
      periodEndsAt: iso(end),
      invoiceId: unpaid.publicId,
      amountMinor: typeof invoice.amountMinor === "number" ? invoice.amountMinor : undefined,
      currency: text(invoice.currency) || "JOD",
      // Never earlier than the protected days after payment details were sent back.
      accessEndsAt: iso(Math.max(card.lockoutAt ?? accessEnds, returnedClaimDeadline(invoice) ?? 0)),
      cardFailed: true,
      ...(claim.status === "rejected" ? { paymentReturned: true } : {}),
    };
  }
  return {
    state: claim.status === "submitted" ? "payment_sent" : lastDay ? "last_day" : "overdue",
    periodEndsAt: iso(end),
    invoiceId: unpaid.publicId,
    amountMinor: typeof invoice.amountMinor === "number" ? invoice.amountMinor : undefined,
    currency: text(invoice.currency) || "JOD",
    accessEndsAt: iso(accessEnds),
    ...(claim.status === "rejected" ? { paymentReturned: true } : {}),
  };
}

// ---------------------------------------------------------------- Platform console

function promoView(row: PromoRow, uses: number, today: string): Data {
  return {
    id: row.publicId,
    code: row.code,
    note: row.note,
    target: row.target,
    ...(row.percentOff !== undefined ? { percentOff: row.percentOff } : { amountOffMinor: row.amountOffMinor ?? 0 }),
    plans: row.plans,
    ...(row.maxRedemptions !== undefined ? { maxRedemptions: row.maxRedemptions } : {}),
    ...(row.expiresOn ? { expiresOn: row.expiresOn } : {}),
    active: row.active,
    uses,
    state: promoState(row, uses, today),
    createdAt: iso(row.createdAt),
  };
}

async function commerceView(ctx: ReadContext): Promise<Data> {
  const settings = await commercialSettings(ctx);
  const invoices = await allPlatformInvoices(ctx);
  const holders = websitePlaceHolders(invoices);
  const uses = promoUses(invoices);
  const today = localDay(Date.now());
  const codes = (await ctx.db.query("platformPromoCodes").collect()).sort((left, right) => right.createdAt - left.createdAt);
  return {
    websiteOffer: {
      ...settings.websiteOffer,
      claimed: Math.min(holders.length, settings.websiteOffer.places),
      holders: holders.map((holder, index) => ({ place: index + 1, gym: holder.gym, invoiceId: holder.invoiceId, status: holder.status, issuedAt: holder.issuedAt })),
    },
    paymentDetails: settings.paymentDetails,
    promoCodes: codes.map((row) => promoView(row, uses.get(row.code) ?? 0, today)),
  };
}

function boundedPlaces(value: unknown, correlationId: string): number {
  const places = wholeAtLeast(value, 0);
  if (places === undefined || places > DEFAULT_WEBSITE_PLACES) domainError("VALIDATION_ERROR", "Places must be a whole number from 0 to 3.", { fieldErrors: { places: ["Invalid"] }, correlationId });
  return places;
}

async function updateWebsiteOffer(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const admin = await requirePlatformAdmin(ctx, request.correlationId);
  requireReason(input.reason, admin.correlationId);
  const current = await commercialSettings(ctx);
  const priceMinor = wholeAtLeast(input.priceMinor, 0);
  if (priceMinor === undefined || priceMinor > 10_000_000) domainError("VALIDATION_ERROR", "Enter a website price in dinars.", { fieldErrors: { priceMinor: ["Invalid"] }, correlationId: admin.correlationId });
  const websiteOffer = { enabled: input.enabled !== false, places: boundedPlaces(input.places, admin.correlationId), priceMinor };
  await saveCommercialSettings(ctx, { ...current, websiteOffer }, admin.user._id);
  await platformAudit(ctx, admin, {
    action: "commerce.website_offer_update",
    entityType: "platform_setting",
    entityPublicId: SETTINGS_KEY,
    entityLabel: "Website offer",
    summary: "Changed the website offer",
    reason: input.reason.trim(),
    before: current.websiteOffer,
    after: websiteOffer,
  });
  return await commerceView(ctx);
}

async function updatePaymentDetails(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const admin = await requirePlatformAdmin(ctx, request.correlationId);
  requireReason(input.reason, admin.correlationId);
  const current = await commercialSettings(ctx);
  const paymentDetails: PaymentDetails = {
    cliqAlias: text(input.cliqAlias, 80),
    cliqName: text(input.cliqName, 120),
    bankName: text(input.bankName, 120),
    accountName: text(input.accountName, 120),
    iban: text(input.iban, 40).toUpperCase().replace(/\s+/g, ""),
    note: text(input.note, 500),
  };
  if (paymentDetails.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(paymentDetails.iban)) {
    domainError("VALIDATION_ERROR", "Check the IBAN.", { fieldErrors: { iban: ["Invalid"] }, correlationId: admin.correlationId });
  }
  await saveCommercialSettings(ctx, { ...current, paymentDetails }, admin.user._id);
  await platformAudit(ctx, admin, {
    action: "commerce.payment_details_update",
    entityType: "platform_setting",
    entityPublicId: SETTINGS_KEY,
    entityLabel: "Payment details",
    summary: "Changed where gyms send payments",
    reason: input.reason.trim(),
    before: current.paymentDetails,
    after: paymentDetails,
  });
  return await commerceView(ctx);
}

async function createPromo(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const admin = await requirePlatformAdmin(ctx, request.correlationId);
  requireReason(input.reason, admin.correlationId);
  const code = normalizePromoCode(input.code);
  const fieldErrors: Record<string, string[]> = {};
  if (!validPromoCodeShape(code)) fieldErrors.code = ["Invalid"];
  else if (await ctx.db.query("platformPromoCodes").withIndex("by_code", (q) => q.eq("code", code)).unique()) fieldErrors.code = ["Taken"];
  const target = PROMO_TARGETS.find((candidate) => candidate === input.target) as PromoTarget | undefined;
  if (!target) fieldErrors.target = ["Required"];
  const percentOff = wholeAtLeast(input.percentOff, 1);
  const amountOffMinor = wholeAtLeast(input.amountOffMinor, 1);
  if ((percentOff === undefined) === (amountOffMinor === undefined) || (percentOff !== undefined && percentOff > 100)) fieldErrors.discount = ["Invalid"];
  const plans = Array.isArray(input.plans) ? [...new Set(input.plans.map(planName).filter((plan): plan is PlanName => Boolean(plan)))] : [];
  const maxRedemptions = input.maxRedemptions === undefined || input.maxRedemptions === null ? undefined : wholeAtLeast(input.maxRedemptions, 1);
  if (input.maxRedemptions !== undefined && input.maxRedemptions !== null && maxRedemptions === undefined) fieldErrors.maxRedemptions = ["Invalid"];
  const expiresOn = text(input.expiresOn, 10);
  if (expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) fieldErrors.expiresOn = ["Invalid"];
  if (Object.keys(fieldErrors).length > 0) domainError("VALIDATION_ERROR", "Check the highlighted fields and try again.", { fieldErrors, correlationId: admin.correlationId });
  const now = Date.now();
  const row = {
    publicId: crypto.randomUUID(),
    code,
    note: text(input.note, 200),
    target: target!,
    ...(percentOff !== undefined ? { percentOff } : { amountOffMinor: amountOffMinor! }),
    plans,
    ...(maxRedemptions !== undefined ? { maxRedemptions } : {}),
    ...(expiresOn ? { expiresOn } : {}),
    active: true,
    createdByUserId: admin.user._id,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.db.insert("platformPromoCodes", row);
  await platformAudit(ctx, admin, {
    action: "promo.create",
    entityType: "platform_promo",
    entityPublicId: row.publicId,
    entityLabel: code,
    summary: `Created promo code ${code}`,
    reason: input.reason.trim(),
    after: { code, target: row.target, percentOff, amountOffMinor, plans, maxRedemptions, expiresOn: expiresOn || undefined },
  });
  return await commerceView(ctx);
}

async function setPromoActive(ctx: MutationCtx, input: Data, request: RequestArgs): Promise<Data> {
  const admin = await requirePlatformAdmin(ctx, request.correlationId);
  requireReason(input.reason, admin.correlationId);
  const row = await ctx.db.query("platformPromoCodes").withIndex("by_public_id", (q) => q.eq("publicId", text(input.promoId, 80))).unique();
  if (!row) domainError("NOT_FOUND", "Promo code not found.", { correlationId: admin.correlationId });
  const active = input.active === true;
  if (row.active !== active) {
    await ctx.db.patch(row._id, { active, updatedAt: Date.now() });
    await platformAudit(ctx, admin, {
      action: active ? "promo.resume" : "promo.pause",
      entityType: "platform_promo",
      entityPublicId: row.publicId,
      entityLabel: row.code,
      summary: `${active ? "Resumed" : "Paused"} promo code ${row.code}`,
      reason: input.reason.trim(),
      before: { active: row.active },
      after: { active },
    });
  }
  return await commerceView(ctx);
}

// ---------------------------------------------------------------- Dispatch
// Keep the selected branch only when an explicit billing scope stays in its workspace.

export async function commerceQuery(ctx: QueryCtx, operation: string, input: Data, requestArgs: RequestArgs): Promise<unknown> {
  const request = operation.startsWith("billing.") && typeof input.organizationId === "string" ? { ...requestArgs, organizationId: input.organizationId, activeBranchId: input.organizationId === requestArgs.organizationId ? requestArgs.activeBranchId : undefined } : requestArgs;
  if (operation === "public.websiteOffer") return await websiteOfferView(ctx);
  if (operation === "platform.commerce.view") {
    await requirePlatformAdmin(ctx, request.correlationId);
    return await commerceView(ctx);
  }
  if (operation === "billing.checkout") return await checkoutView(ctx, await requireBillingActor(ctx, request));
  if (operation === "billing.plans") return await plansView(ctx, await requireBillingActor(ctx, request));
  domainError("NOT_FOUND", "Unknown operation.");
}

export async function commerceMutation(ctx: MutationCtx, operation: string, input: Data, requestArgs: RequestArgs): Promise<unknown> {
  const request = operation.startsWith("billing.") && typeof input.organizationId === "string" ? { ...requestArgs, organizationId: input.organizationId, activeBranchId: input.organizationId === requestArgs.organizationId ? requestArgs.activeBranchId : undefined } : requestArgs;
  if (operation === "public.promo.check") {
    // A mutation, not a query, so every check is counted. The budget is shared
    // with the application form (see enforcePromoCheckBudget), which re-checks
    // the code when the application is submitted. A stranger gets one answer
    // for every refusal, so the form cannot be used to learn which codes exist;
    // the console shows the exact state of each code to the operator.
    await enforcePromoCheckBudget(ctx, request.correlationId);
    const plan = planName(input.plan) ?? "Starter";
    const result = await checkPromo(ctx, input.code, plan, Date.now());
    return result.valid ? result : { valid: false, reason: "not_found" };
  }
  if (operation === "platform.commerce.website_offer.update") return await updateWebsiteOffer(ctx, input, request);
  if (operation === "platform.commerce.payment_details.update") return await updatePaymentDetails(ctx, input, request);
  if (operation === "platform.promo.create") return await createPromo(ctx, input, request);
  if (operation === "platform.promo.set_active") return await setPromoActive(ctx, input, request);
  if (operation === "platform.invoice.payment_reject") return await rejectPayment(ctx, input, request);
  if (operation === "platform.invoice.card_review_clear") return await clearCardReview(ctx, input, request);
  if (operation === "billing.payment.submit") return await submitPayment(ctx, input, request);
  if (operation === "billing.payment.correction_request") return await requestPaymentCorrection(ctx, input, request);
  if (operation === "billing.plan_change.request") return await requestPlanChange(ctx, input, request);
  if (operation === "billing.plan_change.cancel") return await cancelPlanChange(ctx, input, request);
  if (operation === "billing.cancel_request.create") return await requestSubscriptionCancel(ctx, input, request);
  if (operation === "billing.cancel_request.withdraw") return await withdrawSubscriptionCancel(ctx, request);
  domainError("NOT_FOUND", "Unknown operation.");
}
