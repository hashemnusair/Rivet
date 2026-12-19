import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-lead-guard-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };

async function seed() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    const org = await ctx.db.insert("organizations", { publicId: "guard-org", name: "Guard Gym", slug: "guard-gym", status: "active", timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: org, publicId: "guard-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const user = await ctx.db.insert("users", { publicId: "guard-owner", authSubject: "clerk-guard-owner", email: "owner@guard.example", fullName: "Guard Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId: org, userId: user, role: "owner", branchIds: [branch], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    for (const [id, stage] of [["guard-lead", "new"], ["guard-won", "won"]] as const) {
      await ctx.db.insert("domainRecords", { organizationId: org, entityType: "lead", publicId: id, branchId: branch, createdAt: now, updatedAt: now, data: { id, organizationId: "guard-org", branchId: "guard-branch", fullName: id, phone: "+962790002000", stage, source: "walk_in", createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), ...(stage === "won" ? { convertedMemberId: "guard-member" } : {}) } });
    }
  });
  return t.withIdentity({ subject: "clerk-guard-owner" });
}

describe("MSG-05: a lead can only be won through a sale", () => {
  it("refuses to mark a lead won, or to reopen a won lead, by a plain update", async () => {
    const owner = await seed();
    await expectCode(owner.mutation(api.domain.mutate, operation("leads.update", { leadId: "guard-lead", stage: "won" })), "VALIDATION_ERROR");
    await expectCode(owner.mutation(api.domain.mutate, operation("leads.update", { leadId: "guard-lead", stage: "not-a-stage" })), "VALIDATION_ERROR");
    await expectCode(owner.mutation(api.domain.mutate, operation("leads.update", { leadId: "guard-won", stage: "contacted" })), "VALIDATION_ERROR");
    const lead = await owner.query(api.domain.query, operation("leads.get", { leadId: "guard-lead" })) as { stage: string };
    expect(lead.stage).toBe("new");
  });

  it("allows ordinary stages and ignores fields the screen is not allowed to set", async () => {
    const owner = await seed();
    const updated = await owner.mutation(api.domain.mutate, operation("leads.update", { leadId: "guard-lead", stage: "contacted", branchId: "elsewhere", convertedMemberId: "forged", id: "other" })) as Record<string, unknown>;
    expect(updated).toMatchObject({ id: "guard-lead", stage: "contacted", branchId: "guard-branch" });
    expect(updated).not.toHaveProperty("convertedMemberId");
  });

  it("refuses a contact log that would mark the lead won", async () => {
    const owner = await seed();
    await expectCode(owner.mutation(api.domain.mutate, operation("leads.contact", { leadId: "guard-lead", outcome: "answered_interested", stage: "won" })), "VALIDATION_ERROR");
    await expectCode(owner.mutation(api.domain.mutate, operation("leads.contact", { leadId: "guard-lead", outcome: "answered_interested", stage: "bogus" })), "VALIDATION_ERROR");
  });
});
