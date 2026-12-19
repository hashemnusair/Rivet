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
    // The 21st is not a throw: the applicant is told the code cannot be checked and may send without it.
    expect(await t.mutation(internal.gymApplications.create, application(20, { promoCode: "GUESS20" }))).toEqual({ promoCheckUnavailable: true });
    await expect(t.action(api.gymApplications.submit, application(21, { promoCode: "GUESS21" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "VALIDATION_ERROR", fieldErrors: { promoCode: ["check_unavailable"] } }) });
    expect(await t.mutation(internal.gymApplications.create, application(22))).toMatchObject({ duplicate: false });
    // Refused guesses never stored an application; only the one sent without a code was.
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(1);
  });

  it("shares the promo budget with the public Apply button", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    for (let n = 0; n < 20; n++) {
      await t.mutation(api.domain.mutate, { operation: "public.promo.check", input: { code: `TRY${n}`, plan: "Basic" }, correlationId: `cor-${n}` });
    }
    expect(await t.mutation(internal.gymApplications.create, application(99, { promoCode: "TRY99" }))).toEqual({ promoCheckUnavailable: true });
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
      expect("applicationId" in stored).toBe(true);
    }
    // The cap is a result, not a throw, so the operator alert below is kept.
    expect(await t.mutation(internal.gymApplications.create, application(30))).toEqual({ platformBusy: true });
    expect(await t.mutation(internal.gymApplications.create, application(31))).toEqual({ platformBusy: true });
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(30);
  });

  it("raises exactly one operator alert per cap window and the form gets the busy answer", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("users", { publicId: "op-cap", authSubject: "clerk-op-cap", email: "op-cap@rivet.test", fullName: "Operator", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    });
    for (let n = 0; n < 30; n++) await t.mutation(internal.gymApplications.create, application(n));
    const alerts = () => t.run(async (ctx) => (await ctx.db.query("operationalNotifications").collect()).filter((row) => row.kind === "application_cap_reached"));
    for (let n = 30; n < 35; n++) {
      await expect(t.action(api.gymApplications.submit, application(n))).rejects.toMatchObject({ data: expect.objectContaining({ details: { reason: "applications_busy" } }) });
    }
    expect(await alerts()).toHaveLength(1);
  });

  it("stops mail and bells from a script that keeps editing pending applications, then refuses the edits", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("users", { publicId: "op-flood", authSubject: "clerk-op-flood", email: "op-flood@rivet.test", fullName: "Operator", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    });
    // Ten victims, each with an application the script opened under its own edit session.
    const sessions = Array.from({ length: 10 }, () => crypto.randomUUID());
    for (const [n, editSession] of sessions.entries()) await t.action(api.gymApplications.submit, application(n, { editSession }));
    let refused = 0;
    let changed = 0;
    for (let round = 1; round <= 4; round++) {
      for (const [n, editSession] of sessions.entries()) {
        try {
          const result = await t.action(api.gymApplications.submit, application(n, { editSession, plan: round % 2 === 1 ? "Pro" : "Basic" }));
          if (result.change === "updated") changed++;
        } catch (error) {
          if ((error as { data?: { details?: { reason?: string } } }).data?.details?.reason === "applications_busy") refused++;
          else throw error;
        }
      }
    }
    // The platform-wide edit budget (30 an hour) ran out on the 31st edit.
    expect(changed).toBe(30);
    expect(refused).toBe(10);
    const rows = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect());
    // One "received" email each, plus at most one "updated" email each, however many edits.
    expect(rows.filter((row) => row.dedupeKey.startsWith("gym-application-updated-applicant:"))).toHaveLength(10);
    const bellRows = (await t.run((ctx) => ctx.db.query("operationalNotifications").collect())).filter((row) => row.kind === "application_updated");
    expect(bellRows).toHaveLength(10);
  });

  it("sends one updated email per application a day, built from the details on file", async () => {
    vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper");
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("users", { publicId: "op-upd", authSubject: "clerk-op-upd", email: "op-upd@rivet.test", fullName: "Operator", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    });
    const session = crypto.randomUUID();
    await t.action(api.gymApplications.submit, application(5, { editSession: session }));
    const edited = await t.action(api.gymApplications.submit, application(5, { editSession: session, plan: "Pro", ownerName: "Someone Else", contactNumber: "+962791111111" }));
    expect(edited.change).toBe("updated");
    await t.action(api.gymApplications.submit, application(5, { editSession: session, plan: "Basic", websiteRequested: true }));
    await t.action(api.gymApplications.submit, application(5, { editSession: session, plan: "Pro", websiteRequested: true }));
    const copies = (await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect())).filter((row) => row.dedupeKey.startsWith("gym-application-updated-applicant:"));
    expect(copies).toHaveLength(1);
    expect(copies[0]!.html).toContain("Flood Owner");
    expect(copies[0]!.html).not.toContain("Someone Else");
    expect(copies[0]!.html).not.toContain("962791111111");
    const bellRows = (await t.run((ctx) => ctx.db.query("operationalNotifications").collect())).filter((row) => row.kind === "application_updated");
    expect(bellRows).toHaveLength(1);
    // The choices were still saved after the first change.
    expect(await t.run((ctx) => ctx.db.query("gymApplications").unique())).toMatchObject({ plan: "Pro", websiteRequested: true });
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
