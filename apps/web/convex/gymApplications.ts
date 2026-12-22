import { v, type Infer } from "convex/values";
import { action, internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { domainError, publicUserId, requirePlatformAdmin } from "./security";
import { notifyPlatformAdmins } from "./notificationDelivery";
import { enqueueOperationalEmail, queueOperatorAlert } from "./operationalEmail";
import { applicantFirstInvoiceReminderEmail, applicantReceivedEmail, applicantReviewEmail, applicationInternalEmail, demoRequestInternalEmail, demoRequestReceivedEmail } from "./gymApplicationEmail";
import { systemMessage } from "../src/lib/i18n/system-messages";
import { enforcePublicRateLimit, privacyFingerprint, tryPromoCheckBudget, tryPublicRateLimit } from "./publicAbuse";
import { checkPromo } from "./platformCommerce";
import { normalizePromoCode } from "./firstPayment";
import { isQuotedPlan, validQuotedPriceMinor } from "./planCatalogue";
import { consumeChallengeMarker, requireChallenge } from "./publicChallenge";

/** Real applications are a handful a day; these only stop a flood. */
const GYM_APPLICATIONS_PER_HOUR = 30;
const GYM_APPLICATIONS_PER_DAY = 100;
/** Changes to a pending application share their own platform budget, so a script that keeps editing cannot use up the real applicants' budget above. */
const GYM_APPLICATION_AMENDMENTS_PER_HOUR = 30;
const GYM_APPLICATION_AMENDMENTS_PER_DAY = 100;
/**
 * The most "we received your demo request" emails RIVET sends in one day, to
 * any addresses. The demo form is public and the visitor chooses the address,
 * so this keeps it from becoming a mailer. The request itself is always
 * saved and the operator is still told; only the acknowledgement is skipped.
 * The owner may change this number.
 */
const DEMO_ACKNOWLEDGEMENTS_PER_DAY = 40;

const billingInterval = v.union(v.literal("monthly"), v.literal("annual"));
const notificationStatus = v.union(v.literal("pending"), v.literal("sent"), v.literal("failed"), v.literal("not_configured"));
const reviewDecision = v.union(v.literal("under_review"), v.literal("approved"), v.literal("rejected"));

const applicationArgs = {
  gymName: v.string(),
  gymAddress: v.string(),
  ownerName: v.string(),
  email: v.string(),
  contactNumber: v.string(),
  plan: v.union(v.literal("Basic"), v.literal("Pro")),
  billingInterval: v.optional(billingInterval),
  idempotencyKey: v.optional(v.string()),
  editSession: v.optional(v.string()),
  website: v.optional(v.string()),
  /** The language the applicant applied in; their own copies follow it. */
  language: v.optional(v.union(v.literal("en"), v.literal("ar"))),
  /** Launch offers. (`website` above is the bot trap; this is the real add-on.) */
  websiteRequested: v.optional(v.boolean()),
  promoCode: v.optional(v.string()),
};

const onFileChoices = v.object({ plan: v.string(), billingInterval });

const applicationResult = v.object({
  applicationId: v.string(),
  status: v.union(v.literal("pending"), v.literal("under_review"), v.literal("approved"), v.literal("rejected")),
  notificationStatus,
  submittedAt: v.string(),
  duplicate: v.boolean(),
  change: v.optional(v.union(v.literal("updated"), v.literal("locked"))),
  onFile: v.optional(onFileChoices),
});

type ApplicationInput = {
  gymName: string;
  gymAddress: string;
  ownerName: string;
  email: string;
  contactNumber: string;
  plan: "Basic" | "Starter" | "Growth" | "Pro" | "Enterprise";
  billingInterval?: "monthly" | "annual";
  idempotencyKey?: string;
  website?: string;
  websiteRequested?: boolean;
  promoCode?: string;
};

type ApplicationResult = {
  applicationId: string;
  status: "pending" | "under_review" | "approved" | "rejected";
  notificationStatus: "pending" | "sent" | "failed" | "not_configured";
  submittedAt: string;
  duplicate: boolean;
  change?: "updated" | "locked";
  onFile?: { plan: string; billingInterval: "monthly" | "annual" };
};

type ReviewResult = {
  applicationId: string;
  gymName: string;
  gymAddress?: string;
  ownerName: string;
  email: string;
  plan: "Basic" | "Starter" | "Growth" | "Pro" | "Enterprise";
  billingInterval: "monthly" | "annual";
  status: "under_review" | "approved" | "rejected";
  reviewNotificationStatus: "pending" | "sent" | "failed" | "not_configured";
  reviewNotificationError?: string;
  submittedAt: string;
  updatedAt: string;
  reviewedAt?: string;
  reviewedBy: string;
  reviewNotes?: string;
};

function clean(value: string, label: string, maxLength: number, minLength = 2): string {
  const result = value.trim().replace(/\s+/g, " ");
  if (result.length < minLength || result.length > maxLength) throw new Error(`INVALID_${label.toUpperCase()}`);
  return result;
}

function cleanEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("INVALID_EMAIL");
  return email;
}

/**
 * The inbox an address delivers to, for throttling only. Most providers ignore
 * a "+tag" in the local part, and Gmail also ignores dots, so
 * "a.b+1@gmail.com" and "ab@gmail.com" reach the same person.
 */
function throttleInbox(email: string): string {
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1) === "googlemail.com" ? "gmail.com" : email.slice(at + 1);
  const local = email.slice(0, at).split("+")[0] ?? "";
  return `${domain === "gmail.com" ? local.replaceAll(".", "") : local}@${domain}`;
}

