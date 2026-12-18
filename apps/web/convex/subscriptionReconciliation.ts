import { submittedPayment } from "./subscriptionInvoiceProtection";
import { notifyPlatformAdmins } from "./notificationDelivery";
import { systemMessage } from "../src/lib/i18n/system-messages";
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { enqueueOperationalEmail } from "./operationalEmail";
import { pendingOnboardingFee } from "./onboardingBilling";
import { cardSyncPlanFor, scheduleCardSync, syncPlanIsEmpty } from "./polar";
import { intervalOf, loadPlanPrices, renewalCycleKey, renewalInvoiceData } from "./renewalInvoice";
import {
  INVOICE_LEAD_DAYS,
  MANUAL_PAYMENT_ADVANCE_DAYS,
  PAYMENT_TERM_DAYS,
  SUSPENSION_AFTER_DUE_DAYS,
  CARD_PAYMENT_LOCKOUT_DAYS,
  DAY_MS,
  cardLockoutAt,
  cardRenewalStage,
  cardTermsAgreed,
  type CardRenewalStage,
  manualRenewalDueAt,
  renewalEnforcementFrom,
  renewalInvoiceDue,
  renewalReminderDay,
  renewalSuspensionAt,
} from "./subscriptionTerm";

export { renewalReminderDay } from "./subscriptionTerm";

const SYSTEM_AUDIT_ACTOR_PUBLIC_ID = "system:subscription-reconciliation";
const SYSTEM_AUDIT_ACTOR_NAME = "RIVET billing automation";
const RECONCILIATION_ENABLED_ENV = "RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED";

function reconciliationEnabled(): boolean {
  return process.env[RECONCILIATION_ENABLED_ENV] === "1";
}

function subscriptionBoundary(organization: Doc<"organizations">): number | undefined {
  // Once a trial has ended, the paid period boundary is authoritative. This
  // avoids reconciling an old trial boundary for an active organization.
  const boundary = organization.status === "trial"
    ? organization.trialEndsAt
    : organization.currentPeriodEndsAt ?? organization.trialEndsAt;
  return boundary !== undefined && Number.isFinite(boundary) ? boundary : undefined;
}

type ReconciliationDecision = {
  boundary: number;
  /** The day the invoice is due: 10 days before the renewal date for an invoice raised on time. */
  dueAt: number;
  /** From here the unpaid renewal counts against the gym: the later of the renewal date and the due date. */
  enforceFrom: number;
  cycleKey: string;
  invoiceRow?: Doc<"domainRecords">;
  /** Card auto-pay will charge this renewal, or its charge failed and the 3 days to pay have not run out: nothing is raised, reminded or marked past due. */
  heldForCard: boolean;
  /** `subscriptionTerm.cardRenewalStage` for this renewal; `manual` for every gym without card auto-pay. */
  card: CardRenewalStage;
  /** Card renewal unpaid 3 days after the renewal date: the gym is suspended (`lockout`). */
  cardLockoutAt?: number;
  shouldCreate: boolean;
  shouldMarkPastDue: boolean;
  shouldMarkGymPastDue: boolean;
  shouldSuspend: boolean;
  shouldReview: boolean;
};

const UNPAID_RENEWAL_STATUSES = ["draft", "open", "past_due"];

