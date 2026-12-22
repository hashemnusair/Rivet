import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { parsePolarEvent } from "./polarModel";
import { cardChargeFor, cardCheckoutAvailability, filsToUsdCents } from "./polarModel";
import { invoiceCardCharge } from "./renewalInvoice";
import { invoiceLineItems } from "./subscriptionAddOns";
import { invoicePdfInput, platformInvoiceEmailFacts } from "./platformInvoiceDocument";
import { REACTIVATION_FEE_MINOR, termEnd, withReactivationFee, withoutReactivationFee, DAY_MS } from "./subscriptionTerm";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-fee-${name}` });
const iso = (ms: number) => new Date(ms).toISOString();

// Owner decision, 19 December 2026: a gym the job suspends for non-payment gets one JOD 50 reactivation fee line.
const BOUNDARY = Date.parse("2026-08-31T12:00:00.000Z");
const CYCLE = `subscription:org-fee:monthly:${BOUNDARY}`;
const PRO = 199_000;

beforeEach(() => {
  vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Row = Record<string, unknown>;

const renewalInvoice = (extra: Row = {}): Row => ({
  id: "INV-FEE", status: "open", amountMinor: PRO, amount: "JOD 199.000", periodStart: iso(BOUNDARY), periodEnd: iso(termEnd(BOUNDARY, "monthly", 5)),
  issuedAt: iso(BOUNDARY - 24 * DAY_MS), dueAt: iso(BOUNDARY - 10 * DAY_MS), cycleKey: CYCLE, lines: [{ key: "base", quantity: 1, amountMinor: PRO }], ...extra,
});

async function seedGym(t: TestConvex<typeof schema>, input: { status: string; invoices: Row[] }) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", {
      publicId: "org-fee", name: "Fee Gym", slug: "fee-gym", status: input.status as "active", subscriptionPlan: "Pro", billingInterval: "monthly",
      subscriptionStartedAt: BOUNDARY - 120 * DAY_MS, currentPeriodEndsAt: BOUNDARY, billingAnchorDay: 5, timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now,
    });
    const branch = await ctx.db.insert("branches", { organizationId, publicId: "branch-fee", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "owner-fee", authSubject: "clerk-owner-fee", email: "owner@fee.example", fullName: "Fee Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "admin-fee", authSubject: "clerk-admin-fee", email: "admin@fee.example", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId, entityType: "marketplaceGym", publicId: "listing-fee", createdAt: now, updatedAt: now, data: { id: "listing-fee", name: "Fee Gym", targetOrganizationId: "org-fee", subscriptionStatus: input.status, rivetPlan: "Pro", billingInterval: "monthly", isPublic: input.status === "active" } });
    for (const [index, invoice] of input.invoices.entries()) {
      await ctx.db.insert("domainRecords", { organizationId, entityType: "platformInvoice", publicId: String(invoice.id), createdAt: now + index, updatedAt: now + index, data: { gymId: "listing-fee", gym: "Fee Gym", currency: "JOD", billingInterval: "monthly", createdAt: iso(now + index), ...invoice } });
    }
  });
}

const invoiceRow = async (t: TestConvex<typeof schema>, id = "INV-FEE") => (await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", id)).unique()))!.data as Row;
const organization = async (t: TestConvex<typeof schema>) => (await t.run(async (ctx) => await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-fee")).unique()))!;
const audits = async (t: TestConvex<typeof schema>, action: string) => (await t.run(async (ctx) => await ctx.db.query("platformAuditEvents").collect())).filter((event) => event.action === action);
const SUSPEND_AT = BOUNDARY + 22 * DAY_MS;

describe("the pure rule", () => {
  it("adds the fee once to an unpaid renewal, keeping the rows equal to the total", () => {
    const added = withReactivationFee(renewalInvoice({ status: "past_due" }), iso(SUSPEND_AT))!;
    expect(added).toMatchObject({ amountMinor: PRO + REACTIVATION_FEE_MINOR, subtotalMinor: PRO + REACTIVATION_FEE_MINOR, reactivationFeeMinor: 50_000, amount: "JOD 249.000" });
    const rows = invoiceLineItems(added);
    expect(rows).toEqual([{ key: "subscription", quantity: 1, amountMinor: PRO }, { key: "reactivation", amountMinor: 50_000 }]);
    expect(rows.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(added.amountMinor);
    expect(withReactivationFee(added, iso(SUSPEND_AT))).toBeUndefined();
  });

  it("promises the fee only where it can follow: an unpaid JOD renewal, not a first or upgrade invoice", () => {
    expect(platformInvoiceEmailFacts("INV-FEE", renewalInvoice({ status: "past_due", currency: "JOD" }))).toHaveProperty("accessEndsAt");
    expect(platformInvoiceEmailFacts("INV-FEE", renewalInvoice({ status: "past_due", firstPayment: true }))).not.toHaveProperty("accessEndsAt");
    expect(platformInvoiceEmailFacts("INV-FEE", renewalInvoice({ status: "past_due", planChange: { to: "Pro" } }))).not.toHaveProperty("accessEndsAt");
    expect(platformInvoiceEmailFacts("INV-FEE", renewalInvoice({ status: "past_due", currency: "USD" }))).not.toHaveProperty("accessEndsAt");
  });

  it("never touches a paid, first, upgrade or claimed invoice, or one whose fee was waived", () => {
    expect(withReactivationFee(renewalInvoice({ status: "paid" }), "x")).toBeUndefined();
    expect(withReactivationFee(renewalInvoice({ firstPayment: true }), "x")).toBeUndefined();
    expect(withReactivationFee(renewalInvoice({ planChange: { to: "Pro" } }), "x")).toBeUndefined();
    expect(withReactivationFee(renewalInvoice({ cycleKey: "first:org-fee" }), "x")).toBeUndefined();
    expect(withReactivationFee(renewalInvoice({ paymentClaim: { status: "submitted", amountMinor: PRO } }), "x")).toBeUndefined();
    // Card money already taken and held for review: no fee on top.
    expect(withReactivationFee(renewalInvoice({ cardReview: { orderId: "o1", amountMinor: 25_000, currency: "USD", reason: "amount_mismatch", at: "x" } }), "x")).toBeUndefined();
    const added = withReactivationFee(renewalInvoice(), "x")!;
    const waived = withoutReactivationFee(added, "y")!;
    expect(waived).toMatchObject({ amountMinor: PRO, reactivationFeeWaivedAt: "y" });
    expect(waived).not.toHaveProperty("reactivationFeeMinor");
    expect(withReactivationFee(waived, "z")).toBeUndefined();
  });
});

describe("the fee on suspension", () => {
  it("is added once when the manual rule suspends, audited, and a second run adds nothing", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "past_due", invoices: [renewalInvoice({ status: "past_due" })] });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: SUSPEND_AT })).toMatchObject({ suspended: 1 });
    const invoice = await invoiceRow(t);
    expect(invoice).toMatchObject({ amountMinor: 249_000, reactivationFeeMinor: 50_000, subtotalMinor: 249_000 });
    const [event, ...rest] = await audits(t, "invoice.reactivation_fee.added");
    expect(rest).toHaveLength(0);
    expect(event).toMatchObject({ entityPublicId: "INV-FEE", before: expect.objectContaining({ amountMinor: PRO, reactivationFeeMinor: 0 }), after: expect.objectContaining({ amountMinor: 249_000, reactivationFeeMinor: 50_000 }) });
    // The job runs again: the gym is already suspended, so nothing changes.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: SUSPEND_AT + DAY_MS })).toMatchObject({ suspended: 0 });
    expect(await invoiceRow(t)).toMatchObject({ amountMinor: 249_000, reactivationFeeMinor: 50_000 });
    expect(await audits(t, "invoice.reactivation_fee.added")).toHaveLength(1);
    // The suspension email carries the new total, the fee and the PDF with its own line.
    const emails = await t.run(async (ctx) => await ctx.db.query("operationalEmailDeliveries").collect());
    const suspended = emails.find((row) => row.kind === "platform_subscription_suspended")!;
    expect(suspended.text).toContain("reactivation fee");
    expect(suspended.text).toContain("249.000");
    expect(suspended.attachments).toHaveLength(1);
  });

  it("adds nothing to a gym that was already suspended, or whose invoice has a payment waiting", async () => {
    const already = convexTest(schema, modules);
    await seedGym(already, { status: "suspended", invoices: [renewalInvoice({ status: "past_due" })] });
    await already.mutation(internal.subscriptionReconciliation.reconcile, { now: SUSPEND_AT });
    expect(await invoiceRow(already)).toMatchObject({ amountMinor: PRO });
    expect(await invoiceRow(already)).not.toHaveProperty("reactivationFeeMinor");
    expect(await audits(already, "invoice.reactivation_fee.added")).toHaveLength(0);

    const claimed = convexTest(schema, modules);
    await seedGym(claimed, { status: "past_due", invoices: [renewalInvoice({ status: "past_due", paymentClaim: { status: "submitted", method: "cliq", reference: "R1", payerName: "A B", paidOn: "2026-09-20", amountMinor: PRO, submittedAt: iso(SUSPEND_AT - DAY_MS) } })] });
    expect(await claimed.mutation(internal.subscriptionReconciliation.reconcile, { now: SUSPEND_AT })).toMatchObject({ suspended: 0 });
    expect(await invoiceRow(claimed)).toMatchObject({ amountMinor: PRO });
    expect(await invoiceRow(claimed)).not.toHaveProperty("reactivationFeeMinor");
  });

  it("paying invoice plus fee brings the gym back with a new term from the payment day", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "past_due", invoices: [renewalInvoice({ status: "past_due" })] });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: SUSPEND_AT });
    expect((await organization(t)).status).toBe("suspended");
    const platform = t.withIdentity({ subject: "clerk-admin-fee" });
    const before = Date.now();
    await platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-FEE", reference: "BANK-FEE", reason: "Checked bank transfer" }));
    const org = await organization(t);
    expect(org.status).toBe("active");
    expect(org.currentPeriodEndsAt).toBeGreaterThanOrEqual(termEnd(before, "monthly"));
    const paid = await invoiceRow(t);
    expect(paid).toMatchObject({ status: "paid", amountMinor: 249_000, reactivationFeeMinor: 50_000 });
    // The paid invoice shows the new term (from the payment day), whether or not the invoiced term had ended.
    expect(Date.parse(String(paid.periodStart))).toBeGreaterThanOrEqual(before);
    expect(paid.periodEnd).toBe(new Date(org.currentPeriodEndsAt!).toISOString());
  });

  it("refuses a claim for the old amount, without the fee, with a clear message", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, {
      status: "suspended",
      invoices: [renewalInvoice({ status: "past_due", amountMinor: 249_000, subtotalMinor: 249_000, reactivationFeeMinor: 50_000, paymentClaim: { status: "submitted", method: "cliq", reference: "OLD", payerName: "A B", paidOn: "2026-09-20", amountMinor: PRO, submittedAt: iso(SUSPEND_AT) } })],
    });
    const platform = t.withIdentity({ subject: "clerk-admin-fee" });
    await expect(platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-FEE", reference: "OLD", reason: "Checked" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT", message: expect.stringContaining("before the reactivation fee was added") }) });
    expect(await invoiceRow(t)).toMatchObject({ status: "past_due" });
  });
});

describe("the card charge", () => {
  const organizationInput = { subscriptionPlan: "Pro" as const, billingInterval: "monthly" as const };
  it("includes the fee, converted at the peg, with the 2% fee on top of both", () => {
    const withFee = withReactivationFee(renewalInvoice({ status: "past_due" }), "x")!;
    const plain = invoiceCardCharge(renewalInvoice(), organizationInput)!;
    const charged = invoiceCardCharge(withFee, organizationInput)!;
    expect(charged.baseCents - plain.baseCents).toBe(filsToUsdCents(REACTIVATION_FEE_MINOR));
    expect(charged).toEqual(cardChargeFor({ plan: "Pro", interval: "monthly", lines: [{ key: "base", amountMinor: PRO }], amountMinor: 249_000, reactivationFeeMinor: 50_000 }));
    expect(charged.totalCents).toBeGreaterThan(plain.totalCents);
    // An invoice with a fee is never the plain recurring term: the card pays it once.
    const availability = cardCheckoutAvailability({ configured: true, canPay: true, organizationStatus: "suspended", invoice: withFee, invoiceCharge: charged, recurringCharge: plain, now: SUSPEND_AT });
    expect(availability).toMatchObject({ available: true, mode: "one_time" });
  });
});

describe("waiving the fee", () => {
  const withFee = (extra: Row = {}) => ({ status: "past_due", amountMinor: 249_000, subtotalMinor: 249_000, amount: "JOD 249.000", reactivationFeeMinor: 50_000, ...extra });

  it("an operator removes it with a reason, audited, and the total drops", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "suspended", invoices: [renewalInvoice(withFee())] });
    const platform = t.withIdentity({ subject: "clerk-admin-fee" });
    await expect(platform.mutation(api.domain.mutate, operation("platform.invoice.reactivation_fee.waive", { invoiceId: "INV-FEE", reason: " " }))).rejects.toBeTruthy();
    const result = await platform.mutation(api.domain.mutate, operation("platform.invoice.reactivation_fee.waive", { invoiceId: "INV-FEE", reason: "Bank delay, our side" })) as Row;
    expect(result).toMatchObject({ id: "INV-FEE", amountMinor: PRO });
    const stored = await invoiceRow(t);
    expect(stored).toMatchObject({ amountMinor: PRO, amount: "JOD 199.000" });
    expect(stored).not.toHaveProperty("reactivationFeeMinor");
    expect(invoiceLineItems(stored).map((row) => row.key)).toEqual(["subscription"]);
    expect(await audits(t, "invoice.reactivation_fee.waived")).toEqual([expect.objectContaining({ reason: "Bank delay, our side", before: expect.objectContaining({ amountMinor: 249_000, reactivationFeeMinor: 50_000 }), after: expect.objectContaining({ amountMinor: PRO, reactivationFeeMinor: 0 }) })]);
    // Nothing left to waive.
    await expect(platform.mutation(api.domain.mutate, operation("platform.invoice.reactivation_fee.waive", { invoiceId: "INV-FEE", reason: "Again" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
  });

  it("is refused for a gym user", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "suspended", invoices: [renewalInvoice(withFee())] });
    const owner = t.withIdentity({ subject: "clerk-owner-fee" });
    await expect(owner.mutation(api.domain.mutate, operation("platform.invoice.reactivation_fee.waive", { invoiceId: "INV-FEE", reason: "Please" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
    expect(await invoiceRow(t)).toMatchObject({ amountMinor: 249_000, reactivationFeeMinor: 50_000 });
  });

  it("is refused once the invoice is paid", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "active", invoices: [renewalInvoice(withFee({ status: "paid" }))] });
    const platform = t.withIdentity({ subject: "clerk-admin-fee" });
    await expect(platform.mutation(api.domain.mutate, operation("platform.invoice.reactivation_fee.waive", { invoiceId: "INV-FEE", reason: "Too late" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "VALIDATION_ERROR" }) });
    expect(await invoiceRow(t)).toMatchObject({ amountMinor: 249_000, reactivationFeeMinor: 50_000 });
  });

  it("is refused while a payment awaits review", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "suspended", invoices: [renewalInvoice(withFee({ paymentClaim: { status: "submitted", amountMinor: 249_000, method: "cliq", reference: "R" } }))] });
    const platform = t.withIdentity({ subject: "clerk-admin-fee" });
    await expect(platform.mutation(api.domain.mutate, operation("platform.invoice.reactivation_fee.waive", { invoiceId: "INV-FEE", reason: "Waive" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    expect(await invoiceRow(t)).toMatchObject({ amountMinor: 249_000, reactivationFeeMinor: 50_000 });
  });
});

describe("the same lines on the PDF and in the warning", () => {
  it("prints the fee as its own row that adds up to the total, in English and Arabic", () => {
    const stored = withReactivationFee(renewalInvoice({ status: "past_due" }), "x")!;
    const english = invoicePdfInput("INV-FEE", stored, { name: "Fee Gym" });
    expect(english.lines.map((line) => line.description)).toContain("Reactivation fee");
    expect(english.total).toBe("JOD 249.000");
    const arabic = invoicePdfInput("INV-FEE", stored, { name: "Fee Gym" }, { locale: "ar" });
    expect(arabic.lines.map((line) => line.description)).toContain("رسوم إعادة التفعيل");
  });

  it("the overdue email says access stops and a fee is added; the suspension email says it was added", async () => {
    const { operationalEmailContent } = await import("./operationalEmail");
    const stored = renewalInvoice({ status: "past_due" });
    const warning = platformInvoiceEmailFacts("INV-FEE", stored)!;
    expect(warning).toMatchObject({ accessEndsAt: iso(BOUNDARY + 21 * DAY_MS) });
    const en = operationalEmailContent("platform_invoice_past_due", "en", {}, undefined, warning);
    // The stop day has passed: it can happen at any time.
    expect(en.text).toMatch(/your gym.s access can stop at any time and a JOD\s50\.000 reactivation fee is added/);
    const future = { ...warning, accessEndsAt: "2099-01-01T00:00:00.000Z" };
    expect(operationalEmailContent("platform_invoice_past_due", "en", {}, undefined, future).text).toMatch(/not paid by .*2099.*your gym.s access stops and a JOD\s50\.000 reactivation fee is added/);
    const ar = operationalEmailContent("platform_invoice_past_due", "ar", {}, undefined, warning);
    expect(ar.text).toContain("رسوم إعادة تفعيل");
    const added = platformInvoiceEmailFacts("INV-FEE", withReactivationFee(stored, "x")!)!;
    expect(added).toMatchObject({ reactivationFeeMinor: 50_000, amountMinor: 249_000 });
    expect(operationalEmailContent("platform_subscription_suspended", "en", {}, undefined, added).text).toMatch(/A JOD\s50\.000 reactivation fee was added to the invoice/);
  });
});

describe("the public landing page label (wording only)", () => {
  it("names the offer the same way on the invoice PDF in English and Arabic", () => {
    const stored = { amountMinor: 0, subtotalMinor: 0, websiteMinor: 0, websiteFree: true, websiteListMinor: 150_000, status: "open", currency: "JOD" };
    const english = invoicePdfInput("INV-W", { ...stored, amountMinor: PRO, subtotalMinor: PRO }, { name: "G" });
    expect(english.lines.map((line) => line.description)).toContain("Public landing page, free (launch offer)");
    const paid = invoicePdfInput("INV-W", { ...stored, websiteFree: false, websiteMinor: 150_000, amountMinor: PRO + 150_000, subtotalMinor: PRO + 150_000 }, { name: "G" });
    expect(paid.lines.map((line) => line.description)).toContain("Public landing page");
    const arabic = invoicePdfInput("INV-W", { ...stored, websiteFree: false, websiteMinor: 150_000, amountMinor: PRO + 150_000, subtotalMinor: PRO + 150_000 }, { name: "G" }, { locale: "ar" });
    expect(arabic.lines.map((line) => line.description)).toContain("صفحة تعريفية عامة");
  });
});

describe("card money for the amount before the fee arrives after suspension", () => {
  const stubCard = () => {
    vi.stubEnv("RIVET_CARD_PAYMENTS_ENABLED", "1");
    vi.stubEnv("POLAR_ACCESS_TOKEN", "polar_oat_test_token");
    vi.stubEnv("POLAR_ENVIRONMENT", "sandbox");
    vi.stubEnv("POLAR_WEBHOOK_SECRET", "polar_whs_test_secret_value");
    vi.stubEnv("POLAR_PRODUCT_ID_MONTHLY", "prod-monthly");
    vi.stubEnv("POLAR_PRODUCT_ID_ANNUAL", "prod-annual");
    vi.stubEnv("POLAR_PRODUCT_ID_ONE_TIME", "prod-one-time");
    vi.stubEnv("RIVET_SITE_URL", "https://app.example.test");
  };
  const order = (id: string, cents: number) => parsePolarEvent({
    type: "order.paid", timestamp: iso(Date.now()),
    data: {
      id, status: "paid", paid: true, billing_reason: "subscription_create", currency: "usd",
      subtotal_amount: cents, discount_amount: 0, net_amount: cents, tax_amount: 0, total_amount: cents,
      customer_id: "cus-1", customer: { id: "cus-1", external_id: "org-fee", email: "owner@fee.example", name: "Fee Owner" },
      subscription_id: "sub-1", product_id: "prod-monthly", created_at: iso(Date.now()),
      metadata: { rivet_organization_id: "org-fee", rivet_invoice_id: "INV-FEE", rivet_cycle_key: CYCLE },
    },
  })!;
  const apply = (t: TestConvex<typeof schema>, id: string, cents: number) => {
    const event = order(id, cents);
    return t.mutation(internal.polar.applyWebhookEvent, { webhookId: `msg-${id}`, eventType: event.type, receivedAt: Date.now(), ...(event.kind === "order" ? { order: event.order } : {}) });
  };

  it("settles the invoice, waives the fee with an audit reason and alerts operators once", async () => {
    stubCard();
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "suspended", invoices: [renewalInvoice(withReactivationFee(renewalInvoice({ status: "past_due" }), "x")!)] });
    expect(await apply(t, "order-pre-fee", 28_050)).toEqual({ outcome: "applied" });
    expect(await invoiceRow(t)).toMatchObject({ status: "paid", amountMinor: PRO, paymentMethod: "card" });
    expect(await invoiceRow(t)).not.toHaveProperty("reactivationFeeMinor");
    expect((await organization(t)).status).toBe("active");
    expect(await audits(t, "invoice.reactivation_fee.waived")).toEqual([expect.objectContaining({ reason: expect.stringContaining("arrived after suspension"), before: expect.objectContaining({ reactivationFeeMinor: 50_000 }) })]);
    const alerts = (await t.run(async (ctx) => await ctx.db.query("operationalNotifications").collect())).filter((row) => row.dedupeKey === "polar-fee-waived:INV-FEE");
    expect(alerts).toHaveLength(1);
  });

  it("still rejects any other amount and keeps the fee", async () => {
    stubCard();
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "suspended", invoices: [renewalInvoice(withReactivationFee(renewalInvoice({ status: "past_due" }), "x")!)] });
    expect(await apply(t, "order-odd", 12_345)).toMatchObject({ outcome: "rejected", detail: "amount_mismatch" });
    expect(await invoiceRow(t)).toMatchObject({ status: "past_due", amountMinor: 249_000, reactivationFeeMinor: 50_000 });
    expect((await organization(t)).status).toBe("suspended");
    expect(await audits(t, "invoice.reactivation_fee.waived")).toHaveLength(0);
  });
});

describe("payment details sent back keep the gym its 3 days (launch review SUB-02)", () => {
  const claim = { status: "submitted", method: "cliq", reference: "R1", payerName: "A B", paidOn: "2026-09-20", amountMinor: PRO, submittedAt: iso(SUSPEND_AT - 5 * DAY_MS) };

  it("says the day in the email and does not suspend before it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(SUSPEND_AT);
    const t = convexTest(schema, modules);
    await seedGym(t, { status: "past_due", invoices: [renewalInvoice({ status: "past_due", paymentClaim: claim })] });
    await t.withIdentity({ subject: "clerk-admin-fee" }).mutation(api.domain.mutate, operation("platform.invoice.payment_reject", { invoiceId: "INV-FEE", reason: "No such transfer." }));
    const email = (await t.run(async (ctx) => await ctx.db.query("operationalEmailDeliveries").collect())).find((row) => row.kind === "platform_payment_returned")!;
    // 22 days after 31 August, plus 3 days.
    expect(email.text).toContain("Send the new details before");
    expect(email.text).toContain("25 Sept 2026");
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: SUSPEND_AT + 3 * DAY_MS - 1 })).toMatchObject({ suspended: 0 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: SUSPEND_AT + 3 * DAY_MS })).toMatchObject({ suspended: 1 });
  });
});
