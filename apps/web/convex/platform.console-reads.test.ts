import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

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
});
