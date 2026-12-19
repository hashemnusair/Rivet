/**
 * Launch review 2026-12-19 (SUB / REL): interactions between the hourly billing
 * check (`reconcileTick` -> `reconcileOne` -> `reconcileOrganizationNow`) and the
 * money-changing paths that run beside it (the gym's payment claim, the
 * operator's confirm / return, `settlePlatformInvoicePayment`).
 *
 * Each unit suite covers one side. These cover what happens when they meet:
 * a scheduled check that runs after the payment it was scheduled before, the
 * same hour delivered twice or out of order, and month-end terms billed through
 * duplicated runs. Real functions, synthetic gyms, no secrets, no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { auditGym, NOW, op } from "./subscription-audit.test-support";
import { DAY_MS, PAYMENT_TERM_DAYS, RETURNED_CLAIM_GRACE_DAYS, SUSPENSION_AFTER_DUE_DAYS, termEnd } from "./subscriptionTerm";

type Gym = Awaited<ReturnType<typeof auditGym>>;
type Snapshot = Awaited<ReturnType<Gym["state"]>>;

const HOUR = 3_600_000;
/** The renewal date of the gym's paid term in the late-payer scenarios. */
const B = NOW;
/** The hour at which an unpaid invoice first allows suspension: the later of renewal and due date (renewal date here), plus 21 days. */
const SUSPEND_AT = B + SUSPENSION_AFTER_DUE_DAYS * DAY_MS;
const SUSPEND_DAY = new Date(SUSPEND_AT).toISOString().slice(0, 10);