// A walkthrough never creates an application, account, trial or email subscription.
export const requestDemo = mutation({
  args: {
    name: v.string(), gym: v.string(), email: v.string(), website: v.string(),
    language: v.union(v.literal("en"), v.literal("ar")),
    interest: v.union(v.literal("all"), v.literal("sales"), v.literal("payments"), v.literal("desk"), v.literal("renewals")),
    /** The browser's bot-check token; required (and spent once) only when TURNSTILE_SECRET_KEY is set. */
    challengeToken: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (args.website || ![args.name, args.gym].every(value => value.trim() && value.length <= 100)
      || args.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.email.trim())) {
      domainError("VALIDATION_ERROR", "Check the demo request fields.");
    }
    await consumeChallengeMarker(ctx, args.challengeToken);
    const email = cleanEmail(args.email);
    const details = {
      name: clean(args.name, "name", 100, 1),
      gym: clean(args.gym, "gym", 100, 1),
      email, interest: args.interest, language: args.language,
    };
    const fingerprint = await privacyFingerprint(details);
    const previous = await ctx.db.query("demoRequests").withIndex("by_fingerprint", q => q.eq("fingerprint", fingerprint)).order("desc").first();
    if (previous && Date.now() - previous._creationTime < 86400000) return null;
    await enforcePublicRateLimit(ctx, { scope: "demo", fingerprint: await privacyFingerprint(throttleInbox(email)), maxRequests: 3, windowMs: 3600000 });
    await enforcePublicRateLimit(ctx, { scope: "demo_total", fingerprint: "platform", maxRequests: 60, windowMs: 3600000 });
    // The acknowledgement goes to an address the visitor typed, so it is
    // limited: one per inbox a day, and a daily total. The request is saved and
    // the operator notified either way.
    const acknowledgeInbox = await tryPublicRateLimit(ctx, { scope: "demo_ack_inbox", fingerprint: await privacyFingerprint(throttleInbox(email)), maxRequests: 1, windowMs: 86_400_000 });
    const acknowledge = acknowledgeInbox.allowed
      && (await tryPublicRateLimit(ctx, { scope: "demo_ack_total_day", fingerprint: "platform", maxRequests: DEMO_ACKNOWLEDGEMENTS_PER_DAY, windowMs: 86_400_000 })).allowed;
    const id = await ctx.db.insert("demoRequests", { ...details, fingerprint });
    await notifyPlatformAdmins(ctx, {
      kind: "demo_request", title: "New demo request", body: details.gym,
      titleMessage: systemMessage("communicationCompletion.notifications.demoAlert"),
      href: "/platform/applications?demos=1", dedupeKey: `demo:${id}`,
    });
    // The bell above is only seen if an operator has the console open: RIVET's
    // inbox gets the lead too, and the visitor gets the confirmation the form
    // promised. Same recipients and switch as gym applications.
    const demoValues = { name: details.name, gym: details.gym, email, interest: details.interest, language: details.language };
    if (acknowledge) await enqueueOperationalEmail(ctx, {
      kind: "demo_request_received_applicant",
      templateVersion: "demo-request-received-v2",
      language: details.language,
      recipientReference: email,
      recipientEmail: email,
      dedupeKey: `demo-request-received-applicant:${id}`,
      relatedEntityType: "demo_request",
      relatedEntityPublicId: String(id),
      ...demoRequestReceivedEmail(demoValues),
    });
    const internalCopy = demoRequestInternalEmail(demoValues, process.env.RIVET_SITE_URL);
    const internalRecipients = recipientList(process.env.RIVET_APPLICATION_RECIPIENTS);
    for (const [index, recipient] of (internalRecipients.length > 0 ? internalRecipients : [undefined]).entries()) {
      await enqueueOperationalEmail(ctx, {
        kind: "demo_request_internal",
        templateVersion: "demo-request-internal-v1",
        recipientReference: recipient ?? "platform-applications",
        recipientEmail: recipient,
        dedupeKey: `demo-request-internal:${id}:${index}`,
        relatedEntityType: "demo_request",
        relatedEntityPublicId: String(id),
        ...internalCopy,
      });
    }
    return null;
  },
});

export const demos = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatformAdmin(ctx);
    const rows = await ctx.db.query("demoRequests").order("desc").take(50);
    return rows.map(({ name, gym, email, interest, language, _creationTime }) =>
      ({ name, gym, email, interest, language, submittedAt: new Date(_creationTime).toISOString() }));
  },
});

function cleanPhone(value: string): string {
  const phone = value.trim().replace(/\s+/g, " ");
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15 || phone.length > 40) throw new Error("INVALID_CONTACT_NUMBER");
  return phone;
}

/**
 * Formatting is presentation; throttling must use one stable phone identity.
 * Preserve a leading international `+`, accept `00` as its E.164 equivalent,
 * and otherwise retain digits only because a local number has no safe country
 * code to infer here.
 */
function canonicalPhone(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  return digits;
}

/**
 * The name part of the duplicate key. Letters and digits of every script are
 * kept: stripping to a-z0-9 turned every Arabic name into "gym", so two
 * different Arabic-named gyms from one email looked like the same application.
 */
function slug(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "gym";
}

type ApplicationChoices = { plan: string; billingInterval: "monthly" | "annual"; promoCode?: string; websiteRequested: boolean };

function sameChoices(left: ApplicationChoices, right: ApplicationChoices): boolean {
  return left.plan === right.plan && left.billingInterval === right.billingInterval && (left.promoCode ?? "") === (right.promoCode ?? "") && left.websiteRequested === right.websiteRequested;
}

/** The calendar day (UTC) of a time, as a key part for "once a day" limits. */
function utcDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

function inputValues(args: ApplicationInput) {
  const gymName = clean(args.gymName, "gym_name", 120);
  const gymAddress = clean(args.gymAddress, "gym_address", 300, 5);
  const ownerName = clean(args.ownerName, "owner_name", 160);
  const email = cleanEmail(args.email);
  const contactNumber = cleanPhone(args.contactNumber);
  return { gymName, gymAddress, ownerName, email, contactNumber, canonicalContactNumber: canonicalPhone(contactNumber), plan: args.plan, billingInterval: args.billingInterval ?? "monthly" };
}

