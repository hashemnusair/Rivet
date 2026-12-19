import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");

const DAY = 86_400_000;
const BOUNDARY = Date.parse("2026-12-31T12:00:00.000Z");
const NOW = BOUNDARY - 3 * DAY;

/** A paying gym whose renewal invoice is due to be raised. `addOns` lets one gym carry a record the invoice code rejects. */
async function seedGym(t: TestConvex<typeof schema>, slug: string, addOns?: Record<string, number>): Promise<Id<"organizations">> {
  return await t.run(async (ctx) => {
    const created = NOW - 30 * DAY;
    const organization = await ctx.db.insert("organizations", {
      publicId: `org-${slug}`, name: `Gym ${slug}`, slug, status: "active", subscriptionPlan: "Pro", billingInterval: "monthly",
      subscriptionStartedAt: BOUNDARY - 31 * DAY, currentPeriodEndsAt: BOUNDARY, timezone: "UTC", currency: "JOD", createdAt: created, updatedAt: created,
      ...(addOns ? { subscriptionAddOns: addOns as never } : {}),
    });
    const branch = await ctx.db.insert("branches", { organizationId: organization, publicId: `branch-${slug}`, name: "Main", code: "MAIN", active: true, status: "active", createdAt: created, updatedAt: created });
    const owner = await ctx.db.insert("users", { publicId: `owner-${slug}`, authSubject: `clerk-owner-${slug}`, email: `owner@${slug}.example`, fullName: "Owner", platformAdmin: false, status: "active", createdAt: created, updatedAt: created });
    await ctx.db.insert("organizationMemberships", { organizationId: organization, userId: owner, role: "owner", branchIds: [branch], branchScope: "all", active: true, createdAt: created, updatedAt: created });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "marketplaceGym", publicId: slug, createdAt: created, updatedAt: created, data: { id: slug, name: `Gym ${slug}`, targetOrganizationId: `org-${slug}`, subscriptionStatus: "active", rivetPlan: "Pro", billingInterval: "monthly", isPublic: true, branches: [] } });
    await ctx.db.insert("domainRecords", { organizationId: organization, entityType: "platformPlan", publicId: `Pro-${slug}`, createdAt: created, updatedAt: created, data: { id: "Pro", name: "Pro", priceMinor: 249_000, branches: 8, staff: 80, members: 10_000, tone: "night" } });
    return organization;
  });
}

const invoices = (t: TestConvex<typeof schema>, organizationId: Id<"organizations">) => t.run(async (ctx) =>
  (await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "platformInvoice")).collect()));

const settingKeys = (t: TestConvex<typeof schema>) => t.run(async (ctx) => (await ctx.db.query("platformSettings").collect()).map((row) => row.key).sort());