// Several months of billing per test, through the real scheduler: slow on a busy machine, never meant to be flaky.
vi.setConfig({ testTimeout: 90_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const at = (ms: number) => vi.setSystemTime(ms);
const invoicesOf = (state: Snapshot) => state.records.filter((row) => row.entityType === "platformInvoice");
const listingOf = (state: Snapshot) => state.records.find((row) => row.entityType === "marketplaceGym")!;
const emails = (gym: Gym) => gym.t.run(async (ctx) => await ctx.db.query("operationalEmailDeliveries").collect());
const emailsOfKind = async (gym: Gym, kind: string) => (await emails(gym)).filter((row) => row.kind === kind);
const auditCount = (state: Snapshot, action: string) => state.audits.filter((event) => event.action === action).length;
const reviewNotifications = (state: Snapshot) => state.notifications.filter((row) => row.dedupeKey.startsWith("subscription-payment-review:"));
const claim = (invoiceId: string, reference = "CLIQ-REAL-1") => op("billing.payment.submit", { invoiceId, method: "cliq", reference, payerName: "Owner", paidOn: SUSPEND_DAY });
const confirm = (invoiceId: string) => op("platform.invoice.payment", { invoiceId, reference: "CLIQ-REAL-1", reason: "Checked the CliQ payment in the bank app" });
const sendBack = (invoiceId: string) => op("platform.invoice.payment_reject", { invoiceId, reason: "No transfer with this reference arrived" });

/** The hourly cron's entry point, scheduled but not yet run: the window in which the world can change. */
const scheduleHour = async (gym: Gym, now: number, times = 1) => {
  at(now);
  for (let index = 0; index < times; index += 1) await gym.t.mutation(internal.subscriptionReconciliation.reconcileTick, { now });
};
const drain = async (gym: Gym, clock: number) => {
  await gym.t.finishAllScheduledFunctions(vi.runAllTimers);
  at(clock);
};
const hour = async (gym: Gym, now: number, times = 1) => {
  await scheduleHour(gym, now, times);
  await drain(gym, now);
};

/**
 * A Basic gym paying by CliQ whose renewal invoice went unanswered: raised 24
 * days ahead, past due, the gym itself past due from the renewal date. It is
 * now `SUSPEND_AT - 1 hour`; the next hour is the first that may suspend.
 */
async function overdueGym(patch: Parameters<typeof auditGym>[0] = {}) {
  const gym = await auditGym({ currentPeriodEndsAt: B, subscriptionStartedAt: B - 31 * DAY_MS, ...patch });
  for (const now of [B - 24 * DAY_MS, B - 10 * DAY_MS, B, SUSPEND_AT - HOUR]) {
    at(now);
    await gym.t.mutation(internal.subscriptionReconciliation.reconcile, { now });
  }
  const state = await gym.state();
  const [invoice] = invoicesOf(state);
  expect(invoicesOf(state)).toHaveLength(1);
  expect(invoice!.data).toMatchObject({ status: "past_due", periodStart: new Date(B).toISOString() });
  expect(state.organizations[0]!.status).toBe("past_due");
  return { gym, invoiceId: invoice!.publicId };
}

describe("a scheduled hourly check that runs after the payment it was scheduled before", () => {
  it("does not suspend, and bills no second invoice, when the operator confirms between the tick and the check", async () => {
    const { gym, invoiceId } = await overdueGym();
    // The tick that would suspend the gym is on the scheduler; the gym phones, RIVET confirms the CliQ payment.
    await scheduleHour(gym, SUSPEND_AT);
    at(SUSPEND_AT + 30_000);
    await gym.admin.mutation(api.domain.mutate, confirm(invoiceId));
    await drain(gym, SUSPEND_AT + 30_000);

    const state = await gym.state();
    const nextBoundary = termEnd(B, "monthly");
    expect(state.organizations[0]).toMatchObject({ status: "active", currentPeriodEndsAt: nextBoundary });
    expect(listingOf(state).data).toMatchObject({ subscriptionStatus: "active", currentPeriodEndsAt: new Date(nextBoundary).toISOString() });
    expect(auditCount(state, "subscription.suspended")).toBe(0);
    expect(await emailsOfKind(gym, "platform_subscription_suspended")).toHaveLength(0);
    // No enforcement-review noise either: the invoice was already paid when the check read it.
    expect(auditCount(state, "subscription.payment_review_required")).toBe(0);
    expect(reviewNotifications(state)).toHaveLength(0);

    // One invoice per cycle: the paid one for this term, and (the stale check sees the next term inside its 24-day window) one open one for the next.
    const byCycle = new Map<string, number>();
    for (const row of invoicesOf(state)) byCycle.set(String(row.data.cycleKey), (byCycle.get(String(row.data.cycleKey)) ?? 0) + 1);
    expect([...byCycle.values()].every((count) => count === 1)).toBe(true);
    const paid = invoicesOf(state).filter((row) => row.data.status === "paid");
    expect(paid.map((row) => row.publicId)).toEqual([invoiceId]);
    const unpaid = invoicesOf(state).filter((row) => row.data.status !== "paid");
    for (const row of unpaid) {
      expect(row.data).toMatchObject({ status: "open", periodStart: new Date(nextBoundary).toISOString() });
      // The next invoice gets the full 14 days from when it was raised, never an already-passed due date.
      expect(Date.parse(row.data.dueAt)).toBeGreaterThanOrEqual(SUSPEND_AT + PAYMENT_TERM_DAYS * DAY_MS);
    }

    // The following hours leave it alone: still active, nothing more billed or sent.
    const settled = { invoices: invoicesOf(state).length, mail: (await emails(gym)).length };
    for (const hours of [1, 2, 24]) await hour(gym, SUSPEND_AT + hours * HOUR);
    const later = await gym.state();
    expect(later.organizations[0]!.status).toBe("active");
    expect(auditCount(later, "subscription.suspended")).toBe(0);
    expect(invoicesOf(later)).toHaveLength(settled.invoices);
    expect((await emails(gym)).length).toBe(settled.mail);
  });

  it("holds suspension, once, when the gym's claim arrives between the tick and the check; a returned claim is then suspended once and a corrected one reactivates", async () => {
    const { gym, invoiceId } = await overdueGym();
    await scheduleHour(gym, SUSPEND_AT);
    at(SUSPEND_AT + 10_000);
    await gym.owner.mutation(api.domain.mutate, claim(invoiceId));
    await drain(gym, SUSPEND_AT + 10_000);

    let state = await gym.state();
    expect(state.organizations[0]!.status).toBe("past_due");
    expect(invoicesOf(state)[0]!.data).toMatchObject({ status: "past_due", paymentClaim: { status: "submitted" } });
    expect(auditCount(state, "subscription.payment_review_required")).toBe(1);
    expect(reviewNotifications(state)).toHaveLength(1);
    expect(await emailsOfKind(gym, "platform_subscription_suspended")).toHaveLength(0);

    // Later hours, and the same hour delivered twice, neither suspend nor repeat the operator's alert.
    for (const hours of [1, 2, 3]) await hour(gym, SUSPEND_AT + hours * HOUR, 2);
    state = await gym.state();
    expect(state.organizations[0]!.status).toBe("past_due");
    expect(auditCount(state, "subscription.payment_review_required")).toBe(1);
    expect(reviewNotifications(state)).toHaveLength(1);

    // RIVET cannot find the transfer and returns the claim. Whatever protected window the owner has chosen
    // (0 today), the hour after it ends suspends the gym exactly once, even if that hour is delivered twice.
    const returnedAt = SUSPEND_AT + 4 * HOUR;
    at(returnedAt);
    await gym.admin.mutation(api.domain.mutate, sendBack(invoiceId));
    const suspendHour = returnedAt + RETURNED_CLAIM_GRACE_DAYS * DAY_MS + HOUR;
    if (RETURNED_CLAIM_GRACE_DAYS > 0) {
      await hour(gym, returnedAt + HOUR, 2);
      expect((await gym.state()).organizations[0]!.status).toBe("past_due");
    }
    await hour(gym, suspendHour, 2);
    state = await gym.state();
    expect(state.organizations[0]).toMatchObject({ status: "suspended" });
    expect(listingOf(state).data).toMatchObject({ subscriptionStatus: "suspended", isPublic: false });
    expect(auditCount(state, "subscription.suspended")).toBe(1);
    expect(await emailsOfKind(gym, "platform_subscription_suspended")).toHaveLength(1);
    expect(invoicesOf(state)).toHaveLength(1);

    // The suspended gym sends corrected details; RIVET confirms them. It is back, on a new term from the payment day, and the next hours keep it.
    at(suspendHour + 2 * HOUR);
    await gym.owner.mutation(api.domain.mutate, claim(invoiceId, "CLIQ-CORRECTED"));
    await gym.admin.mutation(api.domain.mutate, confirm(invoiceId));
    for (const hours of [3, 4]) await hour(gym, suspendHour + hours * HOUR, 2);
    state = await gym.state();
    // A suspended gym that pays starts a new term on the day the payment is confirmed (owner decision, 19 Dec 2026).
    expect(state.organizations[0]).toMatchObject({ status: "active", currentPeriodEndsAt: termEnd(suspendHour + 2 * HOUR, "monthly") });
    expect(auditCount(state, "subscription.suspended")).toBe(1);
    expect(await emailsOfKind(gym, "platform_subscription_suspended")).toHaveLength(1);
    expect(invoicesOf(state).filter((row) => row.data.cycleKey === invoicesOf(state)[0]!.data.cycleKey)).toHaveLength(1);
  });

  it.each([{ wasPublic: true }, { wasPublic: false }])("suspends, is paid, and is not suspended again; a listing that was public($wasPublic) comes back exactly as it was", async ({ wasPublic }) => {
    const { gym, invoiceId } = await overdueGym();
    await gym.t.run(async (ctx) => {
      const listing = (await ctx.db.query("domainRecords").collect()).find((row) => row.entityType === "marketplaceGym")!;
      await ctx.db.patch(listing._id, { data: { ...listing.data, isPublic: wasPublic } });
    });
    await hour(gym, SUSPEND_AT);
    let state = await gym.state();
    expect(state.organizations[0]!.status).toBe("suspended");
    expect(listingOf(state).data.isPublic).toBe(false);

    // The first run after payment is the one that was already queued for the same hour.
    await scheduleHour(gym, SUSPEND_AT + HOUR);
    at(SUSPEND_AT + HOUR + 5_000);
    await gym.admin.mutation(api.domain.mutate, confirm(invoiceId));
    await drain(gym, SUSPEND_AT + HOUR + 5_000);
    for (const hours of [2, 3]) await hour(gym, SUSPEND_AT + hours * HOUR, 2);

    state = await gym.state();
    expect(state.organizations[0]).toMatchObject({ status: "active", currentPeriodEndsAt: termEnd(SUSPEND_AT + HOUR + 5_000, "monthly") });
    expect(listingOf(state).data).toMatchObject({ subscriptionStatus: "active", isPublic: wasPublic });
    expect(auditCount(state, "subscription.suspended")).toBe(1);
    expect(await emailsOfKind(gym, "platform_subscription_suspended")).toHaveLength(1);
    const cycles = invoicesOf(state).map((row) => String(row.data.cycleKey));
    expect(new Set(cycles).size).toBe(cycles.length);
  });
});

describe("the same hour delivered twice, and an old hour delivered late", () => {
  it("creates, reminds and marks past due once per cycle; a replay of an earlier hour writes nothing", async () => {
    const gym = await auditGym({ currentPeriodEndsAt: B, subscriptionStartedAt: B - 31 * DAY_MS });
    const issueAt = B - 24 * DAY_MS;
    const dueAt = B - 10 * DAY_MS;

    await hour(gym, issueAt, 3);
    let state = await gym.state();
    expect(invoicesOf(state)).toHaveLength(1);
    expect(auditCount(state, "subscription.invoice.created")).toBe(1);
    expect(await emailsOfKind(gym, "platform_invoice_issued")).toHaveLength(1);

    // Reminders 7, 3 and 1 days before the due date, each hour delivered twice.
    for (const days of [7, 3, 1]) await hour(gym, dueAt - days * DAY_MS, 2);
    expect(await emailsOfKind(gym, "platform_invoice_reminder")).toHaveLength(3);

    await hour(gym, dueAt, 2);
    await hour(gym, B, 2);
    state = await gym.state();
    expect(invoicesOf(state)).toHaveLength(1);
    expect(invoicesOf(state)[0]!.data.status).toBe("past_due");
    expect(auditCount(state, "subscription.invoice.past_due")).toBe(1);
    expect(auditCount(state, "subscription.past_due")).toBe(1);
    expect(await emailsOfKind(gym, "platform_invoice_past_due")).toHaveLength(1);
    expect(state.organizations[0]!.status).toBe("past_due");

    // A queued check from the first day finally runs, after the invoice went past due: it must not undo or repeat anything.
    const before = { state, mail: (await emails(gym)).map((row) => row.dedupeKey).sort() };
    for (const stale of [issueAt, issueAt + HOUR, dueAt - 7 * DAY_MS, dueAt]) {
      at(B + HOUR);
      await gym.t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: stale });
      await drain(gym, B + HOUR);
    }
    const after = await gym.state();
    expect(after).toEqual(before.state);
    expect((await emails(gym)).map((row) => row.dedupeKey).sort()).toEqual(before.mail);
    const keys = before.mail;
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("a delayed check from before the renewal never touches a gym that has since paid and moved on a term", async () => {
    const gym = await auditGym({ currentPeriodEndsAt: B, subscriptionStartedAt: B - 31 * DAY_MS });
    await hour(gym, B - 24 * DAY_MS);
    const invoiceId = invoicesOf(await gym.state())[0]!.publicId;
    // An on-time payer: pays 12 days before the renewal date.
    at(B - 12 * DAY_MS);
    await gym.admin.mutation(api.domain.mutate, confirm(invoiceId));
    const paid = await gym.state();
    const nextBoundary = termEnd(B, "monthly");
    expect(paid.organizations[0]).toMatchObject({ status: "active", currentPeriodEndsAt: nextBoundary });

    for (const stale of [B - 24 * DAY_MS, B - 10 * DAY_MS, B, B + 5 * DAY_MS]) {
      at(B - 12 * DAY_MS + HOUR);
      await gym.t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: stale });
      await drain(gym, B - 12 * DAY_MS + HOUR);
    }
    const state = await gym.state();
    // The only thing a "now" after the renewal date may add is the next term's invoice, once, and it is not enforced.
    const cycles = invoicesOf(state).map((row) => String(row.data.cycleKey));
    expect(new Set(cycles).size).toBe(cycles.length);
    expect(invoicesOf(state).filter((row) => row.publicId === invoiceId)[0]!.data.status).toBe("paid");
    expect(state.organizations[0]).toMatchObject({ status: "active", currentPeriodEndsAt: nextBoundary });
    expect(auditCount(state, "subscription.suspended")).toBe(0);
    expect(auditCount(state, "subscription.past_due")).toBe(0);
    expect(await emailsOfKind(gym, "platform_subscription_suspended")).toHaveLength(0);
  });
});

