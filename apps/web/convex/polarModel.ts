/**
 * Card auto-pay through Polar (polar.sh, merchant of record): configuration,
 * money conversion, request bodies and webhook payload reading.
 *
 * Pure and free of Convex imports so it can be unit-tested and shared. The
 * Convex side is `convex/polar.ts` (actions and the webhook mutation) and
 * the route in `convex/http.ts`.
 *
 * Verified against Polar's public API reference and `@polar-sh/sdk` 1.9.0
 * (API version 2026-10) on 18 December 2026:
 * - `POST /v1/checkouts/` takes `products`, an ad-hoc `prices` map keyed by
 *   product id, `external_customer_id`, `customer_email`, `customer_name`,
 *   `metadata` (copied to the order and subscription; keys up to 40
 *   characters, string values up to 500), `success_url` (`{CHECKOUT_ID}` is
 *   replaced), `return_url`, `currency`, `locale`, `allow_discount_codes`.
 * - A subscription created from a checkout keeps the checkout's prices,
 *   ad-hoc ones included, and renews at them (Polar server
 *   `subscription/service.py` `create_or_update_from_checkout` copies
 *   `checkout.prices[product.id]` into the subscription's prices; renewals
 *   bill those). The billing cycle starts on the checkout date.
 * - Presentment currencies do not include JOD, so RIVET charges USD at the
 *   peg below.
 * - `POST /v1/customer-sessions/` with `external_customer_id` and
 *   `return_url` answers `customer_portal_url`.
 * - The SDK sends `Polar-Version: 2026-10` on every request.
 */
import type { CardAutoPayState } from "./subscriptionTerm";

// ---------------------------------------------------------------- Configuration

export const POLAR_ENV = {
  enabled: "RIVET_CARD_PAYMENTS_ENABLED",
  accessToken: "POLAR_ACCESS_TOKEN",
  webhookSecret: "POLAR_WEBHOOK_SECRET",
  environment: "POLAR_ENVIRONMENT",
  productMonthly: "POLAR_PRODUCT_ID_MONTHLY",
  productAnnual: "POLAR_PRODUCT_ID_ANNUAL",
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
  productIds: { monthly?: string; annual?: string };
}

type Env = Record<string, string | undefined>;

