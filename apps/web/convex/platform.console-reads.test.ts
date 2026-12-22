import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { PLATFORM_GYM_MEMBER_LIST_LIMIT, PLATFORM_SUPPORT_CASE_LIST_LIMIT } from "./domain";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
vi.setConfig({ testTimeout: 60_000 });
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-console-${name}` });

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] }); });
afterEach(() => { vi.useRealTimers(); });

/** One public, provisioned gym with five active and two inactive members. */
async function seed(t: TestConvex<typeof schema>) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "org-reads", name: "Reads Gym", slug: "reads-gym", status: "active", subscriptionPlan: "Growth", timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
    const branchId = await ctx.db.insert("branches", { organizationId, publicId: "branch-reads", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "platform", authSubject: "clerk-platform", email: "platform@example.com", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationEntitlements", { organizationId, catalogVersion: 1, subscriptionPlan: "Growth", entitledModules: ["foundation"], source: "subscription_plan", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId, entityType: "marketplaceGym", publicId: "reads-gym", createdAt: now, updatedAt: now, data: { id: "reads-gym", name: "Reads Gym", targetOrganizationId: "org-reads", subscriptionStatus: "active", rivetPlan: "Growth", isPublic: true, branches: [] } });
    await ctx.db.insert("domainRecords", { organizationId, entityType: "platformPlan", publicId: "Growth", createdAt: now, updatedAt: now, data: { id: "Growth", name: "Growth", priceMinor: 149_000, branches: 3, staff: 25, members: 2_500, tone: "signal" } });
    for (let n = 0; n < 7; n++) {
      const status = n < 5 ? "active" : "inactive";
      await ctx.db.insert("domainRecords", { organizationId, entityType: "member", publicId: `reads-member-${n}`, branchId, memberPublicId: `reads-member-${n}`, createdAt: now, updatedAt: now, data: { id: `reads-member-${n}`, memberNumber: `M-${n}`, fullName: `Member ${n}`, phone: `+96279000010${n}`, homeBranchId: "branch-reads", status, tags: [], createdAt: new Date(now).toISOString() } });
    }
    return { organizationId };
  });
}

describe("operator console reads (SEC-04)", () => {
  it("recounts a gym's active members page by page and stores the total", async () => {
    const t = convexTest(schema, modules);
    const { organizationId } = await seed(t);
    // Three records a page forces the recount to continue across pages.
    await t.mutation(internal.qolMaintenance.recountMemberPage, { organizationId, pageSize: 3 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const organization = await t.run((ctx) => ctx.db.get(organizationId));
    expect(organization?.activeMemberCount).toBe(5);
    expect(organization?.activeMemberCountAt).toEqual(expect.any(Number));
  });

  it("the hourly job starts a recount for every gym", async () => {
    const t = convexTest(schema, modules);
    const { organizationId } = await seed(t);
    expect(await t.mutation(internal.qolMaintenance.recountMemberCounts, {})).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.get(organizationId)))?.activeMemberCount).toBe(5);
  });

  it("shows the stored total on the console and in the public directory, not a count of member records", async () => {
    const t = convexTest(schema, modules);
    const { organizationId } = await seed(t);
    const platform = t.withIdentity({ subject: "clerk-platform" });
    // Not counted yet: a bounded live count gives the same answer.
    const fresh = await platform.query(api.domain.query, operation("platform.snapshot")) as { overview: { memberCount: number } };
    expect(fresh.overview.memberCount).toBe(5);
    // Counted: the stored number is what is shown, even if it disagrees with the rows.
    await t.run((ctx) => ctx.db.patch(organizationId, { activeMemberCount: 42, activeMemberCountAt: Date.now() }));
    const counted = await platform.query(api.domain.query, operation("platform.snapshot")) as { overview: { memberCount: number } };
    expect(counted.overview.memberCount).toBe(42);
    const directory = await t.query(api.domain.query, operation("public.marketplace")) as Array<{ id: string; memberCount: number }>;
    expect(directory.find((gym) => gym.id === "reads-gym")?.memberCount).toBe(42);
  });

  it("returns only the newest 100 audit events, newest first", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      for (let n = 0; n < 130; n++) {
        await ctx.db.insert("platformAuditEvents", { publicId: `audit-${n}`, actorPublicId: "platform", actorName: "Platform Admin", action: "gym.update", entityType: "platform_gym", entityPublicId: "reads-gym", entityLabel: "Reads Gym", summary: `Event ${n}`, correlationId: `cor-${n}`, occurredAt: 1_700_000_000_000 + n });
      }
    });
    const snapshot = await t.withIdentity({ subject: "clerk-platform" }).query(api.domain.query, operation("platform.snapshot")) as { auditEvents: Array<{ id: string; summary: string }> };
    expect(snapshot.auditEvents).toHaveLength(100);
    expect(snapshot.auditEvents[0]?.summary).toBe("Event 129");
    expect(snapshot.auditEvents[99]?.summary).toBe("Event 30");
  });

  it("keeps old pending and failed-setup applications in the counts and at the top of the list (SEC-R4, ONB-S5)", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const now = Date.now();
    await t.run(async (ctx) => {
      const base = { contactNumber: "+962790000000", plan: "Starter" as const, notificationStatus: "sent" as const, gymName: "Junk Gym", ownerName: "Junk" };
      // One old pending application and one old approved application whose setup failed.
      await ctx.db.insert("gymApplications", { ...base, publicId: "app-old-pending", applicationKey: "real@old.example::real", gymName: "Real Pending Gym", email: "real@old.example", status: "pending", submittedAt: now - 90 * 86_400_000, updatedAt: now - 90 * 86_400_000 });
      await ctx.db.insert("gymApplications", { ...base, publicId: "app-old-failed", applicationKey: "failed@old.example::failed", gymName: "Failed Setup Gym", email: "failed@old.example", status: "approved", provisioningStatus: "failed", submittedAt: now - 80 * 86_400_000, updatedAt: now - 80 * 86_400_000 });
      // A flood of newer, already rejected applications pushes both past the newest 500.
      for (let n = 0; n < 520; n++) {
        await ctx.db.insert("gymApplications", { ...base, publicId: `app-junk-${n}`, applicationKey: `junk${n}@spam.example::junk`, email: `junk${n}@spam.example`, status: "rejected", submittedAt: now - n * 1000, updatedAt: now - n * 1000 });
      }
    });
    const platform = t.withIdentity({ subject: "clerk-platform" });
    const snapshot = await platform.query(api.domain.query, operation("platform.snapshot")) as { overview: { pendingApplications: number; provisioningFailures: number }; applications: Array<{ id: string }>; applicationWorkload: { pending: number; failedSetup: number; capped: boolean } };
    expect(snapshot.overview.pendingApplications).toBe(1);
    expect(snapshot.overview.provisioningFailures).toBe(1);
    expect(snapshot.applicationWorkload).toMatchObject({ pending: 1, failedSetup: 1, capped: false });
    expect(snapshot.applications.slice(0, 2).map((application) => application.id).sort()).toEqual(["app-old-failed", "app-old-pending"]);

    const list = await platform.query(api.domain.query, operation("platform.applications")) as Array<{ id: string }>;
    expect(list.slice(0, 2).map((application) => application.id).sort()).toEqual(["app-old-failed", "app-old-pending"]);
    const pendingOnly = await platform.query(api.domain.query, operation("platform.applications", { status: "pending" })) as Array<{ id: string }>;
    expect(pendingOnly.map((application) => application.id)).toEqual(["app-old-pending"]);
    // An older application is found by its email even though it is outside the newest 500.
    const byEmail = await platform.query(api.domain.query, operation("platform.applications", { status: "rejected", search: "junk519@spam.example" })) as Array<{ id: string }>;
    expect(byEmail.map((application) => application.id)).toEqual(["app-junk-519"]);
  });

  it("keeps every unresolved support case and only the newest resolved ones", async () => {
    const t = convexTest(schema, modules);
    const { organizationId } = await seed(t);
    await t.run(async (ctx) => {
      const insert = (publicId: string, status: string) => ctx.db.insert("domainRecords", { organizationId, entityType: "supportCase", publicId, createdAt: Date.now(), updatedAt: Date.now(), data: { id: publicId, gym: "Reads Gym", subject: publicId, status, priority: "normal" } });
      // The oldest rows: one still open, one waiting, one resolved long ago.
      await insert("old-open", "open");
      await insert("old-waiting", "waiting");
      await insert("old-resolved", "resolved");
      for (let n = 0; n < PLATFORM_SUPPORT_CASE_LIST_LIMIT; n++) await insert(`new-${n}`, "resolved");
      await ctx.db.insert("domainRecords", { organizationId, entityType: "supportMessage", publicId: "msg-1", createdAt: Date.now(), updatedAt: Date.now(), data: { id: "msg-1", caseId: "old-open", body: "Still waiting", createdAt: "2026-01-01T00:00:00.000Z" } });
    });
    const snapshot = await t.withIdentity({ subject: "clerk-platform" }).query(api.domain.query, operation("platform.snapshot")) as { supportCases: Array<{ id: string; messages: unknown[] }>; overview: { openSupportCases: number } };
    const ids = snapshot.supportCases.map((item) => item.id);
    expect(ids).toContain("old-open");
    expect(ids).toContain("old-waiting");
    expect(ids).not.toContain("old-resolved");
    expect(ids).toHaveLength(PLATFORM_SUPPORT_CASE_LIST_LIMIT + 2);
    expect(snapshot.supportCases.find((item) => item.id === "old-open")?.messages).toHaveLength(1);
  });

  it("lists a gym's newest members only, says so, and keeps the true total", async () => {
    const t = convexTest(schema, modules);
    const { organizationId } = await seed(t);
    await t.run(async (ctx) => {
      for (let n = 0; n < PLATFORM_GYM_MEMBER_LIST_LIMIT; n++) {
        await ctx.db.insert("domainRecords", { organizationId, entityType: "member", publicId: `more-${n}`, memberPublicId: `more-${n}`, createdAt: Date.now() + 1_000 + n, updatedAt: Date.now(), data: { id: `more-${n}`, memberNumber: `N-${n}`, fullName: `More ${n}`, status: "active" } });
      }
      await ctx.db.patch(organizationId, { activeMemberCount: 505, activeMemberCountAt: Date.now() });
      await ctx.db.insert("domainRecords", { organizationId, entityType: "membership", publicId: "ms-last", memberPublicId: `more-${PLATFORM_GYM_MEMBER_LIST_LIMIT - 1}`, createdAt: Date.now(), updatedAt: Date.now(), data: { id: "ms-last", memberId: `more-${PLATFORM_GYM_MEMBER_LIST_LIMIT - 1}`, startDate: "2026-01-01", endDate: "2099-01-01" } });
    });
    const detail = await t.withIdentity({ subject: "clerk-platform" }).query(api.domain.query, operation("platform.gym.detail", { gymId: "reads-gym" })) as { membersCapped?: boolean; members: { value: Array<{ id: string; membershipStatus?: string }> }; usage: { memberCount: { value: number } } };
    expect(detail.membersCapped).toBe(true);
    expect(detail.members.value).toHaveLength(PLATFORM_GYM_MEMBER_LIST_LIMIT);
    expect(detail.members.value.map((member) => member.id)).not.toContain("reads-member-0");
    expect(detail.members.value.find((member) => member.id === `more-${PLATFORM_GYM_MEMBER_LIST_LIMIT - 1}`)?.membershipStatus).toBe("active");
    expect(detail.usage.memberCount.value).toBe(505);
  });
});