const createResult = v.union(
  v.object({
    applicationDocumentId: v.id("gymApplications"),
    applicationId: v.string(),
    status: v.union(v.literal("pending"), v.literal("under_review"), v.literal("approved"), v.literal("rejected")),
    notificationStatus,
    submittedAt: v.number(),
    duplicate: v.boolean(),
    /** A repeat submission: "updated" changed a pending application, "locked" left a reviewed one as it was. */
    change: v.optional(v.union(v.literal("updated"), v.literal("locked"))),
    /** The plan and billing on file after a repeat submission. */
    onFile: v.optional(onFileChoices),
    amendedAt: v.optional(v.number()),
    /** The details on file, which an "updated" email is built from. */
    stored: v.optional(v.object({ gymName: v.string(), gymAddress: v.string(), ownerName: v.string(), email: v.string(), contactNumber: v.string() })),
  }),
  // A refused promo code is a result, not a thrown error: a throw would roll
  // back the guard counters written above it, so failed guesses would never
  // be counted. `submit` turns this into the visitor's validation error.
  v.object({ promoRejected: v.literal(true) }),
  // The shared promo-check budget is used up: the application can still be sent without the code.
  v.object({ promoCheckUnavailable: v.literal(true) }),
  // A platform-wide cap was reached. Also a result, so that the operator alert
  // written with it is kept; `submit` turns it into the "busy" answer.
  v.object({ platformBusy: v.literal(true) }),
);
type CreateResult = Infer<typeof createResult>;

/**
 * Stores a public application without creating a Clerk account, tenant, or
 * gym membership. This is internal so the public entry point is the action
 * below, which can also deliver notifications without exposing the table.
 */