function envValue(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/**
 * The deployment's Polar settings. Card checkout is offered only when the
 * switch is on and the token, the webhook secret (without which a payment
 * could never settle) and both product ids are set.
 */
export function polarConfig(env: Env): PolarConfig {
  const environment = envValue(env, POLAR_ENV.environment) === "sandbox" ? "sandbox" : "production";
  const accessToken = envValue(env, POLAR_ENV.accessToken);
  const monthly = envValue(env, POLAR_ENV.productMonthly);
  const annual = envValue(env, POLAR_ENV.productAnnual);
  const checkoutReady = envValue(env, POLAR_ENV.enabled) === "1" && Boolean(accessToken && monthly && annual && envValue(env, POLAR_ENV.webhookSecret));
  return { checkoutReady, ...(accessToken ? { accessToken } : {}), environment, baseUrl: POLAR_BASE_URLS[environment], productIds: { ...(monthly ? { monthly } : {}), ...(annual ? { annual } : {}) } };
}

// ---------------------------------------------------------------- Money

/**
 * OWNER DECISION TO CONFIRM: Polar cannot charge JOD, so card payments are
 * charged in US dollars at the Jordanian dinar's fixed peg, 0.709 JOD per
 * USD, written as 709 fils per dollar. Changing the peg changes what every
 * new card checkout charges; renewals keep the price they started with.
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

/** Polar's smallest fixed price in USD is $0.50. */
export const POLAR_MIN_USD_CENTS = 50;

/**
 * OWNER DECISION TO CONFIRM: sales tax/VAT Polar must collect as merchant of
 * record is added on top of RIVET's price (`exclusive`), so RIVET receives
 * its whole price before Polar's fees. `inclusive` would take the tax out of
 * RIVET's price instead. The order check below compares the pre-tax amount.
 */
export const POLAR_TAX_BEHAVIOR = "exclusive" as const;

// ---------------------------------------------------------------- Requests

/** Metadata keys on the checkout, copied by Polar to the order and the subscription. */
export const POLAR_METADATA = {
  organizationId: "rivet_organization_id",
  invoiceId: "rivet_invoice_id",
  cycleKey: "rivet_cycle_key",
} as const;

export function polarProductFor(config: PolarConfig, interval: "monthly" | "annual"): string | undefined {
  return interval === "annual" ? config.productIds.annual : config.productIds.monthly;
}

export interface CheckoutRequestInput {
  productId: string;
  amountCents: number;
  organizationPublicId: string;
  invoiceId: string;
  cycleKey: string;
  customerEmail?: string;
  customerName?: string;
  successUrl: string;
  returnUrl: string;
  locale?: "en" | "ar";
}

/** The body of `POST /v1/checkouts/` for one renewal invoice. */
export function checkoutRequestBody(input: CheckoutRequestInput): Record<string, unknown> {
  return {
    products: [input.productId],
    prices: { [input.productId]: [{ amount_type: "fixed", price_amount: input.amountCents, price_currency: CARD_CHARGE_CURRENCY, tax_behavior: POLAR_TAX_BEHAVIOR }] },
    currency: CARD_CHARGE_CURRENCY,
    external_customer_id: input.organizationPublicId,
    ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
    ...(input.customerName ? { customer_name: input.customerName.slice(0, 256) } : {}),
    metadata: {
      [POLAR_METADATA.organizationId]: input.organizationPublicId,
      [POLAR_METADATA.invoiceId]: input.invoiceId,
      [POLAR_METADATA.cycleKey]: input.cycleKey.slice(0, 500),
    },
    // The amount is RIVET's invoice; a discount code would break the match.
    allow_discount_codes: false,
    // The renewal starts the subscription; no free trial on top of it.
    allow_trial: false,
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
  | "below_minimum";

/**
 * Whether the gym may start card auto-pay on this invoice now. One place,
 * so the payment page, the action and the mock agree.
 *
 * Only a plain renewal invoice qualifies, because card auto-pay keeps
 * charging the first amount every term: a first invoice (setup fee, website,
 * promo), an upgrade quote (credit for unused days) or a renewal carrying a
 * pending setup fee is not the recurring price, so it would make every later
 * card charge wrong. Those stay on CliQ or bank transfer for now.
 */
export function cardCheckoutAvailability(input: {
  configured: boolean;
  canPay: boolean;
  organizationStatus: string;
  cardAutoPay?: CardAutoPayState;
  invoice?: Record<string, unknown>;
  recurringTermMinor: number;
}): { available: true; amountCents: number } | { available: false; reason: CardUnavailableReason } {
  if (!input.configured) return { available: false, reason: "not_configured" };
  if (!input.canPay) return { available: false, reason: "not_allowed" };
  if (input.cardAutoPay === "active" || input.cardAutoPay === "ending" || input.cardAutoPay === "failed") return { available: false, reason: "already_on_card" };
  if (!["trial", "active", "past_due"].includes(input.organizationStatus)) return { available: false, reason: "gym_status" };
  const invoice = input.invoice;
  if (!invoice || !["open", "past_due", "failed"].includes(String(invoice.status))) return { available: false, reason: "no_invoice" };
  if (typeof invoice.cycleKey !== "string" || !invoice.cycleKey.startsWith("subscription:") || invoice.planChange || invoice.firstPayment) return { available: false, reason: "not_renewal" };
  const oneTime = ["onboardingFeeMinor", "websiteMinor", "creditMinor", "discountMinor", "subscriptionDiscountMinor"].some((key) => typeof invoice[key] === "number" && (invoice[key] as number) > 0);
  if (oneTime) return { available: false, reason: "one_time_charges" };
  if (invoice.currency !== undefined && invoice.currency !== "JOD") return { available: false, reason: "not_renewal" };
  if (invoice.amountMinor !== input.recurringTermMinor) return { available: false, reason: "amount_changed" };
  const claim = invoice.paymentClaim;
  if (claim && typeof claim === "object" && (claim as Record<string, unknown>).status === "submitted") return { available: false, reason: "payment_sent" };
  const amountCents = filsToUsdCents(input.recurringTermMinor);
  if (amountCents < POLAR_MIN_USD_CENTS) return { available: false, reason: "below_minimum" };
  return { available: true, amountCents };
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
        currency: (str(data.currency, 10) ?? "").toLowerCase(),
        ...(amount !== undefined ? { amount } : {}),
        modifiedAt: time(data.modified_at) ?? time(data.created_at) ?? 0,
      },
    };
  }
  return { kind: "other", type };
}

/**
 * RIVET's auto-pay state from a Polar subscription. `ending`: will not renew
 * (cancelled at period end). `failed`: a renewal charge failed and Polar is
 * retrying, or the subscription is paused. `ended`: no more charges will
 * come. Undefined for a subscription that has not been paid for yet
 * (`incomplete`): nothing changes until it is.
 */
export function cardAutoPayFromSubscription(subscription: Pick<PolarSubscriptionFacts, "status" | "cancelAtPeriodEnd">, eventType?: string): CardAutoPayState | undefined {
  if (eventType === "subscription.revoked") return "ended";
  if (eventType === "subscription.past_due") return "failed";
  switch (subscription.status) {
    case "active":
    case "trialing":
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

/** What RIVET expected the order to charge before tax. */
export function orderAmountMatches(order: Pick<PolarOrderFacts, "currency" | "discountAmount" | "netAmount" | "subtotalAmount">, expectedCents: number): boolean {
  return order.currency === CARD_CHARGE_CURRENCY && order.discountAmount === 0 && order.subtotalAmount === expectedCents && order.netAmount === expectedCents;
}
