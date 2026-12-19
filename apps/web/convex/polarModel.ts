/**
 * Card payments through Polar (polar.sh, merchant of record): configuration,
 * the dollar price list, request bodies and webhook payload reading.
 *
 * Pure and free of Convex imports so it can be unit-tested and shared with
 * the mock API and the payment page. The Convex side is `convex/polar.ts`
 * (actions, the webhook mutation and the subscription sync) and the route in
 * `convex/http.ts`.
 *
 * Verified on 18 December 2026 against Polar's API reference
 * (https://polar.sh/docs/api-reference) and its open server source
 * (github.com/polarsource/polar, `server/polar`, commit ed009e8e):
 * - `POST /v1/checkouts/` sells exactly one product (`products` lists the
 *   choices, the customer buys one). Ad-hoc `prices` keyed by product id are
 *   copied into the subscription and renew at that price
 *   (`subscription/service.py` `create_or_update_from_checkout`). `metadata`
 *   (keys up to 40 characters, values up to 500) is copied to the order and
 *   the subscription.
 * - A checkout's trial (`trial_interval` day|week|month|year with
 *   `trial_interval_count`, `allow_trial`) ends at checkout time + the
 *   interval (`checkout/service.py` `_update_trial_end`, recomputed whenever
 *   the checkout is updated). The subscription starts `trialing` with
 *   `current_period_end = trial_end`, and a zero `order.paid` with
 *   `billing_reason = subscription_create` is sent at once
 *   (`order/service.py` `create_trial_order`). The first real charge is the
 *   cycle at the trial end: public `billing_reason = subscription_cycle`
 *   (internal `subscription_cycle_after_trial`), after which the
 *   subscription is `active` and its anchor day becomes the trial end's day,
 *   so later charges stay on that date (`subscription/service.py` cycle).
 *   A failed charge makes it `past_due` (`subscription.past_due`).
 * - With the organization setting "prevent trial abuse" on, a customer who
 *   already had a trial gets none and is charged at checkout. RIVET handles
 *   that (the invoice is settled on the day), but the owner should keep the
 *   setting off (docs/12).
 * - `PATCH /v1/subscriptions/{id}` takes, one kind per request:
 *   `{ current_billing_period_end }` (active subscriptions; no proration;
 *   the anchor day moves), `{ trial_end }` (moves a trial's end),
 *   `{ product_id, proration_behavior: "next_period" }` (the new product's
 *   catalogue price applies from the next period; ad-hoc prices cannot be
 *   set on an update). `DELETE /v1/subscriptions/{id}` revokes at once.
 * - `POST /v1/products/` creates a product with one fixed price
 *   (`visibility: "private"` keeps it off the storefront).
 * - Presentment currencies do not include JOD, so cards are charged in USD.
 * - The SDK sends `Polar-Version: 2026-10` on every request.
 */
import { PLAN_CATALOGUE, termPriceMinor } from "./planCatalogue";
import { DAY_MS, type BillingInterval, type CardAutoPayState } from "./subscriptionTerm";

// ---------------------------------------------------------------- Configuration

export const POLAR_ENV = {
  enabled: "RIVET_CARD_PAYMENTS_ENABLED",
  pilotOrganizations: "RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS",
  accessToken: "POLAR_ACCESS_TOKEN",
  webhookSecret: "POLAR_WEBHOOK_SECRET",
  environment: "POLAR_ENVIRONMENT",
  productMonthly: "POLAR_PRODUCT_ID_MONTHLY",
  productAnnual: "POLAR_PRODUCT_ID_ANNUAL",
  productOneTime: "POLAR_PRODUCT_ID_ONE_TIME",
} as const;

export const POLAR_API_VERSION = "2026-10";
export const POLAR_BASE_URLS = {
  production: "https://api.polar.sh/v1",
  sandbox: "https://sandbox-api.polar.sh/v1",
} as const;

export interface PolarConfig {
  /** Every value needed to start a card checkout is present and the switch is on. */
  checkoutReady: boolean;
  accessToken?: string;
  environment: keyof typeof POLAR_BASE_URLS;
  baseUrl: string;
  productIds: { monthly?: string; annual?: string; oneTime?: string };
  /**
   * Organization public ids (the Polar `external_customer_id`) that may
   * start card payments while card is piloted. Empty: every gym may.
   */
  pilotOrganizationIds: readonly string[];
}

