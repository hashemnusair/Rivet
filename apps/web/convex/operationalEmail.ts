import { validateAddOns } from "./subscriptionAddOns";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { notifyOrganizationSupervisors, notifyPlatformAdmins } from "./notificationDelivery";
import { parseEmailAllowlist, resolveEmailMode, routeEmail, sandboxSubject } from "./emailMode";
import { attachmentSizeLabel, renderBrandedEmail, type EmailAudience, type EmailRow, type EmailStatusTone } from "./emailTemplate";
import { rivetSender } from "../src/lib/release/beta";
import { createTranslator, type TKey } from "../src/lib/i18n/core";
import { makeFormatters } from "../src/lib/i18n/formatters";
import { resolveRecipientLanguage, type CommunicationLanguageSource } from "../src/lib/i18n/communication";
import { systemMessage } from "../src/lib/i18n/system-messages";
import { isolate, isolateLtr } from "../src/lib/i18n/bidi";
import { communicationCompletion as enCommunication } from "../src/lib/i18n/messages/en/communicationCompletion";
import { domain as enDomain } from "../src/lib/i18n/messages/en/domain";
import { resolveBrandColor } from "./brand";
import { REACTIVATION_FEE_MINOR } from "./subscriptionTerm";
import { BRAND_CONTACT } from "./brandTokens";
import { findPlan, isCurrentPlan, COMMERCIAL_TERMS_VERSION } from "./planCatalogue";

/**
 * Waits before each retry of a retryable failure (timeouts, 408/409/425/429,
 * 5xx). The whole ladder is about 20.6 hours, inside the 24 hours the
 * provider honours an Idempotency-Key for, so a late retry can never turn one
 * accepted message into two. A terminal 4xx still fails on the first attempt.
 */
const RETRY_MINUTES = [1, 5, 30, 120, 360, 720] as const;
const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
const LEASE_MS = 2 * 60 * 1000;
const OPERATIONAL_EMAIL_QUOTA_TIME_ZONE = "Asia/Amman";
const MEMBER_OPERATIONAL_EMAIL_QUOTA_KINDS = new Set([
  "trial_request_confirmation",
  "trial_status",
  "payment_receipt",
  "renewal_reminder",
  "membership_expiry",
  "pt_package_paid",
  "pt_booking_confirmation",
  "pt_booking_update",
  "pt_booking_reminder",
  "pt_low_balance",
]);
const AMMAN_DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: OPERATIONAL_EMAIL_QUOTA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type Language = "en" | "ar";
type MessageClass = "service" | "marketing";
type Delivery = Doc<"operationalEmailDeliveries">;
/**
 * The copy catalogue that rendered a stored message. Stored bytes are what a
 * retry sends, so a later catalogue edit never reaches a queued message; this
 * records which wording it carries.
 */
export const OPERATIONAL_EMAIL_COPY_VERSION = "communication-2026-12-19";

/**
 * Mail the owner's checkboxes cannot switch off: RIVET's own billing and
 * agreement notices to a gym, and RIVET support's answers to a gym's staff.
 * Keep in step with MANDATORY_PLATFORM_EMAIL_KINDS in domain.ts.
 */
const MANDATORY_PLATFORM_KINDS = new Set(["support_acknowledgement", "support_reply", "support_resolved", "platform_invoice_issued", "platform_invoice_reminder", "platform_invoice_paid", "platform_invoice_past_due", "platform_payment_returned", "platform_card_payment_failed", "platform_card_renewal_reminder", "platform_subscription_suspended", "platform_subscription_cancelled", "subscription_agreement_signed", "subscription_agreement_countersigned", "subscription_agreement_copy"]);

/** The held reason `enqueueOperationalEmail` records while an owner has not yet confirmed. */
export const OWNER_UNCONFIRMED_REASON = "The gym owner has not confirmed operational email preferences";

function providerConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim());
}

/** The worker runs in every mode except off, and only with a configured provider. */
export function deliveryEnabled(): boolean {
  return resolveEmailMode().mode !== "off" && providerConfigured();
}

export interface QueueOperationalEmailInput {
  organizationId?: Id<"organizations">;
  branchId?: Id<"branches">;
  kind: string;
  templateVersion: string;
  /** The recipient's language, resolved by the caller from the recipient's own record. */
  language?: Language;
  languageSource?: CommunicationLanguageSource;
  recipientReference: string;
  recipientEmail?: string;
  relatedEntityType?: string;
  relatedEntityPublicId?: string;
  dedupeKey: string;
  messageClass?: MessageClass;
  suppressionReason?: string;
  subject?: string;
  html?: string;
  text?: string;
  attachments?: Array<{ filename: string; contentType: string; contentBase64: string }>;
  facts?: OperationalEmailFacts;
}

function utcIso(value: number): string {
  return new Date(value).toISOString();
}

function cleanEmail(value: string | undefined): string | undefined {
  const email = value?.trim().toLowerCase();
  return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
}

/**
 * An address safe to use as Reply-To. The provider refuses the whole message
 * for a malformed one, so a mistyped gym contact is left out instead.
 */
function replyEmail(value: string): string | undefined {
  const email = cleanEmail(value);
  return email && /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email) ? email : undefined;
}

function acceptedProviderRecipient(delivery: Delivery | null): string | undefined {
  if (!delivery) return undefined;
  const acceptedAttempt = [...delivery.attempts].reverse().find((attempt) => attempt.outcome === "accepted");
  if (!acceptedAttempt) return undefined;
  return cleanEmail(acceptedAttempt.deliveredTo)
    ?? (acceptedAttempt.mode === "live" || acceptedAttempt.mode === "allowlist" ? cleanEmail(delivery.recipientEmail) : undefined);
}

type EmailSuppressionReason = "hard_bounce" | "complaint";

async function findEmailSuppression(ctx: MutationCtx, email: string | undefined) {
  if (!email) return null;
  return await ctx.db.query("operationalEmailSuppressions").withIndex("by_email", (q) => q.eq("email", email)).unique();
}

function publicSuppressionReason(_reason: EmailSuppressionReason): string {
  // Avoid exposing provider records or activity associated with another gym.
  return "This email address is suppressed after a delivery issue";
}

function isHardBounce(bounceType: string | undefined): boolean {
  const type = bounceType?.trim().toLowerCase();
  return type === "permanent" || type === "hard" || type === "hard_bounce";
}

function providerEventRank(eventType: string | undefined): number {
  if (eventType === "email.bounced" || eventType === "email.failed" || eventType === "email.suppressed") return 3;
  if (eventType === "email.complained") return 2;
  if (eventType === "email.delivered") return 1;
  return 0;
}

function ammanDateTimeParts(timestamp: number) {
  const parts = Object.fromEntries(AMMAN_DATE_TIME_FORMAT.formatToParts(new Date(timestamp)).map((part) => [part.type, Number(part.value)]));
  return { year: parts.year ?? 0, month: parts.month ?? 0, day: parts.day ?? 0, hour: parts.hour ?? 0, minute: parts.minute ?? 0, second: parts.second ?? 0 };
}

function ammanMonthWindow(timestamp: number): { periodKey: string; nextPeriodStartAt: number; nextPeriodKey: string } {
  const current = ammanDateTimeParts(timestamp);
  const periodKey = `${current.year}-${String(current.month).padStart(2, "0")}`;
  const nextMonth = current.month === 12 ? 1 : current.month + 1;
  const nextYear = current.month === 12 ? current.year + 1 : current.year;
  const targetWallClockAsUtc = Date.UTC(nextYear, nextMonth - 1, 1);
  let nextPeriodStartAt = targetWallClockAsUtc;
  // Convert local Asia/Amman midnight to UTC without assuming a fixed offset.
  // The second pass accounts for timezone transitions at the month boundary.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = ammanDateTimeParts(nextPeriodStartAt);
    const representedAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    const correction = targetWallClockAsUtc - representedAsUtc;
    if (correction === 0) break;
    nextPeriodStartAt += correction;
  }
  return { periodKey, nextPeriodStartAt, nextPeriodKey: `${nextYear}-${String(nextMonth).padStart(2, "0")}` };
}

function validQuotaLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

type ServiceKind = keyof typeof enCommunication.email.kinds;

function isServiceKind(kind: string): kind is ServiceKind {
  return Object.hasOwn(enCommunication.email.kinds, kind);
}

/**
 * Who each message is written for, and where its one action goes. A member
 * reads about their own gym, so the gym leads and its accent colours the
 * button; a gym owner reads about their RIVET account.
 */
const KIND_AUDIENCE: Readonly<Record<string, { audience: EmailAudience; path: string; status?: { key: "pastDue" | "suspended"; tone: EmailStatusTone } }>> = {
  subscription_agreement_signed: { audience: "gym", path: "/settings?section=agreement" },
  subscription_agreement_copy: { audience: "gym", path: "/platform/agreements" },
  subscription_agreement_countersigned: { audience: "gym", path: "/settings?section=agreement" },
  platform_invoice_issued: { audience: "gym", path: "/billing" },
  platform_invoice_reminder: { audience: "gym", path: "/billing" },
  platform_invoice_paid: { audience: "gym", path: "/settings?section=subscription" },
  platform_invoice_past_due: { audience: "gym", path: "/billing", status: { key: "pastDue", tone: "danger" } },
  platform_payment_returned: { audience: "gym", path: "/billing" },
  platform_card_payment_failed: { audience: "gym", path: "/billing", status: { key: "pastDue", tone: "danger" } },
  platform_card_renewal_reminder: { audience: "gym", path: "/billing" },
  platform_subscription_suspended: { audience: "gym", path: "/billing", status: { key: "suspended", tone: "danger" } },
  platform_subscription_cancelled: { audience: "gym", path: "/settings?section=subscription" },
  support_acknowledgement: { audience: "gym", path: "/support" },
  support_reply: { audience: "gym", path: "/support" },
  support_resolved: { audience: "gym", path: "/support" },
  trial_request_confirmation: { audience: "member", path: "/customer/my-gyms" },
  trial_status: { audience: "member", path: "/customer/my-gyms" },
  payment_receipt: { audience: "member", path: "/customer/finance" },
  renewal_reminder: { audience: "member", path: "/customer/my-gyms" },
  membership_expiry: { audience: "member", path: "/customer/my-gyms" },
  pt_package_paid: { audience: "member", path: "/customer/my-gyms" },
  pt_booking_confirmation: { audience: "member", path: "/customer/my-gyms" },
  pt_booking_update: { audience: "member", path: "/customer/my-gyms" },
  pt_booking_reminder: { audience: "member", path: "/customer/my-gyms" },
  pt_low_balance: { audience: "member", path: "/customer/my-gyms" },
};

/** The exact figures a receipt or invoice notice repeats from the authoritative record. */
export type OperationalEmailFacts =
  /** A renewal or expiry reminder: the term the member can act on, so the message states it instead of sending them to sign in to find it. */
  | { type: "membership"; planName?: string; endDate: string; hasAccount: boolean }
  /** A trial visit's outcome, so the message says what happened instead of "was updated". */
  | { type: "trial"; status: "confirmed" | "completed" | "no_show" | "cancelled"; date?: string; time?: string; hasAccount: boolean }
  | { type: "receipt"; receiptNumber: string; amountMinor: number; currency: string; method: string; paidAt: number; outstandingMinor?: number }
  /** The coming card renewal charge: US dollar cents before tax, and when it is charged. */
  | { type: "card_charge"; amountCents: number; chargeAt: string }
  /** Dates are YYYY-MM-DD calendar dates or ISO instants; instants render on the gym's calendar day. */
  | {
      type: "invoice"; invoiceNumber: string; amountMinor: number; currency: string; periodStart?: string; periodEnd?: string; dueAt?: string;
      /** A renewal's current paid term end, so the gym sees the pay-by date and the term end side by side. */
      termEndsAt?: string;
      /** The first day access may stop if this unpaid renewal stays unpaid: the warning emails say a reactivation fee follows. */
      accessEndsAt?: string;
      /** The reactivation fee already added to this invoice (JOD 50 in fils). */
      reactivationFeeMinor?: number;
      /** Set when a verified card charge paid the invoice; manual payments leave it unset. */
      paidBy?: "card";
      /** The card renewal failed and stayed unpaid 3 days after the renewal date: the suspension email says so. */
      cardFailure?: boolean;
      /** The card renewal failed for a gym that has not agreed to the 3-day rule: the email gives the manual due date and never says access stops on it. */
      cardManualTerms?: boolean;
      /** Payment details were sent back: the day by which the gym must send them again. */
      resendBy?: string;
      /** RIVET's own words to the gym, such as why a payment was sent back. Shown as written, never translated. */
      message?: string;
    };

interface BrandContext {
  gymName?: string;
  /** The gym's own phone (its branch's), shown to members so they call the gym, not RIVET. */
  gymPhone?: string;
  /** The gym's published contact email: footer and reply address of member mail. */
  gymEmail?: string;
  accent?: string;
  siteUrl?: string;
  timeZone?: string;
}

function factRows(facts: OperationalEmailFacts | undefined, language: Language, timeZone: string): EmailRow[] | undefined {
  if (!facts) return undefined;
  const t = createTranslator(language);
  const format = makeFormatters(language, "", timeZone);
  if (facts.type === "membership") {
    return [
      ...(facts.planName ? [{ label: t("communicationCompletion.email.rows.membership"), value: facts.planName }] : []),
      { label: t("communicationCompletion.email.rows.endsOn"), value: format.date(facts.endDate), strong: true },
    ];
  }
  if (facts.type === "trial") {
    return [
      ...(facts.date ? [{ label: t("communicationCompletion.email.rows.visitDate"), value: format.date(facts.date) }] : []),
      ...(facts.time ? [{ label: t("communicationCompletion.email.rows.visitTime"), value: format.clock(facts.time) }] : []),
    ];
  }
  if (facts.type === "card_charge") {
    return [
      { label: t("communicationCompletion.email.rows.invoiceAmount"), value: format.money({ amount: facts.amountCents, currency: "USD" }), strong: true },
      { label: t("communicationCompletion.email.rows.cardChargeDate"), value: format.date(facts.chargeAt), strong: true },
    ];
  }
  const money = (amount: number) => format.money({ amount, currency: facts.currency });
  if (facts.type === "receipt") {
    const methodKey = `domain.paymentMethod.${facts.method}`;
    const method = Object.hasOwn(enDomain.paymentMethod, facts.method) ? t(methodKey as TKey) : facts.method;
    return [
      { label: t("communicationCompletion.email.rows.receiptNumber"), value: facts.receiptNumber, mono: true },
      { label: t("communicationCompletion.email.rows.amountPaid"), value: money(facts.amountMinor), strong: true },
      { label: t("communicationCompletion.email.rows.method"), value: method },
      { label: t("communicationCompletion.email.rows.paidAt"), value: t("communicationCompletion.email.dateTime", { date: format.date(new Date(facts.paidAt).toISOString()), time: format.time(new Date(facts.paidAt).toISOString()) }) },
      ...(facts.outstandingMinor !== undefined ? [{ label: t("communicationCompletion.email.rows.remaining"), value: money(facts.outstandingMinor), strong: true }] : []),
    ];
  }
  const rows: EmailRow[] = [
    { label: t("communicationCompletion.email.rows.invoiceNumber"), value: facts.invoiceNumber, mono: true },
    { label: t("communicationCompletion.email.rows.invoiceAmount"), value: money(facts.amountMinor), strong: true },
  ];
  if (facts.periodStart && facts.periodEnd) rows.push({ label: t("communicationCompletion.email.rows.period"), value: t("communicationCompletion.email.period", { start: format.date(facts.periodStart), end: format.date(facts.periodEnd) }) });
  if (facts.dueAt) rows.push({ label: t("communicationCompletion.email.rows.dueDate"), value: format.date(facts.dueAt) });
  if (facts.reactivationFeeMinor) rows.push({ label: t("communicationCompletion.email.rows.reactivationFee"), value: money(facts.reactivationFeeMinor) });
  if (facts.termEndsAt) rows.push({ label: t("communicationCompletion.email.rows.termEnds"), value: format.date(facts.termEndsAt) });
  if (facts.paidBy === "card") rows.push({ label: t("communicationCompletion.email.rows.method"), value: t("domain.paymentMethod.card") });
  return rows;
}

