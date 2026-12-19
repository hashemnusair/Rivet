import { describe, expect, it } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-settings-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };

async function seed(t: TestConvex<typeof schema>) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "settings-org", name: "Settings Gym", slug: "settings-gym", status: "active", timezone: "Asia/Amman", currency: "JOD", locale: "en-JO", defaultLanguage: "en", receiptPrefix: "SG-", taxRatePercent: 0, createdAt: now, updatedAt: now });
    const branchId = await ctx.db.insert("branches", { organizationId, publicId: "settings-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const ownerId = await ctx.db.insert("users", { publicId: "settings-owner", authSubject: "clerk-settings-owner", email: "owner@example.test", fullName: "Settings Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: ownerId, role: "owner", branchIds: [branchId], branchScope: "all", active: true, createdAt: now, updatedAt: now });
  });
}

const METHODS = [
  { key: "cash", label: "Cash", enabled: true, affectsCashDrawer: true },
  { key: "card", label: "Card", enabled: true, affectsCashDrawer: false },
];

describe("organization and payment-method settings are checked on the server", () => {
  it("rejects a bad time zone, language, format, tax rate, name and receipt prefix", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-settings-owner" });
    const update = (input: Record<string, unknown>) => owner.mutation(api.domain.mutate, operation("settings.organization.update", input));
    for (const input of [
      { timezone: "Mars/Olympus" }, { timezone: "" }, { defaultLanguage: "fr" }, { locale: "fr-FR" }, { locale: "not a locale" },
      { taxRatePercent: 500 }, { taxRatePercent: -1 }, { taxRatePercent: "12" }, { name: "   " }, { name: "x".repeat(121) },
      { receiptPrefix: "" }, { receiptPrefix: "TOO-LONG-PREFIX" }, { receiptFooter: "x".repeat(1_001) },
    ]) await expectCode(update(input), "VALIDATION_ERROR");
    // Nothing from the refused calls was saved.
    const org = await t.run(async (ctx) => (await ctx.db.query("organizations").collect())[0]!);
    expect(org).toMatchObject({ timezone: "Asia/Amman", defaultLanguage: "en", name: "Settings Gym" });
  });

  it("saves valid changes and records every changed key in the activity log", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-settings-owner" });
    await owner.mutation(api.domain.mutate, operation("settings.organization.update", { timezone: "Asia/Dubai", locale: "ar-JO", defaultLanguage: "ar", receiptPrefix: "NEW", name: "  Renamed Gym  " }));
    const audit = await t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).find((event) => event.action === "settings.organization_update"));
    expect(audit?.before).toMatchObject({ timezone: "Asia/Amman", locale: "en-JO", defaultLanguage: "en", receiptPrefix: "SG-", name: "Settings Gym" });
    expect(audit?.after).toMatchObject({ timezone: "Asia/Dubai", locale: "ar-JO", defaultLanguage: "ar", receiptPrefix: "NEW", name: "Renamed Gym" });
  });

  it("lets a gym keep a value it already has while saving other fields", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => { const org = (await ctx.db.query("organizations").collect())[0]!; await ctx.db.patch(org._id, { receiptFooter: "x".repeat(1_500) }); });
    const owner = t.withIdentity({ subject: "clerk-settings-owner" });
    await expect(owner.mutation(api.domain.mutate, operation("settings.organization.update", { receiptFooter: "x".repeat(1_500), receiptPrefix: "OK" }))).resolves.toBeDefined();
  });

  it("refuses payment method lists without cash, with unknown or repeated keys, or in the wrong shape", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-settings-owner" });
    const update = (paymentMethods: unknown) => owner.mutation(api.domain.mutate, operation("settings.paymentMethods", { paymentMethods }));
    for (const bad of [[], "cash", [{ key: "card", label: "Card", enabled: true, affectsCashDrawer: false }], [...METHODS, { key: "bitcoin", label: "Coin", enabled: true, affectsCashDrawer: false }], [...METHODS, METHODS[0]], [{ key: "cash", label: "", enabled: true, affectsCashDrawer: true }], [{ key: "cash", label: "Cash", enabled: "yes", affectsCashDrawer: true }]]) {
      await expectCode(update(bad), "VALIDATION_ERROR");
    }
    await expect(update(METHODS)).resolves.toBeDefined();
  });
});
