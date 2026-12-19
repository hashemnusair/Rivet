import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
vi.setConfig({ testTimeout: 60_000 });
const operation = (name: string, input: Record<string, unknown> = {}, organizationId = "scale-org") => ({ operation: name, input, organizationId, correlationId: `cor-audit-scale-${name}` });
const DAY = 86_400_000;
const BASE = Date.UTC(2026, 5, 1, 12);

/** SEC-08: the Activity screen and approvals read through indexes, not the whole audit history. */
async function seed(flood = 0) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "scale-org", name: "Scale Gym", slug: "scale-gym", status: "active", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId, publicId: "scale-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const owner = await ctx.db.insert("users", { publicId: "scale-owner", authSubject: "clerk-scale-owner", email: "owner@scale.example", fullName: "Scale Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    for (let n = 0; n < 60; n++) {
      await ctx.db.insert("auditEvents", {
        organizationId, publicId: `scale-event-${n}`, actorUserId: owner, actorPublicId: "scale-owner", actorName: "Scale Owner", actorRole: "owner",
        category: n % 2 ? "payments" : "members", action: "payment.collect", entityType: "payment", entityPublicId: `entity-${n % 5}`, entityLabel: `Record ${n}`, summary: `Event ${n}`,
        ...(n % 20 === 0 ? { approvalStatus: "pending" as const } : n % 20 === 1 ? { approvalStatus: "approved" as const } : {}),
        correlationId: `cor-${n}`, occurredAt: BASE + n * DAY,
      });
    }
    for (let n = 0; n < flood; n++) {
      await ctx.db.insert("auditEvents", {
        organizationId, publicId: `flood-event-${n}`, actorUserId: owner, actorPublicId: "scale-owner", actorName: "Scale Owner", actorRole: "owner",
        category: "payments", action: "payment.collect", entityType: "payment", entityPublicId: "flood-entity", entityLabel: `Flood ${n}`, summary: `Flood ${n}`,
        correlationId: `cor-flood-${n}`, occurredAt: BASE + 400 * DAY + n * 1000,
      });
    }
    // A second gym's rows must never appear.
    const other = await ctx.db.insert("organizations", { publicId: "other-org", name: "Other", slug: "other", status: "active", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
    await ctx.db.insert("auditEvents", { organizationId: other, publicId: "other-event", actorUserId: owner, actorPublicId: "x", actorName: "X", actorRole: "owner", category: "payments", action: "payment.collect", entityType: "payment", entityPublicId: "entity-0", entityLabel: "Other", summary: "Other gym", approvalStatus: "pending", correlationId: "c", occurredAt: BASE });
  });
  return t.withIdentity({ subject: "clerk-scale-owner" });
}

type Page = { items: Array<{ id: string; summary: string }>; totalItems: number; scanLimited?: boolean };

describe("Activity and approvals read through indexes (SEC-08)", () => {
  it("pages the whole history newest first and builds only the page", async () => {
    const owner = await seed();
    const first = await owner.query(api.domain.query, operation("audit.list", { pageSize: 10 })) as Page;
    expect(first.totalItems).toBe(60);
    expect(first.items).toHaveLength(10);
    expect(first.items[0]?.summary).toBe("Event 59");
    expect(first.scanLimited).toBeUndefined();
  });

  it("narrows by category, record and date range", async () => {
    const owner = await seed();
    expect((await owner.query(api.domain.query, operation("audit.list", { category: "payments" })) as Page).totalItems).toBe(30);
    expect((await owner.query(api.domain.query, operation("audit.list", { entityId: "entity-2" })) as Page).totalItems).toBe(12);
    // 2026-06-01 is event 0; 2026-06-03 to 2026-06-05 is events 2, 3 and 4.
    const range = await owner.query(api.domain.query, operation("audit.list", { from: "2026-06-03", to: "2026-06-05" })) as Page;
    expect(range.items.map((item) => item.summary).sort()).toEqual(["Event 2", "Event 3", "Event 4"]);
    expect((await owner.query(api.domain.query, operation("audit.list", { category: "payments", from: "2026-06-01", to: "2026-06-10" })) as Page).totalItems).toBe(5);
  });

  it("finds an older month by category even when more than 5,000 newer rows share the category (SEC-R3)", async () => {
    const owner = await seed(5_001);
    // June 2026 holds events 0 to 29; the odd ones are payments (15 rows). 5,001 newer payment rows sit in later years.
    const result = await owner.query(api.domain.query, operation("audit.list", { category: "payments", from: "2026-06-01", to: "2026-06-30", pageSize: 50 })) as Page;
    expect(result.totalItems).toBe(15);
    expect(result.items.map((item) => item.summary)).toContain("Event 1");
    const entity = await owner.query(api.domain.query, operation("audit.list", { entityId: "entity-1", from: "2026-06-01", to: "2026-06-30" })) as Page;
    expect(entity.totalItems).toBe(6);
  });

  it("filters by approval status and never shows another gym's rows", async () => {
    const owner = await seed();
    const pending = await owner.query(api.domain.query, operation("audit.list", { approvalStatus: "pending" })) as Page;
    expect(pending.items.map((item) => item.id).sort()).toEqual(["scale-event-0", "scale-event-20", "scale-event-40"]);
    const approvals = await owner.query(api.domain.query, operation("approvals.list")) as Array<{ id: string }>;
    expect(approvals.map((item) => item.id)).toEqual(["scale-event-40", "scale-event-20", "scale-event-0"]);
  });

  it("finds one event to review by its public id", async () => {
    const owner = await seed();
    const review = (id: string) => owner.mutation(api.domain.mutate, operation("approvals.review", { auditEventId: id, decision: "approved", note: "ok" }));
    await expect(review("no-such-event")).rejects.toMatchObject({ data: expect.objectContaining({ code: "NOT_FOUND" }) });
    // Another gym's pending row is not reachable from this gym.
    await expect(review("other-event")).rejects.toMatchObject({ data: expect.objectContaining({ code: "NOT_FOUND" }) });
    // An event that is not pending is found, then refused for the right reason.
    await expect(review("scale-event-5")).rejects.toMatchObject({ data: expect.objectContaining({ code: "VALIDATION_ERROR" }) });
  });
});