export const create = internalMutation({
  args: applicationArgs,
  returns: createResult,
  handler: async (ctx, args): Promise<CreateResult> => {
    const values = inputValues(args);
    // The contact information on the form is public knowledge. A separate
    // random, tab-scoped capability authorizes changes, never the retry key.
    const editSessionHash = args.editSession && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(args.editSession)
      ? await privacyFingerprint({ scope: "application_edit", session: args.editSession })
      : undefined;
    const requestHash = await privacyFingerprint({
      scope: "gym_application",
      ...(editSessionHash ? { editSessionHash } : {}),
      gymName: slug(values.gymName),
      gymAddress: values.gymAddress,
      ownerName: values.ownerName,
      email: values.email,
      contactNumber: values.canonicalContactNumber,
      plan: values.plan,
      billingInterval: values.billingInterval,
      ...(args.websiteRequested ? { websiteRequested: true } : {}),
      ...(args.promoCode ? { promoCode: normalizePromoCode(args.promoCode) } : {}),
    });
    const idempotencyKey = args.idempotencyKey?.trim();
    if (idempotencyKey) {
      if (idempotencyKey.length > 200) domainError("VALIDATION_ERROR", "The application request could not be processed.");
      const existingRequests = await ctx.db.query("publicRequestIdempotency").withIndex("by_scope_key", (q) => q.eq("scope", "gym_application").eq("key", idempotencyKey)).collect();
      const existingRequest = existingRequests.find((row) => row.expiresAt > Date.now());
      if (existingRequest) {
        if (existingRequest.requestHash !== requestHash) domainError("CONFLICT", "This application request has already been used.");
        const previous = existingRequest.result as { applicationDocumentId: Id<"gymApplications">; applicationId: string; status: ApplicationResult["status"]; notificationStatus: ApplicationResult["notificationStatus"]; submittedAt: number };
        // Remove stale rows left by an older non-unique implementation while
        // retaining the active replay record.
        await Promise.all(existingRequests.filter((row) => row._id !== existingRequest._id && row.expiresAt <= Date.now()).map((row) => ctx.db.delete(row._id)));
        return { ...previous, duplicate: true };
      }
      if (existingRequests.length > 0) {
        // Delete expired rows before a replacement insert. Convex indexes are
        // not unique constraints, so leaving the old row would make the next
        // lookup ambiguous after enough retries.
        await Promise.all(existingRequests.map((row) => ctx.db.delete(row._id)));
      }
    }
    // Keyed on the inbox alone: the applicant's copy goes to this address, so
    // a new phone number on each request must not open a fresh window and let
    // one script mail the same person again and again.
    await enforcePublicRateLimit(ctx, {
      scope: "gym_application",
      fingerprint: await privacyFingerprint({ inbox: throttleInbox(values.email) }),
      maxRequests: 5,
      windowMs: 60 * 60 * 1000,
    });
    const baseKey = `${values.email}::${slug(values.gymName)}`;
    const matches = await ctx.db
      .query("gymApplications")
      .withIndex("by_application_key", (q) => q.eq("applicationKey", baseKey))
      .collect();
    const existing = matches.find((row) => row.status !== "rejected");
    if (existing) {
      const duplicate = {
        applicationDocumentId: existing._id,
        applicationId: existing.publicId,
        status: existing.status,
        notificationStatus: existing.notificationStatus,
        submittedAt: existing.submittedAt,
        duplicate: true,
      };
      // Check before comparing choices so a different visitor cannot
      // learn which plan, promo or interval was submitted, even by guessing.
      if (!editSessionHash || existing.editSessionHash !== editSessionHash) {
        return { ...duplicate, change: "locked" as const };
      }
      const onFile: ApplicationChoices = { plan: existing.plan, billingInterval: existing.billingInterval ?? "monthly", ...(existing.promoCode ? { promoCode: existing.promoCode } : {}), websiteRequested: existing.websiteRequested === true };
      const requested: ApplicationChoices = { plan: values.plan, billingInterval: values.billingInterval, ...(normalizePromoCode(args.promoCode) ? { promoCode: normalizePromoCode(args.promoCode) } : {}), websiteRequested: args.websiteRequested === true };
      if (sameChoices(onFile, requested)) return duplicate;
      // Once a human has approved the application the plan and price are
      // settled with them, so a new request cannot quietly change what the
      // first invoice will charge. The applicant is told what is on file.
      if (existing.status !== "pending" && existing.status !== "under_review") {
        return { ...duplicate, change: "locked" as const, onFile: { plan: onFile.plan, billingInterval: onFile.billingInterval } };
      }
      const amendedAt = Date.now();
      if (requested.promoCode) {
        if (!(await tryPromoCheckBudget(ctx))) return { promoCheckUnavailable: true as const };
        const promo = await checkPromo(ctx, requested.promoCode, values.plan, amendedAt);
        if (!promo.valid) return { promoRejected: true as const };
      }
      // A change costs the platform budget too, not only the inbox's own: the
      // edit key is whoever applied first, so without this one script could keep
      // changing many applications and mailing many addresses.
      const amendHour = await tryPublicRateLimit(ctx, { scope: "gym_application_amend_total_hour", fingerprint: "platform", maxRequests: GYM_APPLICATION_AMENDMENTS_PER_HOUR, windowMs: 60 * 60 * 1000 });
      if (!amendHour.allowed) return { platformBusy: true as const };
      const amendDay = await tryPublicRateLimit(ctx, { scope: "gym_application_amend_total_day", fingerprint: "platform", maxRequests: GYM_APPLICATION_AMENDMENTS_PER_DAY, windowMs: 24 * 60 * 60 * 1000 });
      if (!amendDay.allowed) return { platformBusy: true as const };
      await ctx.db.patch(existing._id, {
        plan: values.plan,
        billingInterval: values.billingInterval,
        websiteRequested: requested.websiteRequested ? true : undefined,
        promoCode: requested.promoCode,
        updatedAt: amendedAt,
      });
      await notifyPlatformAdmins(ctx, {
        kind: "application_updated",
        title: "Applicant changed their application",
        body: `${existing.gymName} · ${values.plan}, ${values.billingInterval}`,
        href: `/platform/applications?application=${existing.publicId}`,
        // One notice per application per day; later changes that day are saved only.
        dedupeKey: `gym-application-updated:${existing.publicId}:${utcDay(amendedAt)}`,
      });
      const amended = {
        ...duplicate, change: "updated" as const, onFile: { plan: values.plan, billingInterval: values.billingInterval }, amendedAt,
        stored: { gymName: existing.gymName, gymAddress: existing.gymAddress ?? values.gymAddress, ownerName: existing.ownerName, email: existing.email, contactNumber: existing.contactNumber },
      };
      // Replaying a lost confirmation must not overwrite a more recent amendment.
      if (idempotencyKey) await ctx.db.insert("publicRequestIdempotency", {
        scope: "gym_application", key: idempotencyKey, requestHash, result: amended,
        createdAt: amendedAt, expiresAt: amendedAt + 365 * 86_400_000,
      });
      return amended;
    }

    const now = Date.now();
    // A code is checked when the gym applies, so a mistyped one is caught on
    // the form. It is checked again, and priced, when the gym is set up. Every
    // check, right or wrong, spends the same shared budget as the form's
    // "Apply" button, and a refused code returns instead of throwing so that
    // the spent budget is kept (SEC-02).
    const promoCode = normalizePromoCode(args.promoCode);
    if (promoCode) {
      if (!(await tryPromoCheckBudget(ctx))) return { promoCheckUnavailable: true as const };
      const promo = await checkPromo(ctx, promoCode, values.plan, now);
      if (!promo.valid) return { promoRejected: true as const };
    }
    // Whole-platform ceilings. The per-inbox limit above stops one address;
    // these stop a script that uses a new address on every request from
    // growing the table, the operator queue and the RIVET mail volume without
    // bound. They are spent only by an application that is actually stored.
    // Reaching a cap is a result, not a throw, so the operator alert written
    // here commits. One alert per window, so a bot cannot flood the bell.
    for (const cap of [
      { scope: "gym_application_total_hour", label: "hour", maxRequests: GYM_APPLICATIONS_PER_HOUR, windowMs: 60 * 60 * 1000 },
      { scope: "gym_application_total_day", label: "day", maxRequests: GYM_APPLICATIONS_PER_DAY, windowMs: 24 * 60 * 60 * 1000 },
    ]) {
      const spent = await tryPublicRateLimit(ctx, { scope: cap.scope, fingerprint: "platform", maxRequests: cap.maxRequests, windowMs: cap.windowMs });
      if (spent.allowed) continue;
      await notifyPlatformAdmins(ctx, {
        kind: "application_cap_reached",
        title: "Applications are paused for now",
        body: `The form reached its limit of ${cap.maxRequests} applications in one ${cap.label}. Real applicants are being asked to email RIVET. Check for a bot.`,
        href: "/platform/applications",
        dedupeKey: `gym-application-cap:${cap.label}:${spent.windowStartedAt}`,
      });
      return { platformBusy: true as const };
    }
    const publicId = crypto.randomUUID();
    const applicationDocumentId = await ctx.db.insert("gymApplications", {
      publicId,
      // Rejected applications are history. Keep every attempt indexed under
      // the same key so a second submission after rejection still deduplicates.
      applicationKey: baseKey,
      ...(editSessionHash ? { editSessionHash } : {}),
      gymName: values.gymName,
      gymAddress: values.gymAddress,
      ownerName: values.ownerName,
      email: values.email,
      contactNumber: values.contactNumber,
      plan: values.plan,
      billingInterval: values.billingInterval,
      ...(args.language ? { language: args.language } : {}),
      ...(args.websiteRequested ? { websiteRequested: true } : {}),
      ...(promoCode ? { promoCode } : {}),
      status: "pending",
      notificationStatus: "pending",
      submittedAt: now,
      updatedAt: now,
    });
    await notifyPlatformAdmins(ctx, {
      kind: "application_awaiting_review",
      title: "Gym application awaiting review",
      body: `${values.gymName} · ${values.plan}`,
      titleMessage: systemMessage("communicationCompletion.notifications.applicationAwaitingReview"),
      bodyMessage: systemMessage("communicationCompletion.notifications.facts2", { a: values.gymName, b: values.plan }),
      href: `/platform/applications?application=${publicId}`,
      dedupeKey: `gym-application:${publicId}`,
    });
    if (idempotencyKey) {
      await ctx.db.insert("publicRequestIdempotency", {
        scope: "gym_application",
        key: idempotencyKey,
        requestHash,
        result: { applicationDocumentId, applicationId: publicId, status: "pending", notificationStatus: "pending", submittedAt: now },
        createdAt: now,
        expiresAt: now + 365 * 86_400_000,
      });
    }
    return { applicationDocumentId, applicationId: publicId, status: "pending" as const, notificationStatus: "pending" as const, submittedAt: now, duplicate: false };
  },
});

