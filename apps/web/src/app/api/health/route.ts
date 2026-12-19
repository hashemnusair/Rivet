import { fetchQuery } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import { BACKEND_VERSION, deployOrder } from "@/lib/release/backend-version";

export const dynamic = "force-dynamic";

/**
 * How long Convex may take before the check reports it unreachable. Not
 * exported: a route file may export only its handlers and route config.
 */
const CONVEX_HEALTH_TIMEOUT_MS = 5000;

const HEADERS = { "Cache-Control": "no-store" };

/**
 * For an uptime monitor: one public address that answers only when the
 * website and Convex both do. It reads Convex's own `health:check` query,
 * which touches no data, and returns no data or configuration of its own.
 * 503 when Convex does not answer in time, so the monitor alerts, and when
 * Production runs without a Convex address (a preview build may).
 *
 * `deployOrder` says whether the backend that answered is the one this web
 * build expects (`lib/release/backend-version`). It never changes the status:
 * a backend that is behind is for the release check to fail on, not a 3am page.
 */
export async function GET(): Promise<Response> {
  const checkedAt = new Date().toISOString();
  if (!process.env.NEXT_PUBLIC_CONVEX_URL) {
    const production = process.env.VERCEL_ENV === "production";
    return Response.json({ status: production ? "degraded" : "ok", web: "ok", convex: "not_configured", checkedAt }, { status: production ? 503 : 200, headers: HEADERS });
  }
  try {
    const result = await Promise.race([
      fetchQuery(api.health.check, {}),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), CONVEX_HEALTH_TIMEOUT_MS)),
    ]);
    const convex = result.status === "ok" ? "ok" : "unexpected";
    return Response.json({ status: convex === "ok" ? "ok" : "degraded", web: "ok", convex, deployOrder: deployOrder((result as { backendVersion?: unknown }).backendVersion), backendVersion: BACKEND_VERSION, checkedAt }, { status: convex === "ok" ? 200 : 503, headers: HEADERS });
  } catch {
    return Response.json({ status: "degraded", web: "ok", convex: "unreachable", checkedAt }, { status: 503, headers: HEADERS });
  }
}
