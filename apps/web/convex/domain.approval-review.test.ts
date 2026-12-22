import { describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }

const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `approval-review-${name}-${crypto.randomUUID()}` });
const money = (amount: number) => ({ amount, currency: "JOD" });
const expectCode = async (request: Promise<unknown>, code: string) => {
  await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) });
};

async function seed(t: TestConvex<typeof schema>) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const org = await ctx.db.insert("organizations", { publicId: "org-r", name: "Review Gym", slug: "org-r", status: "active", subscriptionPlan: "Pro", timezone: "UTC", currency: "JOD", receiptPrefix: "R", nextReceiptNumber: 1001, createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: org, publicId: "branch-r", name: "branch-r", code: "R1", active: true, status: "active", createdAt: now, updatedAt: now });
    const ids: Record<string, string> = {};
    for (const [key, role] of [["owner", "owner"], ["manager", "manager"], ["sales", "sales"], ["reception", "receptionist"]] as const) {
      const userId = await ctx.db.insert("users", { publicId: `${key}-r`, authSubject: `clerk-${key}-r`, email: `${key}@example.test`, fullName: `${key}-r`, platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("organizationMemberships", { organizationId: org, userId, role, branchIds: [branch], branchScope: "all", active: true, createdAt: now, updatedAt: now });
      ids[key] = userId;
    }
    const record = async (entityType: string, publicId: string, data: Record<string, unknown>) => await ctx.db.insert("domainRecords", { organizationId: org, entityType, publicId, branchId: branch, memberPublicId: entityType === "member" ? publicId : undefined, createdAt: now, updatedAt: now, data: { id: publicId, ...data } });
    for (const [id, number, phone] of [["member-1", "R-1", "+962790000101"], ["member-2", "R-2", "+962790000102"], ["member-3", "R-3", "+962790000103"]] as const) {
      await record("member", id, { memberNumber: number, fullName: `Member ${number}`, phone, homeBranchId: "branch-r", status: "active", createdAt: new Date(now).toISOString() });
    }
    await record("plan", "plan-r", { name: "Plan", code: "P", kind: "time", durationDays: 30, basePrice: money(50_000), branchAccess: "all", status: "active" });
    return { org, ids };
  });
}

const today = new Date().toISOString().slice(0, 10);
type Sale = { membership: { id: string; discountApprovalStatus: string }; payment: { id: string } };

async function facts(t: TestConvex<typeof schema>) {
  return await t.run(async (ctx) => ({
    audits: await ctx.db.query("auditEvents").collect(),
    notifications: await ctx.db.query("operationalNotifications").collect(),
    timelines: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "timeline")).collect(),
  }));
}