/**
 * The reactivation fee (owner decision 19 December 2026), said plainly before
 * it happens and again once it was added. Warning emails give the day access
 * stops (or that it can stop at any time once that day has passed); the
 * suspension email says the fee is now on the invoice.
 */
function reactivationParagraph(kind: string, language: Language, timeZone: string, facts: OperationalEmailFacts | undefined, now = Date.now()): string[] {
  if (facts?.type !== "invoice") return [];
  const t = createTranslator(language);
  const format = makeFormatters(language, "", timeZone);
  const bidi = (value: string) => language === "ar" ? isolate(value) : value;
  const fee = bidi(format.money({ amount: REACTIVATION_FEE_MINOR, currency: facts.currency }));
  if (kind === "platform_subscription_suspended") return facts.reactivationFeeMinor ? [t("communicationCompletion.email.reactivationAdded", { fee })] : [];
  if ((kind !== "platform_invoice_past_due" && kind !== "platform_card_payment_failed") || !facts.accessEndsAt || facts.reactivationFeeMinor) return [];
  const stopAt = Date.parse(facts.accessEndsAt);
  if (!Number.isFinite(stopAt)) return [];
  return [stopAt <= now ? t("communicationCompletion.email.reactivationWarningNow", { fee }) : t("communicationCompletion.email.reactivationWarning", { fee, date: bidi(format.date(facts.accessEndsAt)) })];
}

/** The dated sentence of a returned payment (the day to resend by) and of a card renewal reminder (amount and day). */
function billingDateParagraph(kind: string, language: Language, timeZone: string, facts: OperationalEmailFacts | undefined): string[] {
  const t = createTranslator(language);
  const format = makeFormatters(language, "", timeZone);
  const bidi = (value: string) => language === "ar" ? isolate(value) : value;
  if (kind === "platform_payment_returned" && facts?.type === "invoice" && facts.resendBy) return [t("communicationCompletion.email.resendBy", { date: bidi(format.date(facts.resendBy)) })];
  if (kind === "platform_card_renewal_reminder" && facts?.type === "card_charge") return [t("communicationCompletion.email.cardCharge", { amount: bidi(format.money({ amount: facts.amountCents, currency: "USD" })), date: bidi(format.date(facts.chargeAt)) })];
  return [];
}

/**
 * The branded body for a kind that does not supply its own, in the
 * recipient's language. The subject is also the headline: one sentence that
 * says what happened. Rendered once, when the message is queued.
 */
export function operationalEmailContent(kind: string, language: Language, context: BrandContext = {}, attachments?: QueueOperationalEmailInput["attachments"], facts?: OperationalEmailFacts) {
  const t = createTranslator(language);
  // Names, dates and phone numbers keep their own direction inside an Arabic sentence.
  const bidiSafe = (value: string) => language === "ar" ? isolate(value) : value;
  // A card charge is not an offline payment: the paid notice says how it was paid.
  const cardPaid = kind === "platform_invoice_paid" && facts?.type === "invoice" && facts.paidBy === "card";
  const cardSuspended = kind === "platform_subscription_suspended" && facts?.type === "invoice" && facts.cardFailure === true;
  const cardFailedManual = kind === "platform_card_payment_failed" && facts?.type === "invoice" && facts.cardManualTerms === true;
  const dated = facts?.type === "membership" && (kind === "renewal_reminder" || kind === "membership_expiry")
    ? t(`communicationCompletion.email.kinds.${kind}.bodyDated` as TKey, { date: bidiSafe(makeFormatters(language, "", context.timeZone || "UTC").date(facts.endDate)) })
    : facts?.type === "trial" && kind === "trial_status" && Object.hasOwn(enCommunication.email.kinds.trial_status.bodyByStatus, facts.status)
      ? t(`communicationCompletion.email.kinds.trial_status.bodyByStatus.${facts.status}` as TKey)
      : undefined;
  const body = dated ? dated : cardPaid
    ? t("communicationCompletion.email.kinds.platform_invoice_paid.bodyCard")
    : cardSuspended ? t("communicationCompletion.email.kinds.platform_subscription_suspended.bodyCard")
      : cardFailedManual ? t("communicationCompletion.email.kinds.platform_card_payment_failed.bodyManual") : t(`communicationCompletion.email.kinds.${kind}.body` as TKey);
  const copy = isServiceKind(kind)
    ? { subject: t(`communicationCompletion.email.kinds.${kind}.subject`), body, action: t(`communicationCompletion.email.kinds.${kind}.action`) }
    : { subject: t("communicationCompletion.email.fallback.subject"), body: t("communicationCompletion.email.fallback.body"), action: t("communicationCompletion.email.fallback.action") };
  const meta = KIND_AUDIENCE[kind] ?? { audience: "gym" as EmailAudience, path: "/dashboard" };
  const siteUrl = (context.siteUrl ?? process.env.RIVET_SITE_URL ?? "https://www.rivetjo.com").replace(/\/$/, "");
  const attachment = attachments?.[0];
  return renderBrandedEmail(copy.subject, {
    language,
    audience: meta.audience,
    headline: copy.subject,
    paragraphs: [copy.body, ...billingDateParagraph(kind, language, context.timeZone || "UTC", facts), ...reactivationParagraph(kind, language, context.timeZone || "UTC", facts), ...(facts?.type === "invoice" && facts.message ? [t("communicationCompletion.email.rivetMessage", { message: facts.message })] : [])],
    rows: factRows(facts, language, context.timeZone || "UTC"),
    gymName: meta.audience === "member" ? context.gymName : undefined,
    gymContact: meta.audience === "member" ? { phone: context.gymPhone, email: context.gymEmail } : undefined,
    accent: context.accent,
    siteUrl,
    status: meta.status ? { label: t(`communicationCompletion.email.status.${meta.status.key}`), tone: meta.status.tone } : undefined,
    // A member the front desk added may have no RIVET login: do not send them
    // to sign in. Their way forward is the gym's own phone, below.
    button: (facts?.type === "membership" || facts?.type === "trial") && !facts.hasAccount ? undefined : { label: copy.action, href: `${siteUrl}${meta.path}` },
    note: meta.audience === "member" && context.gymName && context.gymPhone
      ? t("communicationCompletion.email.gymContact", { gym: bidiSafe(context.gymName), phone: language === "ar" ? isolateLtr(context.gymPhone) : context.gymPhone })
      : undefined,
    attachment: attachment ? { filename: attachment.filename, sizeLabel: attachmentSizeLabel(attachment.contentBase64.length) } : undefined,
  });
}

/**
 * How a member reaches their gym: the branch phone (else the gym's published
 * phone) and the published contact email. One listing row is read. Anything
 * that is not member mail gets nothing, so RIVET's own mail to gyms keeps
 * RIVET's details.
 */
