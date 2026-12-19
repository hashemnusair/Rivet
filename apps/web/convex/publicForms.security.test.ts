import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
afterEach(() => vi.unstubAllEnvs());

const application = (n: number, extra: Record<string, unknown> = {}) => ({
  gymName: `Flood Gym ${n}`,
  gymAddress: "Amman, Jordan",
  ownerName: "Flood Owner",
  email: `flood-${n}@example.com`,
  contactNumber: "+962790000001",
  plan: "Basic" as const,
  billingInterval: "monthly" as const,
  ...extra,
});

describe("public application form abuse limits (SEC-01, SEC-02)", () => {
  it("counts a wrong promo code even though the application is refused", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    // A different address on every try, as a guessing script would use.
    for (let n = 0; n < 20; n++) {
      expect(await t.mutation(internal.gymApplications.create, application(n, { promoCode: `GUESS${n}` }))).toEqual({ promoRejected: true });
    }
    await expect(t.mutation(internal.gymApplications.create, application(20, { promoCode: "GUESS20" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "RATE_LIMITED" }) });
    // Refused guesses never stored an application.
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(0);
  });

  it("shares the promo budget with the public Apply button", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    for (let n = 0; n < 20; n++) {
      await t.mutation(api.domain.mutate, { operation: "public.promo.check", input: { code: `TRY${n}`, plan: "Basic" }, correlationId: `cor-${n}` });
    }
    await expect(t.mutation(internal.gymApplications.create, application(99, { promoCode: "TRY99" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "RATE_LIMITED" }) });
  });

  it("gives the visitor the same answer for an unknown code and a paused one", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("platformPromoCodes", { publicId: "promo-paused", code: "PAUSED10", note: "", target: "subscription", percentOff: 10, plans: [], active: false, createdAt: now, updatedAt: now });
    });
    const refusal = async (promoCode: string, n: number) => {
      try {
        await t.action(api.gymApplications.submit, application(n, { promoCode }));
      } catch (error) {
        return (error as { data?: unknown }).data;
      }
      throw new Error("expected a refusal");
    };
    const unknown = await refusal("NOSUCHCODE", 1);
    const paused = await refusal("PAUSED10", 2);
    // Only the per-request id differs.
    const withoutRequestId = (data: unknown) => ({ ...(data as Record<string, unknown>), requestId: undefined });
    expect(withoutRequestId(paused)).toEqual(withoutRequestId(unknown));
    expect(unknown).toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { promoCode: ["not_found"] } });
  });

  it("stops a flood of distinct applicants with a platform-wide hourly cap", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    for (let n = 0; n < 30; n++) {
      const stored = await t.mutation(internal.gymApplications.create, application(n));
      expect("promoRejected" in stored).toBe(false);
    }
    await expect(t.mutation(internal.gymApplications.create, application(30))).rejects.toMatchObject({ data: expect.objectContaining({ code: "RATE_LIMITED" }) });
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(30);
  });

  it("does not spend the platform cap on a repeat of an application already stored", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    await t.mutation(internal.gymApplications.create, application(1));
    for (let n = 0; n < 4; n++) {
      expect(await t.mutation(internal.gymApplications.create, application(1))).toMatchObject({ duplicate: true });
    }
    const guards = await t.run((ctx) => ctx.db.query("publicRequestGuards").collect());
    expect(guards.find((row) => row.scope === "gym_application_total_hour")?.requestCount).toBe(1);
  });
});
