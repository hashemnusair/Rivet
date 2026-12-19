/**
 * Proof that a scheduled job is still running, and a list of gyms it could
 * not process, kept in `platformSettings` (one row per key, no schema change).
 *
 * The cron writes nothing when it cannot run, so "nobody was told" was the
 * failure mode. `health:jobs` reads these rows and `/api/health/jobs` turns
 * them into an HTTP status an uptime monitor can alert on. Rows hold no
 * personal data: a time, a count, and the internal id of a failing gym.
 */
import type { MutationCtx, QueryCtx } from "./_generated/server";

type Ctx = Pick<QueryCtx, "db"> | Pick<MutationCtx, "db">;

export const RECONCILE_JOB = "reconcile";
const HEARTBEAT_PREFIX = "heartbeat:";
/** One row per gym whose hourly billing check threw. Removed when the gym next succeeds. */
export const RECONCILE_FAILURE_PREFIX = "reconcile-failure:";

/** A prefix range over the `by_key` index: every key that starts with `prefix`. */
export function keyPrefixRange(prefix: string): { from: string; to: string } {
  return { from: prefix, to: prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1) };
}

export function reconcileFailureKey(organizationId: string): string {
  return `${RECONCILE_FAILURE_PREFIX}${organizationId}`;
}

/** Records that a job started a run now. One row per job, patched in place. The finish time is kept. */
export async function recordJobRun(ctx: MutationCtx, job: string, now: number): Promise<void> {
  const key = `${HEARTBEAT_PREFIX}${job}`;
  const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", key)).unique();
  const completedAt = readTimes(row?.data).completedAt;
  const data = completedAt === undefined ? { lastRunAt: now } : { lastRunAt: now, lastCompletedAt: completedAt };
  if (row) await ctx.db.patch(row._id, { data, updatedAt: now });
  else await ctx.db.insert("platformSettings", { key, data, updatedAt: now });
}

/** Records that a run reached its last page. Never moves the finish time backwards. */
export async function recordJobCompleted(ctx: MutationCtx, job: string, now: number): Promise<void> {
  const key = `${HEARTBEAT_PREFIX}${job}`;
  const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", key)).unique();
  const times = readTimes(row?.data);
  const data = { lastRunAt: times.startedAt ?? now, lastCompletedAt: Math.max(now, times.completedAt ?? now) };
  if (row) await ctx.db.patch(row._id, { data, updatedAt: now });
  else await ctx.db.insert("platformSettings", { key, data, updatedAt: now });
}

function readTimes(raw: unknown): { startedAt?: number; completedAt?: number } {
  const data = raw as { lastRunAt?: unknown; lastCompletedAt?: unknown } | undefined;
  return {
    startedAt: typeof data?.lastRunAt === "number" ? data.lastRunAt : undefined,
    completedAt: typeof data?.lastCompletedAt === "number" ? data.lastCompletedAt : undefined,
  };
}

/** When the job last started and last finished a run; each undefined if it never has. */
export async function lastJobRunTimes(ctx: Ctx, job: string): Promise<{ startedAt?: number; completedAt?: number }> {
  const key = `${HEARTBEAT_PREFIX}${job}`;
  const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", key)).unique();
  return readTimes(row?.data);
}

/** How many gyms the hourly billing check currently cannot process. */
export async function countReconcileFailures(ctx: Ctx): Promise<number> {
  const { from, to } = keyPrefixRange(RECONCILE_FAILURE_PREFIX);
  const rows = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.gte("key", from).lt("key", to)).take(101);
  return rows.length;
}
