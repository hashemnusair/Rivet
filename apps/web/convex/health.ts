import { v } from "convex/values";
import { query } from "./_generated/server";
import { BACKEND_VERSION } from "../src/lib/release/backend-version";
import { countReconcileFailures, lastJobRunTimes, RECONCILE_JOB } from "./jobHeartbeat";
import { deliveryEnabled, oldestDueEmailAt } from "./operationalEmail";

export const check = query({
  args: {},
  handler: async () => ({
    status: "ok" as const,
    serverTime: Date.now(),
    backendVersion: BACKEND_VERSION,
  }),
});

const MINUTE_MS = 60_000;
/** The hourly billing check missing three runs in a row is an outage. */
export const RECONCILE_STALE_AFTER_MS = 3 * 60 * MINUTE_MS;
/** How far a caller's time may be from the server clock before it is ignored. */
export const MAX_CLOCK_SKEW_MS = 5 * MINUTE_MS;
/** A run that started but has not reached its last page after this long is reported. */
export const RECONCILE_RUN_STUCK_AFTER_MS = 2 * 60 * MINUTE_MS;
/** The queue is drained every minute; mail due for half an hour is stuck. */
export const EMAIL_BACKLOG_AFTER_MS = 30 * MINUTE_MS;

/**
 * For the second uptime monitor (`/api/health/jobs`): are the scheduled jobs
 * that money and mail depend on actually running? The public response is
 * limited to aggregate states, times and counts, with no names or identifiers.
 * - reconcile: the hourly billing check started within 3 hours, and no gym is
 *   on its failure list (`jobHeartbeat`). `disabled` when the switch is off.
 * - email: nothing that is due has waited more than 30 minutes. `disabled`
 *   when no mail is being delivered (mode off or no provider).
 */
export const jobs = query({
  args: { now: v.number() },
  handler: async (ctx, args) => {
    // The caller passes the time (to the minute) so a cached answer cannot outlive a stopped cron.
    // A time far from the server clock is not trusted: the server clock is used instead.
    const serverNow = Date.now();
    const now = Math.abs(args.now - serverNow) > MAX_CLOCK_SKEW_MS ? serverNow : args.now;

    const reconcileEnabled = process.env.RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED === "1";
    const times = reconcileEnabled ? await lastJobRunTimes(ctx, RECONCILE_JOB) : {};
    // Billing is judged by the last run that finished; a run still in progress is judged by its start.
    const lastRunAt = times.completedAt ?? times.startedAt;
    const runStuck = times.startedAt !== undefined && times.startedAt > (times.completedAt ?? -Infinity)
      && now - times.startedAt > RECONCILE_RUN_STUCK_AFTER_MS;
    const failingGyms = reconcileEnabled ? await countReconcileFailures(ctx) : 0;
    const reconcileState = !reconcileEnabled
      ? "disabled" as const
      : lastRunAt === undefined ? "never_run" as const
      : now - lastRunAt > RECONCILE_STALE_AFTER_MS || runStuck ? "stale" as const
      : failingGyms > 0 ? "failing" as const
      : "ok" as const;

    let emailState: "disabled" | "ok" | "backlog" = "disabled";
    let oldestDueMinutes: number | undefined;
    if (deliveryEnabled()) {
      const dueSince = await oldestDueEmailAt(ctx, now);
      if (dueSince !== undefined) oldestDueMinutes = Math.max(0, Math.floor((now - dueSince) / MINUTE_MS));
      emailState = oldestDueMinutes !== undefined && oldestDueMinutes * MINUTE_MS >= EMAIL_BACKLOG_AFTER_MS ? "backlog" : "ok";
    }

    const healthy = (reconcileState === "ok" || reconcileState === "disabled") && (emailState === "ok" || emailState === "disabled");
    return {
      status: healthy ? "ok" as const : "degraded" as const,
      checkedAt: now,
      reconcile: { state: reconcileState, ...(lastRunAt === undefined ? {} : { lastRunMinutesAgo: Math.max(0, Math.floor((now - lastRunAt) / MINUTE_MS)) }), failingGyms },
      email: { state: emailState, ...(oldestDueMinutes === undefined ? {} : { oldestDueMinutes }) },
    };
  },
});
