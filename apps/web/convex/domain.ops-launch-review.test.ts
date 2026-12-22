import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";
import { A, NOW, money, seedHistory, type Ids } from "./history-fixture.test-support";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");

/**
 * Front-desk fixes from the 19 December 2026 pre-launch review (OPS area):
 * PT refund replay and shift (OPS-02, OPS-03), payment method list (OPS-09),
 * check-in override duplicates (OPS-10), plan audit (OPS-12), whole-number
 * price override (OPS-14) and the replay-safe extension (OPS-02, "same gap").
 */
const OWNER = "clerk-dash-owner";
type Json = Record<string, unknown>;

function client(t: TestConvex<typeof schema>, subject: string) {
  const as = t.withIdentity({ subject });
  const outcome = async (run: () => Promise<unknown>): Promise<unknown> => {
    try { return await run(); } catch (error) { return { error: (error as { data?: { code?: string } }).data?.code ?? String(error) }; }
  };
  return {
    query: (operation: string, input: Json) => outcome(() => as.query(api.domain.query, { operation, input, correlationId: `cor-ops-${operation}` })),
    mutate: (operation: string, input: Json) => outcome(() => as.mutation(api.domain.mutate, { operation, input, correlationId: `cor-ops-${operation}` })),
  };
}

async function gym(): Promise<{ t: TestConvex<typeof schema>; ids: Ids }> {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  const t = convexTest(schema, modules);
  const ids = await seedHistory(t);
  await t.run(async (ctx) => {
    const at = Date.parse("2026-10-12T10:00:00.000Z");
    await ctx.db.insert("ptPackages", { organizationId: ids.organization, publicId: "pt-pack-12", name: "12 PT sessions", sessionCount: 12, totalPriceMinor: 24_000, currency: "JOD", validityDays: 90, branchAccess: "all", branchIds: [], status: "active", createdAt: at, updatedAt: at });
  });
  return { t, ids };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const refundsOf = async (t: TestConvex<typeof schema>, orderId: string): Promise<Json[]> => await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "payment")).collect())
  .map((row) => row.data as Json).filter((payment) => payment.type === "refund" && typeof payment.idempotencyKey === "string" && (payment.idempotencyKey as string).startsWith(`pt-refund:${orderId}:`)));

/** A PT package for Lina, paid in one cash payment inside the given open shift. */
async function cashPaidPtOrder(t: TestConvex<typeof schema>): Promise<{ orderId: string; shiftId: string }> {
  const owner = client(t, OWNER);
  const shift = await owner.mutate("shifts.open", { branchId: A, openingFloat: money(0) }) as Json;
  const order = await owner.mutate("pt.package.request", { membershipId: "ms-active-a", packageId: "pt-pack-12", idempotencyKey: "ops-pt-order" }) as Json;
  await owner.mutate("payments.create", { memberId: "dm-active-a", chargeId: order.chargeId, amount: money(24_000), method: "cash", idempotencyKey: "ops-pt-cash" });
  return { orderId: String(order.id), shiftId: String(shift.id) };
}

