import { describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-money-vis-${name}` });
const J = (amount: number) => ({ amount, currency: "JOD" });

type Detail = { fullName: string; membershipStatus?: string; outstanding: { amount: number }; outstandingCharges?: unknown[]; stats: { lifetimeValue: { amount: number }; outstanding: { amount: number }; totalCheckIns: number } };
type Term = { id: string; startDate: string; endDate: string; salePrice: { amount: number }; discount: { amount: number }; discountReason?: string; paymentStatus?: string; outstanding?: { amount: number }; charge?: unknown; adjustments?: Array<{ before: Record<string, unknown>; after: Record<string, unknown>; type: string }> };

async function seed(t: TestConvex<typeof schema>) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const iso = new Date(now).toISOString();
    const org = await ctx.db.insert("organizations", { publicId: "mv-org", name: "MV Gym", slug: "mv-gym", status: "active", timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: org, publicId: "mv-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    for (const role of ["owner", "manager", "receptionist", "trainer"] as const) {
      const user = await ctx.db.insert("users", { publicId: `mv-${role}`, authSubject: `clerk-mv-${role}`, email: `${role}@mv.example`, fullName: role, platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("organizationMemberships", { organizationId: org, userId: user, role, branchIds: [branch], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    }
    const row = (entityType: string, publicId: string, value: Record<string, unknown>) => ctx.db.insert("domainRecords", { organizationId: org, entityType, publicId, branchId: branch, memberPublicId: "mv-member", createdAt: now, updatedAt: now, data: { id: publicId, ...value } });
    await row("member", "mv-member", { fullName: "Mona Member", phone: "+962790000001", memberNumber: "MAIN-1", homeBranchId: "mv-branch", status: "active", createdAt: iso });
    await row("plan", "mv-plan", { name: "Monthly", code: "M1", kind: "time", durationDays: 30, basePrice: J(40_000), branchAccess: "all", branchIds: [], freezeAllowanceDays: 7, includedPtSessions: 0, status: "active" });
    await row("membership", "mv-term", { memberId: "mv-member", planId: "mv-plan", homeBranchId: "mv-branch", startDate: "2026-12-01", endDate: "2027-01-30", salePrice: J(40_000), discount: J(5_000), discountReason: "Friend of owner", discountApprovalStatus: "approved", frozenDaysUsed: 0, freezes: [], adjustments: [{ id: "adj-1", membershipId: "mv-term", type: "plan_change", reason: "Upgrade", actorId: "mv-manager", before: { price: 30_000, endDate: "2027-01-01" }, after: { price: 40_000, endDate: "2027-01-30" }, approvalStatus: "not_required", createdAt: iso }], createdAt: iso });
    await row("charge", "mv-charge", { memberId: "mv-member", membershipId: "mv-term", branchId: "mv-branch", description: "Monthly membership", subtotal: J(40_000), discount: J(5_000), tax: J(0), total: J(35_000), paidAmount: J(10_000), outstandingAmount: J(25_000), status: "partial", issueDate: "2026-12-01", dueDate: "2026-12-01", createdAt: iso });
    await row("payment", "mv-payment", { memberId: "mv-member", branchId: "mv-branch", chargeId: "mv-charge", type: "payment", amount: J(10_000), method: "cash", status: "completed", receiptId: "mv-receipt", receiptNumber: "MAIN-0001", occurredAt: iso });
    await row("receipt", "mv-receipt", { paymentId: "mv-payment", receiptNumber: "MAIN-0001", memberId: "mv-member", amount: J(10_000) });
    await row("checkIn", "mv-checkin", { memberId: "mv-member", branchId: "mv-branch", decision: "allowed", occurredAt: iso });
    await row("timeline", "mv-ev-pay", { memberId: "mv-member", type: "payment_collected", title: "Payment collected — JOD 10.000 cash", occurredAt: "2026-12-02T10:00:00.000Z", meta: { paymentId: "mv-payment" } });
    await row("timeline", "mv-ev-refund", { memberId: "mv-member", type: "payment_refunded", title: "Payment refunded — JOD 2.000", occurredAt: "2026-12-03T10:00:00.000Z" });
    await row("timeline", "mv-ev-open", { memberId: "mv-member", type: "note", title: "Opening balance imported — JOD 25.000", titleMessage: { key: "communicationCompletion.timeline.openingBalanceImported", params: {} }, occurredAt: "2026-12-04T10:00:00.000Z" });
    await row("timeline", "mv-ev-in", { memberId: "mv-member", type: "check_in", title: "Checked in — Main", occurredAt: "2026-12-05T10:00:00.000Z" });
    await row("timeline", "mv-ev-freeze", { memberId: "mv-member", type: "membership_frozen", title: "Membership frozen 2026-12-10 → 2026-12-12", occurredAt: "2026-12-06T10:00:00.000Z" });
  });
}

const as = (t: TestConvex<typeof schema>, role: string) => t.withIdentity({ subject: `clerk-mv-${role}` });
const timelineTypes = async (t: TestConvex<typeof schema>, role: string) => ((await as(t, role).query(api.domain.query, operation("members.timeline", { memberId: "mv-member" }))) as { items: Array<{ type: string }> }).items.map((item) => item.type).sort();

describe("member money is shown only to callers who can collect payments or read finance reports", () => {
  it("gives a trainer the member, term, check-ins and freezes but no amounts, charges, receipts or payment events", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const trainer = as(t, "trainer");

    const detail = await trainer.query(api.domain.query, operation("members.get", { memberId: "mv-member" })) as Detail;
    expect(detail).toMatchObject({ fullName: "Mona Member", membershipStatus: expect.any(String), stats: { totalCheckIns: 1, lifetimeValue: { amount: 0 }, outstanding: { amount: 0 } }, outstanding: { amount: 0 } });
    expect(detail.outstandingCharges).toEqual([]);

    const list = await trainer.query(api.domain.query, operation("members.list", {})) as { items: Detail[] };
    expect(list.items[0]).toMatchObject({ fullName: "Mona Member", outstanding: { amount: 0 }, outstandingCharges: [] });

    const terms = await trainer.query(api.domain.query, operation("memberships.list", {})) as { items: Term[] };
    expect(terms.items[0]).toMatchObject({ id: "mv-term", startDate: "2026-12-01", endDate: "2027-01-30", salePrice: { amount: 0 }, discount: { amount: 0 }, outstanding: { amount: 0 } });
    expect(terms.items[0]).not.toHaveProperty("discountReason");
    expect(terms.items[0]).not.toHaveProperty("paymentStatus");

    const term = await trainer.query(api.domain.query, operation("memberships.get", { membershipId: "mv-term" })) as Term;
    expect(term).toMatchObject({ endDate: "2027-01-30", salePrice: { amount: 0 }, discount: { amount: 0 } });
    expect(term.charge).toBeUndefined();
    expect(term).not.toHaveProperty("discountReason");
    expect(term.adjustments?.[0]?.before).toEqual({ endDate: "2027-01-01" });
    expect(term.adjustments?.[0]?.after).toEqual({ endDate: "2027-01-30" });

    expect(await timelineTypes(t, "trainer")).toEqual(["check_in", "membership_frozen"]);
    await expect(trainer.query(api.domain.query, operation("receipts.get", { receiptId: "mv-receipt" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
  });

  it("leaves the numbers unchanged for owner, manager and reception", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    for (const role of ["owner", "manager", "receptionist"]) {
      const actor = as(t, role);
      const detail = await actor.query(api.domain.query, operation("members.get", { memberId: "mv-member" })) as Detail;
      expect(detail.stats.lifetimeValue.amount).toBe(10_000);
      expect(detail.outstanding.amount).toBe(25_000);
      expect(detail.outstandingCharges).toHaveLength(1);
      const term = await actor.query(api.domain.query, operation("memberships.get", { membershipId: "mv-term" })) as Term;
      expect(term).toMatchObject({ salePrice: { amount: 40_000 }, discount: { amount: 5_000 }, discountReason: "Friend of owner", paymentStatus: "partial" });
      expect(term.charge).toBeDefined();
      expect(term.adjustments?.[0]?.before).toEqual({ price: 30_000, endDate: "2027-01-01" });
      expect(await timelineTypes(t, role)).toEqual(["check_in", "membership_frozen", "note", "payment_collected", "payment_refunded"]);
      const receipt = await actor.query(api.domain.query, operation("receipts.get", { receiptId: "mv-receipt" })) as { payment: { amount: { amount: number } } };
      expect(receipt.payment.amount.amount).toBe(10_000);
    }
  });

  it("follows the permission, not the role name: a custom trainer role granted payments.collect sees money", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      const org = (await ctx.db.query("organizations").collect())[0]!;
      await ctx.db.insert("roleDefinitions", { organizationId: org._id, role: "trainer", label: "Trainer", description: "Custom", permissions: ["members.read", "payments.collect"], discountLimitMinor: 0, catalogVersion: 2, isSystem: false, createdAt: Date.now(), updatedAt: Date.now() });
    });
    const detail = await as(t, "trainer").query(api.domain.query, operation("members.get", { memberId: "mv-member" })) as Detail;
    expect(detail.outstanding.amount).toBe(25_000);
  });
});
