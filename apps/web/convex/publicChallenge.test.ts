import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const application = (n: number) => ({
  gymName: `Challenge Gym ${n}`, gymAddress: "Amman, Jordan", ownerName: "Challenge Owner",
  email: `challenge-${n}@example.com`, contactNumber: "+962790000002",
  plan: "Basic" as const, billingInterval: "monthly" as const,
});
const demo = (n: number, extra: Record<string, unknown> = {}) => ({
  name: `Visitor ${n}`, gym: `Demo Gym ${n}`, email: `demo-${n}@example.com`, website: "",
  language: "en" as const, interest: "all" as const, ...extra,
});

const siteverify = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response);
const reasonOf = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { return (error as { data?: { details?: { reason?: string } } }).data?.details?.reason; }
  return "no refusal";
};

beforeEach(() => vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "test-pepper"));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("public form bot challenge (SEC-01)", () => {
  it("behaves as before when no secret is configured, and never calls Cloudflare", async () => {
    const fetchStub = siteverify({ success: true });
    vi.stubGlobal("fetch", fetchStub);
    const t = convexTest(schema, modules);
    expect(await t.action(api.gymApplications.submit, application(1))).toMatchObject({ duplicate: false });
    await t.mutation(api.gymApplications.requestDemo, demo(1));
    expect(await t.run((ctx) => ctx.db.query("demoRequests").collect())).toHaveLength(1);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("accepts an application with a valid token and sends only the token and secret", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret-value");
    const fetchStub = siteverify({ success: true });
    vi.stubGlobal("fetch", fetchStub);
    const t = convexTest(schema, modules);
    expect(await t.action(api.gymApplications.submit, { ...application(2), challengeToken: "good-token" })).toMatchObject({ duplicate: false });
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [url, init] = fetchStub.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ secret: "test-secret-value", response: "good-token" });
  });

  it("refuses a missing, invalid or reused token and stores nothing", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret-value");
    const t = convexTest(schema, modules);
    vi.stubGlobal("fetch", siteverify({ success: false, "error-codes": ["timeout-or-duplicate"] }));
    expect(await reasonOf(t.action(api.gymApplications.submit, application(3)))).toBe("challenge_failed");
    expect(await reasonOf(t.action(api.gymApplications.submit, { ...application(3), challengeToken: "reused" }))).toBe("challenge_failed");
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(0);
  });

  it("fails closed when Cloudflare is unreachable, slow or broken", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret-value");
    const t = convexTest(schema, modules);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await reasonOf(t.action(api.gymApplications.submit, { ...application(4), challengeToken: "tok" }))).toBe("challenge_unavailable");
    vi.stubGlobal("fetch", siteverify({}, false));
    expect(await reasonOf(t.action(api.gymApplications.submit, { ...application(4), challengeToken: "tok" }))).toBe("challenge_unavailable");
    vi.stubGlobal("fetch", siteverify({ success: false, "error-codes": ["internal-error"] }));
    expect(await reasonOf(t.action(api.gymApplications.submit, { ...application(4), challengeToken: "tok" }))).toBe("challenge_unavailable");
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(0);
  });

  it("tells the operators once an hour when Cloudflare cannot verify, and not for a bad token", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret-value");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("users", { publicId: "op", authSubject: "clerk-op", email: "op@example.com", fullName: "Operator", platformAdmin: true, status: "active", createdAt: Date.now(), updatedAt: Date.now() });
    });
    const alerts = () => t.run(async (ctx) => (await ctx.db.query("operationalNotifications").collect()).filter((row) => row.kind === "public_check_unavailable"));
    vi.stubGlobal("fetch", siteverify({ success: false, "error-codes": ["invalid-input-response"] }));
    await reasonOf(t.action(api.gymApplications.submit, { ...application(8), challengeToken: "bad" }));
    expect(await alerts()).toHaveLength(0);
    vi.stubGlobal("fetch", siteverify({ success: false, "error-codes": ["invalid-input-secret"] }));
    expect(await reasonOf(t.action(api.gymApplications.submit, { ...application(8), challengeToken: "one" }))).toBe("challenge_unavailable");
    expect(await reasonOf(t.action(api.publicChallenge.verify, { token: "two" }))).toBe("challenge_unavailable");
    expect(await alerts()).toHaveLength(1);
    log.mockRestore();
  });

  it("keeps the demo mutation unreachable without a verified token when the secret is set", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret-value");
    const t = convexTest(schema, modules);
    vi.stubGlobal("fetch", siteverify({ success: true }));
    expect(await reasonOf(t.mutation(api.gymApplications.requestDemo, demo(5)))).toBe("challenge_failed");
    // A token nobody verified is as good as none.
    expect(await reasonOf(t.mutation(api.gymApplications.requestDemo, demo(5, { challengeToken: "never-verified" })))).toBe("challenge_failed");
    expect(await t.run((ctx) => ctx.db.query("demoRequests").collect())).toHaveLength(0);

    await t.action(api.publicChallenge.verify, { token: "demo-token" });
    await t.mutation(api.gymApplications.requestDemo, demo(5, { challengeToken: "demo-token" }));
    expect(await t.run((ctx) => ctx.db.query("demoRequests").collect())).toHaveLength(1);
    // The marker was spent: the same token cannot be used for a second request.
    expect(await reasonOf(t.mutation(api.gymApplications.requestDemo, demo(6, { challengeToken: "demo-token" })))).toBe("challenge_failed");
  });

  it("does not leave a marker when verification is refused, and expired markers do not count", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret-value");
    const t = convexTest(schema, modules);
    vi.stubGlobal("fetch", siteverify({ success: false, "error-codes": ["invalid-input-response"] }));
    expect(await reasonOf(t.action(api.publicChallenge.verify, { token: "bad" }))).toBe("challenge_failed");
    expect(await t.run((ctx) => ctx.db.query("publicRequestIdempotency").collect())).toHaveLength(0);
    vi.stubGlobal("fetch", siteverify({ success: true }));
    await t.action(api.publicChallenge.verify, { token: "old" });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("publicRequestIdempotency").collect()) await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 });
    });
    expect(await reasonOf(t.mutation(api.gymApplications.requestDemo, demo(7, { challengeToken: "old" })))).toBe("challenge_failed");
  });

  it("rate-limits verify before it calls Cloudflare or stores a marker, and the hourly sweep removes expired markers", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret-value");
    const t = convexTest(schema, modules);
    const fetchStub = siteverify({ success: true });
    vi.stubGlobal("fetch", fetchStub);
    // The same token again and again: three tries, then refused without a fourth Cloudflare call.
    for (let i = 0; i < 3; i += 1) await t.action(api.publicChallenge.verify, { token: "same-token" });
    expect(await t.action(api.publicChallenge.verify, { token: "same-token" }).catch((error: { data?: { code?: string } }) => error.data?.code)).toBe("RATE_LIMITED");
    expect(fetchStub).toHaveBeenCalledTimes(3);
    expect(await t.run((ctx) => ctx.db.query("publicRequestIdempotency").collect())).toHaveLength(3);
    // Different tokens: the shared per-minute budget of 20 stops a flood.
    let refused = 0;
    for (let i = 0; i < 30; i += 1) {
      const code = await t.action(api.publicChallenge.verify, { token: `flood-${i}` }).then(() => "ok", (error: { data?: { code?: string } }) => error.data?.code);
      if (code === "RATE_LIMITED") refused += 1;
    }
    expect(refused).toBeGreaterThan(0);
    expect(fetchStub.mock.calls.length).toBeLessThanOrEqual(20);
    // A missing or oversize token never reaches the budget, Cloudflare or the table.
    const before = fetchStub.mock.calls.length;
    expect(await reasonOf(t.action(api.publicChallenge.verify, {}))).toBe("challenge_failed");
    expect(await reasonOf(t.action(api.publicChallenge.verify, { token: "x".repeat(3000) }))).toBe("challenge_failed");
    expect(fetchStub.mock.calls.length).toBe(before);
    // Expired markers are swept by the existing hourly cleanup.
    await t.run(async (ctx) => { for (const row of await ctx.db.query("publicRequestIdempotency").collect()) await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 }); });
    await t.mutation(internal.publicAbuse.cleanupExpired, {});
    expect(await t.run((ctx) => ctx.db.query("publicRequestIdempotency").collect())).toHaveLength(0);
  });
});