type Env = Record<string, string | undefined>;

function envValue(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/**
 * The deployment's Polar settings. Card checkout is offered only when the
 * switch is on and the token, the webhook secret (without which a payment
 * could never settle) and all three product ids are set.
 */
export function polarConfig(env: Env): PolarConfig {
  const environment = envValue(env, POLAR_ENV.environment) === "sandbox" ? "sandbox" : "production";
  const accessToken = envValue(env, POLAR_ENV.accessToken);
  const monthly = envValue(env, POLAR_ENV.productMonthly);
  const annual = envValue(env, POLAR_ENV.productAnnual);
  const oneTime = envValue(env, POLAR_ENV.productOneTime);
  const checkoutReady = envValue(env, POLAR_ENV.enabled) === "1" && Boolean(accessToken && monthly && annual && oneTime && envValue(env, POLAR_ENV.webhookSecret));
  const pilotOrganizationIds = (env[POLAR_ENV.pilotOrganizations] ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return {
    checkoutReady,
    ...(accessToken ? { accessToken } : {}),
    environment,
    baseUrl: POLAR_BASE_URLS[environment],
    productIds: { ...(monthly ? { monthly } : {}), ...(annual ? { annual } : {}), ...(oneTime ? { oneTime } : {}) },
    pilotOrganizationIds,
  };
}

/**
 * Whether this gym may START card payments: be offered card, accept the card
 * terms, open a checkout. The one rule every such gate uses. With
 * `RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS` unset or empty, every gym may
 * once card is ready; with entries, only the listed gyms.
 *
 * Never used for money already in motion: the webhook, settling paid orders,
 * the reconciliation of gyms with card auto-pay state, the customer portal
 * and the subscription sync work for every gym whatever the list says.
 */
export function cardPaymentsOpenTo(config: Pick<PolarConfig, "checkoutReady" | "pilotOrganizationIds">, organizationPublicId: string): boolean {
  if (!config.checkoutReady) return false;
  if (config.pilotOrganizationIds.length === 0) return true;
  const id = organizationPublicId.trim();
  return id !== "" && config.pilotOrganizationIds.includes(id);
}

// ---------------------------------------------------------------- Money

/**
 * Card payments are priced in US dollars. Owner decision, 18 December 2026:
 * "75 + 2% foreign currency" for Basic and "275 + 2%" for Pro, a month.
 */
export const CARD_USD_MONTHLY_LIST_CENTS: Readonly<Record<"Basic" | "Pro", number>> = { Basic: 7_500, Pro: 27_500 };

/** Owner decision, 18 December 2026: a 2% foreign currency fee on every card charge, in basis points. */
export const CARD_FOREIGN_CURRENCY_FEE_BASIS_POINTS = 200;

/**
 * ASSUMPTION awaiting the owner (docs/19): anything without a dollar list
 * price (add-ons, retired plans, quoted or changed plan prices, onboarding
 * and website fees, promo discounts, upgrade credits) is converted from JOD
 * at the dinar's fixed peg, 0.709 JOD per USD, written as 709 fils per
 * dollar, before the 2% fee is added.
 */
export const JOD_FILS_PER_USD = 709;
export const CARD_CHARGE_CURRENCY = "usd";
/** The ISO code RIVET stores and shows for the card charge. */
export const CARD_CHARGE_CURRENCY_CODE = "USD";

/** JOD fils to US cents at the peg, rounded half up. Integer maths only. */
export function filsToUsdCents(fils: number): number {
  if (!Number.isSafeInteger(fils) || fils < 0) throw new Error("Invalid amount.");
  // cents = fils × 100 / 709, rounded half up: floor((200 × fils + 709) / 1418).
  return Math.floor((fils * 200 + JOD_FILS_PER_USD) / (JOD_FILS_PER_USD * 2));
}

/** A signed amount at the peg: a credit or discount converts like a charge, then keeps its sign. */
function signedFilsToUsdCents(fils: number): number {
  return fils < 0 ? -filsToUsdCents(-fils) : filsToUsdCents(fils);
}

/** The 2% foreign currency fee on a dollar amount, rounded half up to the cent. */
export function cardFeeCents(baseCents: number): number {
  if (!Number.isSafeInteger(baseCents) || baseCents < 0) throw new Error("Invalid amount.");
  return Math.floor((baseCents * CARD_FOREIGN_CURRENCY_FEE_BASIS_POINTS * 2 + 10_000) / 20_000);
}

/**
 * The dollar list price of one term of a current plan, or undefined when the
 * plan has none (retired plans, Enterprise). ASSUMPTION awaiting the owner:
 * a year is 12 × the monthly dollar price less the same annual discount the
 * JOD catalogue uses (5%).
 */
export function usdListTermCents(plan: string | undefined, interval: BillingInterval): number | undefined {
  if (plan !== "Basic" && plan !== "Pro") return undefined;
  return termPriceMinor(CARD_USD_MONTHLY_LIST_CENTS[plan], interval);
}

/** What a card is charged: the dollar price, the 2% fee, and the two together. Tax is added by Polar on top. */
export interface CardCharge {
  baseCents: number;
  feeCents: number;
  totalCents: number;
  /** The plan line used the dollar list price rather than the peg. */
  listPriced: boolean;
}

export function cardChargeFromBase(baseCents: number, listPriced = false): CardCharge {
  const feeCents = cardFeeCents(baseCents);
  return { baseCents, feeCents, totalCents: baseCents + feeCents, listPriced };
}

/** The JOD invoice (or one term) a card charge is worked out from. */
export interface CardChargeInput {
  /** The plan the invoice's plan line is for: the upgrade's new plan, else the gym's plan. */
  plan?: string;
  interval: BillingInterval;
  /** The plan and add-on lines, as invoices store them. */
  lines?: ReadonlyArray<{ key: string; amountMinor: number }>;
  amountMinor: number;
  onboardingFeeMinor?: number;
  websiteMinor?: number;
  /** The reactivation fee line: JOD converted at the peg like any line that is not the list price. */
  reactivationFeeMinor?: number;
  /** The whole promo discount on the invoice. */
  discountMinor?: number;
  /** Credit for the unused days of an upgraded term. */
  creditMinor?: number;
}

function wholeOr0(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/**
 * The card charge for a JOD invoice or term, line by line:
 *
 * - The plan line of Basic or Pro at the published catalogue price for its
 *   term uses the dollar list price (75.00 / 275.00 a month).
 * - Every other line is converted from JOD at the peg: add-ons, a plan line
 *   of a retired plan, a quoted or changed price, the onboarding fee, the
 *   website, minus a promo discount, minus an upgrade credit. Anything the
 *   lines do not explain is converted at the peg too, so the dollar amount
 *   always covers the whole invoice.
 * - The dollar lines are summed and the 2% fee is added once.
 *
 * Undefined when the invoice has nothing to charge.
 */
export function cardChargeFor(input: CardChargeInput): CardCharge | undefined {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) return undefined;
  let jod = 0;
  let cents = 0;
  let listPriced = false;
  for (const line of input.lines ?? []) {
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor < 0) continue;
    jod += line.amountMinor;
    const catalogue = PLAN_CATALOGUE.find((plan) => plan.name === input.plan);
    const list = line.key === "base" && catalogue && line.amountMinor === termPriceMinor(catalogue.priceMinor, input.interval) ? usdListTermCents(input.plan, input.interval) : undefined;
    if (list !== undefined) {
      cents += list;
      listPriced = true;
    } else {
      cents += filsToUsdCents(line.amountMinor);
    }
  }
  for (const [amount, sign] of [[wholeOr0(input.onboardingFeeMinor), 1], [wholeOr0(input.websiteMinor), 1], [wholeOr0(input.reactivationFeeMinor), 1], [wholeOr0(input.discountMinor), -1], [wholeOr0(input.creditMinor), -1]] as const) {
    if (amount === 0) continue;
    jod += sign * amount;
    cents += sign * filsToUsdCents(amount);
  }
  // Older invoices without lines, or a shape RIVET does not know: whatever is
  // left of the JOD total is converted at the peg.
  const rest = input.amountMinor - jod;
  if (rest !== 0) cents += signedFilsToUsdCents(rest);
  if (cents <= 0) return undefined;
  return cardChargeFromBase(cents, listPriced);
}

/** Polar's smallest fixed price in USD is $0.50. */
export const POLAR_MIN_USD_CENTS = 50;

/**
 * OWNER DECISION TO CONFIRM: sales tax/VAT Polar must collect as merchant of
 * record is added on top of RIVET's price (`exclusive`), so RIVET receives
 * its whole price before Polar's fees. `inclusive` would take the tax out of
 * RIVET's price instead. The order check below compares the pre-tax amount.
 */
export const POLAR_TAX_BEHAVIOR = "exclusive" as const;

// ---------------------------------------------------------------- When the card is charged

/**
 * A renewal paid this long or more before its renewal date is charged on the
 * renewal date; anything later is charged at checkout.
 */
export const CARD_SCHEDULE_MIN_MS = 12 * 3_600_000;

/**
 * Days of Polar trial so the first charge lands on the renewal date. Polar
 * trials are whole days counted from the moment the checkout is created, so
 * the charge lands within 12 hours of the renewal instant (rounded to the
 * nearest day); 0 means charge now.
 */
export function cardTrialDays(input: { now: number; chargeAt: number }): number {
  if (input.chargeAt - input.now < CARD_SCHEDULE_MIN_MS) return 0;
  return Math.max(1, Math.round((input.chargeAt - input.now) / DAY_MS));
}

// ---------------------------------------------------------------- Requests

/** Metadata keys on the checkout, copied by Polar to the order and the subscription. */
export const POLAR_METADATA = {
  organizationId: "rivet_organization_id",
  invoiceId: "rivet_invoice_id",
  cycleKey: "rivet_cycle_key",
  mode: "rivet_card_mode",
  baseCents: "rivet_usd_base_cents",
  feeCents: "rivet_usd_fee_cents",
} as const;

export function polarProductFor(config: PolarConfig, interval: "monthly" | "annual"): string | undefined {
  return interval === "annual" ? config.productIds.annual : config.productIds.monthly;
}

/**
 * How a card checkout pays:
 * - `scheduled`: a renewal paid early. The card is saved now and first
 *   charged on the renewal date (a Polar trial), then every renewal date.
 * - `now`: a renewal paid late, or a first invoice without one-time charges.
 *   Charged now, then every renewal date.
 * - `one_time`: the invoice is not one recurring term (setup fee, website,
 *   promo, upgrade credit), or the gym already has a card subscription.
 *   Charged once; auto-pay is a separate step (`setup`).
 * - `setup`: no invoice to pay. The card is saved and first charged on the
 *   next renewal date.
 */
export type CardCheckoutMode = "scheduled" | "now" | "one_time" | "setup";

export interface CheckoutRequestInput {
  mode: CardCheckoutMode;
  productId: string;
  charge: CardCharge;
  organizationPublicId: string;
  invoiceId?: string;
  cycleKey: string;
  /** Days until the first charge, for `scheduled` and `setup`. */
  trialDays?: number;
  customerEmail?: string;
  customerName?: string;
  successUrl: string;
  returnUrl: string;
  locale?: "en" | "ar";
}

/** The body of `POST /v1/checkouts/`. */
export function checkoutRequestBody(input: CheckoutRequestInput): Record<string, unknown> {
  const trialDays = (input.mode === "scheduled" || input.mode === "setup") && input.trialDays && input.trialDays > 0 ? input.trialDays : 0;
  return {
    products: [input.productId],
    prices: { [input.productId]: [{ amount_type: "fixed", price_amount: input.charge.totalCents, price_currency: CARD_CHARGE_CURRENCY, tax_behavior: POLAR_TAX_BEHAVIOR }] },
    currency: CARD_CHARGE_CURRENCY,
    external_customer_id: input.organizationPublicId,
    ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
    ...(input.customerName ? { customer_name: input.customerName.slice(0, 256) } : {}),
    metadata: {
      [POLAR_METADATA.organizationId]: input.organizationPublicId,
      ...(input.invoiceId ? { [POLAR_METADATA.invoiceId]: input.invoiceId } : {}),
      [POLAR_METADATA.cycleKey]: input.cycleKey.slice(0, 500),
      [POLAR_METADATA.mode]: input.mode,
      [POLAR_METADATA.baseCents]: String(input.charge.baseCents),
      [POLAR_METADATA.feeCents]: String(input.charge.feeCents),
    },
    // The amount is RIVET's invoice; a discount code would break the match.
    allow_discount_codes: false,
    // A trial only to move the first charge to the renewal date.
    ...(trialDays > 0 ? { allow_trial: true, trial_interval: "day", trial_interval_count: trialDays } : { allow_trial: false }),
    success_url: input.successUrl,
    return_url: input.returnUrl,
    ...(input.locale ? { locale: input.locale } : {}),
  };
}

/** Where Polar sends the gym back. The return is never proof of payment. */
export function billingReturnUrls(siteUrl: string): { successUrl: string; returnUrl: string; portalReturnUrl: string } {
  const base = siteUrl.replace(/\/$/, "");
  return {
    successUrl: `${base}/billing?card=returned&checkout_id={CHECKOUT_ID}`,
    returnUrl: `${base}/billing?card=cancelled`,
    portalReturnUrl: `${base}/billing`,
  };
}

/** The body of `POST /v1/products/` for a recurring price RIVET needs after a plan change. */
export function recurringProductRequestBody(input: { interval: BillingInterval; totalCents: number }): Record<string, unknown> {
  return {
    name: `RIVET subscription, ${input.interval === "annual" ? "yearly" : "monthly"}, USD ${(input.totalCents / 100).toFixed(2)}`,
    recurring_interval: input.interval === "annual" ? "year" : "month",
    visibility: "private",
    prices: [{ amount_type: "fixed", price_amount: input.totalCents, price_currency: CARD_CHARGE_CURRENCY, tax_behavior: POLAR_TAX_BEHAVIOR }],
    metadata: { rivet_recurring_price: recurringPriceKey(input) },
  };
}

/** The key RIVET stores a created recurring product under. */
export function recurringPriceKey(input: { interval: BillingInterval; totalCents: number }): string {
  return `${input.interval}:${input.totalCents}`;
}

// ---------------------------------------------------------------- Card availability

export type CardUnavailableReason =
  | "not_configured"
  | "not_allowed"
  | "no_invoice"
  | "gym_status"
  | "not_renewal"
  | "one_time_charges"
  | "amount_changed"
  | "payment_sent"
  | "already_on_card"
  | "already_scheduled"
  | "quote_changed"
  | "below_minimum";

/** Card auto-pay states in which a Polar subscription is still live. */
export const LIVE_CARD_STATES: readonly CardAutoPayState[] = ["scheduled", "active", "ending", "failed"];

export function isLiveCardState(state: CardAutoPayState | undefined): boolean {
  return state !== undefined && LIVE_CARD_STATES.includes(state);
}

function hasOneTimeCharges(invoice: Record<string, unknown>): boolean {
  return ["onboardingFeeMinor", "websiteMinor", "reactivationFeeMinor", "creditMinor", "discountMinor", "subscriptionDiscountMinor"].some((key) => wholeOr0(invoice[key]) > 0);
}

export type CardAvailability =
  | { available: true; mode: CardCheckoutMode; charge: CardCharge; recurring?: CardCharge; trialDays: number; firstChargeAt: number }
  | { available: false; reason: CardUnavailableReason };

/**
 * Whether the gym may pay this invoice by card now, and how. One place, so
 * the payment page, the action and the mock agree.
 */
export function cardCheckoutAvailability(input: {
  configured: boolean;
  canPay: boolean;
  organizationStatus: string;
  cardAutoPay?: CardAutoPayState;
  invoice?: Record<string, unknown>;
  /** The card charge for the invoice (`cardChargeFor`). */
  invoiceCharge?: CardCharge;
  /** The card charge for one recurring term of the gym's subscription. */
  recurringCharge?: CardCharge;
  /** The gym's next renewal date, for `setup`. */
  renewalAt?: number;
  /** An upgrade quote that no longer settles (plan or paid term changed since): the card is never charged for it (launch review SUB-06). */
  quoteStale?: boolean;
  now: number;
}): CardAvailability {
  if (!input.configured) return { available: false, reason: "not_configured" };
  if (!input.canPay) return { available: false, reason: "not_allowed" };
  if (!["trial", "active", "past_due", "pending_payment", "suspended"].includes(input.organizationStatus)) return { available: false, reason: "gym_status" };
  const live = isLiveCardState(input.cardAutoPay);
  const invoice = input.invoice;
  const unpaid = invoice !== undefined && ["open", "past_due", "failed"].includes(String(invoice.status));
  if (!unpaid) {
    // Nothing to pay: offer to save the card for the next renewal date.
    const recurring = input.recurringCharge;
    if (!live && input.organizationStatus === "active" && recurring && input.renewalAt !== undefined) {
      const trialDays = cardTrialDays({ now: input.now, chargeAt: input.renewalAt });
      // The owner is told the renewal date; Polar's whole-day trial lands within 12 hours of it.
      if (trialDays > 0 && recurring.totalCents >= POLAR_MIN_USD_CENTS) return { available: true, mode: "setup", charge: recurring, recurring, trialDays, firstChargeAt: input.renewalAt };
    }
    return { available: false, reason: live ? "already_on_card" : "no_invoice" };
  }
  if (invoice.currency !== undefined && invoice.currency !== "JOD") return { available: false, reason: "not_renewal" };
  const claim = invoice.paymentClaim;
  if (claim && typeof claim === "object" && (claim as Record<string, unknown>).status === "submitted") return { available: false, reason: "payment_sent" };
  if (invoice.cardSchedule && input.cardAutoPay === "scheduled") return { available: false, reason: "already_scheduled" };
  // An upgrade quote that ran out, or that the plan or term moved away from,
  // is blocked before the card is charged, as the CliQ path does.
  if (invoice.planChange && (input.quoteStale === true || (typeof invoice.quoteValidUntil === "string" && Date.parse(invoice.quoteValidUntil) <= input.now))) return { available: false, reason: "quote_changed" };
  const charge = input.invoiceCharge;
  if (!charge) return { available: false, reason: "amount_changed" };
  if (charge.totalCents < POLAR_MIN_USD_CENTS) return { available: false, reason: "below_minimum" };
  const cycleKey = typeof invoice.cycleKey === "string" ? invoice.cycleKey : "";
  const renewal = cycleKey.startsWith("subscription:");
  const first = invoice.firstPayment === true || cycleKey.startsWith("first:");
  const recurringTerm = !live && (renewal || first) && !invoice.planChange && !hasOneTimeCharges(invoice)
    && input.recurringCharge !== undefined && charge.totalCents === input.recurringCharge.totalCents;
  if (recurringTerm) {
    const periodStart = typeof invoice.periodStart === "string" ? Date.parse(invoice.periodStart) : Number.NaN;
    const trialDays = renewal && Number.isFinite(periodStart) ? cardTrialDays({ now: input.now, chargeAt: periodStart }) : 0;
    if (trialDays > 0) return { available: true, mode: "scheduled", charge, recurring: input.recurringCharge, trialDays, firstChargeAt: periodStart };
    return { available: true, mode: "now", charge, recurring: input.recurringCharge, trialDays: 0, firstChargeAt: input.now };
  }
  return { available: true, mode: "one_time", charge, ...(input.recurringCharge && !live ? { recurring: input.recurringCharge } : {}), trialDays: 0, firstChargeAt: input.now };
}

// ---------------------------------------------------------------- Keeping the Polar subscription in step

export interface CardSyncInput {
  state?: CardAutoPayState;
  subscriptionId?: string;
  organizationStatus: string;
  /** RIVET's next renewal date. */
  boundary?: number;
  /** Polar's current period (or trial) end. */
  providerPeriodEndsAt?: number;
  /** The recurring price Polar has, and one RIVET already asked for from the next period. */
  providerAmountCents?: number;
  pendingAmountCents?: number;
  /** What one recurring term should cost by card now. */
  expectedRecurringCents?: number;
  /** The card renewal failed for this boundary, and RIVET has since been paid for it another way. */
  failedCyclePaidElsewhere: boolean;
  /** RIVET ended card auto-pay (lockout after a failed charge). */
  endedByRivet: boolean;
  now: number;
}

export interface CardSyncPlan {
  revoke?: "suspended" | "payment_failed" | "paid_elsewhere";
  product?: { totalCents: number };
  period?: { field: "trial_end" | "current_billing_period_end"; at: number };
}

/**
 * What to change on the gym's Polar subscription so it charges what RIVET
 * bills, on RIVET's renewal dates, and never after RIVET stopped it.
 */
export function cardSubscriptionSyncPlan(input: CardSyncInput): CardSyncPlan {
  if (!input.subscriptionId || !isLiveCardState(input.state)) return {};
  if (input.endedByRivet) return { revoke: "payment_failed" };
  if (input.organizationStatus === "suspended" || input.organizationStatus === "cancelled") return { revoke: "suspended" };
  // A failed renewal paid by CliQ, bank transfer or a one-time card payment:
  // stop Polar retrying the same term.
  if (input.state === "failed" && input.failedCyclePaidElsewhere) return { revoke: "paid_elsewhere" };
  if (input.state !== "scheduled" && input.state !== "active") return {};
  const plan: CardSyncPlan = {};
  const current = input.pendingAmountCents ?? input.providerAmountCents;
  if (input.expectedRecurringCents !== undefined && input.expectedRecurringCents >= POLAR_MIN_USD_CENTS && current !== undefined && current !== input.expectedRecurringCents) {
    plan.product = { totalCents: input.expectedRecurringCents };
  }
  // Polar's dates may sit up to half a day off RIVET's (whole-day trials);
  // anything further, such as an upgrade or a late first charge, is moved.
  if (input.boundary !== undefined && input.providerPeriodEndsAt !== undefined && Math.abs(input.providerPeriodEndsAt - input.boundary) > DAY_MS && input.boundary > input.now + 3_600_000) {
    plan.period = { field: input.state === "scheduled" ? "trial_end" : "current_billing_period_end", at: input.boundary };
  }
  return plan;
}

// ---------------------------------------------------------------- Webhook payloads

export interface PolarOrderFacts {
  id: string;
  status: string;
  paid: boolean;
  billingReason: string;
  currency: string;
  subtotalAmount: number;
  discountAmount: number;
  netAmount: number;
  taxAmount: number;
  totalAmount: number;
  customerId: string;
  externalCustomerId?: string;
  subscriptionId?: string;
  productId?: string;
  metadataOrganizationId?: string;
  metadataInvoiceId?: string;
  metadataCycleKey?: string;
  createdAt: number;
}

export interface PolarSubscriptionFacts {
  id: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd?: number;
  customerId: string;
  externalCustomerId?: string;
  productId?: string;
  metadataOrganizationId?: string;
  metadataInvoiceId?: string;
  metadataCycleKey?: string;
  currency: string;
  amount?: number;
  /** The provider's last change to the subscription: orders events that arrive out of order. */
  modifiedAt: number;
}

export type PolarEvent =
  | { kind: "order"; type: "order.paid"; order: PolarOrderFacts }
  | { kind: "subscription"; type: SubscriptionEventType; subscription: PolarSubscriptionFacts }
  | { kind: "other"; type: string };

export const POLAR_SUBSCRIPTION_EVENTS = ["subscription.created", "subscription.active", "subscription.updated", "subscription.canceled", "subscription.uncanceled", "subscription.revoked", "subscription.past_due"] as const;
export type SubscriptionEventType = typeof POLAR_SUBSCRIPTION_EVENTS[number];

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function str(value: unknown, max = 200): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;
}

