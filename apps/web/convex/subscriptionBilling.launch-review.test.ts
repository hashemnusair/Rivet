import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { parsePolarEvent } from "./polarModel";
import { billingAnchorDayOf, termChange, termEnd, upgradeActivation, DAY_MS } from "./subscriptionTerm";
import { platformInvoiceEmailFacts } from "./platformInvoiceDocument";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-sub-${name}` });
const iso = (ms: number) => new Date(ms).toISOString();

beforeEach(() => {
  // Scheduled functions (the card sync) run only when a test asks for them.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------- SUB-07 (pure)

describe("an upgrade after the renewal was paid early (SUB-07)", () => {
  const NOW = Date.parse("2026-12-01T12:00:00.000Z");
  const STARTER = 39_000;
  const PRO = 199_000;
  /** Term A is in use and ends in 10 days; term B (its renewal) was paid early and starts then. */
  const earlyPaid = {
    periodEndsAt: NOW + 40 * DAY_MS,
    periodStartsAt: NOW + 10 * DAY_MS,
    monthlyPriceMinor: STARTER,
    amountMinor: STARTER,
    interval: "monthly" as const,
    previous: { periodStartsAt: NOW - 20 * DAY_MS, periodEndsAt: NOW + 10 * DAY_MS, amountMinor: STARTER },
  };

  it("credits the unused days of the term in use as well as the whole prepaid term", () => {
    const change = termChange({ now: NOW, interval: "monthly", monthlyPriceMinor: PRO, outgoing: earlyPaid });
    // 10 of 30 days of term A (13 000) plus all of term B (39 000).
    expect(change.creditMinor).toBe(13_000 + 39_000);
    expect(change.creditDays).toBe(30 + 10);
    expect(change.amountMinor).toBe(PRO - 52_000);
    expect(change.forfeitedMinor).toBe(0);
  });

  it("without the term in use only the prepaid term is credited (what happened before)", () => {
    const { previous: _previous, ...prepaidOnly } = earlyPaid;
    expect(termChange({ now: NOW, interval: "monthly", monthlyPriceMinor: PRO, outgoing: prepaidOnly }).creditMinor).toBe(39_000);
  });

  it("keeps an ordinary mid-term upgrade as it was", () => {
    const outgoing = { periodEndsAt: NOW + 10 * DAY_MS, periodStartsAt: NOW - 20 * DAY_MS, monthlyPriceMinor: STARTER, amountMinor: STARTER, interval: "monthly" as const };
    const change = termChange({ now: NOW, interval: "monthly", monthlyPriceMinor: PRO, outgoing });
    expect(change).toMatchObject({ creditMinor: 13_000, creditDays: 10, amountMinor: PRO - 13_000 });
  });

  it("on the renewal day the prepaid term has started: nothing extra, no double credit", () => {
    const day = NOW + 10 * DAY_MS;
    const change = termChange({ now: day, interval: "monthly", monthlyPriceMinor: PRO, outgoing: earlyPaid });
    expect(change.creditMinor).toBe(39_000);
    expect(change.creditDays).toBe(30);
  });

  it("never bills a negative invoice: a credit above the new price is capped, as before", () => {
    const change = termChange({ now: NOW, interval: "monthly", monthlyPriceMinor: 49_000, outgoing: earlyPaid });
    expect(change.creditMinor).toBe(49_000);
    expect(change.amountMinor).toBe(0);
    expect(change.forfeitedMinor).toBe(3_000);
  });

  it("is the same number at activation: the credit quoted is the credit applied", () => {
    const change = termChange({ now: NOW, interval: "monthly", monthlyPriceMinor: PRO, outgoing: earlyPaid });
    const activation = upgradeActivation({ now: NOW, interval: "monthly", amountMinor: change.amountMinor, subtotalMinor: change.subtotalMinor, onboardingFeeMinor: 0, creditMinor: change.creditMinor, outgoing: earlyPaid });
    expect(activation).toMatchObject({ quotedCreditMinor: 52_000, appliedCreditMinor: 52_000, consumedCreditMinor: 0, fundedSubscriptionMinor: PRO });
    expect(activation.periodEnd).toBe(iso(termEnd(NOW, "monthly")));
  });
});

// ---------------------------------------------------------------- shared seed

type Row = Record<string, unknown>;

async function seedGym(t: TestConvex<typeof schema>, input: { status: string; plan: "Starter" | "Pro"; boundary: number; invoices: Row[]; organization?: Row }) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", {
      publicId: "org-sub", name: "Sub Gym", slug: "sub-gym", status: input.status as "active", subscriptionPlan: input.plan, billingInterval: "monthly",
      subscriptionStartedAt: input.boundary - 120 * DAY_MS, currentPeriodEndsAt: input.boundary, billingAnchorDay: 5, timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now,
      ...(input.organization ?? {}),
    });
    const branch = await ctx.db.insert("branches", { organizationId, publicId: "branch-sub", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "owner-sub", authSubject: "clerk-owner-sub", email: "owner@sub.example", fullName: "Sub Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "admin-sub", authSubject: "clerk-admin-sub", email: "admin@sub.example", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId, entityType: "marketplaceGym", publicId: "listing-sub", createdAt: now, updatedAt: now, data: { id: "listing-sub", name: "Sub Gym", targetOrganizationId: "org-sub", subscriptionStatus: input.status, rivetPlan: input.plan, billingInterval: "monthly", isPublic: input.status === "active" } });
    for (const [index, invoice] of input.invoices.entries()) {
      const id = String(invoice.id);
      await ctx.db.insert("domainRecords", { organizationId, entityType: "platformInvoice", publicId: id, createdAt: now + index, updatedAt: now + index, data: { gymId: "listing-sub", gym: "Sub Gym", currency: "JOD", billingInterval: "monthly", createdAt: new Date(now + index).toISOString(), ...invoice } });
    }
  });
}

const invoices = async (t: TestConvex<typeof schema>) => new Map((await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).collect())).map((row) => [row.publicId, row.data as Row]));
const organization = async (t: TestConvex<typeof schema>) => (await t.run(async (ctx) => await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-sub")).unique()))!;

// ---------------------------------------------------------------- SUB-07 (whole path)

describe("the upgrade quote, invoice and activation agree after an early renewal (SUB-07)", () => {
  it("credits both terms on the quote and the invoice, and applies exactly that at confirmation", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const boundaryA = now + 10 * DAY_MS;
    const boundaryB = termEnd(boundaryA, "monthly");
    await seedGym(t, {
      status: "active", plan: "Starter", boundary: boundaryB,
      invoices: [
        { id: "INV-A", status: "paid", amountMinor: 39_000, subtotalMinor: 39_000, periodStart: iso(boundaryA - 30 * DAY_MS), periodEnd: iso(boundaryA), cycleKey: "subscription:org-sub:monthly:a" },
        { id: "INV-B", status: "paid", amountMinor: 39_000, subtotalMinor: 39_000, periodStart: iso(boundaryA), periodEnd: iso(boundaryB), cycleKey: "subscription:org-sub:monthly:b" },
      ],
    });
    const owner = t.withIdentity({ subject: "clerk-owner-sub" });
    const plans = await owner.query(api.domain.query, operation("billing.plans")) as { options: Array<{ plan: string; creditMinor: number; creditDays: number; amountMinor: number }> };
    const termADays = Math.round((boundaryA - (boundaryA - 30 * DAY_MS)) / DAY_MS);
    const daysLeft = Math.ceil((boundaryA - now) / DAY_MS);
    const credit = 39_000 + Math.round((39_000 * daysLeft) / termADays);
    const termBDays = Math.ceil((boundaryB - boundaryA) / DAY_MS);
    expect(plans.options.find((option) => option.plan === "Pro")).toMatchObject({ creditMinor: credit, creditDays: termBDays + daysLeft, amountMinor: 199_000 - credit });

    const checkout = await owner.mutation(api.domain.mutate, operation("billing.plan_change.request", { plan: "Pro" })) as { invoice: { id: string; amountMinor: number; creditMinor: number } };
    expect(checkout.invoice).toMatchObject({ creditMinor: credit, amountMinor: 199_000 - credit });
    const quoted = (await invoices(t)).get(checkout.invoice.id)!;
    expect(quoted.creditDays).toBe(termBDays + daysLeft);
    // The quote does not expire the moment it is made.
    expect(Date.parse(String(quoted.quoteValidUntil))).toBeGreaterThan(now);

    await owner.mutation(api.domain.mutate, operation("billing.payment.submit", { invoiceId: checkout.invoice.id, method: "cliq", reference: "CLIQ-UP", payerName: "Sub Owner", paidOn: new Date().toISOString().slice(0, 10) }));
    const platform = t.withIdentity({ subject: "clerk-admin-sub" });
    await platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: checkout.invoice.id, reference: "CLIQ-UP", reason: "Checked CliQ payment" }));
    const paid = (await invoices(t)).get(checkout.invoice.id)!;
    expect(paid).toMatchObject({ status: "paid", creditMinor: credit, upgradeActivation: { quotedCreditMinor: credit, appliedCreditMinor: credit, consumedCreditMinor: 0, fundedSubscriptionMinor: 199_000 } });
    expect((await organization(t))).toMatchObject({ subscriptionPlan: "Pro", status: "active" });
    expect((await organization(t)).currentPeriodEndsAt).toBeGreaterThanOrEqual(now + 28 * DAY_MS);
  });

  it("refuses a quote whose paid funding changed (the early-paid renewal was voided)", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const boundaryA = now + 10 * DAY_MS;
    const boundaryB = termEnd(boundaryA, "monthly");
    await seedGym(t, {
      status: "active", plan: "Starter", boundary: boundaryB,
      invoices: [
        { id: "INV-A", status: "paid", amountMinor: 39_000, subtotalMinor: 39_000, periodStart: iso(boundaryA - 30 * DAY_MS), periodEnd: iso(boundaryA), cycleKey: "subscription:org-sub:monthly:a" },
        { id: "INV-B", status: "paid", amountMinor: 39_000, subtotalMinor: 39_000, periodStart: iso(boundaryA), periodEnd: iso(boundaryB), cycleKey: "subscription:org-sub:monthly:b" },
      ],
    });
    const owner = t.withIdentity({ subject: "clerk-owner-sub" });
    const checkout = await owner.mutation(api.domain.mutate, operation("billing.plan_change.request", { plan: "Pro" })) as { invoice: { id: string } };
    await owner.mutation(api.domain.mutate, operation("billing.payment.submit", { invoiceId: checkout.invoice.id, method: "cliq", reference: "CLIQ-UP", payerName: "Sub Owner", paidOn: new Date().toISOString().slice(0, 10) }));
    // The term in use is no longer the one the quote credited.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", "INV-A")).unique();
      await ctx.db.patch(row!._id, { data: { ...(row!.data as Row), subtotalMinor: 20_000, amountMinor: 20_000 } });
    });
    const platform = t.withIdentity({ subject: "clerk-admin-sub" });
    await expect(platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: checkout.invoice.id, reference: "CLIQ-UP", reason: "Checked CliQ payment" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
  });
});

// ---------------------------------------------------------------- SUB-11

describe("a gym suspended through whole terms starts a new term when it pays (SUB-11)", () => {
  const renewal = (id: string, start: number, end: number, extra: Row = {}): Row => ({ id, status: "open", amountMinor: 199_000, amount: "JOD 199.000", subtotalMinor: 199_000, periodStart: iso(start), periodEnd: iso(end), issuedAt: iso(start - 24 * DAY_MS), dueAt: iso(start - 10 * DAY_MS), cycleKey: `subscription:org-sub:monthly:${id}`, lines: [{ key: "base", quantity: 1, amountMinor: 199_000 }], ...extra });

  it("operator confirms: new term from today, anchor day moves, skipped invoices are voided with an audit event, gym is active, nothing is invoiced for weeks", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    const t = convexTest(schema, modules);
    const now = Date.now();
    const boundary = now - 70 * DAY_MS;
    await seedGym(t, {
      status: "suspended", plan: "Pro", boundary,
      invoices: [renewal("INV-OLD-1", boundary, boundary + 30 * DAY_MS), renewal("INV-OLD-2", boundary + 30 * DAY_MS, boundary + 60 * DAY_MS, { status: "past_due" })],
    });
    const platform = t.withIdentity({ subject: "clerk-admin-sub" });
    const before = Date.now();
    await platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-OLD-2", reference: "BANK-1", reason: "Checked bank transfer" }));
    const org = await organization(t);
    expect(org.status).toBe("active");
    expect(org.currentPeriodEndsAt).toBeGreaterThanOrEqual(termEnd(before, "monthly"));
    expect(org.currentPeriodEndsAt).toBeLessThanOrEqual(termEnd(Date.now(), "monthly"));
    expect(org.billingAnchorDay).toBe(billingAnchorDayOf(before));
    const after = await invoices(t);
    expect(after.get("INV-OLD-2")).toMatchObject({ status: "paid", periodStart: expect.any(String), periodEnd: iso(org.currentPeriodEndsAt!) });
    expect(Date.parse(String(after.get("INV-OLD-2")!.periodStart))).toBeGreaterThanOrEqual(before);
    expect(after.get("INV-OLD-1")).toMatchObject({ status: "void" });
    const audits = await t.run(async (ctx) => await ctx.db.query("platformAuditEvents").collect());
    expect(audits.find((event) => event.action === "invoice.void" && event.entityPublicId === "INV-OLD-1")).toMatchObject({ summary: expect.stringContaining("suspended through") });
    // The listing comes back, and the job does not chase the gym for the missed months.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: before + 3 * DAY_MS })).toMatchObject({ invoicesCreated: 0, markedPastDue: 0, suspended: 0 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: org.currentPeriodEndsAt! - 24 * DAY_MS })).toMatchObject({ invoicesCreated: 1 });
  });

  it("a gym that pays late but was not suspended keeps the original renewal date", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const boundary = now - 5 * DAY_MS;
    await seedGym(t, { status: "past_due", plan: "Pro", boundary, invoices: [renewal("INV-LATE", boundary, boundary + 30 * DAY_MS, { status: "past_due" })] });
    const platform = t.withIdentity({ subject: "clerk-admin-sub" });
    await platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-LATE", reference: "BANK-2", reason: "Checked bank transfer" }));
    const org = await organization(t);
    expect(org).toMatchObject({ status: "active", currentPeriodEndsAt: boundary + 30 * DAY_MS, billingAnchorDay: 5 });
    expect((await invoices(t)).get("INV-LATE")).toMatchObject({ status: "paid", periodStart: iso(boundary), periodEnd: iso(boundary + 30 * DAY_MS) });
  });

  it("a suspended gym restarts on the payment day even when the invoiced term has not ended, and the paid invoice shows the new dates", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    const t = convexTest(schema, modules);
    const now = Date.now();
    // Suspended on day 3, paying on day 10 of a term that runs another 20 days.
    const boundary = now - 10 * DAY_MS;
    await seedGym(t, { status: "suspended", plan: "Pro", boundary, invoices: [renewal("INV-OLD-0", boundary - 30 * DAY_MS, boundary), renewal("INV-HOLD", boundary, boundary + 30 * DAY_MS)] });
    const platform = t.withIdentity({ subject: "clerk-admin-sub" });
    const before = Date.now();
    await platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-HOLD", reference: "BANK-3", reason: "Checked bank transfer" }));
    const org = await organization(t);
    expect(org.status).toBe("active");
    expect(org.currentPeriodEndsAt).toBeGreaterThanOrEqual(termEnd(before, "monthly"));
    expect(org.currentPeriodEndsAt).toBeLessThanOrEqual(termEnd(Date.now(), "monthly"));
    expect(org.billingAnchorDay).toBe(billingAnchorDayOf(before));
    const after = await invoices(t);
    const paid = after.get("INV-HOLD")!;
    expect(paid).toMatchObject({ status: "paid", periodEnd: iso(org.currentPeriodEndsAt!) });
    expect(Date.parse(String(paid.periodStart))).toBeGreaterThanOrEqual(before);
    // The email and PDF of the paid invoice carry the new term, not the old one.
    expect(platformInvoiceEmailFacts("INV-HOLD", paid)).toMatchObject({ periodStart: paid.periodStart, periodEnd: paid.periodEnd });
    expect(after.get("INV-OLD-0")).toMatchObject({ status: "void" });
  });

  it("leaves an older renewal invoice with a submitted payment claim alone", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const boundary = now - 10 * DAY_MS;
    await seedGym(t, { status: "suspended", plan: "Pro", boundary, invoices: [renewal("INV-OLD-C", boundary - 30 * DAY_MS, boundary, { paymentClaim: { status: "submitted", amountMinor: 199_000, method: "cliq", reference: "C" } }), renewal("INV-NEW", boundary, boundary + 30 * DAY_MS)] });
    const platform = t.withIdentity({ subject: "clerk-admin-sub" });
    await platform.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-NEW", reference: "BANK-4", reason: "Checked bank transfer" }));
    expect((await invoices(t)).get("INV-OLD-C")).toMatchObject({ status: "open" });
  });

  it("leaves an older renewal invoice whose card charge waits for review alone", async () => {
    const t = convexTest(schema, modules);
    const boundary = Date.now() - 10 * DAY_MS;
    await seedGym(t, { status: "suspended", plan: "Pro", boundary, invoices: [renewal("INV-OLD-R", boundary - 30 * DAY_MS, boundary, { cardReview: { orderId: "o1", amountMinor: 100, currency: "USD", reason: "amount_mismatch", at: iso(boundary) } }), renewal("INV-NEW", boundary, boundary + 30 * DAY_MS)] });
    await t.withIdentity({ subject: "clerk-admin-sub" }).mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: "INV-NEW", reference: "BANK-5", reason: "Checked bank transfer" }));
    expect((await invoices(t)).get("INV-OLD-R")).toMatchObject({ status: "open" });
  });

  it("card payment reactivates the same way", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("RIVET_CARD_PAYMENTS_ENABLED", "1");
    vi.stubEnv("POLAR_ACCESS_TOKEN", "polar_oat_test_token");
    vi.stubEnv("POLAR_ENVIRONMENT", "sandbox");
    vi.stubEnv("POLAR_WEBHOOK_SECRET", "polar_whs_test_secret_value");
    vi.stubEnv("POLAR_PRODUCT_ID_MONTHLY", "prod-monthly");
    vi.stubEnv("POLAR_PRODUCT_ID_ANNUAL", "prod-annual");
    vi.stubEnv("POLAR_PRODUCT_ID_ONE_TIME", "prod-one-time");
    vi.stubEnv("RIVET_SITE_URL", "https://app.example.test");
    const now = Date.now();
    const boundary = now - 40 * DAY_MS;
    await seedGym(t, {
      status: "suspended", plan: "Pro", boundary,
      invoices: [renewal("INV-CARD-OLD", boundary - 30 * DAY_MS, boundary), renewal("INV-CARD", boundary, boundary + 30 * DAY_MS)],
    });
    const cycleKey = "subscription:org-sub:monthly:INV-CARD";
    const event = parsePolarEvent({
      type: "order.paid", timestamp: iso(now),
      data: {
        id: "order-sub", status: "paid", paid: true, billing_reason: "subscription_create", currency: "usd",
        subtotal_amount: 28_050, discount_amount: 0, net_amount: 28_050, tax_amount: 0, total_amount: 28_050,
        customer_id: "cus-1", customer: { id: "cus-1", external_id: "org-sub", email: "owner@sub.example", name: "Sub Owner" },
        subscription_id: "sub-1", product_id: "prod-monthly", created_at: iso(now),
        metadata: { rivet_organization_id: "org-sub", rivet_invoice_id: "INV-CARD", rivet_cycle_key: cycleKey },
      },
    })!;
    const before = Date.now();
    const result = await t.mutation(internal.polar.applyWebhookEvent, { webhookId: "msg-sub", eventType: event.type, receivedAt: before, ...(event.kind === "order" ? { order: event.order } : {}) });
    expect(result).toEqual({ outcome: "applied" });
    const org = await organization(t);
    expect(org.status).toBe("active");
    expect(org.currentPeriodEndsAt).toBeGreaterThanOrEqual(termEnd(before, "monthly"));
    expect(org.billingAnchorDay).toBe(billingAnchorDayOf(before));
    const after = await invoices(t);
    expect(after.get("INV-CARD")).toMatchObject({ status: "paid", paymentMethod: "card" });
    expect(Date.parse(String(after.get("INV-CARD")!.periodStart))).toBeGreaterThanOrEqual(before);
    expect(after.get("INV-CARD-OLD")).toMatchObject({ status: "void" });
  });
});