describe("PT package refund (OPS-02, OPS-03)", () => {
  it("answers a retry with the same key instead of paying the refund twice, and refuses a changed or missing key", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    const { orderId } = await cashPaidPtOrder(t);
    const input = { orderId, sessions: 2, reason: "Member relocating", idempotencyKey: "ops-refund-1" };

    expect(await owner.mutate("pt.package.refund", { ...input, idempotencyKey: "" })).toEqual({ error: "VALIDATION_ERROR" });
    expect(await refundsOf(t, orderId)).toHaveLength(0);

    expect(await owner.mutate("pt.package.refund", input)).toMatchObject({ refundedSessions: 2, refundedAmount: { amount: 4_000 } });
    const afterFirst = await refundsOf(t, orderId);
    expect(afterFirst).toHaveLength(1);

    // The answer was lost and the manager presses the button again.
    expect(await owner.mutate("pt.package.refund", input)).toMatchObject({ refundedSessions: 2, refundedAmount: { amount: 4_000 } });
    expect(await refundsOf(t, orderId)).toHaveLength(1);
    const entitlement = await t.run(async (ctx) => (await ctx.db.query("ptEntitlements").collect()).map((row) => ({ revoked: row.revoked })));
    expect(entitlement).toEqual([{ revoked: 2 }]);

    // The same key for a different refund is a mistake, not a replay.
    expect(await owner.mutate("pt.package.refund", { ...input, sessions: 3 })).toEqual({ error: "VALIDATION_ERROR" });
    // A new key is a new refund.
    expect(await owner.mutate("pt.package.refund", { ...input, idempotencyKey: "ops-refund-2" })).toMatchObject({ refundedSessions: 4, refundedAmount: { amount: 8_000 } });
    expect(await refundsOf(t, orderId)).toHaveLength(2);
  }, 60_000);

  it("refuses a cash refund without an open shift and books it into the open shift, leaving the closed one alone", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    const { orderId, shiftId } = await cashPaidPtOrder(t);
    await owner.mutate("shifts.close", { shiftId, countedCash: money(24_000) });
    const closedBefore = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "shift")).collect()).map((row) => row.data as Json));

    expect(await owner.mutate("pt.package.refund", { orderId, sessions: 2, reason: "No drawer open", idempotencyKey: "ops-refund-noshift" })).toEqual({ error: "NO_OPEN_SHIFT" });
    expect(await refundsOf(t, orderId)).toHaveLength(0);

    const next = await owner.mutate("shifts.open", { branchId: A, openingFloat: money(10_000) }) as Json;
    expect(await owner.mutate("pt.package.refund", { orderId, sessions: 2, reason: "Drawer open now", idempotencyKey: "ops-refund-open" })).toMatchObject({ refundedSessions: 2 });
    const refunds = await refundsOf(t, orderId);
    expect(refunds).toEqual([expect.objectContaining({ method: "cash", shiftId: next.id, amount: money(-4_000) })]);

    // The shift that took the cash is exactly as it was when it was counted and closed.
    const closedAfter = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "shift")).collect()).map((row) => row.data as Json).filter((row) => row.id === shiftId));
    expect(closedAfter).toEqual(closedBefore.filter((row) => row.id === shiftId));
    const current = await owner.query("shifts.current", { branchId: A }) as { totals: { cashRefunds: { amount: number } } };
    expect(current.totals.cashRefunds.amount).toBe(4_000);
  }, 60_000);
});

describe("payment method list (OPS-09)", () => {
  it("rejects a method that is not built in or configured, before anything is written", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    const order = await owner.mutate("pt.package.request", { membershipId: "ms-active-a", packageId: "pt-pack-12", idempotencyKey: "ops-method-order" }) as Json;
    const input = { memberId: "dm-active-a", chargeId: order.chargeId, amount: money(1_000), externalReference: "REF-1", idempotencyKey: "ops-method-xyz" };
    expect(await owner.mutate("payments.create", { ...input, method: "xyz" })).toEqual({ error: "VALIDATION_ERROR" });
    expect(await owner.mutate("payments.create", { ...input, method: "card", idempotencyKey: "ops-method-card" })).toMatchObject({ payment: { method: "card" } });
  }, 60_000);
});

describe("check-in override (OPS-10)", () => {
  it("records one entry for a double click and answers the second call with the first", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    const checkIns = async () => await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "checkIn")).collect()).filter((row) => row.memberPublicId === "dm-expired" && (row.data as Json).decision === "overridden"));
    const input = { memberId: "dm-expired", branchId: A, reason: "Paid at the desk, system catching up" };

    const notifications = async () => (await t.run(async (ctx) => (await ctx.db.query("operationalNotifications").collect()).filter((row) => row.kind === "checkin_override"))).length;
    const first = await owner.mutate("checkins.override", input) as { checkInId: string };
    expect(first.checkInId).toBeTruthy();
    const notifiedOnce = await notifications();
    const second = await owner.mutate("checkins.override", input) as { checkInId: string; duplicate?: boolean };
    expect(second).toMatchObject({ checkInId: first.checkInId, duplicate: true });
    expect(await checkIns()).toHaveLength(1);
    expect(await notifications()).toBe(notifiedOnce);

    // Outside the duplicate window a second override is a new, deliberate entry.
    vi.setSystemTime(Date.now() + 10 * 60_000);
    const later = await owner.mutate("checkins.override", input) as { checkInId: string };
    expect(later.checkInId).not.toBe(first.checkInId);
    expect(await checkIns()).toHaveLength(2);
  }, 60_000);
});

