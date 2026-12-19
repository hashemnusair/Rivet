import { v } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { domainError } from "./security";

const FALLBACK_PEPPER = "rivet-public-request-v1";
const CLEANUP_BATCH_SIZE = 100;
const GUARD_RETENTION_MS = 7 * 86_400_000;

export function isStrongPublicRequestPepper(value: string | undefined): boolean {
  const pepper = value?.trim() ?? "";
  if (pepper.length < 32 || /^(.)(\1)+$/.test(pepper)) return false;
  const characterClasses = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((pattern) => pattern.test(pepper)).length;
  return characterClasses >= 3;
}

function publicRequestPepper(): string {
  const configured = process.env.RIVET_PUBLIC_REQUEST_PEPPER?.trim();
  const isProduction = process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";
  const isTest = !isProduction && (process.env.NODE_ENV === "test" || process.env.VITEST === "true");
  // The deterministic fallback is only a local-development escape hatch. A
  // production Convex runtime must provide a real pepper even if someone
  // accidentally carries the fallback flag into its environment.
  const allowFallback = process.env.RIVET_PUBLIC_REQUEST_ALLOW_FALLBACK === "1" && !isProduction && process.env.NODE_ENV === "development";
  if (configured && isStrongPublicRequestPepper(configured)) return configured;
  if (isTest || allowFallback) return configured || FALLBACK_PEPPER;
  domainError("CONFIGURATION_ERROR", "Public request protection is not configured.");
}

/**
 * Public request controls deliberately store only a one-way fingerprint. The
 * caller's IP is not available inside a Convex function, so this is a
 * tenant-independent application/user signal rather than a replacement for
 * an edge/WAF rate limit. Production should set a private pepper through
 * RIVET_PUBLIC_REQUEST_PEPPER; the fallback keeps local tests deterministic.
 */
export async function privacyFingerprint(value: unknown): Promise<string> {
  const pepper = publicRequestPepper();
  const payload = `${pepper}:${JSON.stringify(value)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Bounded maintenance for public retry/throttle state. Expired idempotency
 * rows are safe to remove after their replay window; old guard rows no longer
 * contribute to a live window. The cron invokes this repeatedly until the
 * backlog is drained without allowing one run to grow unbounded.
 */
export const cleanupExpired = internalMutation({
  args: {},
  returns: { idempotencyDeleted: v.number(), guardsDeleted: v.number() },
  handler: async (ctx) => {
    const now = Date.now();
    const expiredIdempotency = await ctx.db.query("publicRequestIdempotency").withIndex("by_expires_at", (q) => q.lte("expiresAt", now)).take(CLEANUP_BATCH_SIZE);
    const staleGuards = await ctx.db.query("publicRequestGuards").withIndex("by_last_request", (q) => q.lte("lastRequestAt", now - GUARD_RETENTION_MS)).take(CLEANUP_BATCH_SIZE);
    await Promise.all([...expiredIdempotency, ...staleGuards].map((row) => ctx.db.delete(row._id)));
    return { idempotencyDeleted: expiredIdempotency.length, guardsDeleted: staleGuards.length };
  },
});

type PublicRateLimitInput = {
  scope: string;
  fingerprint: string;
  maxRequests: number;
  windowMs: number;
  correlationId?: string;
};

/**
 * Spends one request from a fixed window and says whether it was allowed,
 * without throwing. A caller that must keep its other writes (a counter, an
 * operator alert) uses this; a throw would roll them back. `windowStartedAt`
 * names the window, so one alert can be raised per window.
 */
export async function tryPublicRateLimit(ctx: MutationCtx, input: PublicRateLimitInput): Promise<{ allowed: boolean; windowStartedAt: number }> {
  const now = Date.now();
  const existing = await ctx.db
    .query("publicRequestGuards")
    .withIndex("by_scope_fingerprint", (q) => q.eq("scope", input.scope).eq("fingerprint", input.fingerprint))
    .unique();

  if (existing && now - existing.windowStartedAt < input.windowMs) {
    if (existing.requestCount >= input.maxRequests) return { allowed: false, windowStartedAt: existing.windowStartedAt };
    await ctx.db.patch(existing._id, { requestCount: existing.requestCount + 1, lastRequestAt: now });
    return { allowed: true, windowStartedAt: existing.windowStartedAt };
  }

  if (existing) {
    await ctx.db.patch(existing._id, { windowStartedAt: now, requestCount: 1, lastRequestAt: now });
    return { allowed: true, windowStartedAt: now };
  }

  await ctx.db.insert("publicRequestGuards", {
    scope: input.scope,
    fingerprint: input.fingerprint,
    windowStartedAt: now,
    requestCount: 1,
    lastRequestAt: now,
  });
  return { allowed: true, windowStartedAt: now };
}

export async function enforcePublicRateLimit(ctx: MutationCtx, input: PublicRateLimitInput): Promise<void> {
  const result = await tryPublicRateLimit(ctx, input);
  // Keep the response deliberately generic. Do not tell an unauthenticated
  // caller which identity/fingerprint triggered the guard or how many
  // requests remain.
  if (!result.allowed) domainError("RATE_LIMITED", "Too many requests. Please wait and try again.", { correlationId: input.correlationId });
}

/**
 * The one budget every promo-code check on the public site spends, whether it
 * comes from the form's "Apply" button or from an application that carries a
 * code. Convex gives no caller address, so the budget is shared by all
 * visitors: 20 a minute and 200 an hour. It bounds how many codes anyone can
 * try, at the cost of asking a real applicant to wait during a guessing run.
 */
export async function enforcePromoCheckBudget(ctx: MutationCtx, correlationId?: string): Promise<void> {
  await enforcePublicRateLimit(ctx, { scope: "promo-check-minute", fingerprint: "all-visitors", maxRequests: 20, windowMs: 60_000, correlationId });
  await enforcePublicRateLimit(ctx, { scope: "promo-check-hour", fingerprint: "all-visitors", maxRequests: 200, windowMs: 3_600_000, correlationId });
}

/**
 * The same budget, answered as a yes or no instead of a throw. The application
 * form uses it so that a real applicant who carries a code during a guessing
 * run is told to send the application without the code, not "too many requests".
 */
export async function tryPromoCheckBudget(ctx: MutationCtx): Promise<boolean> {
  const minute = await tryPublicRateLimit(ctx, { scope: "promo-check-minute", fingerprint: "all-visitors", maxRequests: 20, windowMs: 60_000 });
  if (!minute.allowed) return false;
  const hour = await tryPublicRateLimit(ctx, { scope: "promo-check-hour", fingerprint: "all-visitors", maxRequests: 200, windowMs: 3_600_000 });
  return hour.allowed;
}
