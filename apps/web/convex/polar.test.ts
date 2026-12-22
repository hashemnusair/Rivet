import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  cardAutoPayFromSubscription,
  cardChargeFor,
  cardCheckoutAvailability,
  cardFeeCents,
  cardPaymentsOpenTo,
  cardSubscriptionSyncPlan,
  cardTrialDays,
  checkoutRequestBody,
  filsToUsdCents,
  orderAmountMatches,
  parsePolarEvent,
  polarConfig,
  recurringProductRequestBody,
  usdListTermCents,
  type CardCharge,
} from "./polarModel";
import { polarSigningKeys, verifyStandardWebhook } from "./webhookSignature";
import { CARD_PAYMENT_TERMS_VERSION } from "./legalAgreementText";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const DAY = 86_400_000;
const PRO_MONTHLY_FILS = 199_000;
const BASIC_MONTHLY_FILS = 49_000;
/** Pro by card: USD 275.00 + USD 5.50 foreign currency fee (2%) = USD 280.50. */
const PRO_CARD: CardCharge = { baseCents: 27_500, feeCents: 550, totalCents: 28_050, listPriced: true };
/** Basic by card: USD 75.00 + USD 1.50 = USD 76.50. */
const BASIC_CARD: CardCharge = { baseCents: 7_500, feeCents: 150, totalCents: 7_650, listPriced: true };
const SECRET = "polar_whs_test_secret_value";
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-polar-${name}` });

const CONFIGURED_ENV = {
  RIVET_CARD_PAYMENTS_ENABLED: "1",
  POLAR_ACCESS_TOKEN: "polar_oat_test_token",
  POLAR_WEBHOOK_SECRET: SECRET,
  POLAR_ENVIRONMENT: "sandbox",
  POLAR_PRODUCT_ID_MONTHLY: "prod-monthly",
  POLAR_PRODUCT_ID_ANNUAL: "prod-annual",
  POLAR_PRODUCT_ID_ONE_TIME: "prod-one-time",
  RIVET_SITE_URL: "https://app.example.test",
};

function configure(env: Record<string, string> = CONFIGURED_ENV) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

/** Polar's API, answered locally. Every call is recorded; nothing leaves the test. */
function stubPolar(respond: (method: string, path: string, body: Record<string, unknown> | undefined) => { status?: number; body: Record<string, unknown> } = () => ({ body: {} })) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace("https://sandbox-api.polar.sh/v1", "");
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    const answer = respond(init?.method ?? "GET", path, body);
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    calls: () => fetchMock.mock.calls.map(([url, init]) => ({ method: init?.method ?? "GET", path: String(url).replace("https://sandbox-api.polar.sh/v1", ""), body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined })),
  };
}

beforeEach(() => {
  // Scheduled functions (the card sync) run only when a test asks for them.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Seeded = { organizationId: Id<"organizations">; boundary: number; invoiceId: string; cycleKey: string };
type SeedOptions = {
  boundary?: number;
  invoice?: Record<string, unknown> | false;
  status?: "active" | "trial" | "past_due" | "pending_payment" | "suspended";
  plan?: "Basic" | "Pro";
  organization?: Record<string, unknown>;
  /** The gym agreed to the card payment terms (agreement 1.4 or the card panel). Default true; false is a gym on an older agreement. */
  cardTerms?: boolean;
};

async function seed(t: TestConvex<typeof schema>, options: SeedOptions = {}): Promise<Seeded> {
  const boundary = options.boundary ?? Date.now() + 20 * DAY;
  const cycleKey = `subscription:org-card:monthly:${boundary}`;
  const plan = options.plan ?? "Pro";
  const fils = plan === "Pro" ? PRO_MONTHLY_FILS : BASIC_MONTHLY_FILS;
  const organizationId = await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", {
      publicId: "org-card", name: "Card Gym", slug: "card-gym", status: options.status ?? "active", subscriptionPlan: plan, billingInterval: "monthly",
      subscriptionStartedAt: boundary - 30 * DAY, ...(options.status === "pending_payment" ? {} : { currentPeriodEndsAt: boundary }), timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now,
      ...(options.organization ?? {}),
    });
    const branch = await ctx.db.insert("branches", { organizationId, publicId: "branch-card", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "owner-card", authSubject: "clerk-owner-card", email: "owner@card.example", fullName: "Card Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    if (options.cardTerms !== false) await ctx.db.patch(organizationId, { cardPaymentTerms: { termsVersion: CARD_PAYMENT_TERMS_VERSION, source: "agreement", acceptedAt: now, acceptedByUserId: owner, acceptedByName: "Card Owner", agreementReference: "RVT-TEST" } });
    const desk = await ctx.db.insert("users", { publicId: "desk-card", authSubject: "clerk-desk-card", email: "desk@card.example", fullName: "Desk", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: desk, role: "receptionist", branchIds: [branch], branchScope: "selected", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "admin-card", authSubject: "clerk-admin-card", email: "admin@card.example", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId, entityType: "marketplaceGym", publicId: "listing-card", createdAt: now, updatedAt: now, data: { id: "listing-card", name: "Card Gym", targetOrganizationId: "org-card", subscriptionStatus: options.status ?? "active", rivetPlan: plan, billingInterval: "monthly", isPublic: true, branches: [] } });
    if (options.invoice !== false) {
      await ctx.db.insert("domainRecords", { organizationId, entityType: "platformInvoice", publicId: "INV-CARD", createdAt: now, updatedAt: now, data: {
        id: "INV-CARD", gymId: "listing-card", gym: "Card Gym", amountMinor: fils, amount: `JOD ${(fils / 1000).toFixed(3)}`, currency: "JOD", status: "open",
        issuedAt: new Date(boundary - 24 * DAY).toISOString(), dueAt: new Date(boundary - 10 * DAY).toISOString(), periodStart: new Date(boundary).toISOString(), periodEnd: new Date(boundary + 30 * DAY).toISOString(),
        cycleKey, billingInterval: "monthly", lines: [{ key: "base", quantity: 1, amountMinor: fils }], ...(options.invoice ?? {}),
      } });
    }
    return organizationId;
  });
  return { organizationId, boundary, invoiceId: "INV-CARD", cycleKey };
}

function orderPayload(overrides: Record<string, unknown> = {}, metadata: Record<string, unknown> = {}, amount = PRO_CARD.totalCents) {
  return {
    type: "order.paid",
    timestamp: new Date().toISOString(),
    data: {
      id: "order-1", status: "paid", paid: true, billing_reason: "subscription_create", currency: "usd",
      subtotal_amount: amount, discount_amount: 0, net_amount: amount, tax_amount: 0, total_amount: amount,
      customer_id: "cus-1", customer: { id: "cus-1", external_id: "org-card", email: "owner@card.example", name: "Card Owner" },
      subscription_id: "sub-1", product_id: "prod-monthly", created_at: new Date().toISOString(),
      metadata: { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", ...metadata },
      ...overrides,
    },
  };
}

function subscriptionPayload(type: string, overrides: Record<string, unknown> = {}) {
  return {
    type,
    timestamp: new Date().toISOString(),
    data: {
      id: "sub-1", status: "active", cancel_at_period_end: false, current_period_end: new Date(Date.now() + 30 * DAY).toISOString(),
      customer_id: "cus-1", customer: { id: "cus-1", external_id: "org-card" }, product_id: "prod-monthly", currency: "usd", amount: PRO_CARD.totalCents,
      modified_at: new Date().toISOString(), metadata: { rivet_organization_id: "org-card" },
      ...overrides,
    },
  };
}

/** Applies a payload the way the route does after verifying it. */
async function deliver(t: TestConvex<typeof schema>, payload: unknown, webhookId = `msg-${crypto.randomUUID()}`) {
  const event = parsePolarEvent(payload)!;
  return await t.mutation(internal.polar.applyWebhookEvent, {
    webhookId,
    eventType: event.type,
    receivedAt: Date.now(),
    ...(event.kind === "order" ? { order: event.order } : {}),
    ...(event.kind === "subscription" ? { subscription: event.subscription } : {}),
  });
}

/** Signed the way Polar signs: HMAC-SHA256 keyed by the secret's UTF-8 bytes, computed here with Node's own crypto. */
function sign(id: string, timestamp: number, body: string, secret = SECRET): string {
  return `v1,${createHmac("sha256", Buffer.from(secret, "utf8")).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

async function state(t: TestConvex<typeof schema>) {
  return await t.run(async (ctx) => ({
    organization: (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-card")).unique())!,
    listing: (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).collect())[0]!,
    invoices: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).collect(),
    events: await ctx.db.query("paymentProviderEvents").collect(),
    audits: await ctx.db.query("platformAuditEvents").collect(),
    emails: await ctx.db.query("operationalEmailDeliveries").collect(),
    notifications: await ctx.db.query("operationalNotifications").collect(),
    settings: await ctx.db.query("platformSettings").collect(),
  }));
}

const invoiceData = (row: { data: unknown } | undefined) => (row?.data ?? {}) as Record<string, unknown>;

async function checkoutFor(t: TestConvex<typeof schema>) {
  const owner = t.withIdentity({ subject: "clerk-owner-card" });
  return await owner.query(api.domain.query, operation("billing.checkout", { organizationId: "org-card" })) as { card: Record<string, unknown>; invoice?: Record<string, unknown>; accessEndsAt?: string };
}

