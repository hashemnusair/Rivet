import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
vi.setConfig({ testTimeout: 60_000 });
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-export-reads-${name}` });

type Job = { content?: string; rowCount: number };
const OTHER_MEMBERS = 900;

/**
 * A gym far larger than the export part being built. The read limit makes a
 * part that reads the whole directory, or every visit, fail.
 */
async function seed(documentsRead: number, onPage: number) {
  const t = convexTest({ schema, modules, transactionLimits: { documentsRead } });
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "org-big", name: "Big Gym", slug: "big-gym", status: "active", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
    const branchId = await ctx.db.insert("branches", { organizationId, publicId: "branch-big", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const ownerId = await ctx.db.insert("users", { publicId: "owner-big", authSubject: "clerk-owner-big", email: "owner@big.example", fullName: "Big Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: ownerId, role: "owner", branchIds: [branchId], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    await ctx.db.insert("maintenanceState", { key: "member_visit_summary_v1", status: "completed", processedCount: 0, updatedAt: now, completedAt: now });
    const record = (entityType: string, publicId: string, memberId: string, value: Record<string, unknown>) =>
      ctx.db.insert("domainRecords", { organizationId, entityType, publicId, branchId, memberPublicId: memberId, createdAt: now, updatedAt: now, data: { id: publicId, memberId, ...value } });
    for (let index = 0; index < onPage + OTHER_MEMBERS; index += 1) {
      const id = `member-${index}`;
      await record("member", id, id, { fullName: `Member ${index}`, memberNumber: `M-${index}`, homeBranchId: "branch-big", createdAt: new Date(now).toISOString() });
      await record("memberVisit", `visit-${index}`, id, { branchId: "branch-big", lastVisitAt: "2026-09-01T10:00:00.000Z" });
    }
    const packageId = await ctx.db.insert("ptPackages", { organizationId, publicId: "package-big", name: "Ten", sessionCount: 10, totalPriceMinor: 100_000, currency: "JOD", validityDays: 90, branchAccess: "all", branchIds: [], status: "active", createdAt: now, updatedAt: now });
    for (let index = 0; index < onPage; index += 1) {
      const id = `member-${index}`;
      await record("payment", `payment-${index}`, id, { branchId: "branch-big", receiptNumber: `R-${index}`, type: "payment", status: "completed", amount: { amount: 1_000, currency: "JOD" }, method: "cash", occurredAt: new Date(now).toISOString() });
      await record("charge", `charge-${index}`, id, { total: { amount: 2_000, currency: "JOD" }, outstandingAmount: { amount: 2_000, currency: "JOD" }, status: "unpaid" });
      await ctx.db.insert("ptPackageOrders", { organizationId, publicId: `order-${index}`, memberPublicId: id, membershipPublicId: `membership-${index}`, packageId, chargePublicId: `charge-${index}`, packageNameSnapshot: "Ten", sessionCountSnapshot: 10, totalPriceMinorSnapshot: 100_000, currencySnapshot: "JOD", status: "active", refundedSessions: 0, refundedMinor: 0, createdAt: now, updatedAt: now });
    }
  });
  return t.withIdentity({ subject: "clerk-owner-big" });
}

const request = async (owner: Awaited<ReturnType<typeof seed>>, kind: string) =>
  await owner.mutation(api.domain.mutate, operation("exports.request", { kind, filters: {}, idempotencyKey: `reads-${kind}` })) as Job;

describe("an export part reads only the members on it", () => {
  it.each(["payments", "membership_liabilities", "personal_training"])("%s", async (kind) => {
    const owner = await seed(500, 70);
    const job = await request(owner, kind);
    expect(job.rowCount).toBe(70);
    expect(job.content).toContain("Member 69,M-69");
  });

  it("members, without reading every visit in the gym", async () => {
    const owner = await seed(700, 0);
    const job = await request(owner, "members") as Job & { id: string };
    const part = await owner.query(api.domain.query, operation("exports.page", { jobId: job.id })) as { rowCount: number; content: string };
    expect(part.rowCount).toBe(150);
    expect(part.content).toContain("Member 149");
    // The last check-in still comes from the member's own visit summary.
    expect(part.content).toContain("2026");
  });
});