async function memberGymContact(ctx: MutationCtx, kind: string, organizationId: Id<"organizations"> | undefined, branchId: Id<"branches"> | undefined): Promise<{ gymPhone?: string; gymEmail?: string }> {
  if (!organizationId || KIND_AUDIENCE[kind]?.audience !== "member") return {};
  const branch = branchId ? await ctx.db.get(branchId) : null;
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "marketplaceGym")).first();
  const profile = (listing?.data ?? {}) as { contactEmail?: unknown; contactPhone?: unknown };
  return {
    gymPhone: branch?.phone?.trim() || (typeof profile.contactPhone === "string" ? profile.contactPhone.trim() : "") || undefined,
    gymEmail: typeof profile.contactEmail === "string" ? replyEmail(profile.contactEmail) : undefined,
  };
}

async function mirrorDelivery(ctx: MutationCtx, delivery: Delivery) {
  if (!delivery.organizationId) return;
  const existing = await ctx.db.query("domainRecords").withIndex("by_organization_type_public_id", (q) =>
    q.eq("organizationId", delivery.organizationId!).eq("entityType", "operationalEmailDelivery").eq("publicId", delivery.publicId),
  ).unique();
  const value = {
    id: delivery.publicId,
    kind: delivery.kind,
    messageClass: delivery.messageClass,
    templateVersion: delivery.templateVersion,
    language: delivery.language,
    languageSource: delivery.languageSource,
    copyVersion: delivery.copyVersion,
    recipientReference: delivery.recipientReference,
    recipientEmail: delivery.recipientEmail,
    relatedEntityType: delivery.relatedEntityType,
    relatedEntityPublicId: delivery.relatedEntityPublicId,
    dedupeKey: delivery.dedupeKey,
    providerId: delivery.providerId,
    quotaReservationMonth: delivery.quotaReservationMonth,
    quotaReservedAt: delivery.quotaReservedAt ? utcIso(delivery.quotaReservedAt) : undefined,
    quotaDeferredUntil: delivery.quotaDeferredUntil ? utcIso(delivery.quotaDeferredUntil) : undefined,
    attempts: delivery.attempts.map((attempt) => ({
      attemptedAt: utcIso(attempt.attemptedAt),
      outcome: attempt.outcome,
      statusCode: attempt.statusCode,
      errorCode: attempt.errorCode,
      mode: attempt.mode,
      deliveredTo: attempt.deliveredTo,
    })),
    attachments: delivery.attachments?.map((attachment) => ({ filename: attachment.filename, contentType: attachment.contentType, bytes: Math.floor((attachment.contentBase64.length * 3) / 4) })),
    retryPolicy: { maxAttempts: MAX_ATTEMPTS, backoffMinutes: [...RETRY_MINUTES] },
    nextAttemptAt: delivery.nextAttemptAt ? utcIso(delivery.nextAttemptAt) : undefined,
    status: delivery.status,
    suppressionReason: delivery.suppressionReason,
    lastErrorCode: delivery.lastErrorCode,
    queuedAt: utcIso(delivery.createdAt),
    updatedAt: utcIso(delivery.updatedAt),
  };
  if (existing) await ctx.db.patch(existing._id, { data: value, updatedAt: delivery.updatedAt });
  else await ctx.db.insert("domainRecords", {
    organizationId: delivery.organizationId,
    entityType: "operationalEmailDelivery",
    publicId: delivery.publicId,
    branchId: delivery.branchId,
    createdAt: delivery.createdAt,
    updatedAt: delivery.updatedAt,
    data: value,
  });
}

export async function enqueueOperationalEmail(ctx: MutationCtx, input: QueueOperationalEmailInput): Promise<Delivery> {
  const existing = await ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", input.dedupeKey)).unique();
  if (existing) return existing;
  const now = Date.now();
  const organization = input.organizationId ? await ctx.db.get(input.organizationId) : null;
  // Member-facing mail names the member's language explicitly; anything
  // else addressed to a gym follows the language the gym chose in settings.
  // The operator who triggered the message is never consulted.
  const resolved = input.language
    ? { language: input.language, source: input.languageSource ?? "explicit" as const }
    : resolveRecipientLanguage(undefined, organization?.defaultLanguage);
  const language: Language = resolved.language;
  const brand = organization ? resolveBrandColor(organization.brandPaletteKey, organization.brandPrimaryColor) : undefined;
  const contact = await memberGymContact(ctx, input.kind, input.organizationId, input.branchId);
  // Public forms and operator alerts supply a complete, pre-rendered template.
  const content = input.subject !== undefined && input.html !== undefined && input.text !== undefined
    ? { subject: input.subject, html: input.html, text: input.text }
    : operationalEmailContent(input.kind, language, { gymName: organization?.name, ...contact, accent: brand?.primaryColor, siteUrl: process.env.RIVET_SITE_URL, timeZone: organization?.timezone }, input.attachments, input.facts);
  const recipientEmail = cleanEmail(input.recipientEmail);
  let suppressionReason = input.suppressionReason ?? (!recipientEmail ? "A valid recipient email is not available" : undefined);
  if (!suppressionReason && recipientEmail) {
    const addressSuppression = await findEmailSuppression(ctx, recipientEmail);
    if (addressSuppression) suppressionReason = publicSuppressionReason(addressSuppression.reason);
  }
  if (!suppressionReason) {
    if (!deliveryEnabled()) suppressionReason = resolveEmailMode().mode === "off" ? "Operational email mode is off (RIVET_EMAIL_MODE)" : "The email provider is not configured";
    else if (input.organizationId && !MANDATORY_PLATFORM_KINDS.has(input.kind)) {
      const settings = await ctx.db.query("operationalEmailSettings").withIndex("by_organization", (q) => q.eq("organizationId", input.organizationId!)).unique();
      if (!settings?.ownerConfirmedAt) suppressionReason = OWNER_UNCONFIRMED_REASON;
      else if (!settings.enabledKinds.includes(input.kind)) suppressionReason = "This operational email type is not enabled";
    } else if (!input.organizationId) {
      const enabledKinds = (process.env.RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES ?? "").split(",").map((item) => item.trim()).filter(Boolean);
      if (!enabledKinds.includes(input.kind)) suppressionReason = "This platform operational email type is not enabled";
    }
  }
  const id = await ctx.db.insert("operationalEmailDeliveries", {
    publicId: `EMAIL-${crypto.randomUUID()}`,
    organizationId: input.organizationId,
    branchId: input.branchId,
    kind: input.kind,
    messageClass: input.messageClass ?? "service",
    templateVersion: input.templateVersion,
    language,
    languageSource: resolved.source,
    copyVersion: input.subject || input.html || input.text ? undefined : OPERATIONAL_EMAIL_COPY_VERSION,
    recipientReference: input.recipientReference,
    recipientEmail,
    replyTo: contact.gymEmail,
    relatedEntityType: input.relatedEntityType,
    relatedEntityPublicId: input.relatedEntityPublicId,
    subject: input.subject ?? content.subject,
    html: input.html ?? content.html,
    text: input.text ?? content.text,
    attachments: input.attachments,
    dedupeKey: input.dedupeKey,
    attempts: [],
    status: suppressionReason ? "suppressed" : "queued",
    suppressionReason,
    nextAttemptAt: suppressionReason ? undefined : now,
    createdAt: now,
    updatedAt: now,
  });
  const delivery = (await ctx.db.get(id))!;
  await mirrorDelivery(ctx, delivery);
  await syncRelatedApplicationStatus(ctx, delivery);
  return delivery;
}