export const markNotification = internalMutation({
  args: {
    applicationId: v.id("gymApplications"),
    status: notificationStatus,
    error: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.applicationId, {
      notificationStatus: args.status,
      notificationError: args.error,
      updatedAt: Date.now(),
    });
    return undefined;
  },
});

const reviewArgs = {
  applicationId: v.string(),
  decision: reviewDecision,
  note: v.optional(v.string()),
  /** Approving an Enterprise application records its quoted monthly price. */
  quotedPriceMinor: v.optional(v.number()),
  correlationId: v.string(),
};

/**
 * Changes the review state and writes an immutable platform audit event before
 * any external email is attempted. The action below owns the Resend call.
 */
export const reviewRecord = internalMutation({
  args: reviewArgs,
  returns: v.any(),
  handler: async (ctx, args) => {
    const admin = await requirePlatformAdmin(ctx, args.correlationId);
    const application = await ctx.db
      .query("gymApplications")
      .withIndex("by_public_id", (q) => q.eq("publicId", args.applicationId))
      .unique();
    if (!application) domainError("NOT_FOUND", "Gym application not found.", { correlationId: args.correlationId });
    // An approved application whose provisioning failed permanently and
    // created no workspace is a dead end; rejecting it is the only way to
    // clear it from the operator queue. Every other finalized state stays
    // immutable.
    const provisioningDeadEnd = application.status === "approved"
      && args.decision === "rejected"
      && application.provisioningStatus === "failed"
      && !application.provisionedOrganizationId;
    if ((application.status === "approved" && !provisioningDeadEnd) || application.status === "rejected") {
      domainError("VALIDATION_ERROR", "This gym application has already been finalized.", { correlationId: args.correlationId });
    }

    const note = args.note?.trim() || undefined;
    if (args.decision === "rejected" && !note) {
      domainError("VALIDATION_ERROR", "Add a reason before rejecting an application.", {
        correlationId: args.correlationId,
        fieldErrors: { note: ["Required when rejecting an application"] },
      });
    }

    // Enterprise is sold by quote, so approving one fixes the price the gym
    // will be billed. Other plans use the published catalogue.
    const quotedPriceMinor = args.decision === "approved" && isQuotedPlan(application.plan)
      ? validQuotedPriceMinor(args.quotedPriceMinor ?? application.quotedPriceMinor)
      : undefined;
    if (args.decision === "approved" && isQuotedPlan(application.plan) && quotedPriceMinor === undefined) {
      domainError("VALIDATION_ERROR", "Enter the monthly price you quoted this Enterprise gym.", {
        correlationId: args.correlationId,
        fieldErrors: { quotedPriceMinor: ["Required for Enterprise"] },
      });
    }

    const now = Date.now();
    const reviewNotificationStatus = args.decision === "under_review" ? "not_configured" : "pending";
    const nextReviewNotes = note ?? application.reviewNotes;
    await ctx.db.patch(application._id, {
      status: args.decision,
      reviewNotificationStatus,
      reviewNotificationError: undefined,
      reviewedAt: args.decision === "under_review" ? undefined : now,
      reviewedBy: admin.user.fullName,
      reviewNotes: nextReviewNotes,
      ...(quotedPriceMinor !== undefined ? { quotedPriceMinor } : {}),
      // Rejecting a provisioning dead end clears the failure so the operator
      // queue and overview stop flagging an application that can never ship.
      ...(provisioningDeadEnd ? {
        provisioningStatus: undefined,
        provisioningCheckpoint: undefined,
        provisioningOutcome: undefined,
        provisioningError: undefined,
        provisioningStartedAt: undefined,
      } : {}),
      updatedAt: now,
    });
    await ctx.db.insert("platformAuditEvents", {
      publicId: crypto.randomUUID(),
      actorUserId: admin.user._id,
      actorPublicId: publicUserId(admin.user),
      actorName: admin.user.fullName,
      action: `gym_application.${args.decision}`,
      entityType: "gym_application",
      entityPublicId: application.publicId,
      entityLabel: application.gymName,
      summary: `${args.decision === "under_review" ? "Moved to review" : args.decision === "approved" ? "Approved" : "Rejected"} gym application for ${application.gymName}`,
      reason: note,
      before: { status: application.status },
      after: { status: args.decision, plan: application.plan, ...(quotedPriceMinor !== undefined ? { quotedPriceMinor } : {}) },
      correlationId: args.correlationId,
      occurredAt: now,
    });

    const recordedQuote = quotedPriceMinor ?? application.quotedPriceMinor;
    return {
      applicationDocumentId: application._id,
      applicantLanguage: application.language,
      applicationId: application.publicId,
      gymName: application.gymName,
      gymAddress: application.gymAddress,
      ownerName: application.ownerName,
      email: application.email,
      plan: application.plan,
      billingInterval: application.billingInterval ?? "monthly",
      ...(recordedQuote !== undefined ? { quotedPriceMinor: recordedQuote } : {}),
      status: args.decision,
      reviewNotificationStatus,
      reviewNotificationError: undefined,
      submittedAt: new Date(application.submittedAt).toISOString(),
      updatedAt: new Date(now).toISOString(),
      reviewedAt: args.decision === "under_review" ? undefined : new Date(now).toISOString(),
      reviewedBy: admin.user.fullName,
      reviewNotes: nextReviewNotes,
    };
  },
});

