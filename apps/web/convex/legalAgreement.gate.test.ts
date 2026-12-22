import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";
import { canonicalAgreementText, sha256Hex } from "./legalAgreementText";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-gate-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };
const PNG = `data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ".repeat(8)}`;

async function seeded() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    const organization = await ctx.db.insert("organizations", { publicId: "gate-org", name: "Gate Gym", slug: "gate-gym", status: "trial", subscriptionPlan: "Growth", subscriptionStartedAt: Date.UTC(2026, 9, 1, 9), timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
    const branch = await ctx.db.insert("branches", { organizationId: organization, publicId: "gate-branch", name: "Main", code: "MAIN", address: "Mecca Street, Amman", active: true, status: "active", createdAt: now, updatedAt: now });
    const user = async (publicId: string, role: "owner" | "manager" | "receptionist", platformAdmin = false) => {
      const id = await ctx.db.insert("users", { publicId, authSubject: `clerk-${publicId}`, email: `${publicId}@example.com`, fullName: publicId, platformAdmin, status: "active", createdAt: now, updatedAt: now });
      if (!platformAdmin) await ctx.db.insert("organizationMemberships", { organizationId: organization, userId: id, role, branchIds: [branch], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    };
    await user("gate-owner", "owner");
    await user("gate-manager", "manager");
    await user("gate-reception", "receptionist");
    await user("gate-admin", "owner", true);
  });
  return { t, owner: t.withIdentity({ subject: "clerk-gate-owner" }), manager: t.withIdentity({ subject: "clerk-gate-manager" }), admin: t.withIdentity({ subject: "clerk-gate-admin" }) };
}

async function signingInput() {
  return {
    customer: { legalName: "Gate Gym Co.", address: "Mecca Street, Umm Uthaina, Amman" },
    signatory: { name: "Gate Owner", idType: "national", idNumber: "9871234567", email: "gate-owner@example.com" },
    subscription: { plan: "Growth", startDate: "2026-10-01" },
    consents: { agreement: true, authority: true, electronic: true, accurate: true },
    signature: { method: "drawn", imageDataUrl: PNG },
    client: { userAgent: "Mozilla/5.0 (test)", language: "en-JO", viewport: "1440x900" },
    clientDocumentSha256: await sha256Hex(canonicalAgreementText()),
    idempotencyKey: "gate-sign-1",
  };
}

describe("the signed-agreement gate on the server", () => {
  beforeEach(() => { vi.stubEnv("RIVET_ENFORCE_AGREEMENT_IN_TESTS", "1"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("refuses an unsigned gym a member list and a payment, for the owner and for staff", async () => {
    const { owner, manager } = await seeded();
    for (const actor of [owner, manager]) {
      await expectCode(actor.query(api.domain.query, operation("members.list", { pageSize: 10 })), "AGREEMENT_REQUIRED");
      await expectCode(actor.mutation(api.domain.mutate, operation("payments.create", { memberId: "nobody", amountMinor: 1000, method: "cash", idempotencyKey: "gate-pay" })), "AGREEMENT_REQUIRED");
    }
  });

  it("still lets an unsigned gym read and sign the agreement, load its session, open billing and contact support", async () => {
    const { owner, manager } = await seeded();
    expect(await owner.query(api.domain.query, operation("legal.agreement.current"))).toMatchObject({ status: "required", canSign: true });
    expect(await manager.query(api.domain.query, operation("legal.agreement.current"))).toMatchObject({ status: "required", canSign: false });
    expect((await owner.query(api.domain.query, operation("session")) as { legal: unknown }).legal).toEqual({ agreementStatus: "required" });
    expect((await manager.query(api.domain.query, operation("session")) as { legal: unknown }).legal).toEqual({ agreementStatus: "required" });
    expect(await owner.query(api.domain.query, operation("billing.checkout"))).toBeDefined();
    expect(await owner.query(api.domain.query, operation("billing.invoices.list"))).toEqual([]);
    expect(await owner.query(api.domain.query, operation("support.list"))).toEqual([]);
    await expectCode(manager.mutation(api.domain.mutate, operation("legal.agreement.sign", await signingInput())), "FORBIDDEN");
  });

  it("opens the gym to everyone once the owner has signed", async () => {
    const { owner, manager } = await seeded();
    await owner.mutation(api.domain.mutate, operation("legal.agreement.sign", await signingInput()));
    expect((await owner.query(api.domain.query, operation("members.list", { pageSize: 10 })) as { items: unknown[] }).items).toEqual([]);
    expect((await manager.query(api.domain.query, operation("members.list", { pageSize: 10 })) as { items: unknown[] }).items).toEqual([]);
    expect((await manager.query(api.domain.query, operation("session")) as { legal: { agreementStatus: string } }).legal.agreementStatus).toBe("signed");
  });

  it("treats a voided agreement as unsigned, the same as the app shell", async () => {
    const { t, owner } = await seeded();
    await owner.mutation(api.domain.mutate, operation("legal.agreement.sign", await signingInput()));
    await t.run(async (ctx) => { const row = (await ctx.db.query("subscriptionAgreements").collect())[0]!; await ctx.db.patch(row._id, { status: "void" }); });
    await expectCode(owner.query(api.domain.query, operation("members.list", { pageSize: 10 })), "AGREEMENT_REQUIRED");
    expect((await owner.query(api.domain.query, operation("session")) as { legal: { agreementStatus: string } }).legal.agreementStatus).toBe("required");
  });

  it("still lets the owner of an ended, never-signed gym take the data out", async () => {
    const { t, owner } = await seeded();
    await t.run(async (ctx) => {
      const organization = (await ctx.db.query("organizations").collect())[0]!;
      await ctx.db.patch(organization._id, { status: "cancelled", cancelledAt: Date.now() - 1000 });
    });
    expect(await owner.query(api.domain.query, operation("exports.list"))).toEqual([]);
    await expectCode(owner.query(api.domain.query, operation("members.list", { pageSize: 10 })), "FORBIDDEN");
  });

  it("does not block a platform operator", async () => {
    const { admin } = await seeded();
    expect(await admin.query(api.domain.query, operation("platform.agreements.list"))).toEqual([]);
  });
});