async function syncRelatedApplicationStatus(ctx: MutationCtx, delivery: Delivery) {
  if (!delivery.relatedEntityPublicId || !["gym_application_submission", "gym_application_review"].includes(delivery.relatedEntityType ?? "")) return;
  const application = await ctx.db.query("gymApplications").withIndex("by_public_id", (q) => q.eq("publicId", delivery.relatedEntityPublicId!)).unique();
  if (!application) return;
  const related = await ctx.db.query("operationalEmailDeliveries").withIndex("by_related_entity", (q) =>
    q.eq("relatedEntityType", delivery.relatedEntityType).eq("relatedEntityPublicId", delivery.relatedEntityPublicId),
  ).collect();
  const status = related.some((item) => item.status === "failed")
    ? "failed" as const
    : related.length > 0 && related.every((item) => item.status === "delivered")
      ? "sent" as const
      : related.some((item) => item.status === "suppressed")
        ? "not_configured" as const
        : "pending" as const;
  const error = status === "failed"
    ? "One or more durable application emails reached terminal delivery failure."
    : status === "not_configured"
      ? "Application email delivery is sandboxed or not fully configured."
      : undefined;
  if (delivery.relatedEntityType === "gym_application_submission") {
    await ctx.db.patch(application._id, { notificationStatus: status, notificationError: error, updatedAt: Date.now() });
  } else {
    await ctx.db.patch(application._id, { reviewNotificationStatus: status, reviewNotificationError: error, updatedAt: Date.now() });
  }
}

export const enqueue = internalMutation({
  args: {
    organizationId: v.optional(v.id("organizations")),
    branchId: v.optional(v.id("branches")),
    kind: v.string(),
    templateVersion: v.string(),
    language: v.optional(v.union(v.literal("en"), v.literal("ar"))),
    recipientReference: v.string(),
    recipientEmail: v.optional(v.string()),
    relatedEntityType: v.optional(v.string()),
    relatedEntityPublicId: v.optional(v.string()),
    dedupeKey: v.string(),
    messageClass: v.optional(v.union(v.literal("service"), v.literal("marketing"))),
    suppressionReason: v.optional(v.string()),
    subject: v.optional(v.string()),
    html: v.optional(v.string()),
    text: v.optional(v.string()),
  },
  returns: v.object({ publicId: v.string(), status: v.string() }),
  handler: async (ctx, args) => {
    const delivery = await enqueueOperationalEmail(ctx, args);
    return { publicId: delivery.publicId, status: delivery.status };
  },
});

async function kindEnabled(ctx: MutationCtx, delivery: Delivery): Promise<boolean> {
  if (MANDATORY_PLATFORM_KINDS.has(delivery.kind)) return true;
  if (!delivery.organizationId) {
    const kinds = (process.env.RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES ?? "").split(",").map((item) => item.trim()).filter(Boolean);
    return kinds.includes(delivery.kind);
  }
  const settings = await ctx.db.query("operationalEmailSettings").withIndex("by_organization", (q) => q.eq("organizationId", delivery.organizationId!)).unique();
  return Boolean(settings?.ownerConfirmedAt && settings.enabledKinds.includes(delivery.kind));
}

async function persistedOperationalEmailLimits(ctx: MutationCtx): Promise<Map<string, number>> {
  const rows = await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformPlan")).collect();
  const limits = new Map<string, number>();
  for (const row of rows) {
    const value = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data as Record<string, unknown> : {};
    const name = typeof value.name === "string" ? value.name : row.publicId;
    if (isCurrentPlan(name) && value.commercialTermsVersion !== COMMERCIAL_TERMS_VERSION) continue;
    if (validQuotaLimit(value.operationalEmails)) limits.set(name, value.operationalEmails);
  }
  return limits;
}

async function organizationOperationalEmailLimit(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  persistedLimits: ReadonlyMap<string, number>,
  cache: Map<string, number>,
): Promise<number> {
  const key = String(organizationId);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const organization = await ctx.db.get(organizationId);
  const entitlement = organization?.subscriptionPlan
    ? null
    : await ctx.db.query("organizationEntitlements").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).unique();
  const planName = organization?.subscriptionPlan ?? entitlement?.subscriptionPlan ?? "Starter";
  const starterLimit = findPlan("Starter")?.operationalEmails ?? 600;
  const monthlyLimit = planName === "Basic" ? 900 + 300 * validateAddOns(organization?.subscriptionAddOns, planName).members : persistedLimits.get(planName) ?? findPlan(planName)?.operationalEmails ?? starterLimit;
  cache.set(key, monthlyLimit);
  return monthlyLimit;
}

async function reserveOperationalEmailQuota(
  ctx: MutationCtx,
  delivery: Delivery,
  now: number,
  monthlyLimit: number,
): Promise<{ allowed: true } | { allowed: false; nextAttemptAt: number; reason: string }> {
  if (!delivery.organizationId || delivery.quotaReservationMonth) return { allowed: true };
  const { periodKey, nextPeriodStartAt, nextPeriodKey } = ammanMonthWindow(now);
  const usage = await ctx.db.query("operationalEmailQuotaUsage").withIndex("by_organization_month", (q) =>
    q.eq("organizationId", delivery.organizationId!).eq("periodKey", periodKey),
  ).unique();
  const reservedCount = usage?.reservedCount ?? 0;
  if (reservedCount >= monthlyLimit) {
    if (usage && usage.monthlyLimit !== monthlyLimit) await ctx.db.patch(usage._id, { monthlyLimit, updatedAt: now });
    return {
      allowed: false,
      nextAttemptAt: nextPeriodStartAt,
      reason: `Monthly member-email limit of ${monthlyLimit} reached; delivery deferred until ${nextPeriodKey} (Asia/Amman).`,
    };
  }
  if (usage) {
    await ctx.db.patch(usage._id, { reservedCount: reservedCount + 1, monthlyLimit, updatedAt: now });
  } else {
    await ctx.db.insert("operationalEmailQuotaUsage", { organizationId: delivery.organizationId, periodKey, reservedCount: 1, monthlyLimit, createdAt: now, updatedAt: now });
  }
  await ctx.db.patch(delivery._id, {
    quotaReservationMonth: periodKey,
    quotaReservedAt: now,
    ...(delivery.quotaDeferredUntil !== undefined ? { quotaDeferredUntil: undefined, suppressionReason: undefined, lastErrorCode: undefined } : {}),
  });
  return { allowed: true };
}

// Read only the oldest eligible rows of each queue. Filter leases before the
// limit so an in-flight email cannot conceal another worker's expired lease.
async function dueEmails(ctx: Pick<QueryCtx, "db">, now: number, limit: number): Promise<Delivery[]> {
  const byStatus = (status: "queued" | "retrying" | "leased") =>
    ctx.db.query("operationalEmailDeliveries")
      .withIndex("by_status_next_attempt", (q) => q.eq("status", status).lte("nextAttemptAt", now));
  const rows = await Promise.all([
    byStatus("queued").take(limit),
    byStatus("retrying").take(limit),
    byStatus("leased").filter((q) => q.or(q.eq(q.field("leaseExpiresAt"), undefined), q.lte(q.field("leaseExpiresAt"), now))).take(limit),
  ]);
  return rows.flat().sort((left, right) => (left.nextAttemptAt ?? left.createdAt) - (right.nextAttemptAt ?? right.createdAt)).slice(0, limit);
}

/** The public health check can only see a timestamp, never a recipient or message. */
export async function oldestDueEmailAt(ctx: QueryCtx, now: number): Promise<number | undefined> {
  const [oldest] = await dueEmails(ctx, now, 1);
  return oldest?.nextAttemptAt ?? oldest?.createdAt;
}

