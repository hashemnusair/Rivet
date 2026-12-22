import { describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-owed-${name}` });
const JOD = (amount: number) => ({ amount, currency: "JOD" });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman" }).format(Date.now());
const daysFromToday = (days: number) => new Date(Date.parse(`${today()}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

async function seed(t: TestConvex<typeof schema>) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "org-owed", name: "Owed Gym", slug: "owed-gym", status: "active", timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
    const branchA = await ctx.db.insert("branches", { organizationId, publicId: "owed-a", name: "A", code: "A", active: true, status: "active", createdAt: now, updatedAt: now });
    const branchB = await ctx.db.insert("branches", { organizationId, publicId: "owed-b", name: "B", code: "B", active: true, status: "active", createdAt: now, updatedAt: now });
    const userId = await ctx.db.insert("users", { publicId: "owed-owner", authSubject: "clerk-owed-owner", email: "owed@example.com", fullName: "Owed Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId, role: "owner", branchIds: [branchA, branchB], active: true, branchScope: "all", createdAt: now, updatedAt: now });
    const insert = async (entityType: string, publicId: string, value: Record<string, unknown>, branchId = branchA, memberPublicId?: string) => {
      await ctx.db.insert("domainRecords", { organizationId, entityType, publicId, branchId, memberPublicId, createdAt: now, updatedAt: now, data: { id: publicId, ...value } });
    };
    await insert("member", "owed-member-a", { fullName: "Aisha", memberNumber: "A-1", status: "active", homeBranchId: "owed-a", createdAt: new Date(now).toISOString() }, branchA, "owed-member-a");
    await insert("member", "owed-member-b", { fullName: "Basel", memberNumber: "B-1", status: "active", homeBranchId: "owed-b", createdAt: new Date(now).toISOString() }, branchB, "owed-member-b");
    const charge = (id: string, memberId: string, amount: number, dueDate: string, extra: Record<string, unknown> = {}) =>
      insert("charge", id, { memberId, description: id, total: JOD(amount), paidAmount: JOD(0), outstandingAmount: JOD(amount), discount: JOD(0), status: "unpaid", issueDate: daysFromToday(-3), dueDate, createdAt: new Date(now).toISOString(), ...extra }, branchA, memberId);
    await charge("due", "owed-member-a", 10_000, daysFromToday(-1));
    await charge("later", "owed-member-a", 5_000, daysFromToday(20));
    await charge("voided", "owed-member-a", 7_000, daysFromToday(-1), { status: "void" });
    // Sold at branch A to someone whose home branch is B.
    await charge("elsewhere", "owed-member-b", 3_000, daysFromToday(-1));
    await charge("discounted", "owed-member-a", 0, daysFromToday(-1), { total: JOD(18_000), paidAmount: JOD(18_000), discount: JOD(2_000), status: "paid" });
    // Entered now, but its business date was corrected to 200 days ago.
    const old = new Date(now - 200 * 86_400_000).toISOString();
    await insert("payment", "old-payment", { memberId: "owed-member-a", branchId: "owed-a", type: "payment", status: "completed", amount: JOD(9_000), method: "cash", occurredAt: old }, branchA, "owed-member-a");
    // Two part payments on the discounted sale, today.
    for (const id of ["part-1", "part-2"]) await insert("payment", id, { memberId: "owed-member-a", branchId: "owed-a", chargeId: "discounted", type: "payment", status: "completed", amount: JOD(9_000), method: "cash", occurredAt: new Date(now).toISOString() }, branchA, "owed-member-a");
  });
}

async function owed(t: TestConvex<typeof schema>, branchId?: string) {
  const owner = t.withIdentity({ subject: "clerk-owed-owner" });
  const branch = branchId ? { branchId } : {};
  const dashboard = await owner.query(api.domain.query, operation("dashboard", { ...branch })) as { kpis: { outstandingTotal: { amount: number } } };
  const collections = await owner.query(api.domain.query, operation("analytics.collections", { from: daysFromToday(-30), to: today(), ...branch })) as { outstandingNowMinor: number; notDueYetMinor: number };
  const job = await owner.mutation(api.domain.mutate, operation("exports.request", { kind: "membership_liabilities", filters: branch, idempotencyKey: `owed-${branchId ?? "all"}-export` })) as { content: string };
  const lines = job.content.split("\r\n");
  const header = lines.findIndex((line) => line.startsWith("Member,Member number"));
  const columns = lines[header]!.split(",");
  const download = lines.slice(header + 1).filter(Boolean).map((line) => line.split(","))
    .filter((cells) => cells[columns.indexOf("Collectible now")] === "Yes")
    .reduce((sum, cells) => sum + Math.round(Number(cells[columns.indexOf("Outstanding")]) * 1_000), 0);
  return { dashboard: dashboard.kpis.outstandingTotal.amount, collections: collections.outstandingNowMinor, notDueYet: collections.notDueYetMinor, download };
}

describe("one meaning of owed", () => {
  it("agrees on the Dashboard, the Collections report and the Unpaid download, for the gym and for each branch", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    expect(await owed(t)).toEqual({ dashboard: 13_000, collections: 13_000, notDueYet: 5_000, download: 13_000 });
    expect(await owed(t, "owed-a")).toEqual({ dashboard: 10_000, collections: 10_000, notDueYet: 5_000, download: 10_000 });
    expect(await owed(t, "owed-b")).toEqual({ dashboard: 3_000, collections: 3_000, notDueYet: 0, download: 3_000 });
  });

  it("counts a corrected payment on its business date in the Collections report", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owed-owner" });
    const report = await owner.query(api.domain.query, operation("analytics.collections", { from: daysFromToday(-205), to: daysFromToday(-195) })) as { collectedMinor: number };
    expect(report.collectedMinor).toBe(9_000);
  });

  it("shows the day's discounts in the daily totals, once per sale", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-owed-owner" });
    const day = await owner.query(api.domain.query, operation("reconciliation.daily", { branchId: "owed-a", date: today() })) as { discountsTotal: { amount: number } };
    expect(day.discountsTotal.amount).toBe(2_000);
  });
});