describe("card prices: US dollars plus the 2% foreign currency fee", () => {
  it("adds the 2% fee, rounded half up to the cent", () => {
    expect(cardFeeCents(7_500)).toBe(150);
    expect(cardFeeCents(27_500)).toBe(550);
    expect(cardFeeCents(25)).toBe(1); // 0.5 cent rounds up
    expect(cardFeeCents(24)).toBe(0);
    expect(() => cardFeeCents(-1)).toThrow();
  });

  it("charges the dollar list price for Basic and Pro, monthly and yearly", () => {
    expect(usdListTermCents("Basic", "monthly")).toBe(7_500);
    expect(usdListTermCents("Pro", "monthly")).toBe(27_500);
    // ASSUMPTION awaiting the owner: a year is 12 months less the 5% annual discount.
    expect(usdListTermCents("Basic", "annual")).toBe(85_500);
    expect(usdListTermCents("Pro", "annual")).toBe(313_500);
    expect(usdListTermCents("Growth", "monthly")).toBeUndefined();
    const line = (fils: number) => [{ key: "base", amountMinor: fils }];
    expect(cardChargeFor({ plan: "Basic", interval: "monthly", lines: line(49_000), amountMinor: 49_000 })).toEqual(BASIC_CARD);
    expect(cardChargeFor({ plan: "Pro", interval: "monthly", lines: line(199_000), amountMinor: 199_000 })).toEqual(PRO_CARD);
    expect(cardChargeFor({ plan: "Basic", interval: "annual", lines: line(558_600), amountMinor: 558_600 })).toEqual({ baseCents: 85_500, feeCents: 1_710, totalCents: 87_210, listPriced: true });
    expect(cardChargeFor({ plan: "Pro", interval: "annual", lines: line(2_268_600), amountMinor: 2_268_600 })).toEqual({ baseCents: 313_500, feeCents: 6_270, totalCents: 319_770, listPriced: true });
  });

  it("converts everything without a dollar price from JOD at the peg, line by line, then adds the fee once", () => {
    expect(filsToUsdCents(709)).toBe(100);
    expect(filsToUsdCents(10_000)).toBe(1_410);
    expect(filsToUsdCents(75_000)).toBe(10_578);
    expect(filsToUsdCents(5_000)).toBe(705);
    // Basic + one members add-on + onboarding fee − promo discount:
    // 75.00 (list) + 14.10 + 105.78 − 7.05 = 187.83; fee 3.76; total 191.59.
    expect(cardChargeFor({
      plan: "Basic", interval: "monthly",
      lines: [{ key: "base", amountMinor: 49_000 }, { key: "members", amountMinor: 10_000 }],
      amountMinor: 49_000 + 10_000 + 75_000 - 5_000, onboardingFeeMinor: 75_000, discountMinor: 5_000,
    })).toEqual({ baseCents: 18_783, feeCents: 376, totalCents: 19_159, listPriced: true });
    // A quoted Pro price and a retired plan have no dollar price.
    expect(cardChargeFor({ plan: "Pro", interval: "monthly", lines: [{ key: "base", amountMinor: 150_000 }], amountMinor: 150_000 })).toEqual({ baseCents: 21_157, feeCents: 423, totalCents: 21_580, listPriced: false });
    expect(cardChargeFor({ plan: "Growth", interval: "monthly", lines: [{ key: "base", amountMinor: 149_000 }], amountMinor: 149_000 })).toEqual({ baseCents: 21_016, feeCents: 420, totalCents: 21_436, listPriced: false });
    // An upgrade credit converts at the peg and comes off before the fee.
    expect(cardChargeFor({ plan: "Pro", interval: "monthly", lines: [{ key: "base", amountMinor: 199_000 }], amountMinor: 199_000 - 75_000, creditMinor: 75_000 })).toEqual({ baseCents: 27_500 - 10_578, feeCents: 338, totalCents: 27_500 - 10_578 + 338, listPriced: true });
    // An old invoice without lines converts its whole total at the peg.
    expect(cardChargeFor({ plan: "Pro", interval: "monthly", amountMinor: 199_000 })).toEqual({ baseCents: 28_068, feeCents: 561, totalCents: 28_629, listPriced: false });
    expect(cardChargeFor({ plan: "Pro", interval: "monthly", amountMinor: 0 })).toBeUndefined();
  });
});

