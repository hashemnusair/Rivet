import { fetchQuery } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";

export const dynamic = "force-dynamic";

/** How long Convex may take before the check reports it unreachable. */
const CONVEX_HEALTH_TIMEOUT_MS = 5000;

const HEADERS = { "Cache-Control": "no-store" };

/**
 * For a second uptime monitor: 200 only while the scheduled jobs that money
 * and mail depend on are running (the hourly billing check and the email
 * queue, see `convex/health.ts` `jobs`). 503 with the failing state when they
 * are not, or when Convex does not answer. Returns states, times and counts
 * only: no gym names, identifiers or data.
 */
export async function GET(): Promise<Response> {
  const checkedAt = new Date().toISOString();
  if (!process.env.NEXT_PUBLIC_CONVEX_URL) {
    const production = process.env.VERCEL_ENV === "production";
    return Response.json({ status: production ? "degraded" : "ok", convex: "not_configured", checkedAt }, { status: production ? 503 : 200, headers: HEADERS });
  }
  try {
    const result = await Promise.race([
      fetchQuery(api.health.jobs, { now: Math.floor(Date.now() / 60_000) * 60_000 }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), CONVEX_HEALTH_TIMEOUT_MS)),
    ]);
    return Response.json({ ...result, convex: "ok", checkedAt }, { status: result.status === "ok" ? 200 : 503, headers: HEADERS });
  } catch {
    return Response.json({ status: "degraded", convex: "unreachable", checkedAt }, { status: 503, headers: HEADERS });
  }
}