/** An approved application that still has no workspace after this long is flagged to the operators. */
const UNPROVISIONED_APPROVAL_ALERT_MS = 4 * 60 * 60 * 1000;
/** Most applications one hourly pass may alert about, so a backlog cannot flood the inbox. */
const UNPROVISIONED_APPROVAL_ALERTS_PER_RUN = 20;

/** A first invoice still unpaid this long after approval gets one reminder. */
const FIRST_INVOICE_REMINDER_MS = 14 * 24 * 60 * 60 * 1000;
/** Approvals older than this are closed without a reminder, so the first run does not email old applicants. */
const FIRST_INVOICE_REMINDER_LATEST_MS = 30 * 24 * 60 * 60 * 1000;
/** Most applications one hourly pass looks at. */
const FIRST_INVOICE_CHECKS_PER_RUN = 25;

/**
 * Owner decision (ONB-09): 14 days after approval, a gym whose first invoice
 * is still unpaid gets one reminder email, and the operators one alert. Nothing
 * is cancelled, deleted or released. A payment waiting for RIVET to check it is
 * looked at again later. Approvals older than 30 days are marked without
 * sending anything. An application is marked once nothing is left to do,
 * so each pass reads only the ones still open.
 */
async function remindUnpaidFirstInvoices(ctx: MutationCtx, now: number): Promise<void> {
  const candidates = await ctx.db.query("gymApplications").withIndex("by_first_invoice_follow_up", (q) =>
    q.eq("status", "approved").eq("provisioningStatus", "completed").eq("firstInvoiceFollowUpAt", undefined).lte("reviewedAt", now - FIRST_INVOICE_REMINDER_MS))
    .take(FIRST_INVOICE_CHECKS_PER_RUN);
  for (const application of candidates) {
    const done = () => ctx.db.patch(application._id, { firstInvoiceFollowUpAt: now });
    if ((application.reviewedAt ?? 0) < now - FIRST_INVOICE_REMINDER_LATEST_MS) { await done(); continue; }
    const organization = application.provisionedOrganizationId
      ? await ctx.db.query("organizations").withIndex("by_public_id", (q) => q.eq("publicId", application.provisionedOrganizationId!)).unique()
      : null;
    if (!organization || organization.status !== "pending_payment" || organization.archivedAt !== undefined) { await done(); continue; }
    const rows = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "platformInvoice")).take(50);
    const invoice = rows.find((row) => {
      const value = row.data as Record<string, unknown>;
      return value.firstPayment === true && value.status !== "void";
    });
    if (!invoice) continue;
    const value = invoice.data as Record<string, unknown>;
    if (!["open", "past_due", "failed"].includes(String(value.status))) { await done(); continue; }
    // The owner says they paid and RIVET has not answered: not their turn.
    if ((value.paymentClaim as { status?: unknown } | undefined)?.status === "submitted") continue;

    const email = applicantFirstInvoiceReminderEmail({
      gymName: application.gymName,
      ownerName: application.ownerName,
      invoiceNumber: invoice.publicId,
      amountMinor: typeof value.amountMinor === "number" ? value.amountMinor : 0,
      currency: typeof value.currency === "string" ? value.currency : organization.currency,
      dueAt: typeof value.dueAt === "string" ? value.dueAt : undefined,
      siteUrl: process.env.RIVET_SITE_URL,
      timeZone: organization.timezone,
    }, application.language ?? "en");
    // The invoice-reminder kind is required mail, so it does not wait for the
    // gym's own email settings.
    await enqueueOperationalEmail(ctx, {
      organizationId: organization._id,
      kind: "platform_invoice_reminder",
      templateVersion: "first-invoice-reminder-v1",
      language: application.language ?? "en",
      recipientReference: application.publicId,
      recipientEmail: application.email,
      relatedEntityType: "platform_invoice",
      relatedEntityPublicId: invoice.publicId,
      subject: email.subject,
      html: email.html,
      text: email.text,
      dedupeKey: `first-invoice-reminder:${application.publicId}`,
    });
    await notifyPlatformAdmins(ctx, {
      organizationId: organization._id,
      kind: "platform_first_invoice_unpaid",
      title: "A new gym has not paid its first invoice",
      body: `${application.gymName} · ${invoice.publicId}`,
      titleMessage: systemMessage("communicationCompletion.notifications.firstInvoiceUnpaidTitle"),
      bodyMessage: systemMessage("communicationCompletion.notifications.facts2", { a: application.gymName, b: invoice.publicId }),
      href: `/platform/billing?invoice=${invoice.publicId}`,
      dedupeKey: `first-invoice-unpaid:${application.publicId}`,
    });
    await queueOperatorAlert(ctx, {
      kind: "platform_first_invoice_unpaid_internal",
      dedupeKey: `first-invoice-unpaid-internal:${application.publicId}`,
      subject: `First invoice not paid · ${application.gymName}`,
      headline: "A new gym has not paid its first invoice",
      paragraphs: [
        `${application.gymName} was approved more than 14 days ago and the first invoice is still unpaid. The owner was sent one reminder.`,
        "Nothing is cancelled or released. Contact the owner if needed.",
      ],
      rows: [
        { label: "Gym", value: application.gymName, strong: true },
        { label: "Owner email", value: application.email, mono: true },
        { label: "Phone", value: application.contactNumber, mono: true },
        { label: "Invoice", value: invoice.publicId, mono: true },
      ],
      consolePath: `/platform/billing?invoice=${invoice.publicId}`,
      buttonLabel: "Open the invoice",
      relatedEntityType: "platform_invoice",
      relatedEntityPublicId: invoice.publicId,
    });
    await done();
  }
}