function int(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
}

function time(value: unknown): number | undefined {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Reads only what RIVET needs from a verified Polar webhook body. Personal
 * data (names, emails, addresses) is never copied out. Malformed events of
 * the two kinds RIVET acts on come back as `other` with the type, and are
 * recorded as ignored.
 */
export function parsePolarEvent(body: unknown): PolarEvent | undefined {
  const root = object(body);
  const type = str(root?.type, 80);
  if (!root || !type) return undefined;
  const data = object(root.data);
  if (type === "order.paid" && data) {
    const customer = object(data.customer);
    const metadata = object(data.metadata) ?? {};
    const id = str(data.id);
    const customerId = str(data.customer_id) ?? str(customer?.id);
    const amounts = [int(data.subtotal_amount), int(data.discount_amount), int(data.net_amount), int(data.tax_amount), int(data.total_amount)];
    if (!id || !customerId || amounts.some((amount) => amount === undefined) || typeof data.paid !== "boolean") return { kind: "other", type };
    const [subtotalAmount, discountAmount, netAmount, taxAmount, totalAmount] = amounts as number[];
    return {
      kind: "order",
      type,
      order: {
        id,
        status: str(data.status, 40) ?? "",
        paid: data.paid,
        billingReason: str(data.billing_reason, 60) ?? "",
        currency: (str(data.currency, 10) ?? "").toLowerCase(),
        subtotalAmount: subtotalAmount!,
        discountAmount: discountAmount!,
        netAmount: netAmount!,
        taxAmount: taxAmount!,
        totalAmount: totalAmount!,
        customerId,
        ...(str(customer?.external_id) ? { externalCustomerId: str(customer?.external_id) } : {}),
        ...(str(data.subscription_id) ? { subscriptionId: str(data.subscription_id) } : {}),
        ...(str(data.product_id) ? { productId: str(data.product_id) } : {}),
        ...(str(metadata[POLAR_METADATA.organizationId]) ? { metadataOrganizationId: str(metadata[POLAR_METADATA.organizationId]) } : {}),
        ...(str(metadata[POLAR_METADATA.invoiceId]) ? { metadataInvoiceId: str(metadata[POLAR_METADATA.invoiceId]) } : {}),
        ...(str(metadata[POLAR_METADATA.cycleKey], 500) ? { metadataCycleKey: str(metadata[POLAR_METADATA.cycleKey], 500) } : {}),
        createdAt: time(data.created_at) ?? Date.now(),
      },
    };
  }
  if ((POLAR_SUBSCRIPTION_EVENTS as readonly string[]).includes(type) && data) {
    const customer = object(data.customer);
    const metadata = object(data.metadata) ?? {};
    const id = str(data.id);
    const customerId = str(data.customer_id) ?? str(customer?.id);
    const status = str(data.status, 40);
    if (!id || !customerId || !status) return { kind: "other", type };
    const currentPeriodEnd = time(data.current_period_end);
    const amount = int(data.amount);
    return {
      kind: "subscription",
      type: type as SubscriptionEventType,
      subscription: {
        id,
        status,
        cancelAtPeriodEnd: data.cancel_at_period_end === true,
        ...(currentPeriodEnd !== undefined ? { currentPeriodEnd } : {}),
        customerId,
        ...(str(customer?.external_id) ? { externalCustomerId: str(customer?.external_id) } : {}),
        ...(str(data.product_id) ? { productId: str(data.product_id) } : {}),
        ...(str(metadata[POLAR_METADATA.organizationId]) ? { metadataOrganizationId: str(metadata[POLAR_METADATA.organizationId]) } : {}),
        ...(str(metadata[POLAR_METADATA.invoiceId]) ? { metadataInvoiceId: str(metadata[POLAR_METADATA.invoiceId]) } : {}),
        ...(str(metadata[POLAR_METADATA.cycleKey], 500) ? { metadataCycleKey: str(metadata[POLAR_METADATA.cycleKey], 500) } : {}),
        currency: (str(data.currency, 10) ?? "").toLowerCase(),
        ...(amount !== undefined ? { amount } : {}),
        modifiedAt: time(data.modified_at) ?? time(data.created_at) ?? 0,
      },
    };
  }
  return { kind: "other", type };
}

/**
 * RIVET's auto-pay state from a Polar subscription. `scheduled`: the card is
 * saved and first charged at the trial end (the renewal date). `ending`: will
 * not renew (cancelled at period end, or a trial cancelled before its first
 * charge). `failed`: a charge failed and Polar is retrying, or the
 * subscription is paused. `ended`: no more charges will come. Undefined for a
 * subscription that has not been paid for or set up yet (`incomplete`).
 */
export function cardAutoPayFromSubscription(subscription: Pick<PolarSubscriptionFacts, "status" | "cancelAtPeriodEnd">, eventType?: string): CardAutoPayState | undefined {
  if (eventType === "subscription.revoked") return "ended";
  if (eventType === "subscription.past_due") return "failed";
  switch (subscription.status) {
    case "trialing":
      return subscription.cancelAtPeriodEnd ? "ending" : "scheduled";
    case "active":
      return subscription.cancelAtPeriodEnd ? "ending" : "active";
    case "past_due":
    case "paused":
      return "failed";
    case "incomplete":
      return undefined;
    default:
      // canceled, unpaid (retries exhausted), incomplete_expired, trial_ended
      return "ended";
  }
}

/** The order charged exactly what RIVET expected before tax: dollar price plus the 2% fee. */
export function orderAmountMatches(order: Pick<PolarOrderFacts, "currency" | "discountAmount" | "netAmount" | "subtotalAmount">, expectedCents: number): boolean {
  return order.currency === CARD_CHARGE_CURRENCY && order.discountAmount === 0 && order.subtotalAmount === expectedCents && order.netAmount === expectedCents;
}