describe("Polar requests and payload rules", () => {
  it("offers card checkout only when every setting is present and the switch is on", () => {
    expect(polarConfig({}).checkoutReady).toBe(false);
    expect(polarConfig(CONFIGURED_ENV)).toMatchObject({ checkoutReady: true, environment: "sandbox", baseUrl: "https://sandbox-api.polar.sh/v1" });
    expect(polarConfig({ ...CONFIGURED_ENV, POLAR_ENVIRONMENT: "" })).toMatchObject({ environment: "production", baseUrl: "https://api.polar.sh/v1" });
    for (const missing of ["RIVET_CARD_PAYMENTS_ENABLED", "POLAR_ACCESS_TOKEN", "POLAR_WEBHOOK_SECRET", "POLAR_PRODUCT_ID_MONTHLY", "POLAR_PRODUCT_ID_ANNUAL", "POLAR_PRODUCT_ID_ONE_TIME"]) {
      expect(polarConfig({ ...CONFIGURED_ENV, [missing]: "" }).checkoutReady).toBe(false);
    }
    expect(polarConfig({ ...CONFIGURED_ENV, RIVET_CARD_PAYMENTS_ENABLED: "true" }).checkoutReady).toBe(false);
  });

  it("opens card payments to every gym, or only to the pilot gyms when the list has entries", () => {
    const open = (list: string | undefined, id: string) => cardPaymentsOpenTo(polarConfig({ ...CONFIGURED_ENV, ...(list === undefined ? {} : { RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS: list }) }), id);
    // Unset or empty: nothing changes, every gym may start card payments.
    expect(polarConfig(CONFIGURED_ENV).pilotOrganizationIds).toEqual([]);
    expect(open(undefined, "org-card")).toBe(true);
    expect(open("", "org-card")).toBe(true);
    expect(open(" , ,, ", "org-card")).toBe(true);
    // Listed and not listed.
    expect(open("org-card", "org-card")).toBe(true);
    expect(open("org-pilot", "org-card")).toBe(false);
    expect(open("org-pilot,org-card", "org-card")).toBe(true);
    // Whitespace around entries is ignored; ids are matched exactly otherwise.
    expect(polarConfig({ ...CONFIGURED_ENV, RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS: "  org-a , ,org-b,  " }).pilotOrganizationIds).toEqual(["org-a", "org-b"]);
    expect(open(" org-pilot ,  org-card  ", "org-card")).toBe(true);
    expect(open("org-car", "org-card")).toBe(false);
    expect(open("ORG-CARD", "org-card")).toBe(false);
    expect(open("org-card", "")).toBe(false);
    // The list never switches card on by itself.
    expect(cardPaymentsOpenTo(polarConfig({ ...CONFIGURED_ENV, RIVET_CARD_PAYMENTS_ENABLED: "", RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS: "org-card" }), "org-card")).toBe(false);
  });

  it("asks Polar for the dollar total on the product, no discounts; a trial only to charge on the renewal date", () => {
    const common = { productId: "prod-monthly", charge: PRO_CARD, organizationPublicId: "org-card", invoiceId: "INV-CARD", cycleKey: "subscription:org-card:monthly:1", successUrl: "https://a/ok", returnUrl: "https://a/back", locale: "ar" as const };
    expect(checkoutRequestBody({ ...common, mode: "now" })).toEqual({
      products: ["prod-monthly"],
      prices: { "prod-monthly": [{ amount_type: "fixed", price_amount: 28_050, price_currency: "usd", tax_behavior: "exclusive" }] },
      currency: "usd",
      external_customer_id: "org-card",
      metadata: { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", rivet_cycle_key: "subscription:org-card:monthly:1", rivet_card_mode: "now", rivet_usd_base_cents: "27500", rivet_usd_fee_cents: "550" },
      allow_discount_codes: false,
      allow_trial: false,
      success_url: "https://a/ok",
      return_url: "https://a/back",
      locale: "ar",
    });
    expect(checkoutRequestBody({ ...common, mode: "scheduled", trialDays: 20 })).toMatchObject({ allow_trial: true, trial_interval: "day", trial_interval_count: 20, metadata: expect.objectContaining({ rivet_card_mode: "scheduled" }) });
    // A trial never applies to a one-time payment.
    expect(checkoutRequestBody({ ...common, productId: "prod-one-time", mode: "one_time", trialDays: 20 })).toMatchObject({ products: ["prod-one-time"], allow_trial: false });
    expect(recurringProductRequestBody({ interval: "monthly", totalCents: 28_050 })).toEqual({
      name: "RIVET subscription, monthly, USD 280.50", recurring_interval: "month", visibility: "private",
      prices: [{ amount_type: "fixed", price_amount: 28_050, price_currency: "usd", tax_behavior: "exclusive" }],
      metadata: { rivet_recurring_price: "monthly:28050" },
    });
  });

  it("counts whole trial days to the renewal date, and charges now when less than 12 hours are left", () => {
    const now = Date.parse("2026-12-18T09:00:00.000Z");
    expect(cardTrialDays({ now, chargeAt: now + 20 * DAY })).toBe(20);
    expect(cardTrialDays({ now, chargeAt: now + 20 * DAY + 11 * 3_600_000 })).toBe(20);
    expect(cardTrialDays({ now, chargeAt: now + 20 * DAY + 13 * 3_600_000 })).toBe(21);
    expect(cardTrialDays({ now, chargeAt: now + 12 * 3_600_000 })).toBe(1);
    expect(cardTrialDays({ now, chargeAt: now + 11 * 3_600_000 })).toBe(0);
    expect(cardTrialDays({ now, chargeAt: now - DAY })).toBe(0);
  });

  it("decides how card pays each invoice", () => {
    const now = Date.parse("2026-12-18T09:00:00.000Z");
    const renewal = { status: "open", cycleKey: "subscription:org:monthly:1", amountMinor: PRO_MONTHLY_FILS, currency: "JOD", periodStart: new Date(now + 20 * DAY).toISOString() };
    const base = { configured: true, canPay: true, organizationStatus: "active", invoice: renewal as Record<string, unknown>, invoiceCharge: PRO_CARD, recurringCharge: PRO_CARD, renewalAt: now + 20 * DAY, now };
    // A renewal paid early: saved now, charged on the renewal date.
    expect(cardCheckoutAvailability(base)).toEqual({ available: true, mode: "scheduled", charge: PRO_CARD, recurring: PRO_CARD, trialDays: 20, firstChargeAt: now + 20 * DAY });
    // Paid late: charged now.
    expect(cardCheckoutAvailability({ ...base, invoice: { ...renewal, periodStart: new Date(now - 2 * DAY).toISOString(), status: "past_due" }, organizationStatus: "past_due" })).toMatchObject({ available: true, mode: "now", trialDays: 0 });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...renewal, status: "past_due" }, organizationStatus: "suspended" })).toMatchObject({ available: true });
    // A first invoice of one plain term renews by card; one with a setup fee or website is paid once.
    const first = { status: "open", cycleKey: "first:org", firstPayment: true, amountMinor: PRO_MONTHLY_FILS, currency: "JOD" };
    expect(cardCheckoutAvailability({ ...base, organizationStatus: "pending_payment", invoice: first })).toMatchObject({ available: true, mode: "now" });
    expect(cardCheckoutAvailability({ ...base, organizationStatus: "pending_payment", invoice: { ...first, onboardingFeeMinor: 150_000, amountMinor: 349_000 }, invoiceCharge: { ...PRO_CARD, totalCents: 50_000 } })).toMatchObject({ available: true, mode: "one_time" });
    // An upgrade is paid once; the new recurring price follows from the next renewal.
    expect(cardCheckoutAvailability({ ...base, invoice: { ...renewal, cycleKey: "upgrade:org:1", planChange: { to: "Pro" } } })).toMatchObject({ available: true, mode: "one_time" });
    // A gym already on card pays any invoice once (it keeps its subscription).
    for (const cardAutoPay of ["active", "ending", "failed"] as const) expect(cardCheckoutAvailability({ ...base, cardAutoPay })).toMatchObject({ available: true, mode: "one_time" });
    expect(cardCheckoutAvailability({ ...base, cardAutoPay: "scheduled", invoice: { ...renewal, cardSchedule: { chargeAt: "x" } } })).toMatchObject({ available: false, reason: "already_scheduled" });
    expect(cardCheckoutAvailability({ ...base, cardAutoPay: "ended" })).toMatchObject({ available: true, mode: "scheduled" });
    // Nothing to pay: turn card auto-pay on for the next renewal date.
    expect(cardCheckoutAvailability({ ...base, invoice: undefined })).toMatchObject({ available: true, mode: "setup", charge: PRO_CARD, trialDays: 20 });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...renewal, status: "paid" }, cardAutoPay: "active" })).toMatchObject({ available: false, reason: "already_on_card" });
    expect(cardCheckoutAvailability({ ...base, invoice: undefined, organizationStatus: "past_due" })).toMatchObject({ available: false, reason: "no_invoice" });
    // Refusals.
    expect(cardCheckoutAvailability({ ...base, configured: false })).toMatchObject({ reason: "not_configured" });
    expect(cardCheckoutAvailability({ ...base, canPay: false })).toMatchObject({ reason: "not_allowed" });
    expect(cardCheckoutAvailability({ ...base, organizationStatus: "cancelled" })).toMatchObject({ reason: "gym_status" });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...renewal, paymentClaim: { status: "submitted" } } })).toMatchObject({ reason: "payment_sent" });
    expect(cardCheckoutAvailability({ ...base, invoiceCharge: undefined })).toMatchObject({ reason: "amount_changed" });
    expect(cardCheckoutAvailability({ ...base, invoiceCharge: { baseCents: 40, feeCents: 1, totalCents: 41, listPriced: false } })).toMatchObject({ reason: "below_minimum" });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...renewal, currency: "USD" } })).toMatchObject({ reason: "not_renewal" });
  });

  it("keeps the Polar subscription on RIVET's price and dates, and stops it when RIVET must", () => {
    const now = Date.parse("2026-12-18T09:00:00.000Z");
    const boundary = now + 20 * DAY;
    const base = { state: "active" as const, subscriptionId: "sub-1", organizationStatus: "active", boundary, providerPeriodEndsAt: boundary, providerAmountCents: 28_050, expectedRecurringCents: 28_050, failedCyclePaidElsewhere: false, endedByRivet: false, now };
    expect(cardSubscriptionSyncPlan(base)).toEqual({});
    expect(cardSubscriptionSyncPlan({ ...base, endedByRivet: true })).toEqual({ revoke: "payment_failed" });
    expect(cardSubscriptionSyncPlan({ ...base, organizationStatus: "suspended" })).toEqual({ revoke: "suspended" });
    expect(cardSubscriptionSyncPlan({ ...base, state: "failed", failedCyclePaidElsewhere: true })).toEqual({ revoke: "paid_elsewhere" });
    expect(cardSubscriptionSyncPlan({ ...base, state: "failed" })).toEqual({});
    // A plan or add-on change: the next renewal charges the new amount.
    expect(cardSubscriptionSyncPlan({ ...base, expectedRecurringCents: 7_650 })).toEqual({ product: { totalCents: 7_650 } });
    expect(cardSubscriptionSyncPlan({ ...base, expectedRecurringCents: 7_650, pendingAmountCents: 7_650 })).toEqual({});
    // Dates: up to a day apart is left alone; more is moved to RIVET's renewal date.
    expect(cardSubscriptionSyncPlan({ ...base, providerPeriodEndsAt: boundary + 20 * 3_600_000 })).toEqual({});
    expect(cardSubscriptionSyncPlan({ ...base, providerPeriodEndsAt: boundary + 2 * DAY })).toEqual({ period: { field: "current_billing_period_end", at: boundary } });
    expect(cardSubscriptionSyncPlan({ ...base, state: "scheduled", providerPeriodEndsAt: boundary - 10 * DAY })).toEqual({ period: { field: "trial_end", at: boundary } });
    for (const state of ["ending", "ended", undefined] as const) expect(cardSubscriptionSyncPlan({ ...base, state, expectedRecurringCents: 7_650 })).toEqual({});
    expect(cardSubscriptionSyncPlan({ ...base, subscriptionId: undefined, endedByRivet: true })).toEqual({});
  });

  it("reads only ids, amounts and states from a webhook body, never names or emails", () => {
    const parsed = parsePolarEvent(orderPayload());
    expect(parsed).toMatchObject({ kind: "order", order: { id: "order-1", externalCustomerId: "org-card", metadataInvoiceId: "INV-CARD", netAmount: PRO_CARD.totalCents, currency: "usd" } });
    expect(JSON.stringify(parsed)).not.toContain("owner@card.example");
    expect(JSON.stringify(parsed)).not.toContain("Card Owner");
    expect(parsePolarEvent(subscriptionPayload("subscription.created", { metadata: { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", rivet_cycle_key: "k" } }))).toMatchObject({ kind: "subscription", subscription: { metadataInvoiceId: "INV-CARD", metadataCycleKey: "k" } });
    expect(parsePolarEvent({ type: "order.paid", data: { id: "x" } })).toEqual({ kind: "other", type: "order.paid" });
    expect(parsePolarEvent({ type: "checkout.updated", data: {} })).toEqual({ kind: "other", type: "checkout.updated" });
    expect(parsePolarEvent("nope")).toBeUndefined();
  });

  it("maps Polar subscription states to card auto-pay", () => {
    expect(cardAutoPayFromSubscription({ status: "trialing", cancelAtPeriodEnd: false })).toBe("scheduled");
    expect(cardAutoPayFromSubscription({ status: "trialing", cancelAtPeriodEnd: true })).toBe("ending");
    expect(cardAutoPayFromSubscription({ status: "active", cancelAtPeriodEnd: false })).toBe("active");
    expect(cardAutoPayFromSubscription({ status: "active", cancelAtPeriodEnd: true }, "subscription.canceled")).toBe("ending");
    expect(cardAutoPayFromSubscription({ status: "past_due", cancelAtPeriodEnd: false })).toBe("failed");
    expect(cardAutoPayFromSubscription({ status: "active", cancelAtPeriodEnd: false }, "subscription.past_due")).toBe("failed");
    expect(cardAutoPayFromSubscription({ status: "active", cancelAtPeriodEnd: false }, "subscription.revoked")).toBe("ended");
    expect(cardAutoPayFromSubscription({ status: "canceled", cancelAtPeriodEnd: false })).toBe("ended");
    expect(cardAutoPayFromSubscription({ status: "unpaid", cancelAtPeriodEnd: false })).toBe("ended");
    expect(cardAutoPayFromSubscription({ status: "incomplete", cancelAtPeriodEnd: false })).toBeUndefined();
  });

  it("matches an order only on currency, no discount and the exact pre-tax amount", () => {
    const order = { currency: "usd", discountAmount: 0, subtotalAmount: 100, netAmount: 100 };
    expect(orderAmountMatches(order, 100)).toBe(true);
    expect(orderAmountMatches({ ...order, currency: "eur" }, 100)).toBe(false);
    expect(orderAmountMatches({ ...order, netAmount: 99 }, 100)).toBe(false);
    expect(orderAmountMatches({ ...order, discountAmount: 1, netAmount: 99 }, 100)).toBe(false);
  });
});

describe("Polar webhook signatures", () => {
  const body = JSON.stringify({ type: "order.paid", data: { id: "o" } });
  const now = () => Math.floor(Date.now() / 1000);

  it("accepts Polar's key: the UTF-8 bytes of the secret, checked against an independent HMAC", () => {
    const ts = now();
    const verified = verifyStandardWebhook(body, { id: "msg_1", timestamp: String(ts), signature: sign("msg_1", ts, body) }, polarSigningKeys(SECRET));
    expect(verified).toEqual({ type: "order.paid", data: { id: "o" } });
  });

  it("verifies fixed vectors computed with openssl for both key forms", () => {
    // printf '%s' 'msg_1.1700000000.{}' | openssl dgst -sha256 -hmac '<key>' -binary | base64
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    try {
      const headers = (signature: string) => ({ id: "msg_1", timestamp: "1700000000", signature });
      const keys = polarSigningKeys("whsec_dGVzdA==");
      // Key = the UTF-8 bytes of "whsec_dGVzdA==" (Polar's original scheme).
      expect(verifyStandardWebhook("{}", headers("v1,pgC4+cI2QlPbMnL9R+hWhkRj8m518AhrlbbjPQlgZc0="), keys)).toEqual({});
      // Key = base64-decoded "dGVzdA==", i.e. "test" (Standard Webhooks).
      expect(verifyStandardWebhook("{}", headers("v1,eKz7HZuFOf10lKa1mJNAK+day2D2tBwSFXr/dvOgJEU="), keys)).toEqual({});
      expect(verifyStandardWebhook("{}", headers("v1,eKz7HZuFOf10lKa1mJNAK+day2D2tBwSFXr/dvOgJEU="), polarSigningKeys("not-the-secret"))).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("also accepts the Standard Webhooks key, the base64 after whsec_, as Polar's SDK does", () => {
    const ts = now();
    const keyBytes = Buffer.from("a-shared-signing-key");
    const secret = `whsec_${keyBytes.toString("base64")}`;
    const signature = `v1,${createHmac("sha256", keyBytes).update(`msg_2.${ts}.${body}`).digest("base64")}`;
    expect(verifyStandardWebhook(body, { id: "msg_2", timestamp: String(ts), signature }, polarSigningKeys(secret))).toBeTruthy();
    // And the UTF-8 form of the same whsec_ secret.
    expect(verifyStandardWebhook(body, { id: "msg_2", timestamp: String(ts), signature: sign("msg_2", ts, body, secret) }, polarSigningKeys(secret))).toBeTruthy();
  });

  it("rejects a wrong secret, a changed body, a stale or future timestamp and missing headers", () => {
    const ts = now();
    const keys = polarSigningKeys(SECRET);
    expect(verifyStandardWebhook(body, { id: "msg_3", timestamp: String(ts), signature: sign("msg_3", ts, body, "other-secret") }, keys)).toBeUndefined();
    expect(verifyStandardWebhook(`${body} `, { id: "msg_3", timestamp: String(ts), signature: sign("msg_3", ts, body) }, keys)).toBeUndefined();
    expect(verifyStandardWebhook(body, { id: "msg_3", timestamp: String(ts - 301), signature: sign("msg_3", ts - 301, body) }, keys)).toBeUndefined();
    expect(verifyStandardWebhook(body, { id: "msg_3", timestamp: String(ts + 301), signature: sign("msg_3", ts + 301, body) }, keys)).toBeUndefined();
    expect(verifyStandardWebhook(body, { id: "", timestamp: String(ts), signature: sign("", ts, body) }, keys)).toBeUndefined();
  });
});

describe("the Polar webhook route", () => {
  it("answers 503 until the secret is set", async () => {
    const t = convexTest(schema, modules);
    const response = await t.fetch("/webhooks/polar", { method: "POST", body: "{}" });
    expect(response.status).toBe(503);
  });

  it("refuses an unsigned or badly signed delivery and settles a signed one once", async () => {
    configure();
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    const body = JSON.stringify(orderPayload({}, { rivet_cycle_key: cycleKey }));
    const ts = Math.floor(Date.now() / 1000);
    expect((await t.fetch("/webhooks/polar", { method: "POST", body })).status).toBe(400);
    expect((await t.fetch("/webhooks/polar", { method: "POST", body, headers: { "webhook-id": "msg_a", "webhook-timestamp": String(ts), "webhook-signature": sign("msg_a", ts, body, "wrong") } })).status).toBe(403);
    expect((await state(t)).invoices[0]!.data).toMatchObject({ status: "open" });
    const headers = { "webhook-id": "msg_a", "webhook-timestamp": String(ts), "webhook-signature": sign("msg_a", ts, body) };
    const first = await t.fetch("/webhooks/polar", { method: "POST", body, headers });
    expect(first.status).toBe(200);
    expect(await first.text()).toBe("applied");
    const again = await t.fetch("/webhooks/polar", { method: "POST", body, headers });
    expect(await again.text()).toBe("duplicate");
    const after = await state(t);
    expect(after.invoices[0]!.data).toMatchObject({ status: "paid", paymentMethod: "card" });
    expect(after.events).toHaveLength(1);
  });
});

describe("settling card payments", () => {
  beforeEach(() => {
    configure();
    stubPolar();
  });

  it("settles a renewal charged now exactly like a confirmed transfer, with the dollar price and fee on record", async () => {
    const t = convexTest(schema, modules);
    const { boundary, cycleKey } = await seed(t);
    expect(await deliver(t, orderPayload({ tax_amount: 1_100, total_amount: PRO_CARD.totalCents + 1_100 }, { rivet_cycle_key: cycleKey }), "msg-1")).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.invoices[0]!.data).toMatchObject({
      status: "paid", paymentReference: "order-1", paymentMethod: "card",
      cardPayment: { provider: "polar", orderId: "order-1", currency: "USD", amountMinor: 29_150, taxAmountMinor: 1_100, baseAmountMinor: 27_500, feeAmountMinor: 550, jodAmountMinor: PRO_MONTHLY_FILS, recurring: true },
    });
    expect(after.organization).toMatchObject({ status: "active", currentPeriodEndsAt: boundary + 30 * DAY, cardAutoPay: "active", cardAutoPayAmountCents: 28_050, polarCustomerId: "cus-1", polarSubscriptionId: "sub-1" });
    const audit = after.audits.find((event) => event.action === "invoice.card_payment");
    expect(audit).toMatchObject({ actorPublicId: "system:polar", entityPublicId: "INV-CARD", correlationId: "polar:msg-1", after: expect.objectContaining({ status: "paid", paymentReference: "order-1", paymentMethod: "card" }) });
    expect(audit).not.toHaveProperty("actorUserId");
    expect(after.emails.filter((row) => row.kind === "platform_invoice_paid").map((row) => row.dedupeKey)).toEqual(["polar.order.paid:INV-CARD:order-1"]);
    const paidEmail = after.emails.find((row) => row.kind === "platform_invoice_paid")!;
    expect(paidEmail).toMatchObject({ templateVersion: "platform-invoice-paid-card-v1" });
    expect(paidEmail.text).toContain("We received your card payment for this RIVET invoice.");
    expect(after.events).toEqual([expect.objectContaining({ provider: "polar", webhookId: "msg-1", outcome: "applied", providerObjectId: "order-1", invoicePublicId: "INV-CARD" })]);

    // A redelivery and a second delivery of the same order change nothing.
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }), "msg-1")).toEqual({ outcome: "duplicate" });
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }), "msg-2")).toEqual({ outcome: "ignored", detail: "order_already_applied" });
    const final = await state(t);
    expect(final.organization.currentPeriodEndsAt).toBe(boundary + 30 * DAY);
    expect(final.audits.filter((event) => event.action === "invoice.card_payment")).toHaveLength(1);
    expect(final.emails.filter((row) => row.kind === "platform_invoice_paid")).toHaveLength(1);
  });

  const rejections: Array<[string, Record<string, unknown>, Record<string, unknown>, string]> = [
    ["a different amount", { subtotal_amount: PRO_CARD.totalCents - 1, net_amount: PRO_CARD.totalCents - 1, total_amount: PRO_CARD.totalCents - 1 }, {}, "amount_mismatch"],
    ["the amount without the fee", { subtotal_amount: 27_500, net_amount: 27_500, total_amount: 27_500 }, {}, "amount_mismatch"],
    ["the old pegged amount", { subtotal_amount: 28_068, net_amount: 28_068, total_amount: 28_068 }, {}, "amount_mismatch"],
    ["another currency", { currency: "eur" }, {}, "amount_mismatch"],
    ["a discount", { discount_amount: 100, net_amount: PRO_CARD.totalCents - 100 }, {}, "amount_mismatch"],
    ["an unknown gym", { customer: { id: "cus-1", external_id: "org-elsewhere" } }, { rivet_organization_id: "org-elsewhere" }, "unknown_organization"],
    ["metadata naming another gym", {}, { rivet_organization_id: "org-other" }, "organization_mismatch"],
    ["another product", { product_id: "prod-unknown" }, {}, "unknown_product"],
    ["a one-time payment on the subscription product", { billing_reason: "purchase", product_id: "prod-monthly" }, {}, "unknown_product"],
    ["a subscription on the one-time product", { product_id: "prod-one-time" }, {}, "unknown_product"],
    ["an unknown invoice", {}, { rivet_invoice_id: "INV-NOPE" }, "unknown_invoice"],
    ["another cycle", {}, { rivet_cycle_key: "subscription:org-card:monthly:1" }, "cycle_mismatch"],
  ];
  for (const [label, overrides, metadata, detail] of rejections) {
    it(`refuses ${label}, leaves the invoice unpaid and tells RIVET staff`, async () => {
      const t = convexTest(schema, modules);
      const { cycleKey } = await seed(t);
      expect(await deliver(t, orderPayload(overrides, { rivet_cycle_key: cycleKey, ...metadata }))).toEqual({ outcome: "rejected", detail });
      const after = await state(t);
      expect(after.invoices[0]!.data).toMatchObject({ status: "open" });
      expect(after.organization.cardAutoPay).toBeUndefined();
      expect(after.audits.filter((event) => event.action === "invoice.card_payment")).toHaveLength(0);
      expect(after.notifications.filter((row) => row.kind === "platform_card_payment_attention").length).toBeGreaterThan(0);
      expect(after.events).toEqual([expect.objectContaining({ outcome: "rejected", detail })]);
    });
  }

  it("ignores unpaid orders and billing reasons RIVET does not settle", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    expect(await deliver(t, orderPayload({ paid: false, status: "pending" }, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "ignored", detail: "order_not_paid" });
    expect(await deliver(t, orderPayload({ billing_reason: "subscription_update" }, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "ignored", detail: "unsupported_billing_reason" });
    expect(invoiceData((await state(t)).invoices[0])).toMatchObject({ status: "open" });
  });

  it("never pays an invoice twice: a card charge on an invoice RIVET already confirmed is flagged", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    const admin = t.withIdentity({ subject: "clerk-admin-card" });
    await admin.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-CARD", reference: "CLIQ-1", reason: "CliQ received." }));
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "rejected", detail: "invoice_already_paid" });
    expect((await state(t)).invoices[0]!.data).toMatchObject({ status: "paid", paymentReference: "CLIQ-1" });
  });

  it("a card payment on an invoice the gym also sent transfer details for takes it off the confirmation queue and asks staff to give the transfer back (SUB-13)", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t, { invoice: { paymentClaim: { status: "submitted", method: "cliq", reference: "C-1", payerName: "Owner", paidOn: "2026-12-01", amountMinor: PRO_MONTHLY_FILS, submittedAt: new Date().toISOString() } } });
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(invoiceData(after.invoices[0])).toMatchObject({ status: "paid", paymentMethod: "card", paymentClaim: expect.objectContaining({ status: "superseded_by_card", supersededAt: expect.any(String) }) });
    expect(after.notifications.filter((row) => row.dedupeKey === "polar-return-transfer:INV-CARD").length).toBeGreaterThan(0);
  });

  it("paying never makes a gym public that the owner hid, and restores a suspended gym to what it was (SUB-12)", async () => {
    const hidden = convexTest(schema, modules);
    const first = await seed(hidden);
    await hidden.run(async (ctx) => {
      const listing = (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).collect())[0]!;
      await ctx.db.patch(listing._id, { data: { ...(listing.data as Record<string, unknown>), isPublic: false } });
    });
    await deliver(hidden, orderPayload({}, { rivet_cycle_key: first.cycleKey }));
    expect((await state(hidden)).listing.data).toMatchObject({ isPublic: false });

    const suspended = convexTest(schema, modules);
    const second = await seed(suspended, { status: "suspended" });
    await suspended.run(async (ctx) => {
      const listing = (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).collect())[0]!;
      await ctx.db.patch(listing._id, { data: { ...(listing.data as Record<string, unknown>), isPublic: false, publicBeforeSuspension: true } });
    });
    await deliver(suspended, orderPayload({}, { rivet_cycle_key: second.cycleKey }));
    const restored = await state(suspended);
    expect(restored.organization.status).toBe("active");
    expect(restored.listing.data).toMatchObject({ isPublic: true });
  });

  it("paying never publishes a gym's public page: a gym that has not published stays unpublished (ONB-01)", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    await t.run(async (ctx) => {
      const listing = (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).collect())[0]!;
      await ctx.db.patch(listing._id, { data: { ...(listing.data as Record<string, unknown>), profilePublished: false } });
    });
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    expect((await state(t)).listing.data).toMatchObject({ profilePublished: false });
  });

  it("settles each card renewal under the job's cycle key, so the hourly job never raises the cycle again", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    const t = convexTest(schema, modules);
    const { boundary, cycleKey } = await seed(t);
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    const nextBoundary = boundary + 30 * DAY;
    expect(await deliver(t, orderPayload({ id: "order-2", billing_reason: "subscription_cycle", metadata: {} }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    const renewal = after.invoices.find((row) => invoiceData(row).cycleKey === `subscription:org-card:monthly:${nextBoundary}`);
    expect(renewal?.data).toMatchObject({ status: "paid", paymentMethod: "card", amountMinor: PRO_MONTHLY_FILS, issuedBy: "card_auto_pay", periodStart: new Date(nextBoundary).toISOString(), cardPayment: expect.objectContaining({ amountMinor: 28_050, baseAmountMinor: 27_500, feeAmountMinor: 550 }) });
    expect(after.organization.currentPeriodEndsAt).toBe(Date.parse(invoiceData(renewal).periodEnd as string));
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: nextBoundary - DAY })).toMatchObject({ invoicesCreated: 0 });
    expect((await state(t)).invoices).toHaveLength(2);
  });

  it("recovers a missed renewal once, even if the real webhook arrives later", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { boundary: Date.now() - DAY, organization: { polarSubscriptionId: "sub-1", cardAutoPay: "active" } });
    const renewal = orderPayload({ id: "missed", billing_reason: "subscription_cycle", metadata: {} });
    const provider = stubPolar(() => ({ body: { items: [
      renewal.data,
      { ...renewal.data, id: "old", created_at: new Date(Date.now() - 32 * DAY).toISOString() },
      { ...renewal.data, id: "another", subscription_id: "elsewhere" },
      { ...renewal.data, id: "wrong-gym", customer: { id: "cus-2", external_id: "different-gym" } },
      { ...renewal.data, id: "refund", refunded_amount: 1 },
    ] } }));
    expect(await t.action(internal.polar.reconcileCardOrders, {})).toEqual({ checked: 1, replayed: 1 });
    expect(provider.calls()[0]).toMatchObject({ method: "GET", path: "/orders/?subscription_id=sub-1&status=paid&sorting=-created_at&limit=5" });
    const paid = await state(t);
    expect(paid.invoices).toHaveLength(1);
    expect(paid.invoices[0]!.data).toMatchObject({ status: "paid", paymentReference: "missed" });
    expect(paid.events.map(event => event.providerObjectId)).toEqual(["missed"]);
    expect(await t.action(internal.polar.reconcileCardOrders, {})).toEqual({ checked: 1, replayed: 0 });
    expect(await deliver(t, renewal)).toMatchObject({ outcome: "ignored", detail: "order_already_applied" });
    const after = await state(t);
    expect(after.invoices).toHaveLength(1);
    expect(after.organization.currentPeriodEndsAt).toBe(paid.organization.currentPeriodEndsAt);
  });

  it("does not reapply a rejected payment or silently accept a failed provider lookup", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { boundary: Date.now() - DAY, organization: { polarSubscriptionId: "sub-1", cardAutoPay: "active" } });
    const disputed = orderPayload({ id: "review", billing_reason: "subscription_cycle", metadata: {} }, {}, 100);
    expect(await deliver(t, disputed)).toMatchObject({ outcome: "rejected", detail: "amount_mismatch" });
    stubPolar(() => ({ body: { items: [disputed.data] } }));
    expect(await t.action(internal.polar.reconcileCardOrders, {})).toEqual({ checked: 1, replayed: 0 });
    expect((await state(t)).events).toHaveLength(1);
    stubPolar(() => ({ status: 503, body: { message: "fixture detail" } }));
    const logger = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(t.action(internal.polar.reconcileCardOrders, {})).rejects.toThrow("Card order recovery failed for 1 checks.");
      expect(JSON.stringify(logger.mock.calls)).not.toMatch(/sub-1|fixture detail/);
    } finally {
      logger.mockRestore();
    }
  });

  it("refuses a renewal from a subscription RIVET does not have on record", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    expect(await deliver(t, orderPayload({ id: "order-9", billing_reason: "subscription_cycle", subscription_id: "sub-other" }))).toEqual({ outcome: "rejected", detail: "subscription_mismatch" });
  });

  it("never settles a renewal at a price RIVET no longer charges, but raises its invoice flagged for review so the gym is not locked out (SUB-05)", async () => {
    const t = convexTest(schema, modules);
    const { boundary, cycleKey } = await seed(t);
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    expect(await deliver(t, orderPayload({ id: "order-3", billing_reason: "subscription_cycle", subtotal_amount: 100, net_amount: 100, total_amount: 100 }))).toEqual({ outcome: "rejected", detail: "amount_mismatch" });
    const after = await state(t);
    expect(after.invoices).toHaveLength(2);
    const flagged = after.invoices.find((row) => invoiceData(row).cycleKey === `subscription:org-card:monthly:${boundary + 30 * DAY}`);
    expect(invoiceData(flagged)).toMatchObject({ status: "open", cardReview: expect.objectContaining({ orderId: "order-3", reason: "amount_mismatch", amountMinor: 100 }) });
    expect(after.organization.status).toBe("active");
  });

  it("lets a platform operator clear a flagged card payment with a reason, and nobody else (SUB-03)", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { invoice: { cardReview: { orderId: "order-x", amountMinor: 100, currency: "USD", reason: "amount_mismatch", at: new Date().toISOString() } } });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    const admin = t.withIdentity({ subject: "clerk-admin-card" });
    await expect(owner.mutation(api.domain.mutate, operation("platform.invoice.card_review_clear", { invoiceId: "INV-CARD", reason: "Looked at it." }))).rejects.toBeTruthy();
    await expect(admin.mutation(api.domain.mutate, operation("platform.invoice.card_review_clear", { invoiceId: "INV-CARD", reason: "" }))).rejects.toBeTruthy();
    await admin.mutation(api.domain.mutate, operation("platform.invoice.card_review_clear", { invoiceId: "INV-CARD", reason: "Refunded in Polar." }));
    const after = await state(t);
    expect(invoiceData(after.invoices[0]).cardReview).toBeUndefined();
    expect(after.audits.map((event) => event.action)).toContain("invoice.card_review_cleared");
  });

  it("a paid upgrade that can no longer settle is flagged for review, not thrown back at Polar (SUB-06)", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { plan: "Basic", invoice: { cycleKey: "upgrade:org-card:1", planChange: { from: "Basic", to: "Pro" }, amountMinor: 199_000, lines: [{ key: "base", quantity: 1, amountMinor: 199_000 }] } });
    // The plan changed while the gym was on the card page, so the quote no longer fits.
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-card")).unique())!;
      await ctx.db.patch(organization._id, { subscriptionPlan: "Pro" });
    });
    const result = await deliver(t, orderPayload({ billing_reason: "purchase", subscription_id: null, product_id: "prod-one-time" }, { rivet_cycle_key: "upgrade:org-card:1", rivet_card_mode: "one_time" }));
    expect(result).toEqual({ outcome: "rejected", detail: "settlement_failed" });
    const after = await state(t);
    expect(invoiceData(after.invoices[0])).toMatchObject({ status: "open", cardReview: expect.objectContaining({ reason: "settlement_failed" }) });
    expect(after.notifications.some((row) => row.dedupeKey === "polar-charge-not-applied:order-1")).toBe(true);
  });

  it("follows the subscription: ending, back on, failed, ended, and ignores stale events", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    const at = (offset: number) => new Date(Date.now() + offset).toISOString();
    expect(await deliver(t, subscriptionPayload("subscription.canceled", { cancel_at_period_end: true, modified_at: at(1_000) }))).toEqual({ outcome: "applied" });
    expect((await state(t)).organization.cardAutoPay).toBe("ending");
    expect(await deliver(t, subscriptionPayload("subscription.uncanceled", { modified_at: at(2_000) }))).toEqual({ outcome: "applied" });
    expect((await state(t)).organization.cardAutoPay).toBe("active");
    expect(await deliver(t, subscriptionPayload("subscription.canceled", { cancel_at_period_end: true, modified_at: at(1_500) }))).toEqual({ outcome: "ignored", detail: "stale_event" });
    expect(await deliver(t, subscriptionPayload("subscription.past_due", { status: "past_due", modified_at: at(3_000) }))).toEqual({ outcome: "applied" });
    expect((await state(t)).organization.cardAutoPay).toBe("failed");
    expect(await deliver(t, subscriptionPayload("subscription.revoked", { status: "canceled", modified_at: at(4_000) }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.organization.cardAutoPay).toBe("ended");
    expect(after.audits.map((event) => event.action)).toEqual(expect.arrayContaining(["subscription.card_auto_pay.ending", "subscription.card_auto_pay.active", "subscription.card_auto_pay.failed", "subscription.card_auto_pay.ended"]));
    expect(await deliver(t, subscriptionPayload("subscription.updated", { customer: { id: "cus-x", external_id: "org-nobody" }, metadata: {} }))).toEqual({ outcome: "ignored", detail: "unknown_organization" });
    expect(await deliver(t, subscriptionPayload("subscription.updated", { product_id: "prod-unknown" }))).toEqual({ outcome: "ignored", detail: "unknown_product" });
    expect(await deliver(t, { type: "checkout.updated", data: {} })).toEqual({ outcome: "ignored", detail: "unhandled_event" });
  });
});