async function reconciliationDecision(
  ctx: Pick<QueryCtx, "db"> | Pick<MutationCtx, "db">,
  organization: Doc<"organizations">,
  now: number,
): Promise<ReconciliationDecision | undefined> {
  if (!["trial", "active", "past_due"].includes(organization.status)) return undefined;
  const boundary = subscriptionBoundary(organization);
  if (boundary === undefined) return undefined;
  const interval = intervalOf(organization.billingInterval);
  const cycleKey = renewalCycleKey(organization, interval, boundary);
  const invoiceRows = await ctx.db
    .query("domainRecords")
    .withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "platformInvoice"))
    .collect();
  const invoiceRow = invoiceRows.find((row) => {
    const data = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data as Record<string, unknown> : {};
    return data.cycleKey === cycleKey;
  });
  const invoice = invoiceRow?.data && typeof invoiceRow.data === "object" && !Array.isArray(invoiceRow.data)
    ? invoiceRow.data as Record<string, unknown>
    : undefined;
  const currentStatus = invoice ? String(invoice.status) : undefined;
  // Existing invoices keep the dates they were issued with. A new one is
  // due 10 days before the renewal date, never with less than the
  // agreement's 14 days to pay (subscriptionTerm.manualRenewalDueAt).
  const dueAt = invoice === undefined
    ? manualRenewalDueAt({ boundary, issuedAt: now })
    : Date.parse(String(invoice.dueAt ?? "")) || boundary;
  const enforceFrom = renewalEnforcementFrom({ boundary, dueAt });
  // While card auto-pay covers this renewal the card provider charges it on
  // the renewal date; the job raises nothing, reminds nobody and marks
  // nothing past due. If the charge fails the gym keeps working until 3 days
  // after the renewal date; then the renewal is enforced here (`lockout`).
  // A gym that has not agreed to the card payment terms (agreement 1.4 or the
  // card panel) never reaches `failed` or `lockout`: its unpaid card renewal
  // follows the manual rules below, as its signed agreement says.
  const cardInput = { state: organization.cardAutoPay, failedBoundary: organization.cardAutoPayFailedBoundary, boundary, providerPeriodEndsAt: organization.cardAutoPayPeriodEndsAt, now, cardTermsAgreed: cardTermsAgreed(organization) };
  const card = cardRenewalStage(cardInput);
  if (card === "hold" || card === "failed") {
    return { boundary, dueAt, enforceFrom, cycleKey, invoiceRow, heldForCard: true, card, shouldCreate: false, shouldMarkPastDue: false, shouldMarkGymPastDue: false, shouldSuspend: false, shouldReview: false };
  }
  if (card === "lockout") {
    const unpaid = !["paid", "void"].includes(String(currentStatus ?? "open"));
    const review = unpaid && (submittedPayment(invoice ?? {}) || Boolean(invoice?.cardReview));
    return {
      boundary, dueAt, enforceFrom, cycleKey, invoiceRow, heldForCard: false, card, cardLockoutAt: cardLockoutAt(cardInput),
      shouldCreate: !invoiceRow, shouldMarkPastDue: currentStatus === "draft" || currentStatus === "open", shouldMarkGymPastDue: false,
      shouldSuspend: unpaid && !review, shouldReview: review,
    };
  }
  const shouldCreate = !invoiceRow && renewalInvoiceDue(boundary, now);
  const shouldMarkPastDue = !shouldCreate && now >= dueAt && (currentStatus === "draft" || currentStatus === "open");
  const effectiveStatus = shouldMarkPastDue ? "past_due" : currentStatus;
  // The gym itself only falls behind once its paid term has run out.
  const shouldMarkGymPastDue = Boolean(invoiceRow)
    && now >= enforceFrom
    && UNPAID_RENEWAL_STATUSES.includes(String(effectiveStatus))
    && (organization.status === "trial" || organization.status === "active");
  const enforcementDue = Boolean(invoiceRow)
    && now >= renewalSuspensionAt({ boundary, dueAt })
    && !["paid", "void"].includes(String(effectiveStatus))
    && organization.status !== "suspended"
    && organization.status !== "cancelled";
  const shouldReview = enforcementDue && submittedPayment(invoice ?? {});
  const shouldSuspend = enforcementDue && !shouldReview;
  return { boundary, cycleKey, invoiceRow, dueAt, enforceFrom, heldForCard: false, card, shouldCreate, shouldMarkPastDue, shouldMarkGymPastDue, shouldSuspend, shouldReview };
}

type SystemAuditInput = {
  action: string;
  entityType: string;
  entityPublicId: string;
  entityLabel: string;
  summary: string;
  reason: string;
  cycleKey: string;
  phase: "invoice_created" | "past_due" | "gym_past_due" | "suspended" | "payment_review";
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  occurredAt: number;
};

async function recordSystemAudit(ctx: MutationCtx, input: SystemAuditInput): Promise<void> {
  const correlationId = `${SYSTEM_AUDIT_ACTOR_PUBLIC_ID}:${input.phase}:${input.cycleKey}`;
  const existing = await ctx.db
    .query("platformAuditEvents")
    .withIndex("by_entity", (q) => q.eq("entityType", input.entityType).eq("entityPublicId", input.entityPublicId))
    .collect();
  if (existing.some((event) => event.correlationId === correlationId)) return;
  await ctx.db.insert("platformAuditEvents", {
    publicId: crypto.randomUUID(),
    actorPublicId: SYSTEM_AUDIT_ACTOR_PUBLIC_ID,
    actorName: SYSTEM_AUDIT_ACTOR_NAME,
    action: input.action,
    entityType: input.entityType,
    entityPublicId: input.entityPublicId,
    entityLabel: input.entityLabel,
    summary: input.summary,
    reason: input.reason,
    before: input.before,
    after: input.after,
    correlationId,
    occurredAt: input.occurredAt,
  });
}