/**
 * Approving an application only sends the applicant "approved"; the operator
 * sets the gym up in a separate step (a documented choice, docs/05). Nothing
 * else notices if that step is forgotten, so the applicant would wait with no
 * access and nobody told. This hourly pass raises one in-app alert and one
 * operator email per application per day until the workspace exists.
 */
export const alertUnprovisionedApprovals = internalMutation({
  args: {},
  returns: v.object({ alerted: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const day = Math.floor(now / 86_400_000);
    // Skip completed and already-alerted applications in the index. The next
    // hour must reach the rest of the backlog even if the first 20 stay open.
    const candidates = await Promise.all(([undefined, "not_started", "failed", "in_progress"] as const).map(status =>
      ctx.db.query("gymApplications").withIndex("by_setup_alert", q =>
        q.eq("status", "approved").eq("provisioningStatus", status).lt("lastSetupAlertDay", day))
        .take(UNPROVISIONED_APPROVAL_ALERTS_PER_RUN)));
    const stale = candidates.flat()
      .filter(row => now - (row.reviewedAt ?? row.updatedAt) >= UNPROVISIONED_APPROVAL_ALERT_MS &&
        (row.provisioningStatus !== "in_progress" || now - (row.provisioningStartedAt ?? row.updatedAt) >= UNPROVISIONED_APPROVAL_ALERT_MS))
      .sort((a, b) => (a.lastSetupAlertDay ?? -1) - (b.lastSetupAlertDay ?? -1) || a.submittedAt - b.submittedAt)
      .slice(0, UNPROVISIONED_APPROVAL_ALERTS_PER_RUN);
    for (const row of stale) {
      await ctx.db.patch(row._id, { lastSetupAlertDay: day });
      const waitedHours = Math.floor((now - (row.reviewedAt ?? row.updatedAt)) / 3_600_000);
      await notifyPlatformAdmins(ctx, {
        kind: "application_unprovisioned",
        title: "Approved gym has no workspace yet",
        body: `${row.gymName} · approved ${waitedHours} hours ago`,
        href: `/platform/applications?application=${row.publicId}&tab=workspace`,
        dedupeKey: `gym-application-unprovisioned:${row.publicId}:${day}`,
      });
      await queueOperatorAlert(ctx, {
        kind: "platform_approval_unprovisioned_internal",
        dedupeKey: `gym-application-unprovisioned-internal:${row.publicId}:${day}`,
        subject: `Approved gym waiting for setup · ${row.gymName}`,
        headline: "An approved gym has no workspace yet",
        paragraphs: [
          `${row.gymName} was approved ${waitedHours} hours ago and workspace setup is still incomplete. Check its current status before retrying.`,
          "Open the application and provision the workspace.",
        ],
        rows: [
          { label: "Gym", value: row.gymName, strong: true },
          { label: "Owner email", value: row.email, mono: true },
          { label: "Setup status", value: row.provisioningStatus ?? "not started" },
        ],
        consolePath: `/platform/applications?application=${row.publicId}&tab=workspace`,
        buttonLabel: "Open the application",
        relatedEntityType: "gym_application",
        relatedEntityPublicId: row.publicId,
      });
    }
    // The same hourly pass follows up first invoices left unpaid.
    await remindUnpaidFirstInvoices(ctx, now);
    return { alerted: stale.length };
  },
});

export const markReviewNotification = internalMutation({
  args: {
    applicationId: v.id("gymApplications"),
    status: notificationStatus,
    error: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.applicationId, {
      reviewNotificationStatus: args.status,
      reviewNotificationError: args.error,
      updatedAt: Date.now(),
    });
    return undefined;
  },
});

function recipientList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item, index, all) => item && all.indexOf(item) === index);
}

/**
 * Public application entry point. The database write happens before email
 * delivery, so a temporary provider failure never loses a lead.
 */