export const leaseDue = internalMutation({
  args: { limit: v.number(), now: v.optional(v.number()) },
  returns: v.array(v.any()),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const candidates = await dueEmails(ctx, now, Math.max(0, Math.min(Math.floor(args.limit), 50)));
    const quotaLimits = await persistedOperationalEmailLimits(ctx);
    const quotaLimitByOrganization = new Map<string, number>();
    const mode = resolveEmailMode().mode;
    const sandboxTo = process.env.RIVET_EMAIL_SANDBOX_TO;
    const allowlist = parseEmailAllowlist(process.env.RIVET_EMAIL_ALLOWLIST);
    const leased: Delivery[] = [];
    for (const delivery of candidates) {
      const addressSuppression = await findEmailSuppression(ctx, cleanEmail(delivery.recipientEmail));
      if (addressSuppression) {
        await ctx.db.patch(delivery._id, { status: "suppressed", suppressionReason: publicSuppressionReason(addressSuppression.reason), nextAttemptAt: undefined, leaseToken: undefined, leaseExpiresAt: undefined, updatedAt: now });
        const suppressed = (await ctx.db.get(delivery._id))!;
        await mirrorDelivery(ctx, suppressed);
        await syncRelatedApplicationStatus(ctx, suppressed);
        continue;
      }
      if (!await kindEnabled(ctx, delivery)) {
        await ctx.db.patch(delivery._id, { status: "suppressed", suppressionReason: "This operational email type was disabled before delivery", nextAttemptAt: undefined, leaseToken: undefined, leaseExpiresAt: undefined, updatedAt: now });
        const suppressed = (await ctx.db.get(delivery._id))!;
        await mirrorDelivery(ctx, suppressed);
        await syncRelatedApplicationStatus(ctx, suppressed);
        continue;
      }
      if (delivery.organizationId && MEMBER_OPERATIONAL_EMAIL_QUOTA_KINDS.has(delivery.kind) && delivery.recipientEmail) {
        const route = routeEmail({ mode, kind: delivery.kind, recipient: delivery.recipientEmail, sandboxTo, allowlist });
        // Sandbox mail goes to RIVET; dropped allowlist mail will not reach a
        // member. Neither consumes the gym's production message allowance.
        if (route.decision === "send") {
          const monthlyLimit = await organizationOperationalEmailLimit(ctx, delivery.organizationId, quotaLimits, quotaLimitByOrganization);
          const reservation = await reserveOperationalEmailQuota(ctx, delivery, now, monthlyLimit);
          if (!reservation.allowed) {
            await ctx.db.patch(delivery._id, {
              status: "retrying",
              nextAttemptAt: reservation.nextAttemptAt,
              leaseToken: undefined,
              leaseExpiresAt: undefined,
              quotaDeferredUntil: reservation.nextAttemptAt,
              suppressionReason: reservation.reason,
              lastErrorCode: reservation.reason,
              updatedAt: now,
            });
            const deferred = (await ctx.db.get(delivery._id))!;
            await mirrorDelivery(ctx, deferred);
            await syncRelatedApplicationStatus(ctx, deferred);
            continue;
          }
        }
      }
      const leaseToken = crypto.randomUUID();
      await ctx.db.patch(delivery._id, { status: "leased", leaseToken, leaseExpiresAt: now + LEASE_MS, updatedAt: now });
      leased.push({ ...delivery, status: "leased", leaseToken, leaseExpiresAt: now + LEASE_MS, updatedAt: now });
    }
    return leased;
  },
});

/**
 * A required RIVET email (invoice, agreement, support answer) that ended in
 * terminal failure reaches the operators in their own notices; before this
 * only the gym's owner heard of it. One notice per message.
 */
async function alertPlatformOfFailedMandatoryEmail(ctx: MutationCtx, delivery: Delivery, attempts: number) {
  if (!MANDATORY_PLATFORM_KINDS.has(delivery.kind)) return;
  await notifyPlatformAdmins(ctx, {
    organizationId: delivery.organizationId,
    kind: "platform_email_failed",
    title: "A required RIVET email could not be delivered",
    body: `A required email could not be delivered after ${attempts} attempts. Open the email log to send it again.`,
    titleMessage: systemMessage("communicationCompletion.notifications.platformEmailFailed"),
    bodyMessage: systemMessage("communicationCompletion.notifications.platformEmailFailedAttempts", { count: attempts }),
    href: "/platform/email-log",
    // Each resend starts a new round, so each new final failure alerts once.
    dedupeKey: `platform-email-failed:${delivery.publicId}:${delivery.attemptsBaseline ?? 0}`,
  });
}

/**
 * The provider remembers an Idempotency-Key for 24 hours and answers a repeat
 * with its first reply. A message the provider never accepted keeps the
 * original key, so a timeout that really went through is never sent twice. A
 * message the provider did accept (then reported failed by webhook) needs a
 * fresh key per resend, or the provider would replay "accepted" and send
 * nothing. The key comes from the dedupe key and the retry baseline, so every
 * retry of the same resend reuses it.
 */
function providerIdempotencyKey(delivery: Delivery): string {
  const baseline = delivery.attemptsBaseline ?? 0;
  const acceptedBefore = delivery.attempts.slice(0, baseline).some((attempt) => attempt.outcome === "accepted");
  return acceptedBefore ? `${delivery.dedupeKey}:resend:${baseline}` : delivery.dedupeKey;
}

/**
 * A platform operator sends a message that ended in `failed` again. The same
 * row, dedupe key and stored bytes go back to the queue with a fresh retry
 * budget. Only a failed message can be re-sent. If the provider had accepted it
 * and later reported it failed, the provider ids and events are cleared and the
 * send uses a fresh provider Idempotency-Key (see providerIdempotencyKey).
 */
export async function resendFailedDelivery(ctx: MutationCtx, publicId: string): Promise<Delivery | null> {
  const delivery = await ctx.db.query("operationalEmailDeliveries").withIndex("by_public_id", (q) => q.eq("publicId", publicId)).unique();
  if (!delivery) return null;
  if (delivery.status !== "failed") return delivery;
  const now = Date.now();
  await ctx.db.patch(delivery._id, { status: "queued", nextAttemptAt: now, attemptsBaseline: delivery.attempts.length, providerId: undefined, providerEventAt: undefined, providerEventType: undefined, leaseToken: undefined, leaseExpiresAt: undefined, lastErrorCode: undefined, updatedAt: now });
  const updated = (await ctx.db.get(delivery._id))!;
  await mirrorDelivery(ctx, updated);
  await syncRelatedApplicationStatus(ctx, updated);
  return updated;
}

/**
 * Puts a service reminder that was held only because the owner had not yet
 * confirmed email preferences back in the queue, once the owner has confirmed
 * and enabled its kind. Anything held for another reason stays held, and a
 * message that was sent, failed or deferred is never touched. When the caller
 * has the term's facts the message is rendered again, so a reminder queued
 * before it carried a date goes out with the date.
 */
export async function releaseOwnerHeldDelivery(ctx: MutationCtx, delivery: Delivery, facts?: OperationalEmailFacts): Promise<boolean> {
  if (delivery.status !== "suppressed" || delivery.suppressionReason !== OWNER_UNCONFIRMED_REASON || !delivery.organizationId || MANDATORY_PLATFORM_KINDS.has(delivery.kind)) return false;
  if (!deliveryEnabled() || !await kindEnabled(ctx, delivery)) return false;
  if (delivery.recipientEmail && await findEmailSuppression(ctx, cleanEmail(delivery.recipientEmail))) return false;
  const now = Date.now();
  let rendered: { subject: string; html: string; text: string } | undefined;
  const contact = await memberGymContact(ctx, delivery.kind, delivery.organizationId, delivery.branchId);
  if (facts) {
    const organization = await ctx.db.get(delivery.organizationId);
    const brand = organization ? resolveBrandColor(organization.brandPaletteKey, organization.brandPrimaryColor) : undefined;
    rendered = operationalEmailContent(delivery.kind, delivery.language, { gymName: organization?.name, ...contact, accent: brand?.primaryColor, siteUrl: process.env.RIVET_SITE_URL, timeZone: organization?.timezone }, delivery.attachments, facts);
  }
  await ctx.db.patch(delivery._id, { status: "queued", suppressionReason: undefined, nextAttemptAt: now, replyTo: contact.gymEmail, ...(rendered ? { subject: rendered.subject, html: rendered.html, text: rendered.text, copyVersion: OPERATIONAL_EMAIL_COPY_VERSION } : {}), updatedAt: now });
  const updated = (await ctx.db.get(delivery._id))!;
  await mirrorDelivery(ctx, updated);
  return true;
}

