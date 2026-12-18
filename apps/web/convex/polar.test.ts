import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { cardAutoPayFromSubscription, cardCheckoutAvailability, checkoutRequestBody, filsToUsdCents, orderAmountMatches, parsePolarEvent, polarConfig } from "./polarModel";
import { polarSigningKeys, verifyStandardWebhook } from "./webhookSignature";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const DAY = 86_400_000;
const PRO_MONTHLY_FILS = 199_000;
const PRO_MONTHLY_CENTS = 28_068;
const SECRET = "polar_whs_test_secret_value";
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-polar-${name}` });

const CONFIGURED_ENV = {
  RIVET_CARD_PAYMENTS_ENABLED: "1",
  POLAR_ACCESS_TOKEN: "polar_oat_test_token",
  POLAR_WEBHOOK_SECRET: SECRET,
  POLAR_ENVIRONMENT: "sandbox",
  POLAR_PRODUCT_ID_MONTHLY: "prod-monthly",
  POLAR_PRODUCT_ID_ANNUAL: "prod-annual",
  RIVET_SITE_URL: "https://app.example.test",
};

function configure(env: Record<string, string> = CONFIGURED_ENV) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Seeded = { organizationId: Id<"organizations">; boundary: number; invoiceId: string; cycleKey: string };

async function seed(t: TestConvex<typeof schema>, options: { boundary?: number; invoice?: Record<string, unknown> | false; status?: "active" | "trial" | "past_due" } = {}): Promise<Seeded> {
  const boundary = options.boundary ?? Date.now() + 20 * DAY;
  const cycleKey = `subscription:org-card:monthly:${boundary}`;
  const organizationId = await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", {
      publicId: "org-card", name: "Card Gym", slug: "card-gym", status: options.status ?? "active", subscriptionPlan: "Pro", billingInterval: "monthly",
      subscriptionStartedAt: boundary - 30 * DAY, currentPeriodEndsAt: boundary, timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now,
    });
    const branch = await ctx.db.insert("branches", { organizationId, publicId: "branch-card", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "owner-card", authSubject: "clerk-owner-card", email: "owner@card.example", fullName: "Card Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    const desk = await ctx.db.insert("users", { publicId: "desk-card", authSubject: "clerk-desk-card", email: "desk@card.example", fullName: "Desk", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: desk, role: "receptionist", branchIds: [branch], branchScope: "selected", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "admin-card", authSubject: "clerk-admin-card", email: "admin@card.example", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId, entityType: "marketplaceGym", publicId: "listing-card", createdAt: now, updatedAt: now, data: { id: "listing-card", name: "Card Gym", targetOrganizationId: "org-card", subscriptionStatus: options.status ?? "active", rivetPlan: "Pro", billingInterval: "monthly", isPublic: true, branches: [] } });
    if (options.invoice !== false) {
      await ctx.db.insert("domainRecords", { organizationId, entityType: "platformInvoice", publicId: "INV-CARD", createdAt: now, updatedAt: now, data: {
        id: "INV-CARD", gymId: "listing-card", gym: "Card Gym", amountMinor: PRO_MONTHLY_FILS, amount: "JOD 199.000", currency: "JOD", status: "open",
        issuedAt: new Date(boundary - 24 * DAY).toISOString(), dueAt: new Date(boundary - 10 * DAY).toISOString(), periodStart: new Date(boundary).toISOString(), periodEnd: new Date(boundary + 30 * DAY).toISOString(),
        cycleKey, billingInterval: "monthly", ...(options.invoice ?? {}),
      } });
    }
    return organizationId;
  });
  return { organizationId, boundary, invoiceId: "INV-CARD", cycleKey };
}

function orderPayload(overrides: Record<string, unknown> = {}, metadata: Record<string, unknown> = {}) {
  return {
    type: "order.paid",
    timestamp: new Date().toISOString(),
    data: {
      id: "order-1", status: "paid", paid: true, billing_reason: "subscription_create", currency: "usd",
      subtotal_amount: PRO_MONTHLY_CENTS, discount_amount: 0, net_amount: PRO_MONTHLY_CENTS, tax_amount: 0, total_amount: PRO_MONTHLY_CENTS,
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
      customer_id: "cus-1", customer: { id: "cus-1", external_id: "org-card" }, product_id: "prod-monthly", currency: "usd", amount: PRO_MONTHLY_CENTS,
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
    invoices: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).collect(),
    events: await ctx.db.query("paymentProviderEvents").collect(),
    audits: await ctx.db.query("platformAuditEvents").collect(),
    emails: await ctx.db.query("operationalEmailDeliveries").collect(),
    notifications: await ctx.db.query("operationalNotifications").collect(),
  }));
}

describe("Polar money and payload rules", () => {
  it("converts fils to US cents at the 0.709 peg, rounding half up", () => {
    expect(filsToUsdCents(709)).toBe(100);
    expect(filsToUsdCents(1_000)).toBe(141);
    expect(filsToUsdCents(PRO_MONTHLY_FILS)).toBe(PRO_MONTHLY_CENTS);
    expect(filsToUsdCents(2_268_600)).toBe(319_972);
    expect(filsToUsdCents(0)).toBe(0);
    expect(() => filsToUsdCents(-1)).toThrow();
    expect(() => filsToUsdCents(1.5)).toThrow();
  });

  it("offers card checkout only when every setting is present and the switch is on", () => {
    expect(polarConfig({}).checkoutReady).toBe(false);
    expect(polarConfig(CONFIGURED_ENV)).toMatchObject({ checkoutReady: true, environment: "sandbox", baseUrl: "https://sandbox-api.polar.sh/v1" });
    expect(polarConfig({ ...CONFIGURED_ENV, POLAR_ENVIRONMENT: "" })).toMatchObject({ environment: "production", baseUrl: "https://api.polar.sh/v1" });
    for (const missing of ["RIVET_CARD_PAYMENTS_ENABLED", "POLAR_ACCESS_TOKEN", "POLAR_WEBHOOK_SECRET", "POLAR_PRODUCT_ID_MONTHLY", "POLAR_PRODUCT_ID_ANNUAL"]) {
      expect(polarConfig({ ...CONFIGURED_ENV, [missing]: "" }).checkoutReady).toBe(false);
    }
    expect(polarConfig({ ...CONFIGURED_ENV, RIVET_CARD_PAYMENTS_ENABLED: "true" }).checkoutReady).toBe(false);
  });

  it("asks Polar for one fixed USD price on the interval's product, no discounts, no trial", () => {
    const body = checkoutRequestBody({ productId: "prod-monthly", amountCents: PRO_MONTHLY_CENTS, organizationPublicId: "org-card", invoiceId: "INV-CARD", cycleKey: "subscription:org-card:monthly:1", successUrl: "https://a/ok", returnUrl: "https://a/back", locale: "ar" });
    expect(body).toEqual({
      products: ["prod-monthly"],
      prices: { "prod-monthly": [{ amount_type: "fixed", price_amount: PRO_MONTHLY_CENTS, price_currency: "usd", tax_behavior: "exclusive" }] },
      currency: "usd",
      external_customer_id: "org-card",
      metadata: { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", rivet_cycle_key: "subscription:org-card:monthly:1" },
      allow_discount_codes: false,
      allow_trial: false,
      success_url: "https://a/ok",
      return_url: "https://a/back",
      locale: "ar",
    });
  });

  it("offers card only for a plain renewal invoice at the recurring price", () => {
    const invoice = { status: "open", cycleKey: "subscription:org:monthly:1", amountMinor: PRO_MONTHLY_FILS, currency: "JOD" };
    const base = { configured: true, canPay: true, organizationStatus: "active", invoice, recurringTermMinor: PRO_MONTHLY_FILS };
    expect(cardCheckoutAvailability(base)).toEqual({ available: true, amountCents: PRO_MONTHLY_CENTS });
    expect(cardCheckoutAvailability({ ...base, configured: false })).toMatchObject({ reason: "not_configured" });
    expect(cardCheckoutAvailability({ ...base, canPay: false })).toMatchObject({ reason: "not_allowed" });
    expect(cardCheckoutAvailability({ ...base, organizationStatus: "pending_payment" })).toMatchObject({ reason: "gym_status" });
    expect(cardCheckoutAvailability({ ...base, organizationStatus: "suspended" })).toMatchObject({ reason: "gym_status" });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...invoice, cycleKey: "first:org", firstPayment: true } })).toMatchObject({ reason: "not_renewal" });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...invoice, cycleKey: "upgrade:org:1", planChange: { to: "Pro" } } })).toMatchObject({ reason: "not_renewal" });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...invoice, onboardingFeeMinor: 150_000, amountMinor: 349_000 } })).toMatchObject({ reason: "one_time_charges" });
    expect(cardCheckoutAvailability({ ...base, recurringTermMinor: 249_000 })).toMatchObject({ reason: "amount_changed" });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...invoice, paymentClaim: { status: "submitted" } } })).toMatchObject({ reason: "payment_sent" });
    expect(cardCheckoutAvailability({ ...base, invoice: { ...invoice, status: "paid" } })).toMatchObject({ reason: "no_invoice" });
    for (const cardAutoPay of ["active", "ending", "failed"] as const) expect(cardCheckoutAvailability({ ...base, cardAutoPay })).toMatchObject({ reason: "already_on_card" });
    expect(cardCheckoutAvailability({ ...base, cardAutoPay: "ended" })).toMatchObject({ available: true });
  });

  it("reads only ids, amounts and states from a webhook body, never names or emails", () => {
    const parsed = parsePolarEvent(orderPayload());
    expect(parsed).toMatchObject({ kind: "order", order: { id: "order-1", externalCustomerId: "org-card", metadataInvoiceId: "INV-CARD", netAmount: PRO_MONTHLY_CENTS, currency: "usd" } });
    expect(JSON.stringify(parsed)).not.toContain("owner@card.example");
    expect(JSON.stringify(parsed)).not.toContain("Card Owner");
    expect(parsePolarEvent({ type: "order.paid", data: { id: "x" } })).toEqual({ kind: "other", type: "order.paid" });
    expect(parsePolarEvent({ type: "checkout.updated", data: {} })).toEqual({ kind: "other", type: "checkout.updated" });
    expect(parsePolarEvent("nope")).toBeUndefined();
  });

  it("maps Polar subscription states to card auto-pay", () => {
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
  beforeEach(() => configure());

  it("settles the renewal invoice exactly like a confirmed transfer, with its own audit trail", async () => {
    const t = convexTest(schema, modules);
    const { boundary, cycleKey } = await seed(t);
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }), "msg-1")).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.invoices[0]!.data).toMatchObject({
      status: "paid", paymentReference: "order-1", paymentMethod: "card",
      cardPayment: { provider: "polar", orderId: "order-1", currency: "USD", amountMinor: PRO_MONTHLY_CENTS, taxAmountMinor: 0 },
    });
    expect(after.organization).toMatchObject({ status: "active", currentPeriodEndsAt: boundary + 30 * DAY, cardAutoPay: "active", polarCustomerId: "cus-1", polarSubscriptionId: "sub-1" });
    const audit = after.audits.find((event) => event.action === "invoice.card_payment");
    expect(audit).toMatchObject({ actorPublicId: "system:polar", entityPublicId: "INV-CARD", correlationId: "polar:msg-1", after: expect.objectContaining({ status: "paid", paymentReference: "order-1", paymentMethod: "card" }) });
    expect(audit).not.toHaveProperty("actorUserId");
    expect(after.emails.filter((row) => row.kind === "platform_invoice_paid").map((row) => row.dedupeKey)).toEqual(["polar.order.paid:INV-CARD:order-1"]);
    // The paid notice says it was a card payment, not an offline one.
    const paidEmail = after.emails.find((row) => row.kind === "platform_invoice_paid")!;
    expect(paidEmail).toMatchObject({ templateVersion: "platform-invoice-paid-card-v1" });
    expect(paidEmail.text).toContain("We received your card payment for this RIVET invoice.");
    expect(paidEmail.text).not.toContain("offline");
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
    ["a different amount", { subtotal_amount: PRO_MONTHLY_CENTS - 1, net_amount: PRO_MONTHLY_CENTS - 1, total_amount: PRO_MONTHLY_CENTS - 1 }, {}, "amount_mismatch"],
    ["another currency", { currency: "eur" }, {}, "amount_mismatch"],
    ["a discount", { discount_amount: 100, net_amount: PRO_MONTHLY_CENTS - 100 }, {}, "amount_mismatch"],
    ["an unknown gym", { customer: { id: "cus-1", external_id: "org-elsewhere" } }, { rivet_organization_id: "org-elsewhere" }, "unknown_organization"],
    ["metadata naming another gym", {}, { rivet_organization_id: "org-other" }, "organization_mismatch"],
    ["another product", { product_id: "prod-unknown" }, {}, "unknown_product"],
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

  it("never pays an invoice twice: a card charge on an invoice RIVET already confirmed is flagged", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    const admin = t.withIdentity({ subject: "clerk-admin-card" });
    await admin.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-CARD", reference: "CLIQ-1", reason: "CliQ received." }));
    expect(await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }))).toEqual({ outcome: "rejected", detail: "invoice_already_paid" });
    expect((await state(t)).invoices[0]!.data).toMatchObject({ status: "paid", paymentReference: "CLIQ-1" });
  });

  it("settles each card renewal under the job's cycle key, so the hourly job never raises the cycle again", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    const t = convexTest(schema, modules);
    const { boundary, cycleKey } = await seed(t);
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    const nextBoundary = boundary + 30 * DAY;
    expect(await deliver(t, orderPayload({ id: "order-2", billing_reason: "subscription_cycle", metadata: {} }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    const renewal = after.invoices.find((row) => (row.data as Record<string, unknown>).cycleKey === `subscription:org-card:monthly:${nextBoundary}`);
    expect(renewal?.data).toMatchObject({ status: "paid", paymentMethod: "card", amountMinor: PRO_MONTHLY_FILS, issuedBy: "card_auto_pay", periodStart: new Date(nextBoundary).toISOString() });
    expect(after.organization.currentPeriodEndsAt).toBe(Date.parse((renewal!.data as Record<string, unknown>).periodEnd as string));
    // The job running inside that cycle's window finds it paid and raises nothing.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: nextBoundary - DAY })).toMatchObject({ invoicesCreated: 0 });
    expect((await state(t)).invoices).toHaveLength(2);
  });

  it("refuses a renewal from a subscription RIVET does not have on record", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    expect(await deliver(t, orderPayload({ id: "order-9", billing_reason: "subscription_cycle", subscription_id: "sub-other" }))).toEqual({ outcome: "rejected", detail: "subscription_mismatch" });
  });

  it("raises nothing for a renewal at a price RIVET no longer charges", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    expect(await deliver(t, orderPayload({ id: "order-3", billing_reason: "subscription_cycle", subtotal_amount: 100, net_amount: 100, total_amount: 100 }))).toEqual({ outcome: "rejected", detail: "amount_mismatch" });
    expect((await state(t)).invoices).toHaveLength(1);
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
    // An older event arriving late does not undo a newer one.
    expect(await deliver(t, subscriptionPayload("subscription.canceled", { cancel_at_period_end: true, modified_at: at(1_500) }))).toEqual({ outcome: "ignored", detail: "stale_event" });
    expect(await deliver(t, subscriptionPayload("subscription.past_due", { status: "past_due", modified_at: at(3_000) }))).toEqual({ outcome: "applied" });
    expect((await state(t)).organization.cardAutoPay).toBe("failed");
    expect(await deliver(t, subscriptionPayload("subscription.revoked", { status: "canceled", modified_at: at(4_000) }))).toEqual({ outcome: "applied" });
    const after = await state(t);
    expect(after.organization.cardAutoPay).toBe("ended");
    expect(after.audits.map((event) => event.action)).toEqual(expect.arrayContaining(["subscription.card_auto_pay.ending", "subscription.card_auto_pay.active", "subscription.card_auto_pay.failed", "subscription.card_auto_pay.ended"]));
    // Events for an unknown gym or product are recorded and ignored.
    expect(await deliver(t, subscriptionPayload("subscription.updated", { customer: { id: "cus-x", external_id: "org-nobody" }, metadata: {} }))).toEqual({ outcome: "ignored", detail: "unknown_organization" });
    expect(await deliver(t, { type: "checkout.updated", data: {} })).toEqual({ outcome: "ignored", detail: "unhandled_event" });
  });
});

describe("starting card auto-pay", () => {
  beforeEach(() => configure());

  function stubPolar(response: Record<string, unknown>, status = 201) {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(response), { status, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("shows the owner what card would charge for the renewal invoice", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    const checkout = await owner.query(api.domain.query, operation("billing.checkout", { organizationId: "org-card" })) as { card: Record<string, unknown> };
    expect(checkout.card).toEqual({ available: true, invoiceId: "INV-CARD", amountCents: PRO_MONTHLY_CENTS, chargeCurrency: "USD", jodFilsPerUsd: 709, canManage: false });
  });

  it("opens a Polar checkout for the owner and records who opened it", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    const fetchMock = stubPolar({ id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1", status: "open" });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    const result = await owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" }, correlationId: "cor-card" });
    expect(result).toEqual({ checkoutUrl: "https://sandbox.polar.sh/checkout/chk-1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://sandbox-api.polar.sh/v1/checkouts/");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer polar_oat_test_token", "Polar-Version": "2026-10" });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      products: ["prod-monthly"],
      prices: { "prod-monthly": [{ amount_type: "fixed", price_amount: PRO_MONTHLY_CENTS, price_currency: "usd" }] },
      external_customer_id: "org-card",
      metadata: { rivet_organization_id: "org-card", rivet_invoice_id: "INV-CARD", rivet_cycle_key: cycleKey },
      success_url: "https://app.example.test/billing?card=returned&checkout_id={CHECKOUT_ID}",
    });
    const after = await state(t);
    // Opening a checkout pays nothing.
    expect(after.invoices[0]!.data).toMatchObject({ status: "open", cardCheckout: { checkoutId: "chk-1", amountMinor: PRO_MONTHLY_CENTS } });
    expect(after.audits).toEqual([expect.objectContaining({ action: "invoice.card_checkout_started", actorPublicId: "owner-card" })]);
  });

  it("refuses staff who cannot pay, an invoice that is not the one on the page, and an unconfigured deployment", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const fetchMock = stubPolar({ id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1" });
    const desk = t.withIdentity({ subject: "clerk-desk-card" });
    await expect(desk.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-OTHER", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    await expect(t.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toBeTruthy();
    vi.stubEnv("RIVET_CARD_PAYMENTS_ENABLED", "");
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFIGURATION_ERROR" }) });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps first invoices and gyms already on card off card checkout", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { invoice: { cycleKey: "first:org-card", firstPayment: true, onboardingFeeMinor: 150_000, amountMinor: 349_000 } });
    const fetchMock = stubPolar({ id: "chk-1", url: "https://sandbox.polar.sh/checkout/chk-1" });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a Polar failure without settling anything", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    stubPolar({ detail: "bad" }, 422);
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.startCardCheckout, { input: { invoiceId: "INV-CARD", organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "EXTERNAL_SERVICE_ERROR" }) });
    expect((await state(t)).invoices[0]!.data).not.toHaveProperty("cardCheckout");
  });

  it("opens the card portal only for a gym on card auto-pay", async () => {
    const t = convexTest(schema, modules);
    const { cycleKey } = await seed(t);
    const fetchMock = stubPolar({ customer_portal_url: "https://sandbox.polar.sh/portal/abc" });
    const owner = t.withIdentity({ subject: "clerk-owner-card" });
    await expect(owner.action(api.polar.openCardPortal, { input: { organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    await deliver(t, orderPayload({}, { rivet_cycle_key: cycleKey }));
    expect(await owner.action(api.polar.openCardPortal, { input: { organizationId: "org-card" } })).toEqual({ portalUrl: "https://sandbox.polar.sh/portal/abc" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({ external_customer_id: "org-card", return_url: "https://app.example.test/billing" });
    const desk = t.withIdentity({ subject: "clerk-desk-card" });
    await expect(desk.action(api.polar.openCardPortal, { input: { organizationId: "org-card" } })).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
  });
});