describe("a renewal paid early: the card is charged on the renewal date", () => {
  beforeEach(() => configure());

  /** The owner's checkout finished: Polar's trial subscription, and its zero trial order. */
  async function schedule(t: TestConvex<typeof schema>, seeded: Seeded) {
    const metadata = { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", rivet_cycle_key: seeded.cycleKey, rivet_card_mode: "scheduled" };
    expect(await deliver(t, subscriptionPayload("subscription.created", { status: "trialing", current_period_end: new Date(seeded.boundary).toISOString(), metadata }))).toEqual({ outcome: "applied" });
    expect(await deliver(t, orderPayload({ subtotal_amount: 0, net_amount: 0, total_amount: 0 }, { rivet_cycle_key: seeded.cycleKey }, 0))).toEqual({ outcome: "ignored", detail: "trial_started" });
  }

  it("opens a checkout that saves the card and first charges it on the renewal date", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey, boundary } = await seed(t);
    const polar = stubPolar(() => ({ status: 201, body: { id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1", status: "open" } }));
    const checkout = await checkoutFor(t);
    expect(checkout.card).toMatchObject({ available: true, mode: "scheduled", invoiceId: "INV-CARD", amountCents: 28_050, baseCents: 27_500, feeCents: 550, feeBasisPoints: 200, listPriced: true, trialDays: 20, chargeCurrency: "USD", lockoutDays: 3, canManage: false });
    expect(Date.parse(String(checkout.card.firstChargeAt))).toBeCloseTo(boundary, -5);
    expect(checkout.card).not.toHaveProperty("jodFilsPerUsd");
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    expect(await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" }, correlationId: "cor-card" })).toEqual({ checkoutUrl: "https://sandbox.polar.sh/checkout/chk-1" });
    const [call] = polar.calls();
    expect(call).toMatchObject({ method: "POST", path: "/checkouts/" });
    expect(polar.fetchMock.mock.calls[0]![1]?.headers).toMatchObject({ Authorization: "Bearer polar_oat_test_token", "Polar-Version": "2026-10" });
    expect(call!.body).toMatchObject({
      products: ["prod-monthly"],
      prices: { "prod-monthly": [{ amount_type: "fixed", price_amount: 28_050, price_currency: "usd", tax_behavior: "exclusive" }] },
      allow_trial: true, trial_interval: "day", trial_interval_count: 20,
      external_customer_id: "org-card",
      metadata: { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", rivet_cycle_key: cycleKey, rivet_card_mode: "scheduled", rivet_usd_base_cents: "27500", rivet_usd_fee_cents: "550" },
      success_url: "https://app.example.test/billing?card=returned&checkout_id={CHECKOUT_ID}",
    });
    const after = await state(t);
    // Opening a checkout pays nothing.
    expect(after.invoices[0]!.data).toMatchObject({ status: "open", cardCheckout: { checkoutId: "chk-1", mode: "scheduled", baseMinor: 27_500, feeMinor: 550, amountMinor: 28_050 } });
    expect(after.audits).toEqual([expect.objectContaining({ action: "invoice.card_checkout_started", actorPublicId: "owner-card" })]);
  });

  it("scheduled → charged on the renewal date → invoice paid and the term moves on", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    stubPolar();
    const t = convexTest(schema, modules);
    const seeded = await seed(t);
    await schedule(t, seeded);
    let after = await state(t);
    expect(after.organization).toMatchObject({ cardAutoPay: "scheduled", polarSubscriptionId: "sub-1", cardAutoPayPeriodEndsAt: seeded.boundary });
    expect(after.invoices[0]!.data).toMatchObject({ status: "open", cardSchedule: { subscriptionId: "sub-1", chargeAt: new Date(seeded.boundary).toISOString(), currency: "USD", baseMinor: 27_500, feeMinor: 550, amountMinor: 28_050 } });
    expect(after.audits.map((event) => event.action)).toEqual(expect.arrayContaining(["subscription.card_auto_pay.scheduled", "invoice.card_scheduled"]));
    // The payment page says when and how much, and offers nothing else to pay.
    const checkout = await checkoutFor(t);
    expect(checkout.card).toMatchObject({ available: false, reason: "already_scheduled", autoPay: "scheduled", scheduledChargeAt: new Date(seeded.boundary).toISOString(), scheduledAmountCents: 28_050, canManage: true });
    // No pay-us reminder, no past due while the card waits, even past the manual due date.
    for (const now of [seeded.boundary - 7 * DAY, seeded.boundary - 10 * DAY, seeded.boundary - DAY]) {
      expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now })).toMatchObject({ invoicesCreated: 0, markedPastDue: 0, suspended: 0 });
    }
    after = await state(t);
    expect(after.invoices[0]!.data).toMatchObject({ status: "open" });
    // Only the notice that the card is about to be charged.
    expect(after.emails.map((row) => row.kind)).toEqual(["platform_card_renewal_reminder"]);
    // Polar's first charge, on the renewal date.
    expect(await deliver(t, orderPayload({ id: "order-cycle", billing_reason: "subscription_cycle", metadata: {} }))).toEqual({ outcome: "applied" });
    after = await state(t);
    expect(after.invoices).toHaveLength(1);
    expect(after.invoices[0]!.data).toMatchObject({ status: "paid", paymentMethod: "card", cardPayment: expect.objectContaining({ orderId: "order-cycle", amountMinor: 28_050, baseAmountMinor: 27_500, feeAmountMinor: 550 }) });
    expect(after.organization).toMatchObject({ status: "active", cardAutoPay: "active", currentPeriodEndsAt: seeded.boundary + 30 * DAY });
  });

  it("scheduled → the charge fails → the gym keeps working for 3 days, then access stops and card auto-pay ends", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    const polar = stubPolar();
    const t = convexTest(schema, modules);
    const seeded = await seed(t, { boundary: Date.now() + DAY });
    await schedule(t, seeded);
    expect(await deliver(t, subscriptionPayload("subscription.past_due", { status: "past_due", current_period_end: new Date(seeded.boundary).toISOString(), modified_at: new Date(Date.now() + 1_000).toISOString() }))).toEqual({ outcome: "applied" });
    const lockoutAt = seeded.boundary + 3 * DAY;
    let after = await state(t);
    expect(after.organization).toMatchObject({ cardAutoPay: "failed", cardAutoPayFailedBoundary: seeded.boundary, status: "active" });
    // The same invoice, now due the day access stops, no longer waiting for the card.
    expect(after.invoices).toHaveLength(1);
    expect(after.invoices[0]!.data).toMatchObject({ status: "open", dueAt: new Date(lockoutAt).toISOString(), cardFailed: expect.objectContaining({ lockoutAt: new Date(lockoutAt).toISOString() }) });
    expect(invoiceData(after.invoices[0])).not.toHaveProperty("cardSchedule");
    expect(after.emails.map((row) => row.kind)).toEqual(["platform_card_payment_failed"]);
    expect(after.emails[0]!.text).toContain("We could not charge your card for your RIVET renewal.");
    expect(after.emails[0]!.text).toContain("We may try your card once more before the date below.");
    expect(after.emails[0]!.text).toContain("update your card with Manage card on your payment page and it is charged straight away");
    // The warning names the day access stops, and the invoice can be paid by card now.
    const checkout = await checkoutFor(t);
    expect(checkout.card).toMatchObject({ autoPay: "failed", lockoutAt: new Date(lockoutAt).toISOString(), available: true, mode: "one_time", amountCents: 28_050 });
    const notice = await t.run(async (ctx) => {
      const { billingNotice } = await import("./platformCommerce");
      return await billingNotice(ctx, (await ctx.db.get(seeded.organizationId))!, seeded.boundary + DAY);
    });
    expect(notice).toMatchObject({ state: "overdue", cardFailed: true, invoiceId: "INV-CARD", accessEndsAt: new Date(lockoutAt).toISOString() });
    // Nothing happens before the lockout day.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: lockoutAt - 1 })).toMatchObject({ markedPastDue: 0, suspended: 0 });
    expect((await state(t)).organization.status).toBe("active");
    // Day 3: suspended, card auto-pay ends, Polar is told to stop.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: lockoutAt })).toMatchObject({ markedPastDue: 1, suspended: 1 });
    after = await state(t);
    expect(after.organization).toMatchObject({ status: "suspended", cardAutoPayEndedReason: "payment_failed" });
    expect(after.listing.data).toMatchObject({ subscriptionStatus: "suspended", isPublic: false });
    expect(after.emails.find((row) => row.kind === "platform_subscription_suspended")?.text).toContain("not paid within 3 days of your renewal date");
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(polar.calls()).toEqual(expect.arrayContaining([expect.objectContaining({ method: "DELETE", path: "/subscriptions/sub-1" })]));
    after = await state(t);
    expect(after.organization).toMatchObject({ cardAutoPay: "ended", cardAutoPayEndedReason: "payment_failed" });
    expect(after.audits.map((event) => event.action)).toContain("subscription.card_auto_pay.revoked");
    // Polar's own events for the stopped subscription keep RIVET's reason.
    expect(await deliver(t, subscriptionPayload("subscription.past_due", { status: "past_due", modified_at: new Date(Date.now() + 5_000).toISOString() }))).toEqual({ outcome: "ignored", detail: "ended_by_rivet" });
    expect(await deliver(t, subscriptionPayload("subscription.revoked", { status: "canceled", modified_at: new Date(Date.now() + 6_000).toISOString() }))).toEqual({ outcome: "applied" });
    expect((await state(t)).organization).toMatchObject({ cardAutoPay: "ended", cardAutoPayEndedReason: "payment_failed" });
    // The suspended gym can still pay by card (or CliQ/bank); paying brings it back.
    const suspendedCheckout = await checkoutFor(t);
    expect(suspendedCheckout.card).toMatchObject({ available: true, endedReason: "payment_failed" });
    const admin = t.withIdentity({ subject: "clerk-admin-card" });
    await admin.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-CARD", reference: "CLIQ-LATE", reason: "CliQ after the card failed." }));
    expect((await state(t)).organization.status).toBe("active");
  });

  it("scheduled → the owner stops it in the portal before the renewal date → back to CliQ or bank transfer with 14 days", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    stubPolar();
    const t = convexTest(schema, modules);
    const seeded = await seed(t);
    await schedule(t, seeded);
    const stoppedAt = Date.now();
    expect(await deliver(t, subscriptionPayload("subscription.canceled", { status: "trialing", cancel_at_period_end: true, current_period_end: new Date(seeded.boundary).toISOString(), modified_at: new Date(stoppedAt + 1_000).toISOString() }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.organization.cardAutoPay).toBe("ending");
    const invoice = invoiceData(after.invoices[0]);
    expect(invoice).not.toHaveProperty("cardSchedule");
    expect(invoice).toMatchObject({ status: "open", cardScheduleEnded: expect.objectContaining({ subscriptionId: "sub-1", reason: "cancelled" }) });
    // 20 days were left: the agreement's 14 days from today beat 10 days before the renewal date.
    expect(Date.parse(String(invoice.dueAt))).toBeGreaterThanOrEqual(stoppedAt + 14 * DAY);
    expect(Date.parse(String(invoice.dueAt))).toBeLessThan(stoppedAt + 14 * DAY + 60_000);
    expect(after.audits.map((event) => event.action)).toContain("invoice.card_schedule_ended");
    // Manual rules from here: reminders before the due date, and no 3-day lockout.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: seeded.boundary + 3 * DAY })).toMatchObject({ suspended: 0 });
    expect((await state(t)).organization.status).not.toBe("suspended");
  });

  it("turns card auto-pay on with nothing to pay: the card is saved and the first renewal creates and pays its invoice", async () => {
    stubPolar(() => ({ status: 201, body: { id: "chk-setup", url: "https://sandbox.polar.sh/checkout/chk-setup" } }));
    const t = convexTest(schema, modules);
    const { boundary } = await seed(t, { invoice: false });
    const checkout = await checkoutFor(t);
    expect(checkout.card).toMatchObject({ available: true, mode: "setup", amountCents: 28_050, trialDays: 20 });
    expect(checkout.card).not.toHaveProperty("invoiceId");
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await owner.action(api.polar.startCardCheckout, { input: { setup: true, organizationId: "org-card" } });
    const body = JSON.parse(String((vi.mocked(fetch).mock.calls[0]![1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toMatchObject({ allow_trial: true, trial_interval_count: 20, metadata: expect.objectContaining({ rivet_cycle_key: `subscription:org-card:monthly:${boundary}`, rivet_card_mode: "setup" }) });
    expect(body.metadata).not.toHaveProperty("rivet_invoice_id");
    expect((await state(t)).audits).toEqual([expect.objectContaining({ action: "invoice.card_checkout_started", entityType: "platform_gym" })]);
    // Polar saves the card (a trial to the renewal date), then charges it on that date.
    expect(await deliver(t, subscriptionPayload("subscription.created", { status: "trialing", current_period_end: new Date(boundary).toISOString() }))).toEqual({ outcome: "applied" });
    expect(await deliver(t, orderPayload({ id: "order-first-cycle", billing_reason: "subscription_cycle", metadata: {} }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.invoices).toHaveLength(1);
    expect(after.invoices[0]!.data).toMatchObject({ status: "paid", issuedBy: "card_auto_pay", periodStart: new Date(boundary).toISOString() });
    expect(after.organization).toMatchObject({ cardAutoPay: "active", currentPeriodEndsAt: Date.parse(String(invoiceData(after.invoices[0]).periodEnd)) });
  });
});

describe("first invoices, upgrades and plan changes by card", () => {
  beforeEach(() => configure());

  it("pays a gym's first invoice by card, opens its workspace and renews by card", async () => {
    stubPolar(() => ({ status: 201, body: { id: "chk-first", url: "https://sandbox.polar.sh/checkout/chk-first" } }));
    const t = convexTest(schema, modules);
    await seed(t, { status: "pending_payment", invoice: { cycleKey: "first:org-card", firstPayment: true } });
    const checkout = await checkoutFor(t);
    expect(checkout.card).toMatchObject({ available: true, mode: "now", amountCents: 28_050, trialDays: 0 });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } });
    expect(JSON.parse(String((vi.mocked(fetch).mock.calls[0]![1] as RequestInit).body))).toMatchObject({ products: ["prod-monthly"], allow_trial: false });
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: "first:org-card" }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.invoices[0]!.data).toMatchObject({ status: "paid", paymentMethod: "card" });
    expect(after.organization).toMatchObject({ status: "active", cardAutoPay: "active", polarSubscriptionId: "sub-1", cardAutoPayAmountCents: 28_050 });
  });

  it("pays a first invoice with a setup fee once, on the one-time product, without saving a subscription", async () => {
    stubPolar(() => ({ status: 201, body: { id: "chk-once", url: "https://sandbox.polar.sh/checkout/chk-once" } }));
    const t = convexTest(schema, modules);
    await seed(t, { status: "pending_payment", invoice: { cycleKey: "first:org-card", firstPayment: true, onboardingFeeMinor: 150_000, amountMinor: 349_000, subtotalMinor: 349_000 } });
    // 275.00 + 211.57 setup fee = 486.57; fee 9.73; total 496.30.
    const checkout = await checkoutFor(t);
    expect(checkout.card).toMatchObject({ available: true, mode: "one_time", baseCents: 48_657, feeCents: 973, amountCents: 49_630, recurringCents: 28_050 });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } });
    expect(JSON.parse(String((vi.mocked(fetch).mock.calls[0]![1] as RequestInit).body))).toMatchObject({ products: ["prod-one-time"], prices: { "prod-one-time": [expect.objectContaining({ price_amount: 49_630 })] }, allow_trial: false });
    expect(await deliver(t, orderPayload({ billing_reason: "purchase", product_id: "prod-one-time", subscription_id: null }, { rivet_cycle_key: "first:org-card" }, 49_630))).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.invoices[0]!.data).toMatchObject({ status: "paid", paymentMethod: "card", cardPayment: expect.objectContaining({ amountMinor: 49_630, baseAmountMinor: 48_657, feeAmountMinor: 973, recurring: false }) });
    expect(after.organization.status).toBe("active");
    // Paid once: no card auto-pay until the owner turns it on.
    expect(after.organization.cardAutoPay).toBeUndefined();
    expect(after.organization.polarSubscriptionId).toBeUndefined();
  });

  it("pays an upgrade once by card; a gym on card auto-pay keeps its subscription", async () => {
    stubPolar(() => ({ status: 201, body: { id: "chk-up", url: "https://sandbox.polar.sh/checkout/chk-up" } }));
    const t = convexTest(schema, modules);
    await seed(t, { plan: "Basic", invoice: { cycleKey: "upgrade:org-card:1", planChange: { from: "Basic", to: "Pro" }, amountMinor: 199_000, lines: [{ key: "base", quantity: 1, amountMinor: 199_000 }] }, organization: { cardAutoPay: "active", polarCustomerId: "cus-1", polarSubscriptionId: "sub-1", cardAutoPayAmountCents: 7_650 } });
    const checkout = await checkoutFor(t);
    // The upgrade's plan line is the new plan at its dollar price.
    expect(checkout.card).toMatchObject({ available: true, mode: "one_time", amountCents: 28_050 });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } });
    expect(JSON.parse(String((vi.mocked(fetch).mock.calls[0]![1] as RequestInit).body))).toMatchObject({ products: ["prod-one-time"], metadata: expect.objectContaining({ rivet_card_mode: "one_time" }) });
  });

  it("a plan change on a card gym: the next renewal charges the new amount on a RIVET-made product", async () => {
    let created = 0;
    const polar = stubPolar((method, path) => {
      if (method === "POST" && path === "/products/") { created += 1; return { status: 201, body: { id: "prod-basic-7650" } }; }
      return { body: {} };
    });
    const t = convexTest(schema, modules);
    const { organizationId, boundary } = await seed(t, { invoice: false, organization: { cardAutoPay: "active", polarCustomerId: "cus-1", polarSubscriptionId: "sub-1", cardAutoPayAmountCents: 28_050, cardAutoPayPeriodEndsAt: Date.now() + 20 * DAY } });
    await t.run(async (ctx) => { await ctx.db.patch(organizationId, { subscriptionPlan: "Basic" }); });
    await t.action(internal.polar.syncCardSubscription, { organizationId });
    expect(polar.calls()).toEqual([
      expect.objectContaining({ method: "POST", path: "/products/", body: expect.objectContaining({ recurring_interval: "month", visibility: "private", prices: [expect.objectContaining({ price_amount: 7_650 })] }) }),
      { method: "PATCH", path: "/subscriptions/sub-1", body: { product_id: "prod-basic-7650", proration_behavior: "next_period" } },
    ]);
    let after = await state(t);
    expect(after.organization.cardAutoPayPendingAmountCents).toBe(7_650);
    expect(after.settings.find((row) => row.key === "polarRecurringProducts")?.data).toEqual({ "monthly:7650": "prod-basic-7650" });
    // Asking again changes nothing: the change is already pending.
    await t.action(internal.polar.syncCardSubscription, { organizationId });
    expect(polar.calls()).toHaveLength(2);
    expect(created).toBe(1);
    // Polar confirms, then charges the new amount on the renewal date.
    expect(await deliver(t, subscriptionPayload("subscription.updated", { product_id: "prod-basic-7650", amount: 7_650, current_period_end: new Date(boundary).toISOString() }))).toEqual({ outcome: "applied" });
    after = await state(t);
    expect(after.organization).toMatchObject({ cardAutoPayAmountCents: 7_650 });
    expect(after.organization.cardAutoPayPendingAmountCents).toBeUndefined();
    expect(await deliver(t, orderPayload({ id: "order-basic", billing_reason: "subscription_cycle", product_id: "prod-basic-7650", metadata: {} }, {}, 7_650))).toEqual({ outcome: "applied" });
    expect((await state(t)).invoices[0]!.data).toMatchObject({ status: "paid", amountMinor: 49_000, cardPayment: expect.objectContaining({ baseAmountMinor: 7_500, feeAmountMinor: 150 }) });
  });

  it("moves Polar's period end to RIVET's renewal date after a late payment, and records a failed update for staff", async () => {
    let fail = false;
    const polar = stubPolar(() => (fail ? { status: 500, body: {} } : { body: {} }));
    const t = convexTest(schema, modules);
    const boundary = Date.now() + 28 * DAY;
    const { organizationId } = await seed(t, { boundary, invoice: false, organization: { cardAutoPay: "active", polarCustomerId: "cus-1", polarSubscriptionId: "sub-1", cardAutoPayAmountCents: 28_050, cardAutoPayPeriodEndsAt: Date.now() + 30 * DAY } });
    await t.action(internal.polar.syncCardSubscription, { organizationId });
    expect(polar.calls()).toEqual([{ method: "PATCH", path: "/subscriptions/sub-1", body: { current_billing_period_end: new Date(boundary).toISOString() } }]);
    expect((await state(t)).organization.cardAutoPayPeriodEndsAt).toBe(boundary);
    await t.run(async (ctx) => { await ctx.db.patch(organizationId, { cardAutoPayPeriodEndsAt: Date.now() + 30 * DAY }); });
    fail = true;
    await t.action(internal.polar.syncCardSubscription, { organizationId });
    const after = await state(t);
    expect(after.audits.map((event) => event.action)).toContain("subscription.card_auto_pay.sync_failed");
    expect(after.notifications.some((row) => row.kind === "platform_card_payment_attention")).toBe(true);
  });
});