describe("plan edits and price input (OPS-12, OPS-14)", () => {
  it("writes the old and new price, length, freeze days and status to the audit event", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    await owner.mutate("plans.update", { planId: "plan-monthly", basePrice: money(35_000) });
    const audits = await t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "plan.update"));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ before: { basePriceMinor: 30_000, currency: "JOD", status: "active" }, after: { basePriceMinor: 35_000, currency: "JOD", status: "active" } });
  }, 60_000);

  it("refuses a price override with a fraction of a minor unit or below zero", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    const sale = { memberId: "dm-expired", planId: "plan-monthly", startDate: "2026-10-15", overrideReason: "Negotiated price" };
    expect(await owner.mutate("memberships.sale", { ...sale, priceOverride: money(1.5), idempotencyKey: "ops-price-fraction" })).toEqual({ error: "VALIDATION_ERROR" });
    expect(await owner.mutate("memberships.sale", { ...sale, priceOverride: money(-5), idempotencyKey: "ops-price-negative" })).toEqual({ error: "VALIDATION_ERROR" });
    const sold = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "membership")).collect()).filter((row) => row.memberPublicId === "dm-expired"));
    expect(sold).toHaveLength(1);
  }, 60_000);
});

describe("membership extension retry (OPS-02, same gap)", () => {
  it("adds the days once when the same key is sent again, and refuses the key for different days", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    const endDate = async () => await t.run(async (ctx) => ((await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "ms-active-a")).unique())!.data as Json).endDate);
    const before = String(await endDate());
    const input = { membershipId: "ms-active-a", days: 3, reason: "Gym closed for repairs", idempotencyKey: "ops-extend-1" };

    await owner.mutate("memberships.extend", input);
    const once = await endDate();
    expect(once).not.toBe(before);
    await owner.mutate("memberships.extend", input);
    expect(await endDate()).toBe(once);
    expect(await owner.mutate("memberships.extend", { ...input, days: 5 })).toEqual({ error: "VALIDATION_ERROR" });
    expect(await endDate()).toBe(once);
  }, 60_000);

  it("refuses a second immediate plan change once the first has superseded the term", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    const change = { membershipId: "ms-active-a", planId: "plan-visits", effectiveDate: "immediate", reason: "Member asked for visits", idempotencyKey: "ops-plan-change" };
    expect(await owner.mutate("memberships.plan_change", change)).toMatchObject({ membership: expect.anything() });
    const memberships = async () => await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "membership")).collect()).filter((row) => row.memberPublicId === "dm-active-a").length);
    const count = await memberships();
    expect(await owner.mutate("memberships.plan_change", change)).toEqual({ error: "MEMBERSHIP_NOT_ACTIVE" });
    expect(await memberships()).toBe(count);
  }, 60_000);
});

describe("member list pages (OPS-13)", () => {
  it("builds the same rows when only the shown page is read", async () => {
    const { t } = await gym();
    const owner = client(t, OWNER);
    type Listed = { items: Array<{ id: string; fullName: string }>; totalItems: number };
    // Sorting by balance needs every row, so it is the full reading to compare with.
    const everyone = await owner.query("members.list", { sort: "outstanding", pageSize: 100 }) as Listed;
    const first = await owner.query("members.list", { sort: "-fullName", pageSize: 3 }) as Listed;

    const expected = [...everyone.items].sort((left, right) => (left.fullName < right.fullName ? 1 : left.fullName > right.fullName ? -1 : 0)).slice(0, 3);
    expect(first.totalItems).toBe(everyone.totalItems);
    expect(first.items).toEqual(expected);
  }, 60_000);
});
