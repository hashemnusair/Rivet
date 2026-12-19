import { describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, organizationId: "org-freeze", correlationId: `cor-test-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };

const DAY_MS = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

async function seed(t: TestConvex<typeof schema>) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organization = await ctx.db.insert("organizations", { publicId: "org-freeze", name: "Freeze Gym", slug: "freeze-gym", status: "active", timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: organization, publicId: "branch-freeze", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "owner-freeze", authSubject: "clerk-owner-freeze", email: "owner@freeze.example", fullName: "Owner Freeze", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "customer-freeze", authSubject: "clerk-customer-freeze", email: "member@freeze.example", fullName: "Member Freeze", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId: organization, userId: owner, role: "owner", branchIds: [branch], active: true, branchScope: "all", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "member", publicId: "member-f", branchId: branch, memberPublicId: "member-f", createdAt: now, updatedAt: now, data: { id: "member-f", fullName: "Member Freeze", memberNumber: "MAIN-9", status: "active", phone: "+962790000009", homeBranchId: "branch-freeze", createdAt: new Date(now).toISOString() } });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "plan", publicId: "plan-f", createdAt: now, updatedAt: now, data: { id: "plan-f", name: "Monthly", code: "MONTH", kind: "time", durationDays: 30, basePrice: { amount: 45_000, currency: "JOD" }, branchAccess: "all", branchIds: [], freezeAllowanceDays: 60, includedPtSessions: 0, status: "active" } });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "membership", publicId: "membership-f", branchId: branch, memberPublicId: "member-f", createdAt: now, updatedAt: now, data: { id: "membership-f", memberId: "member-f", planId: "plan-f", homeBranchId: "branch-freeze", startDate: day(-10), endDate: day(40), adjustments: [], freezes: [], frozenDaysUsed: 0, createdAt: new Date(now).toISOString() } });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "customerMembership", publicId: "cm-f", createdAt: now, updatedAt: now, data: { id: "cm-f", customerUserId: "customer-freeze", membershipId: "membership-f", memberId: "member-f", memberNumber: "MAIN-9", status: "active", startDate: day(-10), endDate: day(40) } });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "settings", publicId: "settings", createdAt: now, updatedAt: now, data: { id: "settings", operationalPolicies: { entry: { outstandingBalance: "warn", expiryWarningDays: 7, duplicateScanWindowMinutes: 2, enforceOperatingHours: false }, membership: { allowOverlappingMemberships: false, renewalWindowDays: 14, minimumFreezeDays: 1, maximumExtensionDays: 365 }, personalTraining: { sessionDurationMinutes: 60, bookingHorizonDays: 30, cancellationCutoffHours: 12 }, referrals: { enabled: false, rewardDays: 7, maxRewardDaysPerWindow: 30, windowDays: 90 }, memberFreezes: { requestsEnabled: true, freeFreezesPerWindow: 1, extraFreezeFeeMinor: 10_000, maxDaysPerFreeze: 30, windowDays: 365 }, operatingHours: [], trialSchedules: [] } } });
  });
}

describe("member freeze requests", () => {
  it("collects a request, blocks duplicates, and enforces the reasoned staff decision", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const member = t.withIdentity({ subject: "clerk-customer-freeze" });
    const staff = t.withIdentity({ subject: "clerk-owner-freeze" });

    const policy = await member.query(api.domain.query, operation("customer.membership.freezePolicy", { membershipId: "cm-f" })) as { requestsEnabled: boolean; minimumDays: number; maximumDays: number; expectedFeeMinor: number; freeRequestsRemaining: number };
    expect(policy).toMatchObject({ requestsEnabled: true, minimumDays: 1, maximumDays: 30, expectedFeeMinor: 0, freeRequestsRemaining: 1 });

    // Bounds are policy-enforced.
    await expectCode(member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 45, reason: "Long trip" })), "VALIDATION_ERROR");
    await expectCode(member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(-2), days: 5, reason: "Backdated" })), "VALIDATION_ERROR");

    const created = await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 7, reason: "Travelling for work." })) as { id: string; status: string; expectedFeeMinor: number };
    expect(created).toMatchObject({ status: "pending", expectedFeeMinor: 0 });
    await expectCode(member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(2), days: 3, reason: "Second ask" })), "CONFLICT");

    const mine = await member.query(api.domain.query, operation("customer.membership.freezeRequests", { membershipId: "cm-f" })) as Array<{ id: string }>;
    expect(mine.map((item) => item.id)).toContain(created.id);

    // Staff must give a reason to deny.
    await expectCode(staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: created.id, decision: "denied" })), "VALIDATION_ERROR");
    const denied = await staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: created.id, decision: "denied", note: "Please visit the desk to confirm identity." })) as { status: string; decisionNote: string };
    expect(denied).toMatchObject({ status: "denied", decisionNote: "Please visit the desk to confirm identity." });
    await expectCode(staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: created.id, decision: "approved" })), "CONFLICT");
  });

  it("applies the freeze on approval, charging the fee only after the free allowance", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const member = t.withIdentity({ subject: "clerk-customer-freeze" });
    const staff = t.withIdentity({ subject: "clerk-owner-freeze" });

    const first = await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 5, reason: "Exams." })) as { id: string };
    const approvedFirst = await staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: first.id, decision: "approved" })) as { status: string; feeMinor: number };
    expect(approvedFirst).toMatchObject({ status: "approved", feeMinor: 0 });
    const policyAfterFirst = await member.query(api.domain.query, operation("customer.membership.freezePolicy", { membershipId: "cm-f" })) as { expectedFeeMinor: number; freeRequestsRemaining: number };
    expect(policyAfterFirst).toMatchObject({ expectedFeeMinor: 10_000, freeRequestsRemaining: 0 });

    const frozen = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "membership-f")).unique())!.data as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(frozen.activeFreeze).toMatchObject({ startDate: day(1) });

    // Retire the first freeze so a second request becomes possible.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "membership-f")).unique())!;
      const value = row.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      value.activeFreeze = { ...value.activeFreeze, startDate: day(-9), endDate: day(-5) };
      await ctx.db.patch(row._id, { data: value });
    });

    const second = await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 4, reason: "Injury recovery." })) as { id: string; expectedFeeMinor: number };
    // The free allowance is used up, so the member sees the fee upfront.
    expect(second.expectedFeeMinor).toBe(10_000);
    const approvedSecond = await staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: second.id, decision: "approved" })) as { status: string; feeMinor: number; chargeId?: string };
    expect(approvedSecond).toMatchObject({ status: "approved", feeMinor: 10_000 });
    expect(approvedSecond.chargeId).toBeTruthy();

    const charge = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "charge")).collect()).map((row) => row.data as Record<string, unknown>).find((value) => value.description === "Membership freeze fee"));
    expect(charge).toMatchObject({ status: "unpaid", memberId: "member-f" });
  });

  it("tells the owner and writes a timeline row when a member asks, and a timeline row when staff deny", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const member = t.withIdentity({ subject: "clerk-customer-freeze" });
    const staff = t.withIdentity({ subject: "clerk-owner-freeze" });
    const created = await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 7, reason: "Travelling for work." })) as { id: string };

    const afterRequest = await t.run(async (ctx) => ({
      notifications: (await ctx.db.query("operationalNotifications").collect()).filter((row) => row.kind === "freeze_request"),
      timeline: (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "timeline")).collect()).map((row) => row.data as Record<string, unknown>).filter((row) => row.type === "freeze_requested"),
    }));
    expect(afterRequest.notifications).toHaveLength(1);
    expect(afterRequest.notifications[0]).toMatchObject({ href: "/memberships", title: "Freeze request" });
    expect(afterRequest.timeline).toEqual([expect.objectContaining({ memberId: "member-f", title: "Freeze requested", body: "Travelling for work." })]);

    await staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: created.id, decision: "denied", note: "Please visit the desk." }));
    const denied = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "timeline")).collect()).map((row) => row.data as Record<string, unknown>).filter((row) => row.type === "freeze_request_denied"));
    expect(denied).toEqual([expect.objectContaining({ memberId: "member-f", body: "Please visit the desk." })]);
  });

  it("starts an approved freeze today when the requested start date has passed, keeping its length", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const member = t.withIdentity({ subject: "clerk-customer-freeze" });
    const staff = t.withIdentity({ subject: "clerk-owner-freeze" });
    const created = await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(0), days: 5, reason: "Exams." })) as { id: string };
    // The request waits two days before anyone looks at it: its start date is now in the past.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "freezeRequest").eq("publicId", created.id)).unique())!;
      await ctx.db.patch(row._id, { data: { ...(row.data as Record<string, unknown>), startDate: day(-2) } });
    });
    const approved = await staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: created.id, decision: "approved" })) as { status: string; approvedStartDate?: string };
    expect(approved).toMatchObject({ status: "approved", approvedStartDate: day(0) });
    const frozen = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "membership-f")).unique())!.data as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(frozen.activeFreeze).toMatchObject({ startDate: day(0), endDate: day(4) });
    expect(frozen.endDate).toBe(day(45));
  });

  it("refuses a request for more days than the plan allows, or for a membership that is not running", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const member = t.withIdentity({ subject: "clerk-customer-freeze" });
    await t.run(async (ctx) => {
      const plan = (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "plan").eq("publicId", "plan-f")).unique())!;
      await ctx.db.patch(plan._id, { data: { ...(plan.data as Record<string, unknown>), freezeAllowanceDays: 3 } });
    });
    await expectCode(member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 7, reason: "Too long for this plan" })), "FREEZE_ALLOWANCE_EXCEEDED");
    await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 3, reason: "Exactly the allowance" }));

    const other = convexTest(schema, modules);
    await seed(other);
    await other.run(async (ctx) => {
      const membership = (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "membership-f")).unique())!;
      await ctx.db.patch(membership._id, { data: { ...(membership.data as Record<string, unknown>), cancelledAt: new Date().toISOString() } });
    });
    await expectCode(other.withIdentity({ subject: "clerk-customer-freeze" }).mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 5, reason: "Cancelled term" })), "MEMBERSHIP_NOT_ACTIVE");
  });

  it("cancels a freeze that has not started: the days come back, none count as used, and another freeze is possible", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const staff = t.withIdentity({ subject: "clerk-owner-freeze" });
    const read = async () => await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "membership-f")).unique())!.data as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
    const original = (await read()).endDate as string;

    await staff.mutation(api.domain.mutate, operation("memberships.freeze", { membershipId: "membership-f", startDate: day(10), endDate: day(19), reason: "Entered for the wrong month" }));
    expect((await read()).endDate).toBe(day(50));
    // A second freeze is blocked while one is scheduled.
    await expectCode(staff.mutation(api.domain.mutate, operation("memberships.freeze", { membershipId: "membership-f", startDate: day(25), endDate: day(26), reason: "Second" })), "CONFLICT");

    await expectCode(staff.mutation(api.domain.mutate, operation("memberships.unfreeze", { membershipId: "membership-f", reason: "" })), "VALIDATION_ERROR");
    await staff.mutation(api.domain.mutate, operation("memberships.unfreeze", { membershipId: "membership-f", reason: "Entered for the wrong month" }));
    const cancelled = await read();
    expect(cancelled.endDate).toBe(original);
    expect(cancelled.activeFreeze).toBeUndefined();
    expect(cancelled.frozenDaysUsed).toBe(0);
    expect((cancelled.freezes as Array<{ status: string }>).map((item) => item.status)).toEqual(["cancelled"]);

    const written = await t.run(async (ctx) => ({
      audits: (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "membership.freeze_cancel"),
      timeline: (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "timeline")).collect()).map((row) => row.data as Record<string, unknown>).filter((row) => row.title === "Scheduled freeze cancelled"),
    }));
    expect(written.audits).toHaveLength(1);
    expect(written.timeline).toHaveLength(1);

    // The allowance is untouched, so a correct freeze can now be entered.
    await staff.mutation(api.domain.mutate, operation("memberships.freeze", { membershipId: "membership-f", startDate: day(12), endDate: day(14), reason: "The right month" }));
    expect((await read()).endDate).toBe(day(43));
  });

  async function approveFeedSecondRequest(t: TestConvex<typeof schema>) {
    const member = t.withIdentity({ subject: "clerk-customer-freeze" });
    const staff = t.withIdentity({ subject: "clerk-owner-freeze" });
    const first = await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 5, reason: "Exams." })) as { id: string };
    await staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: first.id, decision: "approved" }));
    // Retire the first freeze so a second request becomes possible.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "membership-f")).unique())!;
      const value = row.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      value.activeFreeze = { ...value.activeFreeze, startDate: day(-9), endDate: day(-5) };
      await ctx.db.patch(row._id, { data: value });
    });
    const second = await member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(3), days: 4, reason: "Injury recovery." })) as { id: string };
    const approved = await staff.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: second.id, decision: "approved" })) as { chargeId: string };
    return { member, staff, first, second, chargeId: approved.chargeId };
  }
  const readCharge = async (t: TestConvex<typeof schema>, chargeId: string) => await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "charge").eq("publicId", chargeId)).unique())!.data as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any

  it("voids the unpaid fee and frees the allowance when a scheduled freeze from a member request is cancelled (OPSFIN-R1)", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const { member, staff, second, chargeId } = await approveFeedSecondRequest(t);
    expect(await readCharge(t, chargeId)).toMatchObject({ status: "unpaid" });

    await staff.mutation(api.domain.mutate, operation("memberships.unfreeze", { membershipId: "membership-f", reason: "Member changed plans" }));

    expect(await readCharge(t, chargeId)).toMatchObject({ status: "void", outstandingAmount: { amount: 0 } });
    const request = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "freezeRequest").eq("publicId", second.id)).unique())!.data as Record<string, unknown>);
    expect(request.status).toBe("cancelled");
    const written = await t.run(async (ctx) => ({
      audits: (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "charge.void"),
      timeline: (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "timeline")).collect()).map((row) => row.data as Record<string, unknown>).filter((row) => row.title === "Freeze fee voided"),
    }));
    expect(written.audits).toHaveLength(1);
    expect(written.timeline).toHaveLength(1);
    // The cancelled request no longer counts: only the first approved request is in the window, so the member sees the fee for the next one.
    const policy = await member.query(api.domain.query, operation("customer.membership.freezePolicy", { membershipId: "cm-f" })) as { freeRequestsRemaining: number; expectedFeeMinor: number };
    expect(policy).toMatchObject({ freeRequestsRemaining: 0, expectedFeeMinor: 10_000 });
    const approvedCount = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "freezeRequest")).collect()).filter((row) => (row.data as Record<string, unknown>).status === "approved").length);
    expect(approvedCount).toBe(1);
  });

  it("refuses to cancel a scheduled freeze whose fee was already paid and changes nothing (OPSFIN-R1)", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const { staff, second, chargeId } = await approveFeedSecondRequest(t);
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "charge").eq("publicId", chargeId)).unique())!;
      const value = row.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      await ctx.db.patch(row._id, { data: { ...value, status: "paid", paidAmount: value.total, outstandingAmount: { ...value.total, amount: 0 } } });
    });
    await expectCode(staff.mutation(api.domain.mutate, operation("memberships.unfreeze", { membershipId: "membership-f", reason: "Member changed plans" })), "VALIDATION_ERROR");
    expect(await readCharge(t, chargeId)).toMatchObject({ status: "paid" });
    const state = await t.run(async (ctx) => ({
      membership: (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "membership").eq("publicId", "membership-f")).unique())!.data as Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
      request: (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "freezeRequest").eq("publicId", second.id)).unique())!.data as Record<string, unknown>,
    }));
    expect(state.membership.activeFreeze).toMatchObject({ status: "active" });
    expect(state.request.status).toBe("approved");
  });

  it("refuses requests while the gym has them disabled", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "settings").eq("publicId", "settings")).unique())!;
      const value = settings.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      value.operationalPolicies.memberFreezes.requestsEnabled = false;
      await ctx.db.patch(settings._id, { data: value });
    });
    const member = t.withIdentity({ subject: "clerk-customer-freeze" });
    await expectCode(member.mutation(api.domain.mutate, operation("customer.membership.freezeRequest", { membershipId: "cm-f", startDate: day(1), days: 5, reason: "Trip." })), "VALIDATION_ERROR");
  });

  it("keeps pending requests and decisions inside the staff member's branch scope", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      const organization = (await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-freeze")).unique())!;
      const main = (await ctx.db.query("branches").withIndex("by_organization_public_id", (q) => q.eq("organizationId", organization._id).eq("publicId", "branch-freeze")).unique())!;
      const other = await ctx.db.insert("branches", { organizationId: organization._id, publicId: "branch-other", name: "Other", code: "OTHER", active: true, status: "active", createdAt: now, updatedAt: now });
      const manager = await ctx.db.insert("users", { publicId: "manager-freeze", authSubject: "clerk-manager-freeze", email: "manager@freeze.example", fullName: "Manager Freeze", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("organizationMemberships", { organizationId: organization._id, userId: manager, role: "manager", branchIds: [main._id], active: true, branchScope: "selected", createdAt: now, updatedAt: now });
      await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "member", publicId: "member-other", branchId: other, memberPublicId: "member-other", createdAt: now, updatedAt: now, data: { id: "member-other", fullName: "Other Member", memberNumber: "OTHER-1", status: "active", phone: "+962790000111", homeBranchId: "branch-other", createdAt: new Date(now).toISOString() } });
      await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "membership", publicId: "membership-other", branchId: other, memberPublicId: "member-other", createdAt: now, updatedAt: now, data: { id: "membership-other", memberId: "member-other", planId: "plan-f", homeBranchId: "branch-other", startDate: day(-5), endDate: day(20), adjustments: [], freezes: [], frozenDaysUsed: 0, createdAt: new Date(now).toISOString() } });
      // Legacy requests may predate the branchId column. The membership still
      // owns their authorization boundary.
      await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "freezeRequest", publicId: "freeze-other", memberPublicId: "member-other", createdAt: now, updatedAt: now, data: { id: "freeze-other", membershipId: "membership-other", memberId: "member-other", memberName: "Other Member", startDate: day(2), days: 3, reason: "Travel", status: "pending", expectedFeeMinor: 0, requestedAt: new Date(now).toISOString() } });
    });

    const manager = t.withIdentity({ subject: "clerk-manager-freeze" });
    const visible = await manager.query(api.domain.query, operation("memberships.freeze_requests.list", { status: "pending" })) as Array<{ id: string }>;
    expect(visible).toHaveLength(0);
    await expectCode(manager.mutation(api.domain.mutate, operation("memberships.freeze_request.decide", { requestId: "freeze-other", decision: "denied", note: "Wrong branch" })), "NOT_FOUND");
  });
});