export const recordAttempt = internalMutation({
  args: {
    deliveryId: v.id("operationalEmailDeliveries"),
    leaseToken: v.string(),
    accepted: v.boolean(),
    retryable: v.boolean(),
    providerId: v.optional(v.string()),
    statusCode: v.optional(v.number()),
    errorCode: v.optional(v.string()),
    mode: v.optional(v.string()),
    deliveredTo: v.optional(v.string()),
    suppressionReason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.status !== "leased" || delivery.leaseToken !== args.leaseToken) return null;
    const now = Date.now();
    const suppressed = Boolean(args.suppressionReason);
    const addressSuppression = !args.accepted && args.retryable && !suppressed
      ? await findEmailSuppression(ctx, cleanEmail(delivery.recipientEmail))
      : null;
    const attempts = [...delivery.attempts, {
      attemptedAt: now,
      outcome: suppressed ? "suppressed" as const : args.accepted ? "accepted" as const : args.retryable ? "retryable_failure" as const : "terminal_failure" as const,
      statusCode: args.statusCode,
      errorCode: args.errorCode,
      mode: args.mode,
      deliveredTo: args.deliveredTo,
    }];
    // A platform operator's "send again" restarts the retry budget from the
    // attempts already made, so the history stays whole and the ladder is fresh.
    const attemptsThisRound = attempts.length - (delivery.attemptsBaseline ?? 0);
    const exhausted = attemptsThisRound >= MAX_ATTEMPTS;
    const status = suppressed
      ? "suppressed" as const
      : args.accepted
        ? "provider_accepted" as const
        : args.retryable && !exhausted && !addressSuppression
          ? "retrying" as const
          : addressSuppression
            ? "suppressed" as const
            : "failed" as const;
    const nextAttemptAt = status === "retrying" ? now + (RETRY_MINUTES[Math.min(attemptsThisRound - 1, RETRY_MINUTES.length - 1)] ?? RETRY_MINUTES[RETRY_MINUTES.length - 1] ?? 30) * 60_000 : undefined;
    await ctx.db.patch(delivery._id, {
      attempts,
      status,
      providerId: args.providerId ?? delivery.providerId,
      nextAttemptAt,
      leaseToken: undefined,
      leaseExpiresAt: undefined,
      lastErrorCode: args.errorCode,
      ...((suppressed || addressSuppression) ? { suppressionReason: args.suppressionReason ?? publicSuppressionReason(addressSuppression!.reason) } : {}),
      updatedAt: now,
    });
    const updated = (await ctx.db.get(delivery._id))!;
    await mirrorDelivery(ctx, updated);
    await syncRelatedApplicationStatus(ctx, updated);
    if (status === "failed" && delivery.organizationId) {
      await notifyOrganizationSupervisors(ctx, {
        organizationId: delivery.organizationId,
        branchId: delivery.branchId,
        kind: "operational_email_failed",
        title: "A gym email could not be delivered",
        body: `An email could not be delivered after ${attempts.length} attempts. Check email settings.`,
        titleMessage: systemMessage("communicationCompletion.notifications.emailFailed"),
        bodyMessage: systemMessage("communicationCompletion.notifications.emailFailedAttempts", { count: attempts.length }),
        // The automation workspace is intentionally deferred. Email delivery
        // failures belong with the authoritative activation/provider controls.
        href: "/settings?section=email",
        dedupeKey: `operational-email-failed:${delivery.publicId}`,
      });
    }
    if (status === "failed") await alertPlatformOfFailedMandatoryEmail(ctx, updated, attemptsThisRound);
    return null;
  },
});

export const recordWebhook = internalMutation({
  args: {
    webhookId: v.string(),
    providerId: v.optional(v.string()),
    eventType: v.string(),
    occurredAt: v.number(),
    recipientEmails: v.optional(v.array(v.string())),
    bounceType: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const duplicate = await ctx.db.query("operationalEmailWebhookEvents").withIndex("by_webhook_id", (q) => q.eq("webhookId", args.webhookId)).unique();
    if (duplicate) return null;
    const receivedAt = Date.now();
    await ctx.db.insert("operationalEmailWebhookEvents", { webhookId: args.webhookId, providerId: args.providerId, eventType: args.eventType, occurredAt: args.occurredAt, receivedAt });
    const delivery = args.providerId
      ? await ctx.db.query("operationalEmailDeliveries").withIndex("by_provider_id", (q) => q.eq("providerId", args.providerId)).unique()
      : null;

    const suppressionReason: EmailSuppressionReason | undefined = args.eventType === "email.complained"
      ? "complaint"
      : args.eventType === "email.bounced" && isHardBounce(args.bounceType)
        ? "hard_bounce"
        : undefined;
    if (suppressionReason) {
      const recipients = new Set((args.recipientEmails ?? []).map(cleanEmail).filter((email): email is string => Boolean(email)));
      if (recipients.size === 0) {
        const acceptedRecipient = acceptedProviderRecipient(delivery);
        if (acceptedRecipient) recipients.add(acceptedRecipient);
      }
      for (const email of recipients) {
        const existing = await findEmailSuppression(ctx, email);
        const shouldUpgrade = existing?.reason === "hard_bounce" && suppressionReason === "complaint";
        if (existing && !shouldUpgrade) continue;
        if (existing) {
          await ctx.db.patch(existing._id, { reason: suppressionReason, sourceWebhookId: args.webhookId, providerId: args.providerId, occurredAt: args.occurredAt, updatedAt: receivedAt });
        } else {
          await ctx.db.insert("operationalEmailSuppressions", { email, reason: suppressionReason, sourceWebhookId: args.webhookId, providerId: args.providerId, occurredAt: args.occurredAt, createdAt: receivedAt, updatedAt: receivedAt });
        }
      }
    }
    if (!delivery) return null;
    const nextStatus = args.eventType === "email.delivered"
      ? "delivered" as const
      : args.eventType === "email.complained" || args.eventType === "email.suppressed"
        ? "suppressed" as const
        : ["email.bounced", "email.failed"].includes(args.eventType)
          ? "failed" as const
          : undefined;
    if (!nextStatus) return null;
    const latestEventAt = delivery.providerEventAt;
    const olderEvent = latestEventAt !== undefined && args.occurredAt < latestEventAt;
    const losesTimestampTie = latestEventAt === args.occurredAt && providerEventRank(args.eventType) <= providerEventRank(delivery.providerEventType);
    const followsTerminalSuppression = (delivery.providerEventType === "email.complained" || delivery.providerEventType === "email.suppressed") && args.eventType === "email.delivered";
    if (olderEvent || losesTimestampTie || followsTerminalSuppression) return null;
    await ctx.db.patch(delivery._id, {
      status: nextStatus,
      providerEventAt: args.occurredAt,
      providerEventType: args.eventType,
      lastErrorCode: nextStatus === "failed" ? args.eventType : undefined,
      suppressionReason: nextStatus === "suppressed"
        ? args.eventType === "email.complained" ? "Recipient reported this email as spam" : "The email provider suppressed delivery"
        : undefined,
      updatedAt: receivedAt,
    });
    const updated = (await ctx.db.get(delivery._id))!;
    await mirrorDelivery(ctx, updated);
    await syncRelatedApplicationStatus(ctx, updated);
    if (nextStatus === "failed" && delivery.organizationId) {
      await notifyOrganizationSupervisors(ctx, {
        organizationId: delivery.organizationId,
        branchId: delivery.branchId,
        kind: "operational_email_failed",
        title: "A gym email could not be delivered",
        body: `The email service could not deliver an email. Check email settings.`,
        titleMessage: systemMessage("communicationCompletion.notifications.emailFailed"),
        bodyMessage: systemMessage("communicationCompletion.notifications.emailFailedProvider"),
        href: "/settings?section=email",
        dedupeKey: `operational-email-failed:${delivery.publicId}`,
      });
    }
    if (nextStatus === "failed") await alertPlatformOfFailedMandatoryEmail(ctx, updated, updated.attempts.length);
    return null;
  },
});

