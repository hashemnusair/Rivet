import { describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-plan-${name}` });

function dateInDays(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function seed(t: TestConvex<typeof schema>) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organization = await ctx.db.insert("organizations", { publicId: "org-plan", name: "Plan Gym", slug: "plan-gym", status: "active", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: organization, publicId: "plan-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "plan-owner", authSubject: "clerk-plan-owner", email: "owner@plan.example", fullName: "Plan Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId: organization, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    const insertRecord = async (entityType: string, publicId: string, data: Record<string, unknown>) => await ctx.db.insert("domainRecords", { organizationId: organization, entityType, publicId, branchId: branch, memberPublicId: entityType === "member" ? publicId : undefined, createdAt: now, updatedAt: now, data: { id: publicId, ...data } });
    await insertRecord("plan", "plan-basic", { name: "Basic", code: "BASIC", kind: "time", durationDays: 30, basePrice: { amount: 30_000, currency: "JOD" }, branchAccess: "all", status: "active", freezeAllowanceDays: 5, includedPtSessions: 2 });
    await insertRecord("plan", "plan-pro", { name: "Pro", code: "PRO", kind: "time", durationDays: 30, basePrice: { amount: 50_000, currency: "JOD" }, branchAccess: "all", status: "active", freezeAllowanceDays: 5, includedPtSessions: 4 });
    await insertRecord("member", "member-immediate", { fullName: "Immediate Member", memberNumber: "MAIN-1000", phone: "+962790000101", homeBranchId: "plan-branch", status: "active", createdAt: new Date(now).toISOString() });
    await insertRecord("member", "member-next", { fullName: "Next Renewal Member", memberNumber: "MAIN-1001", phone: "+962790000102", homeBranchId: "plan-branch", status: "active", createdAt: new Date(now).toISOString() });
    await insertRecord("membership", "membership-immediate", { memberId: "member-immediate", planId: "plan-basic", homeBranchId: "plan-branch", startDate: dateInDays(-2), endDate: dateInDays(20), salePrice: { amount: 30_000, currency: "JOD" }, discount: { amount: 0, currency: "JOD" }, status: "active", frozenDaysUsed: 0, freezes: [] });
    await insertRecord("membership", "membership-next", { memberId: "member-next", planId: "plan-basic", homeBranchId: "plan-branch", startDate: dateInDays(-10), endDate: dateInDays(5), salePrice: { amount: 30_000, currency: "JOD" }, discount: { amount: 0, currency: "JOD" }, status: "active", frozenDaysUsed: 0, freezes: [] });
    await ctx.db.insert("ptEntitlements", { organizationId: organization, publicId: "included-immediate", memberPublicId: "member-immediate", source: "included", membershipPublicId: "membership-immediate", granted: 2, reserved: 0, consumed: 0, revoked: 0, startsAt: now - 86_400_000, expiresAt: now + 20 * 86_400_000, status: "active", createdAt: now, updatedAt: now });
  });
}

describe("membership plan change verification", () => {
  it("supports immediate upgrades and next-renewal downgrades with explicit audit state", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-plan-owner" });
    const immediate = await owner.mutation(api.domain.mutate, operation("memberships.plan_change", { membershipId: "membership-immediate", planId: "plan-pro", effectiveDate: "immediate", reason: "Member requested an immediate upgrade." })) as { membership: { id: string; planId: string; startDate: string } };
    expect(immediate.membership).toMatchObject({ planId: "plan-pro", startDate: dateInDays(0) });

    const next = await owner.mutation(api.domain.mutate, operation("memberships.plan_change", { membershipId: "membership-next", planId: "plan-pro", effectiveDate: "next_renewal", reason: "Member selected the new plan for renewal." })) as { membership: { id: string; planId: string; startDate: string }; charge: { id: string; issueDate: string; dueDate: string; outstandingAmount: { amount: number } } };
    expect(next.membership).toMatchObject({ planId: "plan-pro", startDate: dateInDays(6) });
    expect(next.charge).toMatchObject({ issueDate: dateInDays(0), dueDate: dateInDays(6), outstandingAmount: { amount: 50_000 } });

    const members = await owner.query(api.domain.query, operation("members.list", { pageSize: 20 })) as { items: Array<{ id: string; currentPlanName: string; membershipStatus: string; outstanding: { amount: number } }> };
    expect(members.items.find((member) => member.id === "member-next")).toMatchObject({ currentPlanName: "Basic", membershipStatus: expect.stringMatching(/active|expiring/), outstanding: { amount: 0 } });

    const terms = await owner.query(api.domain.query, operation("memberships.list", { memberId: "member-next", pageSize: 20 })) as { items: Array<{ id: string; outstanding: { amount: number }; upcomingAmount: { amount: number } }> };
    expect(terms.items.find((term) => term.id === next.membership.id)).toMatchObject({ outstanding: { amount: 0 }, upcomingAmount: { amount: 50_000 } });

    await expect(owner.mutation(api.domain.mutate, operation("payments.create", { memberId: "member-next", chargeId: next.charge.id, amount: { amount: 1_000, currency: "JOD" }, method: "card", externalReference: "CARD-FUTURE-1", idempotencyKey: "future-payment-1" }))).rejects.toThrow(/becomes collectible/);

    await owner.mutation(api.domain.mutate, operation("memberships.cancel", { membershipId: next.membership.id, reason: "Member cancelled the scheduled successor before it began." }));
    const cancelled = await owner.query(api.domain.query, operation("memberships.get", { membershipId: next.membership.id })) as { status: string; charge: { status: string; outstandingAmount: { amount: number }; collectible: boolean } };
    expect(cancelled).toMatchObject({ status: "cancelled", charge: { status: "void", outstandingAmount: { amount: 0 }, collectible: false } });

    const persisted = await t.run(async (ctx) => {
      const organization = await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-plan")).unique();
      return {
        memberships: await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "membership")).collect(),
        audits: organization ? await ctx.db.query("auditEvents").withIndex("by_organization_category", (q) => q.eq("organizationId", organization._id).eq("category", "memberships")).collect() : [],
      };
    });
    const oldImmediate = persisted.memberships.find((row) => row.publicId === "membership-immediate");
    const oldNext = persisted.memberships.find((row) => row.publicId === "membership-next");
    expect(oldImmediate?.data).toMatchObject({ cancelledAt: expect.any(String) });
    expect(oldNext?.data).not.toHaveProperty("cancelledAt");
    expect(persisted.audits.filter((event) => event.action === "membership.plan_change")).toHaveLength(2);
    const timeline = (await t.run((ctx) => ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "timeline")).collect())).map((record) => record.data as Record<string, unknown>);
    expect(timeline).toContainEqual(expect.objectContaining({
      memberId: "member-immediate",
      title: "2 unused included PT sessions revoked",
      titleMessage: { key: "communicationCompletion.timeline.ptIncludedCreditsRevoked", params: { count: 2 } },
      body: "Superseded by immediate plan change: Member requested an immediate upgrade.",
    }));
    expect(timeline).toContainEqual(expect.objectContaining({
      memberId: "member-immediate",
      title: "4 included PT sessions granted",
      titleMessage: { key: "communicationCompletion.timeline.ptIncludedCreditsGranted", params: { count: 4 } },
    }));
    expect(timeline).toContainEqual(expect.objectContaining({
      memberId: "member-next",
      title: "4 included PT sessions scheduled",
      titleMessage: { key: "communicationCompletion.timeline.ptIncludedCreditsScheduled", params: { count: 4 } },
    }));
    expect(timeline).toContainEqual(expect.objectContaining({
      memberId: "member-immediate",
      type: "membership_plan_changed",
      body: `Member requested an immediate upgrade. Effective ${immediate.membership.startDate}; no proration applied.`,
      bodyMessage: { key: "communicationCompletion.timeline.membershipPlanChangeBody", params: { reason: "Member requested an immediate upgrade.", date: { date: immediate.membership.startDate } } },
    }));
  });
});

describe("desk rules for renewals", () => {
  it("keeps deposits out of today's debt, rechecks policy and requires refund before cancelling", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-plan-owner" });
    const change = (membership: Record<string, unknown>) => owner.mutation(api.domain.mutate, operation("settings.operationalPolicies", { operationalPolicies: { membership } }));
    const payment = { amount: { amount: 8_000, currency: "JOD" }, method: "card", externalReference: "PRE-1" };
    const renew = () => owner.mutation(api.domain.mutate, operation("memberships.renew", { membershipId: "membership-next", payment, idempotencyKey: "deposit-001" }));
    await expect(renew()).rejects.toThrow(/collectible/);
    await expect(change({ allowRenewalPrepayment: "yes" })).rejects.toThrow(/settings/);
    await expect(change({ refundReviewThresholdMinor: -1 })).rejects.toThrow(/settings/);
    await change({ allowRenewalPrepayment: true, refundReviewThresholdMinor: 0 });
    const term = await renew() as { membership: { id: string }; payment: { id: string }; charge: { id: string } };
    expect(await renew()).toMatchObject({ payment: { id: term.payment.id } });
    expect(await owner.query(api.domain.query, operation("desk.outcome", {
      kind: "renewal", memberId: "member-next", idempotencyKey: "deposit-001",
    }))).toMatchObject({ membershipId: term.membership.id, receiptId: expect.any(String) });
    const list = () => owner.query(api.domain.query, operation("memberships.list", { unpaidRenewals: true, branchId: "plan-branch" }));
    expect(await list()).toMatchObject({ items: [{ id: term.membership.id, status: "scheduled", startDate: dateInDays(6), outstanding: { amount: 0 }, upcomingAmount: { amount: 22_000 } }] });
    const cancel = () => owner.mutation(api.domain.mutate, operation("memberships.cancel", { membershipId: term.membership.id, reason: "Member changed their mind" }));
    await expect(cancel()).rejects.toThrow(/Refund the advance/);
    await change({ allowRenewalPrepayment: false });
    await expect(owner.mutation(api.domain.mutate, operation("payments.create", { ...payment, memberId: "member-next", chargeId: term.charge.id, idempotencyKey: "deposit-002" }))).rejects.toThrow(/collectible/);
    // Reviews are off by default; this gym has switched them on, so the large refund is flagged.
    await owner.mutation(api.domain.mutate, operation("settings.approvalReview", { required: true, reviewerRole: "owner" }));
    await owner.mutation(api.domain.mutate, operation("payments.refund", { paymentId: term.payment.id, amount: payment.amount, reason: "Return unused advance", idempotencyKey: "deposit-return-001" }));
    const audit = await t.run(ctx => ctx.db.query("auditEvents").collect());
    expect(audit.find(event => event.action === "payment.refund")).toMatchObject({ approvalStatus: "pending" });
    expect(await list()).toMatchObject({ items: [{ id: term.membership.id, paymentStatus: "unpaid", upcomingAmount: { amount: 30_000 } }] });
    expect(await cancel()).toMatchObject({ status: "cancelled", charge: { status: "void" } });
    expect(await list()).toMatchObject({ items: [] });
  });

  it("takes the remaining payment on the exact renewal and blocks cancellation with actual debt", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-plan-owner" });
    await owner.mutation(api.domain.mutate, operation("settings.operationalPolicies", { operationalPolicies: { membership: { allowRenewalPrepayment: true, requireClearBalanceToCancel: true } } }));
    const term = await owner.mutation(api.domain.mutate, operation("memberships.renew", { membershipId: "membership-next" })) as { charge: { id: string } };
    for (const amount of [9_000, 21_000]) {
      await owner.mutation(api.domain.mutate, operation("payments.create", { memberId: "member-next", chargeId: term.charge.id, amount: { amount, currency: "JOD" }, method: "card", externalReference: "DEP-" + amount, idempotencyKey: "renewal-payment-" + amount }));
    }
    expect(await owner.query(api.domain.query, operation("memberships.list", { unpaidRenewals: true }))).toMatchObject({ items: [] });
    const change = await owner.mutation(api.domain.mutate, operation("memberships.plan_change", { membershipId: "membership-immediate", planId: "plan-pro", reason: "Switch today", effectiveDate: "immediate" })) as { membership: { id: string } };
    await expect(owner.mutation(api.domain.mutate, operation("memberships.cancel", { membershipId: change.membership.id, reason: "Member request", owedMoneyPaid: true }))).rejects.toThrow(/outstanding payment/);
  });
});
