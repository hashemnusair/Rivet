import { describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

/**
 * Cross-feature regression coverage for the 2026-12-19 launch review:
 * OPS-02 (PT refund replay), OPS-03 (PT cash refund belongs to today's open
 * drawer), FIN-01 (negative expected cash must close) and the supplier cash
 * rule behind FIN-02 (drawer = float + cash in - cash refunds - supplier cash
 * + supplier returns).
 *
 * Each test drives real local handlers with synthetic data and then checks
 * that the recorded drawer, the audit trail, the PT credit ledger and the
 * daily reconciliation all tell the same story, and that a closed shift is
 * never rewritten. The narrower happy paths live in domain.cash-drawer,
 * domain.payables and the PT lifecycle suites; this file only covers what
 * those do not.
 */

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-launch-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };
const JOD = (amount: number) => ({ amount, currency: "JOD" });
// Each case runs dozens of real handlers through convex-test; on a loaded machine the cold first call alone can pass the 15s default.
const CASE_TIMEOUT = 90_000;
const today = () => new Date().toISOString().slice(0, 10);

type Shift = { id: string; status: string; branchId: string; openingFloat: { amount: number }; expectedCash?: { amount: number }; countedCash?: { amount: number }; variance?: { amount: number }; varianceApprovalStatus: string; closedAt?: string };
type ShiftTotals = { shift: Shift; totals: { cashPayments: { amount: number }; cashRefunds: { amount: number }; supplierCashPayments: { amount: number }; supplierCashReversals: { amount: number }; refundCount: number } };
type Order = { id: string; chargeId: string; status: string; refundedSessions?: number; refundedAmount?: { amount: number } };
type PaymentRow = { id: string; type: string; method: string; amount: { amount: number }; shiftId?: string; branchId: string; originalPaymentId?: string; receiptId: string; status: string; refundedAmount?: { amount: number } };
type SupplierPayment = { id: string };
type Reconciliation = {
  totalsByMethod: Array<{ method: string; payments: { amount: number }; refunds: { amount: number }; net: { amount: number } }>;
  supplierPayments: { cashPaid: { amount: number }; cashReturned: { amount: number } };
  totalCollected: { amount: number }; totalRefunded: { amount: number };
  shifts: Shift[]; totalVariance: { amount: number };
};