describe("hourly billing check: one transaction per gym", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "1");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("does nothing, and writes no heartbeat, while the billing switch is off", async () => {
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "0");
    const t = convexTest(schema, modules);
    const gym = await seedGym(t, "off");
    expect(await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW })).toEqual({ enabled: false, scheduled: 0, done: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await invoices(t, gym)).toHaveLength(0);
    expect(await settingKeys(t)).toEqual([]);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", reconcile: { state: "disabled" } });
  });

  it("respects a pause while a gym is waiting in the scheduler", async () => {
    const t = convexTest(schema, modules);
    const gym = await seedGym(t, "paused");
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    vi.stubEnv("RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED", "0");
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await invoices(t, gym)).toHaveLength(0);
  });

  it("invoices every healthy gym even when another gym's record makes its check throw, and records the failure", async () => {
    const t = convexTest(schema, modules);
    const healthy = await seedGym(t, "healthy");
    // Pro cannot carry paid add-ons, so building this gym's invoice throws.
    const broken = await seedGym(t, "broken", { branch: 1, members: 0, staff: 0, operations: 0, finance: 0, reporting: 0 });
    const alsoHealthy = await seedGym(t, "alsohealthy");

    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await invoices(t, healthy)).toHaveLength(1);
    expect(await invoices(t, alsoHealthy)).toHaveLength(1);
    expect(await invoices(t, broken)).toHaveLength(0);

    const keys = await settingKeys(t);
    expect(keys).toContain("heartbeat:reconcile");
    expect(keys).toContain(`reconcile-failure:${broken}`);
    expect(keys.filter((key) => key.startsWith("reconcile-failure:"))).toHaveLength(1);
    const audit = await t.run(async (ctx) => (await ctx.db.query("platformAuditEvents").collect()).filter((event) => event.action === "subscription.reconcile.failed"));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entityType: "platform_gym", entityPublicId: "org-broken", after: { errorName: "Error" } });
    // The row names the error, never its text.
    const failure = await t.run(async (ctx) => (await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", `reconcile-failure:${broken}`)).unique())?.data);
    expect(JSON.stringify(failure)).not.toMatch(/add-on/i);
    expect(failure).toMatchObject({ attempts: 1, errorName: "Error" });

    // The monitor sees it.
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "degraded", reconcile: { state: "failing", failingGyms: 1, lastRunMinutesAgo: 0 } });

    // A second hour fails the same way: one row, attempts counted, no second audit event.
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW + 60 * 60_000 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const again = await t.run(async (ctx) => (await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", `reconcile-failure:${broken}`)).unique())?.data);
    expect(again).toMatchObject({ attempts: 2, firstFailedAt: NOW });
    expect(await t.run(async (ctx) => (await ctx.db.query("platformAuditEvents").collect()).filter((event) => event.action === "subscription.reconcile.failed"))).toHaveLength(1);
    expect(await invoices(t, healthy)).toHaveLength(1);

    // Fixing the record lets the next run bill the gym and clears the alert.
    await t.run(async (ctx) => { await ctx.db.patch(broken, { subscriptionAddOns: undefined }); });
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW + 2 * 60 * 60_000 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await invoices(t, broken)).toHaveLength(1);
    expect(await settingKeys(t)).not.toContain(`reconcile-failure:${broken}`);
    vi.setSystemTime(NOW + 2 * 60 * 60_000);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", reconcile: { state: "ok", failingGyms: 0 } });
  });

  it("walks gyms a page at a time, skips gyms that need no check, and never pages the same gym twice", async () => {
    const t = convexTest(schema, modules);
    const gyms: Id<"organizations">[] = [];
    for (let index = 0; index < 52; index += 1) gyms.push(await seedGym(t, `bulk${index}`));
    await t.run(async (ctx) => { await ctx.db.patch(gyms[0]!, { status: "cancelled" }); });

    const first = await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    expect(first).toEqual({ enabled: true, scheduled: 49, done: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const counts = await Promise.all(gyms.map(async (gym) => (await invoices(t, gym)).length));
    expect(counts[0]).toBe(0);
    expect(counts.slice(1).every((count) => count === 1)).toBe(true);
  });

  it("reports a billing check that has stopped, from the heartbeat alone", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "degraded", reconcile: { state: "never_run" } });
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", reconcile: { state: "ok" } });
    vi.setSystemTime(NOW + 2 * 60 * 60_000);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", reconcile: { state: "ok", lastRunMinutesAgo: 120 } });
    vi.setSystemTime(NOW + 3 * 60 * 60_000 + 60_000);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "degraded", reconcile: { state: "stale" } });
  });

  it("clears a gym's failure once that gym is suspended, so the monitor can recover", async () => {
    const t = convexTest(schema, modules);
    await seedGym(t, "fine");
    const broken = await seedGym(t, "broken2", { branch: 1, members: 0, staff: 0, operations: 0, finance: 0, reporting: 0 });
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ reconcile: { state: "failing", failingGyms: 1 } });

    await t.run(async (ctx) => { await ctx.db.patch(broken, { status: "suspended" }); });
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW + 60 * 60_000 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await settingKeys(t)).not.toContain(`reconcile-failure:${broken}`);
    vi.setSystemTime(NOW + 60 * 60_000);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", reconcile: { state: "ok", failingGyms: 0 } });
  });

  it("clears a failure row for a gym that was deleted", async () => {
    const t = convexTest(schema, modules);
    const broken = await seedGym(t, "gone", { branch: 1, members: 0, staff: 0, operations: 0, finance: 0, reporting: 0 });
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await settingKeys(t)).toContain(`reconcile-failure:${broken}`);
    await t.run(async (ctx) => { await ctx.db.delete(broken); });
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW + 60 * 60_000 });
    expect(await settingKeys(t)).not.toContain(`reconcile-failure:${broken}`);
  });

  it("judges billing by the last finished run, and reports a run that started but never finished", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    // A second run starts an hour later (first page only: more gyms than one page) and never finishes.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", "heartbeat:reconcile")).unique();
      await ctx.db.patch(row!._id, { data: { lastRunAt: NOW + 60 * 60_000, lastCompletedAt: NOW } });
    });
    vi.setSystemTime(NOW + 90 * 60_000);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", reconcile: { state: "ok", lastRunMinutesAgo: 90 } });
    vi.setSystemTime(NOW + 60 * 60_000 + 2 * 60 * 60_000 + 60_000);
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "degraded", reconcile: { state: "stale" } });
  });

  it("uses the caller's time, and ignores a time more than five minutes from the server clock", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    expect(await t.query(api.health.jobs, { now: NOW + 4 * 60_000 })).toMatchObject({ checkedAt: NOW + 4 * 60_000, reconcile: { lastRunMinutesAgo: 4 } });
    expect(await t.query(api.health.jobs, { now: NOW + 600 * 60_000 })).toMatchObject({ checkedAt: NOW, reconcile: { state: "ok", lastRunMinutesAgo: 0 } });
    expect(await t.query(api.health.jobs, { now: NOW - 600 * 60_000 })).toMatchObject({ checkedAt: NOW });
  });

  it("reports mail that is due but not leaving, only while delivery is on", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    const queue = (dueAt: number) => t.run(async (ctx) => {
      await ctx.db.insert("operationalEmailDeliveries", {
        publicId: `mail-${dueAt}`, kind: "receipt", messageClass: "service", templateVersion: "v1", language: "en", recipientReference: "member-1",
        recipientEmail: "member@example.com", dedupeKey: `mail-${dueAt}`, attempts: [], status: "queued", nextAttemptAt: dueAt, createdAt: dueAt, updatedAt: dueAt,
      });
    });
    await queue(NOW - 45 * 60_000);

    // Mail is not being delivered at all (mode off): an old row is not an outage.
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", email: { state: "disabled" } });

    vi.stubEnv("RIVET_EMAIL_MODE", "live");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "RIVET <noreply@example.com>");
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "degraded", email: { state: "backlog", oldestDueMinutes: 45 } });
  });

  it("reports an expired lease behind an older live one without exposing any email or gym data", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    vi.stubEnv("RIVET_EMAIL_MODE", "live");
    vi.stubEnv("RESEND_API_KEY", "fixture");
    vi.stubEnv("RESEND_FROM_EMAIL", "RIVET <noreply@example.com>");
    await t.run(async (ctx) => {
      for (const [index, age] of [60, 40].entries()) {
        const dueAt = NOW - age * 60_000;
        await ctx.db.insert("operationalEmailDeliveries", {
          publicId: `private-mail-${index}`, kind: "receipt", messageClass: "service", templateVersion: "v1", language: "en",
          recipientReference: "member-1", recipientEmail: "private@example.com", dedupeKey: `mail-${index}`, attempts: [],
          status: "leased", nextAttemptAt: dueAt, leaseExpiresAt: index === 0 ? NOW + 10_000 : NOW - 10_000, createdAt: dueAt, updatedAt: dueAt,
        });
      }
    });
    expect(await t.query(api.health.jobs, { now: Date.now() })).toEqual({
      status: "degraded", checkedAt: NOW, reconcile: { state: "ok", lastRunMinutesAgo: 0, failingGyms: 0 },
      email: { state: "backlog", oldestDueMinutes: 40 },
    });
  });

  it("is happy with mail that is due only a few minutes, or not due yet", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.subscriptionReconciliation.reconcileTick, { now: NOW });
    vi.stubEnv("RIVET_EMAIL_MODE", "live");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "RIVET <noreply@example.com>");
    await t.run(async (ctx) => {
      for (const [index, dueAt] of [NOW - 2 * 60_000, NOW + 10 * 60 * 60_000].entries()) {
        await ctx.db.insert("operationalEmailDeliveries", {
          publicId: `mail-${index}`, kind: "receipt", messageClass: "service", templateVersion: "v1", language: "en", recipientReference: "member-1",
          dedupeKey: `mail-${index}`, attempts: [], status: index === 0 ? "queued" : "retrying", nextAttemptAt: dueAt, createdAt: NOW - 60 * 60_000, updatedAt: NOW,
        });
      }
    });
    expect(await t.query(api.health.jobs, { now: Date.now() })).toMatchObject({ status: "ok", email: { state: "ok", oldestDueMinutes: 2 } });
  });
});