describe("two checkouts for one gym", () => {
  beforeEach(() => configure());

  it("keeps the first card subscription, stops the second and tells RIVET staff; the second charge never settles", async () => {
    const polar = stubPolar();
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "applied" });
    expect(await deliver(t, subscriptionPayload("subscription.created", { id: "sub-2" }))).toEqual({ outcome: "ignored", detail: "duplicate_subscription" });
    expect(await deliver(t, orderPayload({ id: "order-2", subscription_id: "sub-2" }, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "rejected", detail: "invoice_already_paid" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(polar.calls()).toEqual(expect.arrayContaining([expect.objectContaining({ method: "DELETE", path: "/subscriptions/sub-2" })]));
    expect(polar.calls().filter((call) => call.method === "DELETE" && call.path === "/subscriptions/sub-1")).toHaveLength(0);
    const after = await state(t);
    expect(after.organization).toMatchObject({ polarSubscriptionId: "sub-1", cardAutoPay: "active" });
    expect(after.audits.filter((event) => event.action === "invoice.card_payment")).toHaveLength(1);
    expect(after.audits.map((event) => event.action)).toContain("subscription.card_auto_pay.revoked");
    expect(after.notifications.filter((row) => row.kind === "platform_card_payment_attention").length).toBeGreaterThanOrEqual(2);
  });
});

describe("card payment terms: only a gym that agreed is held to the 3-day rule", () => {
  beforeEach(() => configure());

  it("a gym on an older agreement must accept the card terms before any checkout; the acceptance is recorded with who, when and which version", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { cardTerms: false });
    const polar = stubPolar(() => ({ status: 201, body: { id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1", status: "open" } }));
    expect((await checkoutFor(t)).card).toMatchObject({ available: true, termsRequired: true, termsVersion: CARD_PAYMENT_TERMS_VERSION });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    // No acceptance, or an acceptance of terms the server no longer shows: refused, and Polar is never called.
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT", details: expect.objectContaining({ reason: "card_terms_required" }) }) });
    await expect(owner.action(api.polar.startCardCheckout, { input: { setup: true, organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card", acceptCardTerms: true, cardTermsVersion: "1.3 · 9 November 2026" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT", details: expect.objectContaining({ reason: "card_terms_version" }) }) });
    // Staff who cannot pay cannot accept for the gym either.
    const desk = t.withIdentity({ subject: "clerk-desk-card" });
    await expect(desk.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card", acceptCardTerms: true, cardTermsVersion: CARD_PAYMENT_TERMS_VERSION } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
    expect(polar.calls()).toHaveLength(0);
    let after = await state(t);
    expect(after.organization.cardPaymentTerms).toBeUndefined();

    expect(await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card", acceptCardTerms: true, cardTermsVersion: CARD_PAYMENT_TERMS_VERSION }, correlationId: "cor-terms" })).toEqual({ checkoutUrl: "https://sandbox.polar.sh/checkout/chk-1" });
    after = await state(t);
    expect(after.organization.cardPaymentTerms).toMatchObject({ termsVersion: CARD_PAYMENT_TERMS_VERSION, source: "card_checkout", acceptedByName: "Card Owner" });
    expect(after.organization.cardPaymentTerms!.acceptedAt).toBeGreaterThan(0);
    expect(after.audits.map((event) => event.action)).toEqual(["subscription.card_terms.accepted", "invoice.card_checkout_started"]);
    expect(after.audits[0]).toMatchObject({ actorPublicId: "owner-card", entityPublicId: "org-card", correlationId: "cor-terms", after: expect.objectContaining({ termsVersion: CARD_PAYMENT_TERMS_VERSION, source: "card_checkout", acceptedBy: "owner-card" }) });
    const gymAudit = await t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "legal.card_terms.accept"));
    expect(gymAudit).toEqual([expect.objectContaining({ category: "legal", actorRole: "owner", entityPublicId: "org-card", after: expect.objectContaining({ termsVersion: CARD_PAYMENT_TERMS_VERSION }) })]);
    // Accepted once: the panel stops asking and a repeat records nothing new.
    expect((await checkoutFor(t)).card).toMatchObject({ termsRequired: false });
    await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card", acceptCardTerms: true, cardTermsVersion: CARD_PAYMENT_TERMS_VERSION } });
    expect((await state(t)).audits.filter((event) => event.action === "subscription.card_terms.accepted")).toHaveLength(1);
  });

  it("a gym that signed agreement 1.4 pays by card without a second confirmation", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    stubPolar(() => ({ status: 201, body: { id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1", status: "open" } }));
    expect((await checkoutFor(t)).card).toMatchObject({ termsRequired: false });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    expect(await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).toEqual({ checkoutUrl: "https://sandbox.polar.sh/checkout/chk-1" });
  });

  it("a failed card renewal at a gym that never agreed falls back to the manual rules: 14 days to pay, the old suspension window, no 3-day lockout", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    stubPolar();
    const t = convexTest(schema, modules);
    // A card subscription that predates the terms gate (for example set up in a preview).
    const seeded = await seed(t, { boundary: Date.now() + DAY, cardTerms: false });
    const metadata = { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", rivet_cycle_key: seeded.cycleKey, rivet_card_mode: "scheduled" };
    expect(await deliver(t, subscriptionPayload("subscription.created", { status: "trialing", current_period_end: new Date(seeded.boundary).toISOString(), metadata }))).toEqual({ outcome: "applied" });
    const failedAt = Date.now();
    expect(await deliver(t, subscriptionPayload("subscription.past_due", { status: "past_due", current_period_end: new Date(seeded.boundary).toISOString(), modified_at: new Date(Date.now() + 1_000).toISOString() }))).toEqual({ outcome: "applied" });
    let after = await state(t);
    expect(after.organization).toMatchObject({ cardAutoPay: "failed", status: "active" });
    const dueAt = Date.parse(String(invoiceData(after.invoices[0]).dueAt));
    // 14 days to pay from the failure, never the lockout day.
    expect(dueAt).toBeGreaterThanOrEqual(failedAt + 14 * DAY);
    expect(dueAt).toBeLessThan(failedAt + 14 * DAY + 60_000);
    expect(invoiceData(after.invoices[0])).toMatchObject({ status: "open", cardFailed: expect.objectContaining({ manualTerms: true }) });
    expect(invoiceData(after.invoices[0]).cardFailed).not.toHaveProperty("lockoutAt");
    expect(after.emails.map((row) => row.kind)).toEqual(["platform_card_payment_failed"]);
    expect(after.emails[0]!.templateVersion).toBe("platform-card-payment-failed-manual-v1");
    expect(after.emails[0]!.text).toContain("by the due date below");
    expect(after.emails[0]!.text).toContain("We may try your card once more. To pay now, update your card with Manage card");
    expect(after.emails[0]!.text).not.toContain("access stops");
    // The payment page and the warning give the manual access date, not a lockout date.
    const checkout = await checkoutFor(t);
    expect(checkout.card).not.toHaveProperty("lockoutAt");
    expect(checkout.accessEndsAt).toBe(new Date(dueAt + 21 * DAY).toISOString());
    // Day 3 passes with no suspension; the manual window still applies.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: seeded.boundary + 3 * DAY })).toMatchObject({ suspended: 0 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: dueAt + 21 * DAY - 1 })).toMatchObject({ suspended: 0 });
    after = await state(t);
    expect(after.organization.status).not.toBe("suspended");
    expect(after.organization.cardAutoPayEndedReason).toBeUndefined();
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: dueAt + 21 * DAY })).toMatchObject({ suspended: 1 });
    expect((await state(t)).emails.find((row) => row.kind === "platform_subscription_suspended")?.templateVersion).not.toBe("platform-subscription-suspended-card-v1");
  });
});

describe("starting card payments: who and when", () => {
  beforeEach(() => configure());

  it("refuses staff who cannot pay, an invoice that is not the one on the page, and an unconfigured deployment", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const polar = stubPolar(() => ({ status: 201, body: { id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1" } }));
    const desk = t.withIdentity({ subject: "clerk-desk-card" });
    await expect(desk.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-OTHER", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    // Setup is refused while an invoice is waiting to be paid.
    await expect(owner.action(api.polar.startCardCheckout, { input: { setup: true, organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    await expect(t.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toBeTruthy();
    vi.stubEnv("RIVET_CARD_PAYMENTS_ENABLED", "");
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFIGURATION_ERROR" }) });
    expect(polar.fetchMock).not.toHaveBeenCalled();
  });

  it("with card payments off, the payment page offers no card and nothing is scheduled", async () => {
    vi.unstubAllEnvs();
    const t = convexTest(schema, modules);
    await seed(t);
    const checkout = await checkoutFor(t);
    expect(checkout.card).toEqual({ available: false, reason: "not_configured", lockoutDays: 3, canManage: false });
  });

  it("refuses a card payment the owner already sent transfer details for", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { invoice: { paymentClaim: { status: "submitted", method: "cliq", reference: "C-1", payerName: "Owner", paidOn: "2026-12-01", amountMinor: PRO_MONTHLY_FILS, submittedAt: new Date().toISOString() } } });
    const polar = stubPolar();
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    expect(polar.fetchMock).not.toHaveBeenCalled();
  });

  it("reports a Polar failure without settling anything", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    stubPolar(() => ({ status: 422, body: { detail: "bad" } }));
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "EXTERNAL_SERVICE_ERROR" }) });
    expect((await state(t)).invoices[0]!.data).not.toHaveProperty("cardCheckout");
  });

  it("with a card pilot list, offers card only to listed gyms and refuses a checkout or terms acceptance for any other", async () => {
    vi.stubEnv("RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS", "org-pilot, org-other");
    const t = convexTest(schema, modules);
    await seed(t, { cardTerms: false });
    const polar = stubPolar(() => ({ status: 201, body: { id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1", status: "open" } }));
    // Exactly what a gym sees with card off: no offer, no terms box, nothing about a pilot.
    expect((await checkoutFor(t)).card).toEqual({ available: false, reason: "not_configured", lockoutDays: 3, canManage: false });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card", acceptCardTerms: true, cardTermsVersion: CARD_PAYMENT_TERMS_VERSION } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    expect((await state(t)).organization.cardPaymentTerms).toBeUndefined();
    // Even with the terms agreed through the signed agreement:
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-card")).unique())!;
      const ownerUser = (await ctx.db.query("users").collect()).find((user) => user.publicId === "owner-card")!;
      await ctx.db.patch(organization._id, { cardPaymentTerms: { termsVersion: CARD_PAYMENT_TERMS_VERSION, source: "agreement", acceptedAt: Date.now(), acceptedByUserId: ownerUser._id, acceptedByName: "Card Owner", agreementReference: "RVT-TEST" } });
    });
    // The checkout context refuses it on its own, for an invoice and for setup.
    await expect(owner.query(internal.polar.checkoutContext, { invoiceId: "INV-CARD", organizationId: "org-card" })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT", details: expect.objectContaining({ reason: "not_configured" }) }) });
    await expect(owner.query(internal.polar.checkoutContext, { setup: true, organizationId: "org-card" })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    expect(polar.fetchMock).not.toHaveBeenCalled();

    // Listed: card is offered and the checkout opens.
    vi.stubEnv("RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS", "org-pilot, org-card ");
    expect((await checkoutFor(t)).card).toMatchObject({ available: true, mode: "scheduled", termsRequired: false });
    expect(await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).toEqual({ checkoutUrl: "https://sandbox.polar.sh/checkout/chk-1" });
  });

  it("outside the card pilot, a gym already on card still has its payments settled, its subscription updates applied and its portal", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    const polar = stubPolar((_method, path) => path === "/customer-sessions/" ? { status: 201, body: { customer_portal_url: "https://sandbox.polar.sh/portal/abc" } } : { body: {} });
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "applied" });
    expect((await state(t)).organization).toMatchObject({ cardAutoPay: "active", polarSubscriptionId: "sub-1" });
    // The gym is then left off the pilot list.
    vi.stubEnv("RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS", "org-pilot");
    expect(await deliver(t, subscriptionPayload("subscription.updated", { cancel_at_period_end: true }))).toEqual({ outcome: "applied" });
    expect((await state(t)).organization.cardAutoPay).toBe("ending");
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    expect((await checkoutFor(t)).card).toMatchObject({ autoPay: "ending", canManage: true });
    expect(await owner.action(api.polar.openCardPortal, { input: { organizationId: "org-card" } })).toEqual({ portalUrl: "https://sandbox.polar.sh/portal/abc" });
    expect(polar.calls().some((call) => call.path === "/customer-sessions/")).toBe(true);
  });

  it("opens the card portal only for a gym on card auto-pay", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    const polar = stubPolar((_method, path) => path === "/customer-sessions/" ? { status: 201, body: { customer_portal_url: "https://sandbox.polar.sh/portal/abc" } } : { body: {} });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.openCardPortal, { input: { organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    expect(await owner.action(api.polar.openCardPortal, { input: { organizationId: "org-card" } })).toEqual({ portalUrl: "https://sandbox.polar.sh/portal/abc" });
    expect(polar.calls().find((call) => call.path === "/customer-sessions/")?.body).toEqual({ external_customer_id: "org-card", return_url: "https://app.example.test/billing" });
    const desk = t.withIdentity({ subject: "clerk-desk-card" });
    await expect(desk.action(api.polar.openCardPortal, { input: { organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
  });
});