export const processDue = internalAction({
  args: {},
  returns: v.object({ processed: v.number(), disabled: v.boolean() }),
  handler: async (ctx) => {
    if (!deliveryEnabled()) return { processed: 0, disabled: true };
    const { mode } = resolveEmailMode();
    const sandboxTo = process.env.RIVET_EMAIL_SANDBOX_TO;
    const allowlist = parseEmailAllowlist(process.env.RIVET_EMAIL_ALLOWLIST);
    const apiKey = process.env.RESEND_API_KEY!.trim();
    // The configured address, shown as "RIVET Beta" while RIVET is in beta.
    const from = rivetSender(process.env.RESEND_FROM_EMAIL!);
    const deliveries = await ctx.runMutation(internal.operationalEmail.leaseDue, { limit: 25 }) as Delivery[];
    let processed = 0;
    for (const delivery of deliveries) {
      if (!delivery.leaseToken || !delivery.recipientEmail) continue;
      // The mode decides where the message may go. Sandbox never reaches the
      // real inbox; allowlist drops with a reason the gym can read; both are
      // recorded on the attempt so an audit shows exactly what happened.
      const route = routeEmail({ mode, kind: delivery.kind, recipient: delivery.recipientEmail, sandboxTo, allowlist });
      if (route.decision === "drop") {
        await ctx.runMutation(internal.operationalEmail.recordAttempt, { deliveryId: delivery._id, leaseToken: delivery.leaseToken, accepted: false, retryable: false, mode, suppressionReason: route.reason });
        processed += 1;
        continue;
      }
      const to = route.to;
      const subject = route.decision === "redirect" ? sandboxSubject(delivery.subject, route.originalRecipient) : delivery.subject;
      let accepted = false;
      let retryable = true;
      let providerId: string | undefined;
      let statusCode: number | undefined;
      let errorCode: string | undefined;
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": providerIdempotencyKey(delivery) },
          body: JSON.stringify({
            from,
            to: [to],
            subject,
            html: delivery.html,
            text: delivery.text,
            // Operational messages use a no-reply sender. Member mail replies
            // to the gym when it published a contact email; everything else
            // goes to RIVET's monitored address (or the environment override).
            reply_to: delivery.replyTo ?? (process.env.RESEND_REPLY_TO_EMAIL?.trim() || BRAND_CONTACT.email),
            ...(delivery.attachments?.length ? { attachments: delivery.attachments.map((attachment) => ({ filename: attachment.filename, content: attachment.contentBase64, content_type: attachment.contentType })) } : {}),
          }),
        });
        statusCode = response.status;
        accepted = response.ok;
        retryable = response.status === 408 || response.status === 409 || response.status === 425 || response.status === 429 || response.status >= 500;
        if (response.ok) {
          const payload = await response.json() as { id?: string };
          providerId = payload.id;
          if (!providerId) {
            accepted = false;
            retryable = true;
            errorCode = "provider_response_missing_id";
          }
        } else errorCode = `provider_http_${response.status}`;
      } catch {
        errorCode = "provider_network_error";
      }
      await ctx.runMutation(internal.operationalEmail.recordAttempt, { deliveryId: delivery._id, leaseToken: delivery.leaseToken, accepted, retryable, providerId, statusCode, errorCode, mode, deliveredTo: to });
      processed += 1;
    }
    return { processed, disabled: false };
  },
});

/**
 * Internal emails to RIVET's own operators for events that cannot wait for
 * someone to open the console: a gym that sent its first payment and is locked
 * out until RIVET looks, a workspace that failed to set up, an approved
 * application nobody has set up.
 *
 * Recipients come only from deployment configuration, never from a request.
 * `RIVET_PAYMENT_RECIPIENTS` wins when set; otherwise the applications inbox
 * (`RIVET_APPLICATION_RECIPIENTS`) is used, so no new setting is required.
 * Each message kind still has to be allowed in
 * `RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES` like every other platform email; until
 * it is, the row is stored as suppressed and shows in the email log.
 *
 * The in-app notification stays the primary record. This is the copy that
 * reaches an inbox.
 */
export const OPERATOR_ALERT_KINDS = [
  "platform_payment_submitted_internal",
  "platform_provisioning_failed_internal",
  "platform_approval_unprovisioned_internal",
  "platform_first_invoice_unpaid_internal",
] as const;
export type OperatorAlertKind = (typeof OPERATOR_ALERT_KINDS)[number];

export function operatorAlertRecipients(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  const configured = env.RIVET_PAYMENT_RECIPIENTS?.trim() ? env.RIVET_PAYMENT_RECIPIENTS : env.RIVET_APPLICATION_RECIPIENTS;
  return (configured ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item, index, all) => item && all.indexOf(item) === index);
}

export interface OperatorAlertInput {
  kind: OperatorAlertKind;
  /** One alert per event: the same key never queues twice for the same recipient. */
  dedupeKey: string;
  subject: string;
  headline: string;
  paragraphs: string[];
  rows?: EmailRow[];
  /** Console path, for example `/platform/billing?invoice=INV-1`. */
  consolePath: string;
  buttonLabel: string;
  relatedEntityType: string;
  relatedEntityPublicId: string;
}

/** Queues one internal email per configured recipient. Returns how many rows were queued (suppressed rows included). */
export async function queueOperatorAlert(ctx: MutationCtx, input: OperatorAlertInput): Promise<number> {
  const origin = (process.env.RIVET_SITE_URL ?? "https://www.rivetjo.com").replace(/\/$/, "");
  const rendered = renderBrandedEmail(input.subject, {
    language: "en",
    audience: "public",
    headline: input.headline,
    paragraphs: input.paragraphs,
    rows: input.rows ?? [],
    button: { label: input.buttonLabel, href: `${origin}${input.consolePath}` },
    reason: "Sent to RIVET's operator inbox. The same alert is in the console.",
    siteUrl: origin,
  });
  const recipients = operatorAlertRecipients();
  // With no recipient configured, still write one suppressed row so the email
  // log shows the alert was raised and could not be addressed.
  const targets: Array<string | undefined> = recipients.length > 0 ? recipients : [undefined];
  await Promise.all(targets.map((recipient, index) => enqueueOperationalEmail(ctx, {
    kind: input.kind,
    templateVersion: "operator-alert-v1",
    language: "en",
    recipientReference: recipient ?? "platform-operators",
    recipientEmail: recipient,
    dedupeKey: `${input.dedupeKey}:${index}`,
    relatedEntityType: input.relatedEntityType,
    relatedEntityPublicId: input.relatedEntityPublicId,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  })));
  return targets.length;
}