function iso(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

function publicId(value: { publicId?: string; _id: string }): string {
  return value.publicId ?? String(value._id);
}

async function ownerRecipient(ctx: MutationCtx, organizationId: Id<"organizations">): Promise<{ reference: string; email?: string } | null> {
  const memberships = await ctx.db.query("organizationMemberships").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect();
  const owner = memberships.find((membership) => membership.active && membership.role === "owner");
  const user = owner ? await ctx.db.get(owner.userId) : null;
  if (!user || user.status === "deactivated") return null;
  return { reference: user.publicId ?? String(user._id), email: user.email };
}

type PlatformEmailKind = "platform_invoice_issued" | "platform_invoice_reminder" | "platform_invoice_past_due" | "platform_subscription_suspended";

/** The suspension email for a gym whose card renewal stayed unpaid 3 days after the renewal date says so. */
const CARD_SUSPENDED_TEMPLATE = "platform-subscription-suspended-card-v1";

const TEMPLATE_VERSIONS: Record<PlatformEmailKind, string> = {
  platform_invoice_issued: "platform-invoice-issued-auto-v1",
  platform_invoice_reminder: "platform-invoice-reminder-v2",
  platform_invoice_past_due: "platform-invoice-past-due-v1",
  platform_subscription_suspended: "platform-subscription-suspended-v1",
};

/** The invoice rows an email shows: number, amount, term and due date. */
function invoiceFacts(invoiceId: string, invoice: Record<string, unknown>) {
  const amountMinor = invoice.amountMinor;
  if (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor)) return undefined;
  const when = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
  // A renewal's new term starts when the paid one ends: the gym sees both its pay-by date and that day.
  const renewal = typeof invoice.cycleKey === "string" && invoice.cycleKey.startsWith("subscription:");
  return { type: "invoice" as const, invoiceNumber: invoiceId, amountMinor, currency: typeof invoice.currency === "string" ? invoice.currency : "JOD", periodStart: when(invoice.periodStart), periodEnd: when(invoice.periodEnd), dueAt: when(invoice.dueAt), ...(renewal && when(invoice.periodStart) ? { termEndsAt: when(invoice.periodStart) } : {}) };
}

async function queuePlatformEmail(ctx: MutationCtx, input: {
  organizationId: Id<"organizations">;
  kind: PlatformEmailKind;
  invoiceId: string;
  cycleKey: string;
  recipient: { reference: string; email?: string };
  invoice?: Record<string, unknown>;
  /** Separates several emails of one kind for one cycle, such as each reminder. */
  dedupeSuffix?: string;
  /** The card renewal failed and stayed unpaid: the email says so. */
  cardFailure?: boolean;
}): Promise<void> {
  const invoiceFact = input.invoice ? invoiceFacts(input.invoiceId, input.invoice) : undefined;
  const facts = input.cardFailure && invoiceFact ? { ...invoiceFact, cardFailure: true } : invoiceFact;
  await enqueueOperationalEmail(ctx, {
    organizationId: input.organizationId,
    kind: input.kind,
    templateVersion: input.cardFailure ? CARD_SUSPENDED_TEMPLATE : TEMPLATE_VERSIONS[input.kind],
    recipientReference: input.recipient.reference,
    recipientEmail: input.recipient.email,
    relatedEntityType: "platform_invoice",
    relatedEntityPublicId: input.invoiceId,
    ...(facts ? { facts } : {}),
    dedupeKey: `${input.kind.replace(/_/g, "-")}:${input.cycleKey}${input.dedupeSuffix ? `:${input.dedupeSuffix}` : ""}`,
  });
}

type OrganizationResult = { invoiceCreated: boolean; markedPastDue: boolean; suspended: boolean };

