import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-test-${name}` });

async function seed(t: TestConvex<typeof schema>, options: { interval: "monthly" | "annual"; status: "trial" | "active"; boundary: number; card?: { state: "scheduled" | "active" | "ending" | "failed" | "ended"; periodEndsAt?: number; failedBoundary?: number; /** Agreed to the card payment terms (agreement 1.4 or the card panel); default true. */ terms?: boolean } }) {
  await t.run(async (ctx) => {
    const now = options.boundary - 10 * 86_400_000;
    const organization = await ctx.db.insert("organizations", {
      publicId: "org-reconcile",
      name: "Reconcile Gym",
      slug: "reconcile-gym",
      status: options.status,
      subscriptionPlan: "Pro",
      billingInterval: options.interval,
      subscriptionStartedAt: options.status === "trial" ? options.boundary - 30 * 86_400_000 : options.boundary - 31 * 86_400_000,
      ...(options.status === "trial" ? { trialEndsAt: options.boundary } : { currentPeriodEndsAt: options.boundary }),
      ...(options.card ? { cardAutoPay: options.card.state, polarCustomerId: "polar-customer", polarSubscriptionId: "polar-sub", ...(options.card.periodEndsAt !== undefined ? { cardAutoPayPeriodEndsAt: options.card.periodEndsAt } : {}), ...(options.card.failedBoundary !== undefined ? { cardAutoPayFailedBoundary: options.card.failedBoundary } : {}) } : {}),
      timezone: "UTC",
      currency: "JOD",
      createdAt: now,
      updatedAt: now,
    });
    const branch = await ctx.db.insert("branches", { organizationId: organization, publicId: "branch-reconcile", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "owner-reconcile", authSubject: "clerk-owner-reconcile", email: "owner@reconcile.example", fullName: "Reconcile Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId: organization, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    if (options.card && options.card.terms !== false) await ctx.db.patch(organization, { cardPaymentTerms: { termsVersion: "1.4 · 18 December 2026", source: "agreement", acceptedAt: now, acceptedByUserId: owner, acceptedByName: "Reconcile Owner" } });
    await ctx.db.insert("users", { publicId: "admin-reconcile", authSubject: "clerk-admin-reconcile", email: "admin@reconcile.example", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "marketplaceGym", publicId: "reconcile-gym", createdAt: now, updatedAt: now, data: { id: "reconcile-gym", name: "Reconcile Gym", targetOrganizationId: "org-reconcile", subscriptionStatus: options.status, rivetPlan: "Pro", billingInterval: options.interval, isPublic: true, branches: [] } });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "platformPlan", publicId: "Pro", createdAt: now, updatedAt: now, data: { id: "Pro", name: "Pro", priceMinor: 249_000, branches: 8, staff: 80, members: 10_000, tone: "night" } });
  });
}

describe("subscription reconciliation lifecycle", () => {
  const envName = "RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED";
  const previousValue = process.env[envName];

  beforeEach(() => {
    process.env[envName] = "1";
  });

  afterEach(() => {
    if (previousValue === undefined) delete process.env[envName];
    else process.env[envName] = previousValue;
  });

  it("defaults off, reports a read-only aggregate preview, and makes no writes", async () => {
    delete process.env[envName];
    const t = convexTest(schema, modules);
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "trial", boundary });

    const preview = await t.query(internal.subscriptionReconciliation.preview, { now: boundary + 2 * 86_400_000 });
    expect(preview).toMatchObject({
      enabled: false,
      processed: 1,
      eligible: 1,
      invoicesToCreate: 1,
      invoicesToMarkPastDue: 0,
      organizationsToSuspend: 0,
      earliestBoundary: boundary,
      latestBoundary: boundary,
    });
    const result = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary + 2 * 86_400_000 });
    expect(result).toEqual({ enabled: false, processed: 0, invoicesCreated: 0, markedPastDue: 0, suspended: 0 });
    const state = await t.run(async (ctx) => ({
      invoices: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).collect(),
      organization: await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique(),
      audits: await ctx.db.query("platformAuditEvents").collect(),
      emails: await ctx.db.query("operationalEmailDeliveries").collect(),
    }));
    expect(state.invoices).toHaveLength(0);
    expect(state.organization?.status).toBe("trial");
    expect(state.audits).toHaveLength(0);
    expect(state.emails).toHaveLength(0);
  });

  // Before the 10-days-in-advance rule this was the normal timeline. It is now
  // the transitional case: a gym already inside the issue window (or coming
  // off card auto-pay) still gets the agreement's full 14 days, so its
  // invoice falls due after the renewal date and every clock runs from there.
  it("an invoice raised only three days early still gives the agreement's 14 days to pay, then notice, then suspends", async () => {
    const t = convexTest(schema, modules);
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "trial", boundary });

    const reminder = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 3 * 86_400_000 });
    expect(reminder).toMatchObject({ invoicesCreated: 1, markedPastDue: 0, suspended: 0 });
    const repeat = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 3 * 86_400_000 });
    expect(repeat).toMatchObject({ invoicesCreated: 0 });
    const reminderAudits = await t.run(async (ctx) => ctx.db.query("platformAuditEvents").collect());
    expect(reminderAudits).toEqual([expect.objectContaining({ action: "subscription.invoice.created", actorPublicId: "system:subscription-reconciliation", correlationId: expect.stringContaining("invoice_created") })]);
    expect(reminderAudits[0]).not.toHaveProperty("actorUserId");
    const invoice = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).unique())!);
    // Raised three days before the term, payable within fourteen days of that.
    const dueAt = boundary - 3 * 86_400_000 + 14 * 86_400_000;
    // Reminders count down to the due date, not to the renewal date.
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: dueAt - 7 * 86_400_000 });
    expect(invoice.data).toMatchObject({ status: "open", billingInterval: "monthly", cycleKey: expect.stringContaining("monthly"), dueAt: new Date(dueAt).toISOString() });

    // The term boundary alone is not a default: the gym still has its 14 days.
    const boundaryRun = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary });
    expect(boundaryRun).toMatchObject({ markedPastDue: 0, suspended: 0 });
    expect((await t.run(async (ctx) => await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique()))?.status).toBe("trial");

    const due = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: dueAt });
    expect(due).toMatchObject({ markedPastDue: 1, suspended: 0 });
    expect((await t.run(async (ctx) => await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique()))?.status).toBe("past_due");
    // Fourteen days overdue plus seven days' notice before access is cut.
    const notice = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: dueAt + 20 * 86_400_000 });
    expect(notice).toMatchObject({ suspended: 0 });
    const suspended = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: dueAt + 21 * 86_400_000 });
    expect(suspended).toMatchObject({ suspended: 1 });
    const repeatSuspended = await t.mutation(internal.subscriptionReconciliation.reconcile, { now: dueAt + 21 * 86_400_000 });
    expect(repeatSuspended).toMatchObject({ suspended: 0 });
    const state = await t.run(async (ctx) => ({
      organization: await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique(),
      listing: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).unique(),
      emails: (await ctx.db.query("operationalEmailDeliveries").collect()).map((row) => ({ kind: row.kind, dedupeKey: row.dedupeKey })),
      audits: (await ctx.db.query("platformAuditEvents").collect()).filter((event) => event.actorPublicId === "system:subscription-reconciliation"),
    }));
    expect(state.organization).toMatchObject({ status: "suspended" });
    expect(state.listing?.data).toMatchObject({ subscriptionStatus: "suspended", isPublic: false });
    expect(state.emails).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "platform_invoice_reminder" }),
      expect.objectContaining({ kind: "platform_invoice_past_due" }),
      expect.objectContaining({ kind: "platform_subscription_suspended" }),
    ]));
    // The suspension also adds the reactivation fee to the invoice, with its own audit event.
    expect(state.audits).toHaveLength(4);
    expect(state.audits.find((event) => event.action === "invoice.reactivation_fee.added")).toMatchObject({ before: expect.objectContaining({ reactivationFeeMinor: 0 }), after: expect.objectContaining({ reactivationFeeMinor: 50_000 }) });
    const createdAudit = state.audits.find((event) => event.action === "subscription.invoice.created");
    const pastDueAudit = state.audits.find((event) => event.action === "subscription.invoice.past_due");
    const suspendedAudit = state.audits.find((event) => event.action === "subscription.suspended");
    expect(createdAudit).toMatchObject({ before: { invoiceStatus: null }, after: expect.objectContaining({ invoiceStatus: "open", cycleKey: expect.any(String) }) });
    expect(pastDueAudit).toMatchObject({ before: expect.objectContaining({ invoiceStatus: "open", organizationStatus: "trial" }), after: expect.objectContaining({ invoiceStatus: "past_due", organizationStatus: "past_due", subscriptionStatus: "overdue" }) });
    expect(suspendedAudit).toMatchObject({ before: expect.objectContaining({ organizationStatus: "past_due" }), after: expect.objectContaining({ organizationStatus: "suspended", subscriptionStatus: "suspended", isPublic: false }) });
  });

  it("prices annual cycles at the 5% discount and payment reactivates the tenant for the next period", async () => {
    const t = convexTest(schema, modules);
    const boundary = Date.parse("2026-09-30T12:00:00.000Z");
    await seed(t, { interval: "annual", status: "active", boundary });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 3 * 86_400_000 });
    const invoice = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).unique())!);
    expect(invoice.data).toMatchObject({ amountMinor: 2_268_600, billingInterval: "annual", status: "open" });
    const admin = t.withIdentity({ subject: "clerk-admin-reconcile" });
    await admin.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: invoice.publicId, reference: "BANK-ANNUAL-1", reason: "Annual transfer received." }));
    const state = await t.run(async (ctx) => ({
      organization: await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique(),
      invoice: await ctx.db.get(invoice._id),
    }));
    expect(state.invoice?.data).toMatchObject({ status: "paid", billingInterval: "annual" });
    expect(state.organization).toMatchObject({ status: "active", billingInterval: "annual", currentPeriodEndsAt: Date.parse("2027-09-30T12:00:00.000Z") });
  });

  it("raises a manual renewal 24 days ahead, due 10 days before the renewal date, and the gym only falls behind when its term ends", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary });
    const organization = async () => await t.run(async (ctx) => await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique());
    const invoiceRow = async () => await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).unique());

    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 24 * day - 1 })).toMatchObject({ invoicesCreated: 0 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 24 * day })).toMatchObject({ invoicesCreated: 1 });
    const invoice = (await invoiceRow())!;
    expect(invoice.data).toMatchObject({ status: "open", issuedAt: new Date(boundary - 24 * day).toISOString(), dueAt: new Date(boundary - 10 * day).toISOString(), periodStart: new Date(boundary).toISOString() });

    // What the payment page shows: the pay-by date, the renewal date and the rule.
    const owner = t.withIdentity({ subject: "clerk-owner-reconcile" });
    const checkout = await owner.query(api.domain.query, operation("billing.checkout", { organizationId: "org-reconcile" })) as { accessEndsAt?: string; paymentRules?: Record<string, unknown>; card?: { available: boolean; reason?: string } };
    expect(checkout.paymentRules).toEqual({ paymentTermDays: 14, manualAdvanceDays: 10, cardGraceDays: 3, payBy: new Date(boundary - 10 * day).toISOString(), renewalDate: new Date(boundary).toISOString() });
    // Access is never promised to end earlier than the old rule: 21 days after the paid term.
    expect(checkout.accessEndsAt).toBe(new Date(boundary + 21 * day).toISOString());
    expect(checkout.card).toMatchObject({ available: false, reason: "not_configured" });

    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 17 * day });
    const reminders = await t.run(async (ctx) => (await ctx.db.query("operationalEmailDeliveries").collect()).filter((row) => row.kind === "platform_invoice_reminder").map((row) => row.dedupeKey));
    expect(reminders).toEqual([expect.stringMatching(/:7d$/)]);

    // Due 10 days early: the invoice is overdue, the gym is not.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 10 * day })).toMatchObject({ markedPastDue: 1, suspended: 0 });
    expect((await invoiceRow())!.data).toMatchObject({ status: "past_due" });
    expect(await organization()).toMatchObject({ status: "active" });
    const listing = async () => (await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).unique()))!.data as Record<string, unknown>;
    expect((await listing()).subscriptionStatus).toBe("active");
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 1 });
    expect(await organization()).toMatchObject({ status: "active" });

    // The paid term has ended: now the gym itself is past due.
    expect(await t.query(internal.subscriptionReconciliation.preview, { now: boundary })).toMatchObject({ organizationsToMarkPastDue: 1, invoicesToMarkPastDue: 0 });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary });
    expect(await organization()).toMatchObject({ status: "past_due" });
    expect((await listing()).subscriptionStatus).toBe("overdue");
    const gymAudit = await t.run(async (ctx) => (await ctx.db.query("platformAuditEvents").collect()).find((event) => event.action === "subscription.past_due"));
    expect(gymAudit).toMatchObject({ actorPublicId: "system:subscription-reconciliation", before: expect.objectContaining({ organizationStatus: "active", invoiceStatus: "past_due" }), after: expect.objectContaining({ organizationStatus: "past_due", subscriptionStatus: "overdue" }) });
    const invoiceAudit = await t.run(async (ctx) => (await ctx.db.query("platformAuditEvents").collect()).find((event) => event.action === "subscription.invoice.past_due"));
    expect(invoiceAudit).toMatchObject({ after: expect.objectContaining({ invoiceStatus: "past_due", organizationStatus: "active" }) });

    // Suspension stays 21 days after the renewal date, exactly as before the rule.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary + 21 * day - 1 })).toMatchObject({ suspended: 0 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary + 21 * day })).toMatchObject({ suspended: 1 });
    expect(await organization()).toMatchObject({ status: "suspended" });
  });

  it("keeps the dates of an invoice raised before the rule", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary });
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique())!;
      await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: "INV-OLD", createdAt: boundary - 14 * day, updatedAt: boundary - 14 * day, data: { id: "INV-OLD", gym: "Reconcile Gym", amountMinor: 199_000, currency: "JOD", status: "open", issuedAt: new Date(boundary - 14 * day).toISOString(), dueAt: new Date(boundary).toISOString(), periodStart: new Date(boundary).toISOString(), periodEnd: new Date(boundary + 30 * day).toISOString(), cycleKey: `subscription:org-reconcile:monthly:${boundary}`, billingInterval: "monthly" } });
    });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 10 * day })).toMatchObject({ invoicesCreated: 0, markedPastDue: 0 });
    const invoice = await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).unique());
    expect(invoice?.data).toMatchObject({ status: "open", dueAt: new Date(boundary).toISOString() });
  });

  const cardState = async (t: TestConvex<typeof schema>) => await t.run(async (ctx) => ({
    organization: (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique())!,
    listing: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).unique(),
    invoices: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).collect(),
    emails: await ctx.db.query("operationalEmailDeliveries").collect(),
    audits: (await ctx.db.query("platformAuditEvents").collect()).filter((event) => event.actorPublicId === "system:subscription-reconciliation"),
  }));

  for (const state of ["scheduled", "active"] as const) {
    it(`leaves a ${state} card renewal to the card until 3 days after the renewal date, then stops access`, async () => {
      const t = convexTest(schema, modules);
      const day = 86_400_000;
      const boundary = Date.parse("2026-08-31T12:00:00.000Z");
      await seed(t, { interval: "monthly", status: "active", boundary, card: { state, periodEndsAt: boundary } });
      for (const now of [boundary - 24 * day, boundary - 10 * day, boundary, boundary + 3 * day - 1]) {
        expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now })).toMatchObject({ invoicesCreated: 0, markedPastDue: 0, suspended: 0 });
      }
      expect(await t.query(internal.subscriptionReconciliation.preview, { now: boundary })).toMatchObject({ organizationsHeldForCard: 1, invoicesToCreate: 0, organizationsToSuspend: 0 });
      let after = await cardState(t);
      expect(after.invoices).toHaveLength(0);
      expect(after.emails).toHaveLength(0);
      expect(after.organization).toMatchObject({ status: "active" });

      // No card payment 3 days after the renewal date: access stops.
      const lockout = boundary + 3 * day;
      expect(await t.query(internal.subscriptionReconciliation.preview, { now: lockout })).toMatchObject({ organizationsHeldForCard: 0, invoicesToCreate: 1, organizationsToSuspend: 1 });
      expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: lockout })).toMatchObject({ invoicesCreated: 1, markedPastDue: 1, suspended: 1 });
      after = await cardState(t);
      expect(after.organization).toMatchObject({ status: "suspended", cardAutoPayEndedReason: "payment_failed" });
      expect(after.listing?.data).toMatchObject({ subscriptionStatus: "suspended", isPublic: false });
      expect(after.invoices[0]!.data).toMatchObject({ status: "past_due", issuedBy: "card_payment_failed", amountMinor: 199_000 + 50_000, reactivationFeeMinor: 50_000, dueAt: new Date(lockout).toISOString(), periodStart: new Date(boundary).toISOString() });
      // One email: the suspension, saying it was the card renewal.
      expect(after.emails.map((row) => row.kind)).toEqual(["platform_subscription_suspended"]);
      expect(after.emails[0]).toMatchObject({ templateVersion: "platform-subscription-suspended-card-v1" });
      expect(after.emails[0]!.text).toContain("was not paid within 3 days of your renewal date");
      expect(after.audits.map((event) => event.action).sort()).toEqual(["invoice.reactivation_fee.added", "subscription.invoice.created", "subscription.suspended"]);
      expect(after.audits.find((event) => event.action === "subscription.suspended")).toMatchObject({ after: expect.objectContaining({ organizationStatus: "suspended", isPublic: false, cardAutoPayEndedReason: "payment_failed" }) });
      expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: lockout + day })).toMatchObject({ suspended: 0 });

      // Paying the invoice any way brings the gym back through the normal settle path.
      const admin = t.withIdentity({ subject: "clerk-admin-reconcile" });
      await admin.mutation(api.domain.mutate, operation("platform.invoice.payment", { invoiceId: after.invoices[0]!.publicId, reference: "CLIQ-CARD-1", reason: "CliQ received after the card failed." }));
      after = await cardState(t);
      expect(after.organization).toMatchObject({ status: "active" });
      expect(after.invoices[0]!.data).toMatchObject({ status: "paid" });
    });
  }

  it("tells the owner once, 3 days before the card is charged, the dollar amount and the day (SUB-05)", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary, card: { state: "active", periodEndsAt: boundary } });
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique())!;
      await ctx.db.patch(organization._id, { cardAutoPayAmountCents: 28_050 });
    });
    const reminders = async () => (await cardState(t)).emails.filter((row) => row.kind === "platform_card_renewal_reminder");
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 3 * day - 1 });
    expect(await reminders()).toHaveLength(0);
    for (const now of [boundary - 3 * day, boundary - 2 * day, boundary - 1]) await t.mutation(internal.subscriptionReconciliation.reconcile, { now });
    const sent = await reminders();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("280.50");
    expect(sent[0]!.text).toContain("31 Aug 2026");
    expect(sent[0]!.text).toContain("plus any tax");
  });

  it("sends no card charge reminder when auto-pay is stopping", async () => {
    const t = convexTest(schema, modules);
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary, card: { state: "ending", periodEndsAt: boundary } });
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique())!;
      await ctx.db.patch(organization._id, { cardAutoPayAmountCents: 28_050 });
    });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 86_400_000 });
    expect((await cardState(t)).emails.filter((row) => row.kind === "platform_card_renewal_reminder")).toHaveLength(0);
  });

  it("gives a failed card charge until the lockout day with no reminders or past due, and counts from Polar's charge up to a day late", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    const charged = boundary + 6 * 3_600_000;
    await seed(t, { interval: "monthly", status: "active", boundary, card: { state: "failed", periodEndsAt: charged, failedBoundary: boundary } });
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique())!;
      await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: "INV-FAILED", createdAt: charged, updatedAt: charged, data: { id: "INV-FAILED", gym: "Reconcile Gym", amountMinor: 249_000, currency: "JOD", status: "open", issuedBy: "card_payment_failed", issuedAt: new Date(charged).toISOString(), dueAt: new Date(charged + 3 * day).toISOString(), periodStart: new Date(boundary).toISOString(), periodEnd: new Date(boundary + 30 * day).toISOString(), cycleKey: `subscription:org-reconcile:monthly:${boundary}`, billingInterval: "monthly" } });
    });
    for (const now of [charged, charged + 2 * day, charged + 3 * day - 1]) {
      expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now })).toMatchObject({ invoicesCreated: 0, markedPastDue: 0, suspended: 0 });
    }
    let after = await cardState(t);
    expect(after.organization.status).toBe("active");
    expect(after.invoices[0]!.data).toMatchObject({ status: "open" });
    expect(after.emails).toHaveLength(0);
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: charged + 3 * day })).toMatchObject({ invoicesCreated: 0, markedPastDue: 1, suspended: 1 });
    after = await cardState(t);
    expect(after.organization.status).toBe("suspended");
  });

  it("holds the lockout for review when the gym has sent payment details", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary, card: { state: "failed", periodEndsAt: boundary, failedBoundary: boundary } });
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique())!;
      await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: "INV-FAILED", createdAt: boundary, updatedAt: boundary, data: { id: "INV-FAILED", gym: "Reconcile Gym", amountMinor: 249_000, currency: "JOD", status: "open", issuedAt: new Date(boundary).toISOString(), dueAt: new Date(boundary + 3 * day).toISOString(), periodStart: new Date(boundary).toISOString(), periodEnd: new Date(boundary + 30 * day).toISOString(), cycleKey: `subscription:org-reconcile:monthly:${boundary}`, billingInterval: "monthly", paymentClaim: { status: "submitted", method: "cliq", reference: "CLIQ-9", payerName: "Owner", paidOn: "2026-09-01", amountMinor: 249_000, submittedAt: new Date(boundary + day).toISOString() } } });
    });
    expect(await t.query(internal.subscriptionReconciliation.preview, { now: boundary + 3 * day })).toMatchObject({ organizationsToSuspend: 0, paymentReviewsRequired: 1 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary + 3 * day })).toMatchObject({ suspended: 0 });
    const after = await cardState(t);
    expect(after.organization.status).toBe("active");
    expect(after.audits.map((event) => event.action)).toContain("subscription.payment_review_required");
  });

  it("never goes quiet when an operator voids a renewal: tells the operators each day and counts it in the preview (SUB-01)", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 24 * day });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).unique())!;
      await ctx.db.patch(row._id, { data: { ...(row.data as Record<string, unknown>), status: "void" } });
    });
    const notices = async () => (await t.run(async (ctx) => await ctx.db.query("operationalNotifications").collect())).filter((row) => row.kind === "platform_renewal_voided");

    // Before the term begins the void is still a choice: no alert.
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - day });
    expect(await notices()).toHaveLength(0);

    expect(await t.query(internal.subscriptionReconciliation.preview, { now: boundary + day })).toMatchObject({ voidedRenewalsToResolve: 1 });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary + day });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary + day + 1000 });
    expect(await notices()).toHaveLength(1);
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary + 2 * day });
    expect(await notices()).toHaveLength(2);
    const audits = await t.run(async (ctx) => (await ctx.db.query("platformAuditEvents").collect()).filter((event) => event.action === "subscription.renewal_void_unresolved"));
    // The audit trail records the first day only; the notification repeats daily.
    expect(audits).toHaveLength(1);
    // Nothing was billed again and the gym was not suspended on its own account.
    const invoices = await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).collect());
    expect(invoices).toHaveLength(1);
  });

  it("attaches the invoice PDF to the issued email with the payment details (SUB-10)", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 24 * day });
    const emails = await t.run(async (ctx) => await ctx.db.query("operationalEmailDeliveries").collect());
    const issued = emails.find((row) => row.kind === "platform_invoice_issued");
    expect(issued?.attachments?.[0]).toMatchObject({ contentType: "application/pdf" });
    expect(issued?.attachments?.[0]?.filename).toMatch(/\.pdf$/);
    // A reminder is a nudge, not a second copy of the invoice.
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 17 * day });
    const reminder = (await t.run(async (ctx) => await ctx.db.query("operationalEmailDeliveries").collect())).find((row) => row.kind === "platform_invoice_reminder");
    expect(reminder?.attachments ?? []).toHaveLength(0);
  });

  it("tells the operators once about a plan-change invoice that stays unpaid (SUB-04)", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary });
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-reconcile")).unique())!;
      await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: "INV-CHANGE", createdAt: boundary - 20 * day, updatedAt: boundary - 20 * day, data: { id: "INV-CHANGE", gym: "Reconcile Gym", amountMinor: 100_000, currency: "JOD", status: "open", issuedAt: new Date(boundary - 20 * day).toISOString(), dueAt: new Date(boundary - 6 * day).toISOString(), periodStart: new Date(boundary - 20 * day).toISOString(), periodEnd: new Date(boundary + 10 * day).toISOString(), cycleKey: `change:org-reconcile:${boundary - 20 * day}` } });
    });
    const notices = async () => (await t.run(async (ctx) => await ctx.db.query("operationalNotifications").collect())).filter((row) => row.dedupeKey.startsWith("subscription-change-unpaid:"));
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 7 * day });
    expect(await notices()).toHaveLength(0);
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 5 * day });
    await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 4 * day });
    expect(await notices()).toHaveLength(1);
  });

  it("never locks out a card gym that has not agreed to the card terms: the unpaid renewal follows the manual rules", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary, card: { state: "active", periodEndsAt: boundary, terms: false } });
    // Before the renewal date the card is still left to charge it.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 10 * day })).toMatchObject({ invoicesCreated: 0 });
    // Day 3 with no card payment: a manual invoice with 14 days to pay, no suspension.
    const lockout = boundary + 3 * day;
    expect(await t.query(internal.subscriptionReconciliation.preview, { now: lockout })).toMatchObject({ organizationsHeldForCard: 0, invoicesToCreate: 1, organizationsToSuspend: 0 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: lockout })).toMatchObject({ invoicesCreated: 1, suspended: 0 });
    let after = await cardState(t);
    expect(after.organization.status).toBe("active");
    expect(after.organization.cardAutoPayEndedReason).toBeUndefined();
    expect(after.invoices[0]!.data).toMatchObject({ status: "open", dueAt: new Date(lockout + 14 * day).toISOString() });
    expect(after.emails.map((row) => row.kind)).toEqual(["platform_invoice_issued"]);
    // The signed agreement's window: 21 days after the due date.
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: lockout + 35 * day - 1 })).toMatchObject({ suspended: 0 });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: lockout + 35 * day })).toMatchObject({ suspended: 1 });
    after = await cardState(t);
    expect(after.emails.find((row) => row.kind === "platform_subscription_suspended")?.templateVersion).not.toBe("platform-subscription-suspended-card-v1");
  });

  it("treats a failure for an earlier renewal (paid since) as manual", async () => {
    const t = convexTest(schema, modules);
    const day = 86_400_000;
    const boundary = Date.parse("2026-08-31T12:00:00.000Z");
    await seed(t, { interval: "monthly", status: "active", boundary, card: { state: "failed", failedBoundary: boundary - 30 * day } });
    expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 24 * day })).toMatchObject({ invoicesCreated: 1 });
    const invoice = await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).unique());
    expect(invoice?.data).toMatchObject({ dueAt: new Date(boundary - 10 * day).toISOString() });
  });

  for (const state of ["ending", "failed", "ended"] as const) {
    it(`treats card auto-pay that is ${state} as manual straight away`, async () => {
      const t = convexTest(schema, modules);
      const day = 86_400_000;
      const boundary = Date.parse("2026-08-31T12:00:00.000Z");
      await seed(t, { interval: "monthly", status: "active", boundary, card: { state } });
      expect(await t.mutation(internal.subscriptionReconciliation.reconcile, { now: boundary - 24 * day })).toMatchObject({ invoicesCreated: 1 });
      const invoice = await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformInvoice")).unique());
      expect(invoice?.data).toMatchObject({ dueAt: new Date(boundary - 10 * day).toISOString() });
    });
  }
});
