// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchQuery = vi.hoisted(() => vi.fn());
vi.mock("convex/nextjs", () => ({ fetchQuery }));

const { GET } = await import("./route");
const { BACKEND_VERSION } = await import("@/lib/release/backend-version");

/** The route's 5 s Convex timeout. */
const CONVEX_HEALTH_TIMEOUT_MS = 5000;

describe("GET /api/health", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
    fetchQuery.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("answers ok when Convex answers, never cached and with no data", async () => {
    fetchQuery.mockResolvedValue({ status: "ok", serverTime: 1 });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok", web: "ok", convex: "ok", deployOrder: "backend_behind", backendVersion: BACKEND_VERSION, checkedAt: expect.any(String) });
  });

  it("answers 503 when Convex fails or does not answer in time, so a monitor alerts", async () => {
    fetchQuery.mockRejectedValue(new Error("down"));
    expect((await GET()).status).toBe(503);

    vi.useFakeTimers();
    fetchQuery.mockReturnValue(new Promise(() => undefined));
    const pending = GET();
    await vi.advanceTimersByTimeAsync(CONVEX_HEALTH_TIMEOUT_MS + 1);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: "degraded", convex: "unreachable" });
  });

  it("says Convex is not configured on a build without it (the preview)", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "ok", convex: "not_configured" });
    expect(fetchQuery).not.toHaveBeenCalled();
  });

  it("answers 503 when Production has no Convex address, so the monitor alerts instead of staying green", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "");
    vi.stubEnv("VERCEL_ENV", "production");
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: "degraded", convex: "not_configured" });
  });

  it("reports whether the backend is the one this build expects, without changing the status", async () => {
    fetchQuery.mockResolvedValue({ status: "ok", serverTime: 1, backendVersion: BACKEND_VERSION });
    expect(await (await GET()).json()).toMatchObject({ deployOrder: "in_step", backendVersion: BACKEND_VERSION });
    // A backend from before the version existed is behind; the page does not go red for it.
    fetchQuery.mockResolvedValue({ status: "ok", serverTime: 1 });
    const behind = await GET();
    expect(behind.status).toBe(200);
    expect(await behind.json()).toMatchObject({ deployOrder: "backend_behind" });
    fetchQuery.mockResolvedValue({ status: "ok", serverTime: 1, backendVersion: BACKEND_VERSION + 1 });
    expect(await (await GET()).json()).toMatchObject({ deployOrder: "backend_ahead" });
  });
});
