import { v } from "convex/values";
import { action, internalMutation, type ActionCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { domainError } from "./security";
import { enforcePublicRateLimit, privacyFingerprint, tryPublicRateLimit } from "./publicAbuse";
import { notifyPlatformAdmins } from "./notificationDelivery";
import { systemMessage } from "../src/lib/i18n/system-messages";

/**
 * Bot challenge (Cloudflare Turnstile) for the two public forms that write
 * without an account: the gym application and the demo request.
 *
 * Inert until `TURNSTILE_SECRET_KEY` is set in the Convex environment. When it
 * is set, verification is mandatory and fails closed. The secret is read only
 * here, sent only to Cloudflare, and never logged or returned.
 *
 * The application entry point is already an action, so it verifies inline. The
 * demo entry point is a mutation (it cannot call the network), so the browser
 * first calls `verify`, which checks the token with Cloudflare and leaves a
 * short-lived one-use marker; the mutation then consumes that marker.
 */

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2048;
const SITEVERIFY_TIMEOUT_MS = 5000;
const MARKER_TTL_MS = 5 * 60 * 1000;
const MARKER_SCOPE = "turnstile_verified";

export const CHALLENGE_FAILED_REASON = "challenge_failed";
export const CHALLENGE_UNAVAILABLE_REASON = "challenge_unavailable";

export function challengeRequired(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

function refuseFailed(): never {
  domainError("VALIDATION_ERROR", "We could not confirm you are a person. Please try again.", { details: { reason: CHALLENGE_FAILED_REASON } });
}

function refuseUnavailable(): never {
  domainError("EXTERNAL_SERVICE_ERROR", "The security check is not available right now. Please try again or email RIVET.", { details: { reason: CHALLENGE_UNAVAILABLE_REASON } });
}

async function tokenDigest(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Asks Cloudflare whether the browser token is genuine. Only the token and the
 * secret are sent. A timeout, a network error, a non-2xx answer or a Cloudflare
 * internal error is "unavailable" (the caller fails closed).
 */
async function siteverify(secret: string, token: string): Promise<"ok" | "invalid" | "unavailable"> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SITEVERIFY_TIMEOUT_MS);
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }).toString(),
      signal: controller.signal,
    });
    if (!response.ok) return "unavailable";
    const body = (await response.json()) as { success?: unknown; "error-codes"?: unknown };
    if (body.success === true) return "ok";
    const codes = Array.isArray(body["error-codes"]) ? body["error-codes"] : [];
    // Configuration faults and Cloudflare's own failures are not the visitor's fault.
    if (codes.some((code) => code === "internal-error" || code === "missing-input-secret" || code === "invalid-input-secret")) return "unavailable";
    return "invalid";
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * While Cloudflare cannot verify (outage or a wrong secret) every applicant is
 * refused, so the operators are told: one console alert an hour and a log line.
 */
export const reportUnavailable = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const { allowed, windowStartedAt } = await tryPublicRateLimit(ctx, { scope: "challenge_down_alert", fingerprint: "platform", maxRequests: 1, windowMs: 3_600_000 });
    if (!allowed) return null;
    console.error("[rivet.public_challenge] security check unavailable; public forms are refusing visitors");
    await notifyPlatformAdmins(ctx, {
      kind: "public_check_unavailable",
      title: "Security check on the public forms is not working",
      titleMessage: systemMessage("communicationCompletion.notifications.securityCheckDown"),
      body: "Cloudflare Turnstile",
      href: "/platform/applications",
      dedupeKey: `public-check-down:${windowStartedAt}`,
    });
    return null;
  },
});

/**
 * Verifies a browser token with Cloudflare. Does nothing when the secret is not
 * configured. Throws a refusal for a missing, invalid, expired or reused token
 * and fails closed when Cloudflare cannot be reached. Actions only.
 */
export async function requireChallenge(ctx: ActionCtx, token: string | undefined): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return;
  const value = token?.trim();
  if (!value || value.length > MAX_TOKEN_LENGTH) refuseFailed();
  const outcome = await siteverify(secret, value);
  if (outcome === "unavailable") {
    // Its own transaction, so the alert survives the refusal below.
    await ctx.runMutation(internal.publicChallenge.reportUnavailable, {});
    refuseUnavailable();
  }
  if (outcome === "invalid") refuseFailed();
}

/** Mutations: spends the marker the `verify` action left for this token. */
export async function consumeChallengeMarker(ctx: MutationCtx, token: string | undefined): Promise<void> {
  if (!challengeRequired()) return;
  const value = token?.trim();
  if (!value || value.length > MAX_TOKEN_LENGTH) refuseFailed();
  const key = await tokenDigest(value);
  const rows = await ctx.db.query("publicRequestIdempotency").withIndex("by_scope_key", (q) => q.eq("scope", MARKER_SCOPE).eq("key", key)).collect();
  const marker = rows.find((row) => row.expiresAt > Date.now());
  for (const row of rows) if (row !== marker) await ctx.db.delete(row._id);
  if (!marker) refuseFailed();
  await ctx.db.delete(marker._id);
}

export const recordVerified = internalMutation({
  args: { tokenDigest: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.insert("publicRequestIdempotency", { scope: MARKER_SCOPE, key: args.tokenDigest, requestHash: "", result: null, createdAt: now, expiresAt: now + MARKER_TTL_MS });
    return null;
  },
});

/**
 * Spent before Cloudflare is called or a marker is stored. Convex gives no
 * caller address, so the budgets are per token (a replayed token) and shared by
 * all visitors. Real demo requests are capped at 60 an hour elsewhere, so these
 * leave room for every genuine visitor and stop a flood.
 */
export const spendVerifyBudget = internalMutation({
  args: { tokenDigest: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforcePublicRateLimit(ctx, { scope: "challenge_verify_token", fingerprint: await privacyFingerprint({ token: args.tokenDigest }), maxRequests: 3, windowMs: MARKER_TTL_MS });
    await enforcePublicRateLimit(ctx, { scope: "challenge_verify_minute", fingerprint: "all-visitors", maxRequests: 20, windowMs: 60_000 });
    await enforcePublicRateLimit(ctx, { scope: "challenge_verify_hour", fingerprint: "all-visitors", maxRequests: 120, windowMs: 3_600_000 });
    return null;
  },
});

/** Public. The browser calls this before the demo request; it returns nothing but success or a refusal. */
export const verify = action({
  args: { token: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    if (!challengeRequired()) return null;
    const value = args.token?.trim();
    if (!value || value.length > MAX_TOKEN_LENGTH) refuseFailed();
    const digest = await tokenDigest(value);
    // Rate limit first: a refused call never reaches Cloudflare or the marker table.
    await ctx.runMutation(internal.publicChallenge.spendVerifyBudget, { tokenDigest: digest });
    await requireChallenge(ctx, value);
    await ctx.runMutation(internal.publicChallenge.recordVerified, { tokenDigest: digest });
    return null;
  },
});