async function reconcileOrganization(ctx: MutationCtx, organization: Doc<"organizations">, now: number, planPrices: Map<string, number>): Promise<OrganizationResult> {
  const decision = await reconciliationDecision(ctx, organization, now);
  if (!decision) return { invoiceCreated: false, markedPastDue: false, suspended: false };
  if (decision.card !== "manual") await keepCardSubscriptionInStep(ctx, organization, now);
  if (decision.heldForCard) return { invoiceCreated: false, markedPastDue: false, suspended: false };
  if (decision.card === "lockout") return await enforceCardLockout(ctx, organization, decision, now, planPrices);
  const { boundary, cycleKey, dueAt, enforceFrom } = decision;
  const interval = intervalOf(organization.billingInterval);
  const orgPublicId = publicId(organization);
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "marketplaceGym")).first();
  const listingData = listing && listing.data && typeof listing.data === "object" && !Array.isArray(listing.data) ? listing.data as Record<string, unknown> : {};
  let invoiceRow = decision.invoiceRow;
  let invoiceCreated = false;
  const recipient = await ownerRecipient(ctx, organization._id);
  if (decision.shouldCreate && !invoiceRow) {
    const onboardingFeeMinor = await pendingOnboardingFee(ctx, organization);
    const invoiceId = `INV-${crypto.randomUUID()}`;
    const invoice = renewalInvoiceData({ organization, listingPublicId: listing?.publicId, boundary, now, dueAt, planPrices, onboardingFeeMinor, invoiceId });
    const createdAt = Date.parse(String(invoice.createdAt));
    const id = await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: invoiceId, createdAt, updatedAt: createdAt, data: invoice });
    invoiceRow = (await ctx.db.get(id)) ?? undefined;
    invoiceCreated = true;
    if (recipient) await queuePlatformEmail(ctx, { organizationId: organization._id, kind: "platform_invoice_issued", invoiceId, cycleKey, recipient, invoice });
    await recordSystemAudit(ctx, {
      action: "subscription.invoice.created",
      entityType: "platform_invoice",
      entityPublicId: invoiceId,
      entityLabel: invoiceId,
      summary: `Automated invoice ${invoiceId} created for ${organization.name}.`,
      reason: `Invoice generated automatically up to ${INVOICE_LEAD_DAYS} days before the ${interval} subscription boundary, due ${MANUAL_PAYMENT_ADVANCE_DAYS} days before it and never sooner than ${PAYMENT_TERM_DAYS} days after issue.`,
      cycleKey,
      phase: "invoice_created",
      before: { invoiceStatus: null, cycleKey },
      after: { invoiceId, invoiceStatus: "open", amountMinor: invoice.amountMinor, billingInterval: interval, dueAt: invoice.dueAt, periodEnd: invoice.periodEnd, cycleKey },
      occurredAt: now,
    });
  }
  if (!invoiceRow) return { invoiceCreated, markedPastDue: false, suspended: false };
  const invoice = (invoiceRow.data && typeof invoiceRow.data === "object" && !Array.isArray(invoiceRow.data) ? invoiceRow.data : {}) as Record<string, unknown>;
  // A platform operator may void an automated cycle as a deliberate ledger
  // exception. Preserve that decision and never recreate the same cycle.
  if (String(invoice.status) === "void") return { invoiceCreated, markedPastDue: false, suspended: false };
  // Reminders 7, 3 and 1 days before the invoice is due, while it is unpaid
  // and the gym has not already sent its payment details.
  const reminderDay = renewalReminderDay(dueAt, now);
  const claimSent = invoice.paymentClaim && typeof invoice.paymentClaim === "object" && (invoice.paymentClaim as Record<string, unknown>).status === "submitted";
  if (reminderDay !== undefined && recipient && ["draft", "open"].includes(String(invoice.status)) && !claimSent) {
    await queuePlatformEmail(ctx, { organizationId: organization._id, kind: "platform_invoice_reminder", invoiceId: invoiceRow.publicId, cycleKey, recipient, invoice, dedupeSuffix: `${reminderDay}d` });
  }
  let markedPastDue = false;
  let organizationStatus = organization.status;
  const invoiceDue = now >= dueAt && ["draft", "open"].includes(String(invoice.status));
  // The gym itself goes past due only once its paid term has ended; an
  // invoice due 10 days early is overdue on its own until then.
  const gymDue = now >= enforceFrom
    && UNPAID_RENEWAL_STATUSES.includes(invoiceDue ? "past_due" : String(invoice.status))
    && (organization.status === "trial" || organization.status === "active");
  if (invoiceDue || gymDue) {
    const updatedAt = Date.now();
    const previousOrganizationStatus = organization.status;
    const previousSubscriptionStatus = listingData.subscriptionStatus;
    const previousInvoiceStatus = String(invoice.status);
    const pastDueReason = `Subscription invoice ${invoiceRow.publicId} is due.`;
    if (invoiceDue) {
      const updated = { ...invoice, status: "past_due", pastDueAt: iso(now), updatedAt: iso(updatedAt) };
      await ctx.db.patch(invoiceRow._id, { data: updated, updatedAt });
      markedPastDue = true;
      if (recipient) await queuePlatformEmail(ctx, { organizationId: organization._id, kind: "platform_invoice_past_due", invoiceId: invoiceRow.publicId, cycleKey, recipient, invoice: updated });
    }
    if (gymDue) {
      const gymReason = `Subscription invoice ${invoiceRow.publicId} is unpaid and the paid term has ended.`;
      await ctx.db.patch(organization._id, { status: "past_due", subscriptionStatusReason: invoiceDue ? pastDueReason : gymReason, updatedAt });
      organizationStatus = "past_due";
      if (listing) {
        await ctx.db.patch(listing._id, { data: { ...listingData, subscriptionStatus: "overdue", subscriptionStatusReason: invoiceDue ? pastDueReason : gymReason }, updatedAt });
      }
    }
    if (invoiceDue) {
      await recordSystemAudit(ctx, {
        action: "subscription.invoice.past_due",
        entityType: "platform_invoice",
        entityPublicId: invoiceRow.publicId,
        entityLabel: invoiceRow.publicId,
        summary: `Automated invoice ${invoiceRow.publicId} was marked past due.`,
        reason: pastDueReason,
        cycleKey,
        phase: "past_due",
        before: { invoiceStatus: previousInvoiceStatus, organizationStatus: previousOrganizationStatus, subscriptionStatus: previousSubscriptionStatus, cycleKey },
        after: gymDue
          ? { invoiceStatus: "past_due", organizationStatus: "past_due", subscriptionStatus: "overdue", cycleKey }
          : { invoiceStatus: "past_due", organizationStatus: previousOrganizationStatus, subscriptionStatus: previousSubscriptionStatus, cycleKey },
        occurredAt: now,
      });
    } else {
      await recordSystemAudit(ctx, {
        action: "subscription.past_due",
        entityType: "platform_gym",
        entityPublicId: listing?.publicId ?? orgPublicId,
        entityLabel: organization.name,
        summary: `${organization.name} is past due: its paid term ended with ${invoiceRow.publicId} unpaid.`,
        reason: `Subscription invoice ${invoiceRow.publicId} is unpaid and the paid term has ended.`,
        cycleKey,
        phase: "gym_past_due",
        before: { invoiceStatus: previousInvoiceStatus, organizationStatus: previousOrganizationStatus, subscriptionStatus: previousSubscriptionStatus, cycleKey },
        after: { invoiceStatus: previousInvoiceStatus, organizationStatus: "past_due", subscriptionStatus: "overdue", cycleKey },
        occurredAt: now,
      });
    }
  }
  const status = markedPastDue ? "past_due" : String(invoice.status);
  const graceExpired = now >= renewalSuspensionAt({ boundary, dueAt });
  if (!graceExpired || status === "paid") return { invoiceCreated, markedPastDue, suspended: false };
  const latest = await ctx.db.get(invoiceRow._id);
  const latestData = latest && latest.data && typeof latest.data === "object" && !Array.isArray(latest.data) ? latest.data as Record<string, unknown> : invoice;
  if (["paid", "void"].includes(String(latestData.status)) || organizationStatus === "suspended" || organizationStatus === "cancelled") return { invoiceCreated, markedPastDue, suspended: false };
  if (submittedPayment(latestData)) {
    // Keep the original due/past-due clocks. A returned claim is enforceable
    // on the next run; submitting again never manufactures a new grace period.
    await notifyPlatformAdmins(ctx, {
      kind: "platform_payment_submitted",
      title: "Gym payment to confirm",
      titleMessage: systemMessage("communicationCompletion.notifications.paymentToConfirm"),
      body: `${organization.name} · ${invoiceRow.publicId}`,
      bodyMessage: systemMessage("communicationCompletion.notifications.facts2", { a: organization.name, b: invoiceRow.publicId }),
      href: `/platform/billing?invoice=${invoiceRow.publicId}`,
      dedupeKey: `subscription-payment-review:${cycleKey}`,
    });
    await recordSystemAudit(ctx, {
      action: "subscription.payment_review_required", entityType: "platform_invoice", entityPublicId: invoiceRow.publicId, entityLabel: invoiceRow.publicId,
      summary: "Automatic suspension withheld: submitted payment requires operator review.",
      reason: "Confirm or return the existing payment claim; the original due date and enforcement clock remain unchanged.",
      cycleKey, phase: "payment_review", before: { invoiceStatus: latestData.status, dueAt: iso(dueAt) },
      after: { reviewRequired: true, dueAt: iso(dueAt) }, occurredAt: now,
    });
    return { invoiceCreated, markedPastDue, suspended: false };
  }
  const updatedAt = Date.now();
  const latestListing = listing ? await ctx.db.get(listing._id) : null;
  const latestListingData = latestListing && latestListing.data && typeof latestListing.data === "object" && !Array.isArray(latestListing.data) ? latestListing.data as Record<string, unknown> : listingData;
  const previousSubscriptionStatus = latestListingData.subscriptionStatus;
  const suspensionReason = `Subscription invoice ${invoiceRow.publicId} remained unpaid ${SUSPENSION_AFTER_DUE_DAYS} days after the paid term ended (or after its due date, if later), after written notice.`;
  await ctx.db.patch(organization._id, { status: "suspended", subscriptionStatusReason: suspensionReason, updatedAt });
  if (listing) {
    await ctx.db.patch(listing._id, { data: { ...latestListingData, subscriptionStatus: "suspended", isPublic: false, subscriptionStatusReason: suspensionReason }, updatedAt });
  }
  if (recipient) await queuePlatformEmail(ctx, { organizationId: organization._id, kind: "platform_subscription_suspended", invoiceId: invoiceRow.publicId, cycleKey, recipient });
  await recordSystemAudit(ctx, {
    action: "subscription.suspended",
    entityType: "platform_gym",
    entityPublicId: listing?.publicId ?? orgPublicId,
    entityLabel: organization.name,
    summary: `Automated suspension applied to ${organization.name}.`,
    reason: suspensionReason,
    cycleKey,
    phase: "suspended",
    before: { invoiceStatus: String(latestData.status), organizationStatus, subscriptionStatus: previousSubscriptionStatus, isPublic: listing ? Boolean(latestListingData.isPublic) : null, cycleKey },
    after: { invoiceStatus: String(latestData.status), organizationStatus: "suspended", subscriptionStatus: "suspended", isPublic: false, cycleKey },
    occurredAt: now,
  });
  return { invoiceCreated, markedPastDue, suspended: true };
}