async function seed() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "lrr-org", name: "Launch Gym", slug: "launch-gym", status: "active", subscriptionPlan: "Pro", timezone: "UTC", currency: "JOD", receiptPrefix: "LRR", nextReceiptNumber: 1, createdAt: now, updatedAt: now });
    const branchId = await ctx.db.insert("branches", { organizationId, publicId: "lrr-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const secondBranchId = await ctx.db.insert("branches", { organizationId, publicId: "lrr-branch-2", name: "Second", code: "SECOND", active: true, status: "active", createdAt: now, updatedAt: now });
    const ownerId = await ctx.db.insert("users", { publicId: "lrr-owner", authSubject: "clerk-lrr-owner", email: "owner@lrr.example", fullName: "Launch Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    const managerId = await ctx.db.insert("users", { publicId: "lrr-manager", authSubject: "clerk-lrr-manager", email: "manager@lrr.example", fullName: "Launch Manager", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: ownerId, role: "owner", branchIds: [branchId, secondBranchId], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: managerId, role: "manager", branchIds: [branchId, secondBranchId], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    const record = async (entityType: string, publicId: string, value: Record<string, unknown>) => await ctx.db.insert("domainRecords", { organizationId, entityType, publicId, branchId, memberPublicId: entityType === "member" ? publicId : undefined, createdAt: now, updatedAt: now, data: { id: publicId, ...value } });
    await record("member", "lrr-member", { fullName: "Launch Member", memberNumber: "LRR-1", homeBranchId: "lrr-branch", status: "active", createdAt: new Date(now).toISOString() });
    await record("plan", "lrr-plan", { name: "Launch plan", code: "LRR", kind: "time", durationDays: 60, basePrice: JOD(80_000), branchAccess: "all", branchIds: [], freezeAllowanceDays: 5, includedPtSessions: 0, status: "active" });
    const start = new Date(now - 2 * 86_400_000).toISOString().slice(0, 10);
    const end = new Date(now + 45 * 86_400_000).toISOString().slice(0, 10);
    await record("membership", "lrr-membership", { memberId: "lrr-member", planId: "lrr-plan", homeBranchId: "lrr-branch", startDate: start, endDate: end, salePrice: JOD(80_000), discount: JOD(0), status: "active", frozenDaysUsed: 0, freezes: [] });
    // 12 sessions for JOD 120.000: exactly 10.000 per session, so every refund is a whole number.
    await ctx.db.insert("ptPackages", { organizationId, publicId: "lrr-package-12", name: "12 PT sessions", sessionCount: 12, totalPriceMinor: 120_000, currency: "JOD", validityDays: 90, branchAccess: "all", branchIds: [], status: "active", createdAt: now, updatedAt: now });
  });
  return { t, owner: t.withIdentity({ subject: "clerk-lrr-owner" }), manager: t.withIdentity({ subject: "clerk-lrr-manager" }) };
}

type Caller = Awaited<ReturnType<typeof seed>>["owner"];

const requestOrder = async (owner: Caller, key: string) => await owner.mutation(api.domain.mutate, operation("pt.package.request", { membershipId: "lrr-membership", packageId: "lrr-package-12", idempotencyKey: key })) as Order;
const pay = async (owner: Caller, chargeId: string, amount: number, method: "cash" | "card", key: string) => await owner.mutation(api.domain.mutate, operation("payments.create", { memberId: "lrr-member", chargeId, amount: JOD(amount), method, ...(method === "card" ? { externalReference: `POS-${key}` } : {}), idempotencyKey: key })) as { payment: PaymentRow; receipt: { id: string } };
const openShift = async (owner: Caller, openingFloat: number) => await owner.mutation(api.domain.mutate, operation("shifts.open", { branchId: "lrr-branch", openingFloat: JOD(openingFloat) })) as Shift;
const refundSessions = (owner: Caller, orderId: string, sessions: number, key: string, reason = "Member stopped training") => owner.mutation(api.domain.mutate, operation("pt.package.refund", { orderId, sessions, reason, idempotencyKey: key })) as Promise<Order>;
const currentShift = async (owner: Caller) => await owner.query(api.domain.query, operation("shifts.current", { branchId: "lrr-branch" })) as ShiftTotals | null;
const reconciliation = async (owner: Caller) => await owner.query(api.domain.query, operation("reconciliation.daily", { branchId: "lrr-branch", date: today() })) as Reconciliation;
const shiftRecord = async (t: TestConvex<typeof schema>, shiftId: string) => (await t.run(async (ctx) => await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "shift")).collect())).find((row) => row.publicId === shiftId)!;

/** Everything a PT refund can touch, read straight from storage. */
async function ledgerState(t: TestConvex<typeof schema>) {
  return await t.run(async (ctx) => {
    const records = async (entityType: string) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", entityType)).collect()).map((row) => row.data as Record<string, unknown>);
    const payments = (await records("payment")) as unknown as PaymentRow[];
    const audits = await ctx.db.query("auditEvents").collect();
    return {
      payments,
      refunds: payments.filter((payment) => payment.type === "refund"),
      receipts: await records("receipt"),
      charges: await records("charge"),
      shifts: (await records("shift")) as unknown as Shift[],
      timeline: (await records("timeline")).filter((row) => row.type === "pt_credit_refunded"),
      ptRefundAudits: audits.filter((event) => event.action === "pt.package.refund"),
      shiftAudits: audits.filter((event) => event.action.startsWith("shift.")),
      keys: (await ctx.db.query("idempotencyRecords").collect()).filter((row) => row.operation === "pt.package.refund"),
      credits: await ctx.db.query("ptCreditLedger").collect(),
      entitlements: await ctx.db.query("ptEntitlements").collect(),
      orders: await ctx.db.query("ptPackageOrders").collect(),
    };
  });
}

