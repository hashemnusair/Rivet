import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";
import { DEFAULT_ROLE_DEFINITIONS } from "./permissions";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");

/** OPS-01: the default Reception role registers walk-ins and edits contact details, and nothing more. */
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-desk-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };

async function gym(storedReception?: { permissions: string[]; catalogVersion: number }) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    const organization = await ctx.db.insert("organizations", { publicId: "desk-org", name: "Desk Gym", slug: "desk-gym", status: "active", subscriptionPlan: "Pro", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: organization, publicId: "desk-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const user = await ctx.db.insert("users", { publicId: "desk-user", authSubject: "clerk-desk", email: "desk@example.com", fullName: "Desk User", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId: organization, userId: user, role: "receptionist", branchIds: [branch], branchScope: "selected", active: true, createdAt: now, updatedAt: now });
    if (storedReception) {
      await ctx.db.insert("roleDefinitions", { organizationId: organization, role: "receptionist", label: "Reception", description: "Front desk", ...storedReception, discountLimitMinor: 0, isSystem: true, createdAt: now, updatedAt: now });
    }
  });
  return t.withIdentity({ subject: "clerk-desk" });
}

const walkIn = { fullName: "Walk In", phone: "+962790001122", gender: "female", homeBranchId: "desk-branch", preferredLanguage: "en" };

describe("default Reception role and new members", () => {
  it("registers a walk-in, edits their phone and may add their photo", async () => {
    const desk = await gym();
    const { member } = await desk.mutation(api.domain.mutate, operation("members.create", walkIn)) as { member: { id: string } };
    await expect(desk.mutation(api.domain.mutate, operation("members.update", { memberId: member.id, phone: "+962790003344" }))).resolves.toMatchObject({ phone: "+962790003344" });
    await expect(desk.mutation(api.media.generateUploadUrl, { organizationId: "desk-org", ownerType: "member_photo", ownerPublicId: member.id, correlationId: "cor-desk-photo" })).resolves.toEqual(expect.any(String));
  });

  it("does not gain import, archive, delete, merge, date or discount powers", async () => {
    const desk = await gym();
    const { member } = await desk.mutation(api.domain.mutate, operation("members.create", walkIn)) as { member: { id: string } };
    await expectCode(desk.mutation(api.domain.mutate, operation("members.archive", { memberId: member.id, reason: "No longer here" })), "FORBIDDEN");
    await expectCode(desk.mutation(api.domain.mutate, operation("members.delete", { memberId: member.id, reason: "No longer here", confirmation: "Walk In" })), "FORBIDDEN");
    await expectCode(desk.mutation(api.domain.mutate, operation("duplicates.merge", { caseId: "any", reason: "Same person" })), "FORBIDDEN");
    await expectCode(desk.mutation(api.domain.mutate, operation("members.import.preview", { branchId: "desk-branch", csv: "name,phone,gender\nAnn,+962790005566,female" })), "FORBIDDEN");
    await expectCode(desk.mutation(api.domain.mutate, operation("members.import.commit", { importId: "any", idempotencyKey: "desk-import" })), "FORBIDDEN");
    for (const permission of ["members.archive", "memberships.override_dates", "memberships.freeze", "payments.discount", "payments.refund", "payments.void"] as const) {
      expect(DEFAULT_ROLE_DEFINITIONS.receptionist.permissions).not.toContain(permission);
    }
  });

  it("gives a Reception role saved before this change the new default", async () => {
    const desk = await gym({ permissions: ["members.read", "memberships.sell"], catalogVersion: 2 });
    await expect(desk.mutation(api.domain.mutate, operation("members.create", walkIn))).resolves.toMatchObject({ member: { fullName: "Walk In" } });
  });

  it("keeps a removal the owner saved after this change", async () => {
    const desk = await gym({ permissions: ["members.read", "memberships.sell"], catalogVersion: 3 });
    await expectCode(desk.mutation(api.domain.mutate, operation("members.create", walkIn)), "FORBIDDEN");
  });
});
