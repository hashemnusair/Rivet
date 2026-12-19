// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchQuery = vi.hoisted(() => vi.fn());
vi.mock("convex/nextjs", () => ({ fetchQuery }));

const { GET } = await import("./route");

describe("GET /api/health/jobs", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
    fetchQuery.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers 200 while the scheduled jobs run, with states and counts only", async () => {
    fetchQuery.mockResolvedValue({ status: "ok", checkedAt: 1, reconcile: { state: "ok", lastRunMinutesAgo: 12, failingGyms: 0 }, email: { state: "ok" } });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok", convex: "ok", reconcile: { state: "ok", lastRunMinutesAgo: 12, failingGyms: 0 }, email: { state: "ok" }, checkedAt: expect.any(String) });
  });

  it("asks Convex with the current time rounded down to the minute, so an answer cannot be cached across minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-19T10:20:45.678Z"));
    try {
      fetchQuery.mockResolvedValue({ status: "ok", checkedAt: 1, reconcile: { state: "ok", failingGyms: 0 }, email: { state: "ok" } });
      await GET();
      expect(fetchQuery).toHaveBeenCalledWith(expect.anything(), { now: Date.parse("2026-12-19T10:20:00.000Z") });
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers 503 when a job is stale, failing or backed up, so the monitor alerts", async () => {
    fetchQuery.mockResolvedValue({ status: "degraded", checkedAt: 1, reconcile: { state: "stale", lastRunMinutesAgo: 300, failingGyms: 0 }, email: { state: "ok" } });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: "degraded", reconcile: { state: "stale" } });
  });

  it("answers 503 when Convex cannot be asked, and in Production without an address", async () => {
    fetchQuery.mockRejectedValue(new Error("down"));
    expect((await GET()).status).toBe(503);
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "");
    expect((await GET()).status).toBe(200);
    vi.stubEnv("VERCEL_ENV", "production");
    expect((await GET()).status).toBe(503);
  });
});