/** Seeds JOD 1,650.000 owed to one supplier, like domain.payables.test.ts, so supplier cash has a bill to pay. */
async function seedPayable(owner: Caller) {
  const product = await owner.mutation(api.domain.mutate, operation("operations.product.upsert", { sku: "LRR-1", name: "Whey protein", unit: "each", reorderPoint: 1 })) as { id: string };
  const supplier = await owner.mutation(api.domain.mutate, operation("operations.supplier.upsert", { name: "Launch Supplier", branchIds: ["lrr-branch"] })) as { id: string };
  const order = await owner.mutation(api.domain.mutate, operation("operations.purchase_order.create", { branchId: "lrr-branch", sourceType: "supplier", supplierId: supplier.id, lines: [{ productId: product.id, quantity: 33, unitCost: JOD(50_000) }], supplierInvoiceReference: "LRR-INV" })) as { id: string };
  await owner.mutation(api.domain.mutate, operation("operations.purchase_order.approve", { id: order.id }));
  await owner.mutation(api.domain.mutate, operation("operations.purchase_order.receive", { purchaseOrderId: order.id, idempotencyKey: "lrr-receive" }));
  return { supplier, payableId: `purchase_order:${order.id}` };
}
const paySupplierCash = async (owner: Caller, supplierId: string, payableId: string, amount: number, key: string) => await owner.mutation(api.domain.mutate, operation("operations.supplier_payment.record", { supplierId, branchId: "lrr-branch", method: "cash", amount: JOD(amount), allocations: [{ payableId, amount: JOD(amount) }], idempotencyKey: key })) as SupplierPayment;