export const submit = action({
  args: { ...applicationArgs, challengeToken: v.optional(v.string()) },
  returns: applicationResult,
  handler: async (ctx, input): Promise<ApplicationResult> => {
    const { challengeToken, ...args } = input;
    // A hidden field catches unsophisticated automated form submissions. It
    // intentionally returns the same generic success shape without creating
    // a lead, logging raw input, or revealing which field was detected.
    if (args.website?.trim()) {
      return { applicationId: crypto.randomUUID(), status: "pending", notificationStatus: "pending", submittedAt: new Date().toISOString(), duplicate: false };
    }
    // Mandatory when TURNSTILE_SECRET_KEY is set; nothing happens otherwise.
    await requireChallenge(ctx, challengeToken);
    const created = await ctx.runMutation(internal.gymApplications.create, args);
    if ("platformBusy" in created) {
      // The form shows "temporarily unavailable, email RIVET".
      domainError("EXTERNAL_SERVICE_ERROR", "Applications are temporarily unavailable.", { details: { reason: "applications_busy" } });
    }
    if ("promoCheckUnavailable" in created) {
      domainError("VALIDATION_ERROR", "This promo code could not be checked right now.", { fieldErrors: { promoCode: ["check_unavailable"] } });
    }
    if ("promoRejected" in created) {
      // One answer for every kind of refusal (unknown, paused, expired, used
      // up, wrong plan): the form must not tell a stranger that a code exists.
      domainError("VALIDATION_ERROR", "This promo code cannot be used.", { fieldErrors: { promoCode: ["not_found"] } });
    }
    if (created.change === "locked") {
      return { applicationId: created.applicationId, status: created.status, notificationStatus: created.notificationStatus, submittedAt: new Date(created.submittedAt).toISOString(), duplicate: true, change: "locked", ...(created.onFile ? { onFile: created.onFile } : {}) };
    }
    if (created.change === "updated") {
      // The first confirmation named the old choices; send the new ones.
      // Built from the details on file: only plan, billing, promo and website
      // are changed by an edit, so a different address, name or phone typed
      // now must not appear in the confirmation.
      const stored = created.stored;
      const updatedValues = { ...inputValues(args), ...(stored ?? {}), websiteRequested: args.websiteRequested === true, promoCode: normalizePromoCode(args.promoCode) || undefined };
      const updatedLanguage = args.language ?? "en";
      await ctx.runMutation(internal.operationalEmail.enqueue, {
        kind: "gym_application_received_applicant",
        templateVersion: "gym-application-received-v3",
        language: updatedLanguage,
        recipientReference: updatedValues.email,
        recipientEmail: updatedValues.email,
        // At most one "updated" email per application per day; later changes that day are saved without more mail.
        dedupeKey: `gym-application-updated-applicant:${created.applicationId}:${utcDay(created.amendedAt ?? created.submittedAt)}`,
        relatedEntityType: "gym_application_submission",
        relatedEntityPublicId: created.applicationId,
        ...applicantReceivedEmail(updatedValues, updatedLanguage),
      });
      return { applicationId: created.applicationId, status: created.status, notificationStatus: created.notificationStatus, submittedAt: new Date(created.submittedAt).toISOString(), duplicate: true, change: "updated", ...(created.onFile ? { onFile: created.onFile } : {}) };
    }
    if (created.duplicate && created.notificationStatus === "sent") return { applicationId: created.applicationId, status: created.status, notificationStatus: created.notificationStatus, submittedAt: new Date(created.submittedAt).toISOString(), duplicate: true };

    const recipients = recipientList(process.env.RIVET_APPLICATION_RECIPIENTS);
    const values = { ...inputValues(args), websiteRequested: args.websiteRequested === true, promoCode: normalizePromoCode(args.promoCode) || undefined };
    const internalCopy = applicationInternalEmail(values, process.env.RIVET_SITE_URL);
    const applicantLanguage = args.language ?? "en";
    const applicantCopy = applicantReceivedEmail(values, applicantLanguage);
    const applicant = await ctx.runMutation(internal.operationalEmail.enqueue, {
      kind: "gym_application_received_applicant",
      templateVersion: "gym-application-received-v3",
      language: applicantLanguage,
      recipientReference: values.email,
      recipientEmail: values.email,
      dedupeKey: `gym-application-received-applicant:${created.applicationId}`,
      relatedEntityType: "gym_application_submission",
      relatedEntityPublicId: created.applicationId,
      ...applicantCopy,
    });
    const internalRecipients = recipients.length > 0 ? recipients : [undefined];
    const internalNotifications = await Promise.all(internalRecipients.map((recipient, index) => ctx.runMutation(internal.operationalEmail.enqueue, {
      kind: "gym_application_received_internal",
      templateVersion: "gym-application-internal-v2",
      recipientReference: recipient ?? "platform-applications",
      recipientEmail: recipient,
      dedupeKey: `gym-application-received-internal:${created.applicationId}:${index}`,
      relatedEntityType: "gym_application_submission",
      relatedEntityPublicId: created.applicationId,
      ...internalCopy,
    })));
    const results = [applicant, ...internalNotifications];
    const notificationStatus = results.some((result) => result.status === "suppressed") ? "not_configured" as const : "pending" as const;
    const error = notificationStatus === "not_configured" ? "Application email delivery is sandboxed or not fully configured." : undefined;
    await ctx.runMutation(internal.gymApplications.markNotification, { applicationId: created.applicationDocumentId, status: notificationStatus, error });
    return { applicationId: created.applicationId, status: created.status, notificationStatus, submittedAt: new Date(created.submittedAt).toISOString(), duplicate: created.duplicate };
  },
});

/**
 * Final review decisions send the applicant a separate status email. The
 * application state remains durable even when Resend is temporarily missing or
 * unavailable, and the notification status makes that failure visible to the
 * platform operator.
 */
export const review = action({
  args: reviewArgs,
  returns: v.any(),
  handler: async (ctx, args): Promise<ReviewResult> => {
    const reviewed = await ctx.runMutation(internal.gymApplications.reviewRecord, args);
    const { applicationDocumentId, applicantLanguage, ...publicReview } = reviewed as {
      applicationDocumentId: Id<"gymApplications">;
      applicantLanguage?: "en" | "ar";
      applicationId: string;
      gymName: string;
      gymAddress?: string;
      ownerName: string;
      email: string;
      plan: "Basic" | "Starter" | "Growth" | "Pro" | "Enterprise";
      billingInterval: "monthly" | "annual";
      quotedPriceMinor?: number;
      status: "under_review" | "approved" | "rejected";
      reviewNotificationStatus: "pending" | "sent" | "failed" | "not_configured";
      reviewNotificationError?: string;
      submittedAt: string;
      updatedAt: string;
      reviewedAt?: string;
      reviewedBy: string;
      reviewNotes?: string;
    };
    if (args.decision === "under_review") return publicReview;

    const email = applicantReviewEmail({ gymName: publicReview.gymName, ownerName: publicReview.ownerName, plan: publicReview.plan }, args.decision, applicantLanguage ?? "en");
    const queued = await ctx.runMutation(internal.operationalEmail.enqueue, {
      kind: args.decision === "approved" ? "gym_application_approved" : "gym_application_rejected",
      templateVersion: args.decision === "approved" ? "gym-application-approved-v4" : "gym-application-rejected-v3",
      language: applicantLanguage ?? "en",
      recipientReference: publicReview.email,
      recipientEmail: publicReview.email,
      dedupeKey: `gym-application-review:${publicReview.applicationId}:${args.decision}`,
      relatedEntityType: "gym_application_review",
      relatedEntityPublicId: publicReview.applicationId,
      subject: email.subject,
      html: email.html,
      text: email.text,
    }) as { publicId: string; status: string };
    const status = queued.status === "suppressed" ? "not_configured" as const : "pending" as const;
    const error = status === "not_configured" ? "Application review email delivery is sandboxed or not fully configured." : undefined;
    await ctx.runMutation(internal.gymApplications.markReviewNotification, { applicationId: applicationDocumentId, status, error });
    return { ...publicReview, reviewNotificationStatus: status, reviewNotificationError: error };
  },
});
