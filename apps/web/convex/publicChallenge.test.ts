import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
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
});