/**
 * Card auto-pay changes the provider has not caught up with yet (a new
 * recurring price, a period end off RIVET's renewal date, a subscription to
 * stop): the sync action applies them. Inert without the Polar token.
 */
async function keepCardSubscriptionInStep(ctx: MutationCtx, organization: Doc<"organizations">, now: number): Promise<void> {
  if (!organization.polarSubscriptionId) return;
  const plan = await cardSyncPlanFor(ctx, organization, now);
  if (!syncPlanIsEmpty(plan)) await scheduleCardSync(ctx, organization._id);
}

/**
 * A card renewal still unpaid 3 days after the renewal date
 * (`CARD_PAYMENT_LOCKOUT_DAYS`): the invoice is past due, the gym is
 * suspended (billing-only lockout, listing hidden), card auto-pay ends and
 * the invoice stays payable by card or CliQ/bank. A payment sent for review
 * withholds the suspension, as on the manual path. Paying reactivates the gym
 * through `settlePlatformInvoicePayment`.
 */
async function enforceCardLockout(ctx: MutationCtx, organization: Doc<"organizations">, decision: ReconciliationDecision, now: number, planPrices: Map<string, number>): Promise<OrganizationResult> {
  const { boundary, cycleKey } = decision;
  const lockoutAt = decision.cardLockoutAt ?? boundary + CARD_PAYMENT_LOCKOUT_DAYS * DAY_MS;
  const orgPublicId = publicId(organization);
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "marketplaceGym")).first();
  const listingData = listing && listing.data && typeof listing.data === "object" && !Array.isArray(listing.data) ? listing.data as Record<string, unknown> : {};
  const recipient = await ownerRecipient(ctx, organization._id);
  let invoiceRow = decision.invoiceRow;
  let invoiceCreated = false;
  if (!invoiceRow) {
    const invoiceId = `INV-${crypto.randomUUID()}`;
    const invoice = renewalInvoiceData({ organization, listingPublicId: listing?.publicId, boundary, now, dueAt: lockoutAt, planPrices, onboardingFeeMinor: 0, invoiceId });
    const createdAt = Date.parse(String(invoice.createdAt));
    const id = await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "platformInvoice", publicId: invoiceId, createdAt, updatedAt: createdAt, data: { ...invoice, issuedBy: "card_payment_failed" } });
    invoiceRow = (await ctx.db.get(id)) ?? undefined;
    invoiceCreated = true;
    await recordSystemAudit(ctx, {
      action: "subscription.invoice.created", entityType: "platform_invoice", entityPublicId: invoiceId, entityLabel: invoiceId,
      summary: `Renewal invoice ${invoiceId} raised for ${organization.name}: no card payment arrived for the renewal.`,
      reason: `Card auto-pay did not pay the renewal within ${CARD_PAYMENT_LOCKOUT_DAYS} days of the renewal date.`,
      cycleKey, phase: "invoice_created", before: { invoiceStatus: null, cycleKey },
      after: { invoiceId, invoiceStatus: "open", amountMinor: invoice.amountMinor, dueAt: invoice.dueAt, periodEnd: invoice.periodEnd, cycleKey }, occurredAt: now,
    });
  }
  if (!invoiceRow) return { invoiceCreated, markedPastDue: false, suspended: false };
  let invoice = (invoiceRow.data && typeof invoiceRow.data === "object" && !Array.isArray(invoiceRow.data) ? invoiceRow.data : {}) as Record<string, unknown>;
  if (["paid", "void"].includes(String(invoice.status))) return { invoiceCreated, markedPastDue: false, suspended: false };
  let markedPastDue = false;
  if (["draft", "open"].includes(String(invoice.status))) {
    const updatedAt = Date.now();
    invoice = { ...invoice, status: "past_due", pastDueAt: iso(now), updatedAt: iso(updatedAt) };
    await ctx.db.patch(invoiceRow._id, { data: invoice, updatedAt });
    markedPastDue = true;
  }
  if (submittedPayment(invoice) || invoice.cardReview) {
    await notifyPlatformAdmins(ctx, {
      kind: "platform_payment_submitted",
      title: "Gym payment to confirm",
      titleMessage: systemMessage("communicationCompletion.notifications.paymentToConfirm"),
      body: `${organization.name} · ${invoiceRow.publicId}`,
      bodyMessage: systemMessage("communicationCompletion.notifications.facts2", { a: organization.name, b: invoiceRow.publicId }),
      href: `/platform/billing?invoice=${invoiceRow.publicId}`,
      dedupeKey: `subscription-payment-review:${cycleKey}`,
    });
    await recordSystemAudit(ctx, {
      action: "subscription.payment_review_required", entityType: "platform_invoice", entityPublicId: invoiceRow.publicId, entityLabel: invoiceRow.publicId,
      summary: "Automatic suspension withheld: a payment for this card renewal requires operator review.",
      reason: "Confirm or return the payment; the card lockout date stays unchanged.",
      cycleKey, phase: "payment_review", before: { invoiceStatus: invoice.status, lockoutAt: iso(lockoutAt) },
      after: { reviewRequired: true, lockoutAt: iso(lockoutAt) }, occurredAt: now,
    });
    return { invoiceCreated, markedPastDue, suspended: false };
  }
  const updatedAt = Date.now();
  const suspensionReason = `Card payment for subscription invoice ${invoiceRow.publicId} did not arrive within ${CARD_PAYMENT_LOCKOUT_DAYS} days of the renewal date.`;
  // Card auto-pay ends here; the sync action stops the provider subscription
  // and records it as ended. Paying the invoice any way reactivates the gym.
  await ctx.db.patch(organization._id, { status: "suspended", subscriptionStatusReason: suspensionReason, cardAutoPayEndedReason: "payment_failed", updatedAt });
  if (listing) {
    await ctx.db.patch(listing._id, { data: { ...listingData, subscriptionStatus: "suspended", isPublic: false, subscriptionStatusReason: suspensionReason }, updatedAt });
  }
  if (recipient) await queuePlatformEmail(ctx, { organizationId: organization._id, kind: "platform_subscription_suspended", invoiceId: invoiceRow.publicId, cycleKey, recipient, invoice, cardFailure: true });
  await recordSystemAudit(ctx, {
    action: "subscription.suspended",
    entityType: "platform_gym",
    entityPublicId: listing?.publicId ?? orgPublicId,
    entityLabel: organization.name,
    summary: `Automated suspension applied to ${organization.name}: its card renewal stayed unpaid.`,
    reason: suspensionReason,
    cycleKey,
    phase: "suspended",
    before: { invoiceStatus: String(invoice.status), organizationStatus: organization.status, subscriptionStatus: listingData.subscriptionStatus, isPublic: listing ? Boolean(listingData.isPublic) : null, cardAutoPay: organization.cardAutoPay ?? null, cycleKey },
    after: { invoiceStatus: String(invoice.status), organizationStatus: "suspended", subscriptionStatus: "suspended", isPublic: false, cardAutoPayEndedReason: "payment_failed", lockoutAt: iso(lockoutAt), cycleKey },
    occurredAt: now,
  });
  const suspended = await ctx.db.get(organization._id);
  if (suspended) await keepCardSubscriptionInStep(ctx, suspended, now);
  return { invoiceCreated, markedPastDue, suspended: true };
}

