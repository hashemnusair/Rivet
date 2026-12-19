import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
// Cold module loading of the whole backend is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });
const operation = (name: string, input: Record<string, unknown>, organizationId?: string) => ({
  operation: name, input, ...(organizationId ? { organizationId } : {}), correlationId: `cor-users-scan-${name}`,
});

/**
 * SEC-03 / FIN-12: a gym's own screens must not read the platform-wide users
 * table. The count of other gyms' accounts must not change what a gym sees or
 * what it can edit, and an older account that never got a `publicId` must
 * still be found by its document id.
 */
async function seed(t: TestConvex<typeof schema>) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const org = async (slug: string) => {
      const organizationId = await ctx.db.insert("organizations", { publicId: `scan-org-${slug}`, name: `Scan ${slug}`, slug: `scan-${slug}`, status: "active", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
      const branchId = await ctx.db.insert("branches", { organizationId, publicId: `scan-branch-${slug}`, name: "Main", code: slug.toUpperCase(), active: true, status: "active", createdAt: now, updatedAt: now });
      return { organizationId, branchId };
    };
    const a = await org("a");
    const b = await org("b");
    const user = async (publicId: string | undefined, name: string) => ctx.db.insert("users", { ...(publicId ? { publicId } : {}), authSubject: `clerk-${publicId ?? name}`, email: `${(publicId ?? name).toLowerCase().replace(/\W+/g, "-")}@scan.example`, fullName: name, platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    const member = (o: typeof a, userId: Awaited<ReturnType<typeof user>>, role: "owner" | "manager" | "sales") => ctx.db.insert("organizationMemberships", { organizationId: o.organizationId, userId, role, branchIds: [o.branchId], branchScope: "all", active: true, invitationStatus: "accepted", createdAt: now, updatedAt: now });
    const ownerA = await user("scan-owner-a", "Owner A");
    await member(a, ownerA, "owner");
    // An older staff account: no publicId, so the browser sees its document id.
    const legacy = await user(undefined, "Legacy Sales");
    await member(a, legacy, "sales");
    const staffB = await user("scan-staff-b", "Staff B");
    await member(b, staffB, "manager");
    // Accounts of other gyms and portal-only accounts that A has no link to.
    for (let n = 0; n < 25; n++) await user(`scan-stranger-${n}`, `Stranger ${n}`);
    return { legacyId: String(legacy), branchPublicId: "scan-branch-a" };
  });
}

describe("gym screens do not read the whole users table", () => {
  it("lists only this gym's staff, however many other accounts exist", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-scan-owner-a" });
    const listed = await owner.query(api.domain.query, operation("users.list", {}, "scan-org-a")) as { items?: Array<{ name: string }> } | Array<{ name: string }>;
    const rows = Array.isArray(listed) ? listed : listed.items ?? [];
    expect(rows.map((row) => row.name).sort()).toEqual(["Legacy Sales", "Owner A"]);
  });

  it("assigns a lead to an account without a publicId and shows its name", async () => {
    const t = convexTest(schema, modules);
    const { legacyId, branchPublicId } = await seed(t);
    const owner = t.withIdentity({ subject: "clerk-scan-owner-a" });
    const lead = await owner.mutation(api.domain.mutate, operation("leads.create", { branchId: branchPublicId, fullName: "Scan Lead", phone: "+962790000123", ownerId: legacyId }, "scan-org-a")) as { id: string; ownerName?: string };
    expect(lead.ownerName).toBe("Legacy Sales");
    const listed = await owner.query(api.domain.query, operation("leads.list", {}, "scan-org-a")) as { items?: Array<{ id: string; ownerName?: string }> } | Array<{ id: string; ownerName?: string }>;
    const rows = Array.isArray(listed) ? listed : listed.items ?? [];
    expect(rows.find((row) => row.id === lead.id)?.ownerName).toBe("Legacy Sales");
  });

  it("refuses to assign a lead to another gym's staff, and to edit another gym's account", async () => {
    const t = convexTest(schema, modules);
    const { branchPublicId } = await seed(t);
    const owner = t.withIdentity({ subject: "clerk-scan-owner-a" });
    await expect(owner.mutation(api.domain.mutate, operation("leads.create", { branchId: branchPublicId, fullName: "Scan Lead", phone: "+962790000124", ownerId: "scan-staff-b" }, "scan-org-a"))).rejects.toMatchObject({ data: expect.objectContaining({ code: "NOT_FOUND" }) });
    await expect(owner.mutation(api.domain.mutate, operation("users.update", { userId: "scan-staff-b", status: "deactivated" }, "scan-org-a"))).rejects.toMatchObject({ data: expect.objectContaining({ code: "NOT_FOUND" }) });
    await expect(owner.mutation(api.domain.mutate, operation("users.update", { userId: "scan-stranger-3", status: "deactivated" }, "scan-org-a"))).rejects.toMatchObject({ data: expect.objectContaining({ code: "NOT_FOUND" }) });
  });

  it("changes the access of an account that has no publicId", async () => {
    const t = convexTest(schema, modules);
    const { legacyId } = await seed(t);
    const owner = t.withIdentity({ subject: "clerk-scan-owner-a" });
    const updated = await owner.mutation(api.domain.mutate, operation("users.update", { userId: legacyId, status: "deactivated" }, "scan-org-a")) as { status: string };
    expect(updated.status).toBe("deactivated");
  });
});

describe("source guard", () => {
  it("keeps full users-table reads out of the backend", () => {
    // tenantPurge and seed are operator tools run from the command line.
    const allowed = new Set(["tenantPurge.ts", "seed.ts"]);
    const offenders = readdirSync(__dirname)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !allowed.has(file))
      .filter((file) => /query\(\s*"users"\s*\)\s*(?:\.\s*order\([^)]*\)\s*)?\.collect\(\)/.test(readFileSync(join(__dirname, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
