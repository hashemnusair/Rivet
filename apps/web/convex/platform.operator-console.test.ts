import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import { operatorEmailAllowed } from "./security";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
vi.setConfig({ testTimeout: 60_000 });
const operation = (name: string, input: Record<string, unknown> = {}, organizationId?: string) => ({ operation: name, input, ...(organizationId ? { organizationId } : {}), correlationId: `cor-operator-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };
afterEach(() => vi.unstubAllEnvs());

async function seed(t: TestConvex<typeof schema>, status: "active" | "trial" | "past_due" = "active") {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organization = await ctx.db.insert("organizations", { publicId: "org-op", name: "Operator Gym", slug: "operator-gym", status, subscriptionPlan: "Growth", timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: organization, publicId: "branch-op", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "platform", authSubject: "clerk-platform", email: "platform@example.com", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "platform-two", authSubject: "clerk-platform-two", email: "second@example.com", fullName: "Second Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "owner", authSubject: "clerk-owner", email: "owner@example.com", fullName: "Gym Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId: organization, userId: owner, role: "owner", branchIds: [branch], active: true, branchScope: "all", invitationStatus: "accepted", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationEntitlements", { organizationId: organization, catalogVersion: 1, subscriptionPlan: "Growth", entitledModules: ["foundation", "revenue", "operations"], source: "subscription_plan", createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "marketplaceGym", publicId: "operator-gym", createdAt: now, updatedAt: now, data: { id: "operator-gym", name: "Operator Gym", targetOrganizationId: "org-op", subscriptionStatus: status === "past_due" ? "overdue" : status, rivetPlan: "Growth", isPublic: true, branches: [] } });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "platformPlan", publicId: "Growth", createdAt: now, updatedAt: now, data: { id: "Growth", name: "Growth", priceMinor: 149_000, branches: 3, staff: 25, members: 2_500, tone: "signal" } });
  });
}

const archive = (platform: ReturnType<TestConvex<typeof schema>["withIdentity"]>) => platform.mutation(api.domain.mutate, operation("platform.gym.archive", { gymId: "operator-gym", confirmation: "Operator Gym", reason: "Customer asked to close the account." }));

describe("restoring an archived gym (SEC-05)", () => {
  it("brings the gym back as it was, lets the owner in again and records both sides", async () => {
    const t = convexTest(schema, modules);
    await seed(t, "past_due");
    const platform = t.withIdentity({ subject: "clerk-platform" });
    const owner = t.withIdentity({ subject: "clerk-owner" });

    await archive(platform);
    // Archived: the owner is locked out of the gym.
    await expectCode(owner.query(api.domain.query, operation("members.list", {}, "org-op")), "FORBIDDEN");
    const stored = await t.run((ctx) => ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-op")).unique());
    expect(stored).toMatchObject({ status: "suspended", statusBeforeArchive: "past_due" });

    await expectCode(owner.mutation(api.domain.mutate, operation("platform.gym.restore", { gymId: "operator-gym", reason: "Dispute settled." })), "FORBIDDEN");
    await expectCode(platform.mutation(api.domain.mutate, operation("platform.gym.restore", { gymId: "operator-gym", reason: "" })), "VALIDATION_ERROR");

    const restored = await platform.mutation(api.domain.mutate, operation("platform.gym.restore", { gymId: "operator-gym", reason: "Dispute settled." })) as Record<string, unknown>;
    expect(restored).toMatchObject({ id: "operator-gym", subscriptionStatus: "overdue", isArchived: false });

    const after = await t.run(async (ctx) => ({
      organization: await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-op")).unique(),
      audit: (await ctx.db.query("platformAuditEvents").withIndex("by_entity", (q) => q.eq("entityType", "platform_gym").eq("entityPublicId", "operator-gym")).collect()).map((event) => event.action).sort(),
    }));
    expect(after.organization).toMatchObject({ status: "past_due" });
    expect(after.organization?.archivedAt).toBeUndefined();
    expect(after.organization?.archiveReason).toBeUndefined();
    expect(after.organization?.statusBeforeArchive).toBeUndefined();
    expect(after.audit).toEqual(["gym.archive", "gym.restore"]);
    // The owner can use the gym again.
    await expect(owner.query(api.domain.query, operation("members.list", {}, "org-op"))).resolves.toBeDefined();
    // And it can be archived again.
    await archive(platform);
  });

  it("brings an active public gym back to the public directory", async () => {
    const t = convexTest(schema, modules);
    await seed(t, "active");
    const platform = t.withIdentity({ subject: "clerk-platform" });
    await archive(platform);
    expect(await t.query(api.domain.query, operation("public.marketplace"))).toEqual([]);
    await platform.mutation(api.domain.mutate, operation("platform.gym.restore", { gymId: "operator-gym", reason: "Archived by mistake." }));
    const directory = await t.query(api.domain.query, operation("public.marketplace")) as Array<{ id: string }>;
    expect(directory.map((gym) => gym.id)).toEqual(["operator-gym"]);
  });

  it("restores a gym archived before the previous state was kept as suspended", async () => {
    const t = convexTest(schema, modules);
    await seed(t, "active");
    const platform = t.withIdentity({ subject: "clerk-platform" });
    await archive(platform);
    // Simulate an older archive: no stored previous state or listing flag.
    await t.run(async (ctx) => {
      const organization = await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", "org-op")).unique();
      const listing = await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "marketplaceGym")).unique();
      await ctx.db.patch(organization!._id, { statusBeforeArchive: undefined });
      const { publicBeforeArchive: _dropped, ...rest } = listing!.data as Record<string, unknown>;
      await ctx.db.patch(listing!._id, { data: rest });
    });
    const restored = await platform.mutation(api.domain.mutate, operation("platform.gym.restore", { gymId: "operator-gym", reason: "Archived by mistake." })) as Record<string, unknown>;
    expect(restored).toMatchObject({ subscriptionStatus: "suspended", isArchived: false, isPublic: false });
  });

  it("refuses to restore a gym that is not archived", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await expectCode(t.withIdentity({ subject: "clerk-platform" }).mutation(api.domain.mutate, operation("platform.gym.restore", { gymId: "operator-gym", reason: "Nothing to restore." })), "CONFLICT");
  });
});

describe("operator reads of a gym record are audited (SEC-07)", () => {
  it("writes one row for an opening, not one per refresh, and keeps it out of the gym's change history", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const first = t.withIdentity({ subject: "clerk-platform" });
    const second = t.withIdentity({ subject: "clerk-platform-two" });
    const view = (who: typeof first) => who.mutation(api.domain.mutate, operation("platform.gym.view_record", { gymId: "operator-gym" })) as Promise<{ recorded: boolean }>;
    expect(await view(first)).toEqual({ recorded: true });
    expect(await view(first)).toEqual({ recorded: false });
    // A different operator is a different opening.
    expect(await view(second)).toEqual({ recorded: true });
    const rows = await t.run((ctx) => ctx.db.query("platformAuditEvents").collect());
    expect(rows.filter((row) => row.action === "gym.view_record").map((row) => row.actorName).sort()).toEqual(["Platform Admin", "Second Admin"]);

    const detail = await first.query(api.domain.query, operation("platform.gym.detail", { gymId: "operator-gym" })) as { activity: { state: string; value?: Array<{ action: string }> } };
    expect(detail.activity.value ?? []).toEqual([]);
    const snapshot = await first.query(api.domain.query, operation("platform.snapshot")) as { auditEvents: Array<{ action: string }> };
    expect(snapshot.auditEvents.map((event) => event.action)).not.toContain("gym.view_record");
  });

  it("cannot be used on an unknown gym or by a gym owner", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await expectCode(t.withIdentity({ subject: "clerk-platform" }).mutation(api.domain.mutate, operation("platform.gym.view_record", { gymId: "nope" })), "NOT_FOUND");
    await expectCode(t.withIdentity({ subject: "clerk-owner" }).mutation(api.domain.mutate, operation("platform.gym.view_record", { gymId: "operator-gym" })), "FORBIDDEN");
  });
});

describe("the operator audit page (SEC-07)", () => {
  it("lists every operator action newest first, searches, filters and resumes", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      for (let n = 0; n < 120; n++) {
        await ctx.db.insert("platformAuditEvents", { publicId: `a-${n}`, actorPublicId: "platform", actorName: n % 2 ? "Platform Admin" : "Second Admin", action: n % 10 === 0 ? "gym.archive" : "invoice.void", entityType: "platform_gym", entityPublicId: "operator-gym", entityLabel: n % 3 === 0 ? "Alpha Fitness" : "Beta Gym", summary: `Event ${n}`, correlationId: `cor-${n}`, occurredAt: 1_700_000_000_000 + n });
      }
    });
    const platform = t.withIdentity({ subject: "clerk-platform" });
    type Page = { events: Array<{ id: string; summary: string }>; nextBefore?: number };
    const list = (input: Record<string, unknown> = {}) => platform.query(api.domain.query, operation("platform.audit.list", input)) as Promise<Page>;

    const first = await list();
    expect(first.events).toHaveLength(50);
    expect(first.events[0]?.summary).toBe("Event 119");
    expect(first.nextBefore).toBeDefined();
    const second = await list({ before: first.nextBefore });
    const seen = new Set(first.events.map((event) => event.id));
    const fresh = second.events.filter((event) => !seen.has(event.id));
    expect(fresh[0]?.summary).toBe("Event 69");
    // Walking all pages reaches the oldest row exactly once.
    let cursor = second.nextBefore;
    const ids = new Set([...first.events, ...second.events].map((event) => event.id));
    while (cursor !== undefined) {
      const page = await list({ before: cursor });
      for (const event of page.events) ids.add(event.id);
      cursor = page.nextBefore === cursor ? undefined : page.nextBefore;
    }
    expect(ids.size).toBe(120);

    expect((await list({ search: "alpha" })).events.every((event) => Number(event.summary.replace("Event ", "")) % 3 === 0)).toBe(true);
    const archives = await list({ action: "gym.archive" });
    expect(archives.events).toHaveLength(12);
    expect((await list({ search: "no such thing" })).events).toEqual([]);
  });
});

describe("operator email allow-list (SEC-06)", () => {
  it("does nothing when the list is not set", () => {
    expect(operatorEmailAllowed("anyone@example.com", undefined)).toBe(true);
    expect(operatorEmailAllowed("anyone@example.com", "  ")).toBe(true);
  });

  it("allows only listed addresses, ignoring case and spaces", () => {
    expect(operatorEmailAllowed("Platform@Example.com", " platform@example.com , second@example.com ")).toBe(true);
    expect(operatorEmailAllowed("someone@example.com", "platform@example.com,second@example.com")).toBe(false);
    expect(operatorEmailAllowed(undefined, "platform@example.com")).toBe(false);
  });

  it("locks an operator who is not on the list out of every platform operation", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    vi.stubEnv("RIVET_OPERATOR_EMAILS", "second@example.com");
    await expectCode(t.withIdentity({ subject: "clerk-platform" }).query(api.domain.query, operation("platform.snapshot")), "FORBIDDEN");
    await expect(t.withIdentity({ subject: "clerk-platform-two" }).query(api.domain.query, operation("platform.snapshot"))).resolves.toBeDefined();
    vi.unstubAllEnvs();
    await expect(t.withIdentity({ subject: "clerk-platform" }).query(api.domain.query, operation("platform.snapshot"))).resolves.toBeDefined();
  });
});