/**
 * Reconciles the platform subscription clock. This mutation is intentionally
 * internal: the cron is the operator, and manual invoice rows without a cycle
 * key are never altered by this process.
 */
export const reconcile = internalMutation({
  args: { now: v.optional(v.number()) },
  returns: v.object({ enabled: v.boolean(), processed: v.number(), invoicesCreated: v.number(), markedPastDue: v.number(), suspended: v.number() }),
  handler: async (ctx, args) => {
    if (!reconciliationEnabled()) {
      return { enabled: false, processed: 0, invoicesCreated: 0, markedPastDue: 0, suspended: 0 };
    }
    const now = args.now ?? Date.now();
    const planPrices = await loadPlanPrices(ctx);
    const organizations = await ctx.db.query("organizations").collect();
    let invoicesCreated = 0;
    let markedPastDue = 0;
    let suspended = 0;
    for (const organization of organizations) {
      const result = await reconcileOrganization(ctx, organization, now, planPrices);
      if (result.invoiceCreated) invoicesCreated += 1;
      if (result.markedPastDue) markedPastDue += 1;
      if (result.suspended) suspended += 1;
    }
    return { enabled: true, processed: organizations.length, invoicesCreated, markedPastDue, suspended };
  },
});

/**
 * Read-only aggregate preview for operators. It intentionally returns counts
 * and boundary timestamps only: no tenant names, invoice identifiers, or
 * customer data are exposed through release diagnostics.
 */