describe("next term dates through duplicated runs and settlement", () => {
  const at12 = (year: number, month: number, day: number) => Date.UTC(year, month, day, 12, 0, 0);

  it("a gym whose terms began on the 31st is invoiced and paid as 31 Jan, 28 Feb, 31 Mar, 30 Apr, 31 May, one invoice per term", async () => {
    const boundaries = [at12(2027, 0, 31), at12(2027, 1, 28), at12(2027, 2, 31), at12(2027, 3, 30), at12(2027, 4, 31)];
    const gym = await auditGym({ currentPeriodEndsAt: boundaries[0], subscriptionStartedAt: at12(2026, 11, 31), billingAnchorDay: 31 });

    for (const [index, boundary] of boundaries.slice(0, -1).entries()) {
      const next = boundaries[index + 1]!;
      // Raised 24 days ahead; the cron, a retry and a second delivery all land on the same hour.
      await hour(gym, boundary - 24 * DAY_MS, 3);
      let state = await gym.state();
      const term = invoicesOf(state).filter((row) => row.data.periodStart === new Date(boundary).toISOString());
      expect(invoicesOf(state)).toHaveLength(index + 1);
      expect(term).toHaveLength(1);
      expect(term[0]!.data).toMatchObject({ status: "open", periodEnd: new Date(next).toISOString(), dueAt: new Date(boundary - 10 * DAY_MS).toISOString(), amountMinor: 49_000 });
      expect(await emailsOfKind(gym, "platform_invoice_issued")).toHaveLength(index + 1);

      // Paid early, and the run queued before payment runs after it.
      await scheduleHour(gym, boundary - 12 * DAY_MS);
      at(boundary - 12 * DAY_MS + 1_000);
      await gym.admin.mutation(api.domain.mutate, op("platform.invoice.payment", { invoiceId: term[0]!.publicId, reference: `CLIQ-TERM-${index + 1}`, reason: "Checked the CliQ payment" }));
      await drain(gym, boundary - 12 * DAY_MS + 1_000);
      await hour(gym, boundary - 12 * DAY_MS + HOUR, 2);

      state = await gym.state();
      expect(state.organizations[0]).toMatchObject({ status: "active", currentPeriodEndsAt: next, billingAnchorDay: 31 });
      expect(listingOf(state).data.currentPeriodEndsAt).toBe(new Date(next).toISOString());
      expect(invoicesOf(state)).toHaveLength(index + 1);
      expect(invoicesOf(state).every((row) => row.data.status === "paid" || row.data.periodStart === new Date(next).toISOString())).toBe(true);
    }

    const final = await gym.state();
    expect(invoicesOf(final).map((row) => row.data.periodEnd).sort()).toEqual(boundaries.slice(1).map((value) => new Date(value).toISOString()));
    expect(invoicesOf(final).every((row) => row.data.status === "paid")).toBe(true);
    expect(auditCount(final, "subscription.invoice.created")).toBe(4);
    expect(auditCount(final, "subscription.suspended") + auditCount(final, "subscription.past_due") + auditCount(final, "subscription.invoice.past_due")).toBe(0);
    const keys = (await emails(gym)).map((row) => row.dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("an operator who sets the paid-through date directly (SUB-R3)", () => {
  it("moves the billing anchor to the new date's day, so the next term is one period long, and audits it", async () => {
    // Terms began on the 31st; the operator moves the paid-through date to 15 Nov 2026.
    const gym = await auditGym({ currentPeriodEndsAt: Date.UTC(2026, 9, 31, 12), subscriptionStartedAt: Date.UTC(2026, 8, 30, 12), billingAnchorDay: 31 });
    await gym.update({ currentPeriodEndsAt: "2026-11-15" });
    const state = await gym.state();
    const organization = state.organizations[0]!;
    expect(organization.currentPeriodEndsAt).toBe(Date.UTC(2026, 10, 15));
    expect(organization.billingAnchorDay).toBe(15);
    // The next term is 15 Nov to 15 Dec, not 15 Nov to 30 Dec.
    expect(termEnd(organization.currentPeriodEndsAt!, "monthly", organization.billingAnchorDay)).toBe(Date.UTC(2026, 11, 15));
    const event = state.audits.find((audit) => audit.action === "gym.subscription.update")!;
    expect(event.before).toMatchObject({ billingAnchorDay: 31 });
    expect(event.after).toMatchObject({ billingAnchorDay: 15 });
  });
});