describe("review of large discounts and refunds is a gym setting", () => {
  it("is off by default: nothing to review, nobody told, still audited with who and why", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owner-r" });
    const sales = t.withIdentity({ subject: "clerk-sales-r" });
    // A gym that has a settings record from before this setting existed behaves as off too.
    await t.run(async (ctx) => {
      const org = await ctx.db.query("organizations").first();
      await ctx.db.insert("domainRecords", { organizationId: org!._id, entityType: "settings", publicId: "settings", createdAt: Date.now(), updatedAt: Date.now(), data: { id: "settings" } });
    });
    const settings = await owner.query(api.domain.query, operation("settings.get")) as { approvalReview: { required: boolean; reviewerRole: string } };
    expect(settings.approvalReview).toEqual({ required: false, reviewerRole: "owner" });

    const sale = await sales.mutation(api.domain.mutate, operation("memberships.sale", { memberId: "member-1", planId: "plan-r", startDate: today, discount: money(15_000), discountReason: "Walk-in promise", payment: { amount: money(35_000), method: "card", externalReference: "POS-1" } })) as Sale;
    expect(sale.membership.discountApprovalStatus).toBe("none");
    await owner.mutation(api.domain.mutate, operation("settings.operationalPolicies", { operationalPolicies: { membership: { refundReviewThresholdMinor: 0 } } }));
    await owner.mutation(api.domain.mutate, operation("payments.refund", { paymentId: sale.payment.id, amount: money(35_000), reason: "Member left town", idempotencyKey: "refund-off-1" }));

    const after = await facts(t);
    const discount = after.audits.find((event) => event.action === "membership.discount");
    expect(discount).toMatchObject({ actorName: "sales-r", reason: "Walk-in promise", after: { discount: 15_000 } });
    expect(discount?.approvalStatus).toBeUndefined();
    const refund = after.audits.find((event) => event.action === "payment.refund");
    expect(refund).toMatchObject({ actorName: "owner-r", reason: "Member left town" });
    expect(refund?.approvalStatus).toBeUndefined();
    expect(after.audits.filter((event) => event.approvalStatus === "pending")).toHaveLength(0);
    expect(await owner.query(api.domain.query, operation("approvals.list"))).toEqual([]);
    expect(after.notifications.filter((row) => row.kind === "refund_review")).toHaveLength(0);
    expect(after.timelines.some((row) => (row.data as { type?: string }).type === "payment_refunded")).toBe(true);
  });

  it("when on, a request is created and goes to the chosen role only", async () => {
    const t = convexTest(schema, modules);
    const { ids } = await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owner-r" });
    const sales = t.withIdentity({ subject: "clerk-sales-r" });
    const saved = await owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "manager" })) as { approvalReview: { required: boolean; reviewerRole: string } };
    expect(saved.approvalReview).toEqual({ required: true, reviewerRole: "manager" });
    const change = (await facts(t)).audits.find((event) => event.action === "settings.approval_review");
    expect(change).toMatchObject({ before: { required: false, reviewerRole: "owner" }, after: { required: true, reviewerRole: "manager" }, actorName: "owner-r" });

    const sale = await sales.mutation(api.domain.mutate, operation("memberships.sale", { memberId: "member-2", planId: "plan-r", startDate: today, discount: money(15_000), discountReason: "Retention offer", payment: { amount: money(35_000), method: "card", externalReference: "POS-2" } })) as Sale;
    expect(sale.membership.discountApprovalStatus).toBe("pending");
    expect((await facts(t)).audits.find((event) => event.action === "membership.discount")?.approvalStatus).toBe("pending");
    expect(await owner.query(api.domain.query, operation("approvals.list"))).toHaveLength(1);

    await owner.mutation(api.domain.mutate, operation("settings.operationalPolicies", { operationalPolicies: { membership: { refundReviewThresholdMinor: 0 } } }));
    await owner.mutation(api.domain.mutate, operation("payments.refund", { paymentId: sale.payment.id, amount: money(35_000), reason: "Member left town", idempotencyKey: "refund-on-1" }));
    const after = await facts(t);
    expect(after.audits.find((event) => event.action === "payment.refund")?.approvalStatus).toBe("pending");
    const sent = after.notifications.filter((row) => row.kind === "refund_review");
    expect(sent.map((row) => row.recipientUserId)).toEqual([ids.manager]);
  });

  it("turning it off keeps pending requests visible and closable", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owner-r" });
    const manager = t.withIdentity({ subject: "clerk-manager-r" });
    const sales = t.withIdentity({ subject: "clerk-sales-r" });
    await owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "manager" }));
    await sales.mutation(api.domain.mutate, operation("memberships.sale", { memberId: "member-3", planId: "plan-r", startDate: today, discount: money(15_000), discountReason: "Retention offer" }));
    await owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: false, reviewerRole: "manager" }));
    const pending = await manager.query(api.domain.query, operation("approvals.list")) as Array<{ id: string }>;
    expect(pending).toHaveLength(1);
    await manager.mutation(api.domain.mutate, operation("approvals.review", { auditEventId: pending[0]!.id, decision: "approved", note: "Checked" }));
    expect(await manager.query(api.domain.query, operation("approvals.list"))).toEqual([]);
  });

  it("when on, only the chosen role or the owner can decide", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owner-r" });
    const manager = t.withIdentity({ subject: "clerk-manager-r" });
    const sales = t.withIdentity({ subject: "clerk-sales-r" });
    await owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "owner" }));
    await sales.mutation(api.domain.mutate, operation("memberships.sale", { memberId: "member-1", planId: "plan-r", startDate: today, discount: money(15_000), discountReason: "Walk-in promise" }));
    const [request] = await manager.query(api.domain.query, operation("approvals.list")) as Array<{ id: string }>;
    const decide = { auditEventId: request!.id, decision: "approved", note: "Checked" };
    await expectCode(manager.mutation(api.domain.mutate, operation("approvals.review", decide)), "FORBIDDEN");
    await owner.mutation(api.domain.mutate, operation("approvals.review", decide));
    expect(await owner.query(api.domain.query, operation("approvals.list"))).toEqual([]);
  });

  it("only the settings permission can change it, and the reviewer must be a role that can review", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owner-r" });
    for (const subject of ["clerk-manager-r", "clerk-sales-r", "clerk-reception-r"]) {
      await expectCode(t.withIdentity({ subject }).mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "owner" })), "FORBIDDEN");
    }
    await expectCode(owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "sales" })), "VALIDATION_ERROR");
    await expectCode(owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "janitor" })), "VALIDATION_ERROR");
    await expectCode(owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: "yes", reviewerRole: "owner" })), "VALIDATION_ERROR");
    const unchanged = await owner.query(api.domain.query, operation("settings.get")) as { approvalReview: { required: boolean } };
    expect(unchanged.approvalReview.required).toBe(false);
    expect((await facts(t)).audits.filter((event) => event.action === "settings.approval_review")).toHaveLength(0);
  });

  it("another gym can neither read nor decide a request, nor see this gym's setting", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      const other = await ctx.db.insert("organizations", { publicId: "org-other", name: "Other Gym", slug: "org-other", status: "active", subscriptionPlan: "Pro", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
      const branch = await ctx.db.insert("branches", { organizationId: other, publicId: "branch-other", name: "Other", code: "O1", active: true, status: "active", createdAt: now, updatedAt: now });
      const userId = await ctx.db.insert("users", { publicId: "owner-other", authSubject: "clerk-owner-other", email: "owner-other@example.test", fullName: "Other Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("organizationMemberships", { organizationId: other, userId, role: "owner", branchIds: [branch], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    });
    const owner = t.withIdentity({ subject: "clerk-owner-r" });
    const stranger = t.withIdentity({ subject: "clerk-owner-other" });
    await owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "owner" }));
    await t.withIdentity({ subject: "clerk-sales-r" }).mutation(api.domain.mutate, operation("memberships.sale", { memberId: "member-1", planId: "plan-r", startDate: today, discount: money(15_000), discountReason: "Walk-in promise", payment: { amount: money(35_000), method: "card", externalReference: "POS-1" } }));
    const [request] = await owner.query(api.domain.query, operation("approvals.list")) as Array<{ id: string }>;
    expect(request).toBeDefined();
    expect(await stranger.query(api.domain.query, operation("approvals.list"))).toEqual([]);
    await expectCode(stranger.mutation(api.domain.mutate, operation("approvals.review", { auditEventId: request!.id, decision: "approved", note: "Not my gym" })), "NOT_FOUND");
    const settings = await stranger.query(api.domain.query, operation("settings.get")) as { approvalReview: { required: boolean } };
    expect(settings.approvalReview.required).toBe(false);
  });
});