export const preview = internalQuery({
  args: { now: v.optional(v.number()) },
  returns: v.object({
    enabled: v.boolean(),
    processed: v.number(),
    eligible: v.number(),
    invoicesToCreate: v.number(),
    invoicesToMarkPastDue: v.number(),
    organizationsToMarkPastDue: v.number(),
    organizationsHeldForCard: v.number(),
    organizationsToSuspend: v.number(),
    paymentReviewsRequired: v.number(),
    earliestBoundary: v.optional(v.number()),
    latestBoundary: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const organizations = await ctx.db.query("organizations").collect();
    let eligible = 0;
    let invoicesToCreate = 0;
    let invoicesToMarkPastDue = 0;
    let organizationsToMarkPastDue = 0;
    let organizationsHeldForCard = 0;
    let organizationsToSuspend = 0;
    let paymentReviewsRequired = 0;
    let earliestBoundary: number | undefined;
    let latestBoundary: number | undefined;
    for (const organization of organizations) {
      const decision = await reconciliationDecision(ctx, organization, now);
      if (!decision) continue;
      eligible += 1;
      if (decision.shouldCreate) invoicesToCreate += 1;
      if (decision.shouldMarkPastDue) invoicesToMarkPastDue += 1;
      if (decision.shouldMarkGymPastDue) organizationsToMarkPastDue += 1;
      if (decision.heldForCard) organizationsHeldForCard += 1;
      if (decision.shouldSuspend) organizationsToSuspend += 1;
      if (decision.shouldReview) paymentReviewsRequired += 1;
      earliestBoundary = earliestBoundary === undefined ? decision.boundary : Math.min(earliestBoundary, decision.boundary);
      latestBoundary = latestBoundary === undefined ? decision.boundary : Math.max(latestBoundary, decision.boundary);
    }
    return {
      enabled: reconciliationEnabled(),
      processed: organizations.length,
      eligible,
      invoicesToCreate,
      invoicesToMarkPastDue,
      organizationsToMarkPastDue,
      organizationsHeldForCard,
      organizationsToSuspend,
      paymentReviewsRequired,
      ...(earliestBoundary === undefined ? {} : { earliestBoundary }),
      ...(latestBoundary === undefined ? {} : { latestBoundary }),
    };
  },
});