describe("launch review: PT cash refund, supplier cash and the drawer", () => {
  it("refunds a PT package paid in a closed shift from today's open drawer, once, and every ledger agrees", async () => {
    const { t, owner, manager } = await seed();
    const { supplier, payableId } = await seedPayable(owner);

    // Shift A: PT paid in cash, plus a supplier paid from the same drawer.
    const shiftA = await openShift(owner, 5_000);
    const order = await requestOrder(owner, "lrr-order-1");
    const cash = await pay(owner, order.chargeId, 120_000, "cash", "lrr-cash-1");
    expect(cash.payment.shiftId).toBe(shiftA.id);
    const supplierA = await paySupplierCash(owner, supplier.id, payableId, 20_000, "lrr-supplier-a");
    const closedA = await owner.mutation(api.domain.mutate, operation("shifts.close", { shiftId: shiftA.id, countedCash: JOD(105_000) })) as Shift;
    expect(closedA).toMatchObject({ status: "closed", expectedCash: { amount: 105_000 }, variance: { amount: 0 } });
    const frozenA = await shiftRecord(t, shiftA.id);
    const afterClose = await ledgerState(t);
    expect(afterClose.refunds).toHaveLength(0);

    // No drawer open: the cash refund is refused and nothing is half-written.
    await expectCode(refundSessions(owner, order.id, 4, "lrr-refund-closed"), "NO_OPEN_SHIFT");
    const refused = await ledgerState(t);
    expect(refused.refunds).toHaveLength(0);
    expect(refused.credits).toHaveLength(afterClose.credits.length);
    expect(refused.keys).toHaveLength(0);
    expect(refused.ptRefundAudits).toHaveLength(0);
    expect(refused.orders[0]).toMatchObject({ status: "active" });
    expect(refused.entitlements[0]?.revoked).toBe(0);
    expect(refused.payments.find((payment) => payment.id === cash.payment.id)).toMatchObject({ status: "completed" });
    expect(refused.payments.find((payment) => payment.id === cash.payment.id)?.refundedAmount).toBeUndefined();

    // Shift B takes today's refund. The cash payment still belongs to shift A.
    const shiftB = await openShift(owner, 1_000);
    const refunded = await refundSessions(owner, order.id, 4, "lrr-refund-1");
    expect(refunded).toMatchObject({ status: "partially_refunded", refundedSessions: 4, refundedAmount: { amount: 40_000 } });

    // The first answer was lost: the desk retries the same dialog. Same key, same result, nothing new written.
    const written = await ledgerState(t);
    const replay = await refundSessions(owner, order.id, 4, "lrr-refund-1");
    expect(replay).toMatchObject({ id: order.id, refundedSessions: 4, refundedAmount: { amount: 40_000 } });
    const afterReplay = await ledgerState(t);
    expect(afterReplay.refunds).toHaveLength(1);
    expect(afterReplay.receipts).toHaveLength(written.receipts.length);
    expect(afterReplay.credits).toHaveLength(written.credits.length);
    expect(afterReplay.ptRefundAudits).toHaveLength(1);
    expect(afterReplay.timeline).toHaveLength(1);
    expect(afterReplay.keys).toHaveLength(1);
    expect(afterReplay.entitlements[0]?.revoked).toBe(4);

    // The key is bound to what was asked: the same key for a different count is refused, not honoured.
    await expectCode(refundSessions(owner, order.id, 2, "lrr-refund-1"), "VALIDATION_ERROR");
    await expectCode(refundSessions(owner, order.id, 4, "lrr-refund-1", "A different reason"), "VALIDATION_ERROR");
    expect((await ledgerState(t)).refunds).toHaveLength(1);

    // The refund sits in the open drawer and carries everything the audit needs.
    const [refund] = afterReplay.refunds;
    expect(refund).toMatchObject({ method: "cash", amount: { amount: -40_000 }, shiftId: shiftB.id, originalPaymentId: cash.payment.id, branchId: "lrr-branch" });
    expect(afterReplay.receipts.find((receipt) => receipt.id === refund!.receiptId)).toMatchObject({ paymentId: refund!.id });
    expect(afterReplay.payments.find((payment) => payment.id === cash.payment.id)).toMatchObject({ shiftId: shiftA.id, status: "partially_refunded", refundedAmount: { amount: 40_000 } });
    expect(afterReplay.charges.find((charge) => charge.id === order.chargeId)).toMatchObject({ paidAmount: JOD(80_000), status: "paid" });
    expect(afterReplay.credits.filter((entry) => entry.type === "refund_revoke").map((entry) => entry.quantity)).toEqual([-4]);
    expect(afterReplay.ptRefundAudits[0]).toMatchObject({ entityPublicId: order.id, after: expect.objectContaining({ refundedSessions: 4, refundedMinor: 40_000 }) });

    // Shift A is exactly what it was when it closed.
    expect(await shiftRecord(t, shiftA.id)).toEqual(frozenA);
    const rec = await reconciliation(owner);
    expect(rec.shifts.find((shift) => shift.id === shiftA.id)).toMatchObject({ status: "closed", expectedCash: { amount: 105_000 }, countedCash: { amount: 105_000 }, variance: { amount: 0 } });

    // Supplier cash from the drawer, in the same shift as the refund, takes the expected balance below zero.
    const supplierB = await paySupplierCash(owner, supplier.id, payableId, 30_000, "lrr-supplier-b");
    let live = await currentShift(owner);
    expect(live?.shift.id).toBe(shiftB.id);
    expect(live?.totals).toMatchObject({ cashPayments: { amount: 0 }, cashRefunds: { amount: 40_000 }, refundCount: 1, supplierCashPayments: { amount: 30_000 }, supplierCashReversals: { amount: 0 } });
    // A supplier bill paid in shift A is returned in shift B: the cash comes back where it physically arrived.
    await owner.mutation(api.domain.mutate, operation("operations.supplier_payment.reverse", { paymentId: supplierA.id, reason: "Paid the wrong bill", idempotencyKey: "lrr-reverse-a" }));
    live = await currentShift(owner);
    expect(live?.totals).toMatchObject({ supplierCashPayments: { amount: 30_000 }, supplierCashReversals: { amount: 20_000 } });
    expect(await shiftRecord(t, shiftA.id)).toEqual(frozenA);

    // Expected = 1,000 float - 40,000 refund - 30,000 supplier + 20,000 returned = -49,000. A zero count must close, with a reason.
    await expectCode(manager.mutation(api.domain.mutate, operation("shifts.close", { shiftId: shiftB.id, countedCash: JOD(0) })), "VALIDATION_ERROR");
    expect((await shiftRecord(t, shiftB.id)).data).toMatchObject({ status: "open" });
    const closedB = await manager.mutation(api.domain.mutate, operation("shifts.close", { shiftId: shiftB.id, countedCash: JOD(0), varianceExplanation: "Refund came out of the cash taken in the first shift" })) as Shift;
    expect(closedB).toMatchObject({ status: "closed", expectedCash: { amount: -49_000 }, countedCash: { amount: 0 }, variance: { amount: 49_000 }, varianceApprovalStatus: "pending" });
    expect(await currentShift(owner)).toBeNull();

    // Retry after the drawer closed and the unused credits are gone: the replay still answers, it does not turn into NO_OPEN_SHIFT or a second refund.
    const lateReplay = await refundSessions(owner, order.id, 4, "lrr-refund-1");
    expect(lateReplay).toMatchObject({ refundedSessions: 4 });
    const final = await ledgerState(t);
    expect(final.refunds).toHaveLength(1);
    expect(await shiftRecord(t, shiftB.id)).toMatchObject({ data: expect.objectContaining({ status: "closed", expectedCash: JOD(-49_000) }) });
    expect(await shiftRecord(t, shiftA.id)).toEqual(frozenA);

    // The closing audit carries the same signed numbers the shift stored.
    const closeAudit = final.shiftAudits.find((event) => event.action === "shift.close_variance");
    expect(closeAudit).toMatchObject({ entityPublicId: shiftB.id, after: { status: "closed", expected: -49_000, counted: 0, variance: 49_000 } });
    expect(final.shiftAudits.filter((event) => event.action === "shift.close")).toHaveLength(1);

    // Reconciliation agrees with the two shifts: what the drawers should hold in total is the floats plus net cash minus net supplier cash.
    const day = await reconciliation(owner);
    const cashRow = day.totalsByMethod.find((row) => row.method === "cash");
    expect(cashRow).toMatchObject({ payments: { amount: 120_000 }, refunds: { amount: 40_000 }, net: { amount: 80_000 } });
    expect(day.totalRefunded.amount).toBe(40_000);
    expect(day.supplierPayments).toMatchObject({ cashPaid: { amount: 50_000 }, cashReturned: { amount: 20_000 } });
    const expectedAcrossShifts = day.shifts.reduce((sum, shift) => sum + (shift.expectedCash?.amount ?? 0), 0);
    const netSupplierCash = day.supplierPayments.cashPaid.amount - day.supplierPayments.cashReturned.amount;
    expect(expectedAcrossShifts).toBe(5_000 + 1_000 + cashRow!.net.amount - netSupplierCash);
    expect(day.totalVariance.amount).toBe(49_000);
    expect(supplierB.id).toBeTruthy();

    // The negative close is a pending difference a different approver can settle; nothing about shift A moves.
    await owner.mutation(api.domain.mutate, operation("shifts.review", { shiftId: shiftB.id, decision: "approved", note: "Refund paid from shift A cash, counted twice" }));
    expect(await shiftRecord(t, shiftB.id)).toMatchObject({ data: expect.objectContaining({ varianceApprovalStatus: "approved" }) });
    expect(await shiftRecord(t, shiftA.id)).toEqual(frozenA);
  }, CASE_TIMEOUT);

  it("refuses a mixed card and cash refund without a drawer and rolls back the card half", async () => {
    const { t, owner } = await seed();
    // Cash was taken first and card second, so the refund walks the card payment first and only then reaches the cash one.
    const shiftA = await openShift(owner, 0);
    const order = await requestOrder(owner, "lrr-order-split");
    const cash = await pay(owner, order.chargeId, 60_000, "cash", "lrr-split-cash");
    const card = await pay(owner, order.chargeId, 60_000, "card", "lrr-split-card");
    await owner.mutation(api.domain.mutate, operation("shifts.close", { shiftId: shiftA.id, countedCash: JOD(60_000) }));
    const closedA = await shiftRecord(t, shiftA.id);
    const before = await ledgerState(t);

    await expectCode(refundSessions(owner, order.id, 9, "lrr-split-refund"), "NO_OPEN_SHIFT");
    const refused = await ledgerState(t);
    // The card refund that was written before the cash payment was reached must not survive the failed call.
    expect(refused.refunds).toHaveLength(0);
    expect(refused.receipts).toHaveLength(before.receipts.length);
    expect(refused.credits).toHaveLength(before.credits.length);
    expect(refused.keys).toHaveLength(0);
    expect(refused.ptRefundAudits).toHaveLength(0);
    expect(refused.payments.find((payment) => payment.id === card.payment.id)?.refundedAmount).toBeUndefined();
    expect(refused.payments.find((payment) => payment.id === cash.payment.id)?.refundedAmount).toBeUndefined();
    expect(refused.charges.find((charge) => charge.id === order.chargeId)).toMatchObject({ paidAmount: JOD(120_000) });
    expect(refused.entitlements[0]?.revoked).toBe(0);

    // With a drawer open the same request works, the cash part lands in it and the card part never counts as drawer cash.
    const shiftB = await openShift(owner, 2_000);
    const refunded = await refundSessions(owner, order.id, 9, "lrr-split-refund");
    expect(refunded).toMatchObject({ refundedSessions: 9, refundedAmount: { amount: 90_000 } });
    const after = await ledgerState(t);
    const byMethod = (method: string) => after.refunds.filter((refund) => refund.method === method);
    expect(byMethod("card").map((refund) => refund.amount.amount)).toEqual([-60_000]);
    expect(byMethod("cash").map((refund) => refund.amount.amount)).toEqual([-30_000]);
    expect(byMethod("cash")[0]).toMatchObject({ shiftId: shiftB.id, originalPaymentId: cash.payment.id });
    expect(after.refunds.reduce((sum, refund) => sum + refund.amount.amount, 0)).toBe(-90_000);
    expect(after.charges.find((charge) => charge.id === order.chargeId)).toMatchObject({ paidAmount: JOD(30_000) });
    expect((await currentShift(owner))?.totals).toMatchObject({ cashRefunds: { amount: 30_000 }, cashPayments: { amount: 0 } });
    expect(await shiftRecord(t, shiftA.id)).toEqual(closedA);

    // Refund the last three sessions with the same dialog retried: first call settles the order, the retry replays.
    const last = await refundSessions(owner, order.id, 3, "lrr-split-last");
    expect(last).toMatchObject({ status: "refunded", refundedSessions: 12, refundedAmount: { amount: 120_000 } });
    const settled = await ledgerState(t);
    await expect(refundSessions(owner, order.id, 3, "lrr-split-last")).resolves.toMatchObject({ status: "refunded", refundedSessions: 12 });
    expect((await ledgerState(t)).refunds).toHaveLength(settled.refunds.length);
    // A genuinely new request on a fully refunded order is still refused.
    await expectCode(refundSessions(owner, order.id, 1, "lrr-split-extra"), "NOT_FOUND");
    expect((await ledgerState(t)).refunds).toHaveLength(settled.refunds.length);
    // Every refunded unit of money is matched by revoked credits and the drawers only carry the cash share.
    expect(settled.entitlements[0]).toMatchObject({ granted: 12, revoked: 12 });
    expect(settled.refunds.reduce((sum, refund) => sum + Math.abs(refund.amount.amount), 0)).toBe(120_000);
    expect(settled.refunds.filter((refund) => refund.method === "cash").reduce((sum, refund) => sum + Math.abs(refund.amount.amount), 0)).toBe(60_000);
  }, CASE_TIMEOUT);

  it("closes a first shift that starts with no float and goes negative on supplier cash alone, and rejects a refund idempotency key that is missing", async () => {
    const { t, owner } = await seed();
    const { supplier, payableId } = await seedPayable(owner);
    const order = await requestOrder(owner, "lrr-order-missing-key");
    const shift = await openShift(owner, 0);
    await pay(owner, order.chargeId, 120_000, "cash", "lrr-missing-key-cash");

    // A request that cannot be told apart from a retry is refused before any money moves.
    for (const idempotencyKey of [undefined, "", "   "]) {
      await expectCode(owner.mutation(api.domain.mutate, operation("pt.package.refund", { orderId: order.id, sessions: 1, reason: "Member stopped training", ...(idempotencyKey === undefined ? {} : { idempotencyKey }) })), "VALIDATION_ERROR");
    }
    const state = await ledgerState(t);
    expect(state.refunds).toHaveLength(0);
    expect(state.keys).toHaveLength(0);
    expect(state.entitlements[0]?.revoked).toBe(0);

    // The drawer holds 120,000. A supplier is paid 150,000 from it; the shift still has to close.
    await paySupplierCash(owner, supplier.id, payableId, 120_000, "lrr-supplier-all");
    await paySupplierCash(owner, supplier.id, payableId, 30_000, "lrr-supplier-more");
    const live = await currentShift(owner);
    expect(live?.totals).toMatchObject({ cashPayments: { amount: 120_000 }, supplierCashPayments: { amount: 150_000 } });
    const closed = await owner.mutation(api.domain.mutate, operation("shifts.close", { shiftId: shift.id, countedCash: JOD(0), varianceExplanation: "Supplier collected more than the drawer held" })) as Shift;
    expect(closed).toMatchObject({ status: "closed", expectedCash: { amount: -30_000 }, variance: { amount: 30_000 }, varianceApprovalStatus: "pending" });
    const day = await reconciliation(owner);
    expect(day.supplierPayments.cashPaid.amount).toBe(150_000);
    expect(day.shifts.reduce((sum, row) => sum + (row.expectedCash?.amount ?? 0), 0)).toBe(0 + day.totalsByMethod.find((row) => row.method === "cash")!.net.amount - day.supplierPayments.cashPaid.amount);
  }, CASE_TIMEOUT);
});
