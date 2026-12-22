import { notifyPlatformAdmins } from "./notificationDelivery";
import { systemMessage } from "../src/lib/i18n/system-messages";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { keyPrefixRange, RECONCILE_FAILURE_PREFIX, RECONCILE_JOB, recordJobCompleted, recordJobRun, reconcileFailureKey } from "./jobHeartbeat";
import { logRedactedServerError } from "./telemetry";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { enqueueOperationalEmail } from "./operationalEmail";
import { pendingOnboardingFee } from "./onboardingBilling";
import { cardSyncPlanFor, scheduleCardSync, syncPlanIsEmpty } from "./polar";
import { commercialSettings } from "./platformCommerce";
import { platformInvoiceAttachment, platformInvoiceEmailFacts } from "./platformInvoiceDocument";
import { resolveRecipientLanguage } from "../src/lib/i18n/communication";
import { intervalOf, loadPlanPrices, renewalCycleKey, renewalInvoiceData } from "./renewalInvoice";
import {
  INVOICE_LEAD_DAYS,
  MANUAL_PAYMENT_ADVANCE_DAYS,
  PAYMENT_TERM_DAYS,
  SUSPENSION_AFTER_DUE_DAYS,
  CARD_PAYMENT_LOCKOUT_DAYS,
  CARD_RENEWAL_NOTICE_DAYS,
  DAY_MS,
  cardLockoutAt,
  cardRenewalStage,
  cardTermsAgreed,
  enforcementHold,
  type CardRenewalStage,
  type EnforcementHold,
  manualRenewalDueAt,
  renewalBoundaryOf,
  renewalEnforcementFrom,
  renewalInvoiceDue,
  renewalReminderDay,
  renewalSuspensionAt,
  withReactivationFee,
} from "./subscriptionTerm";

export { renewalReminderDay } from "./subscriptionTerm";

const SYSTEM_AUDIT_ACTOR_PUBLIC_ID = "system:subscription-reconciliation";
const SYSTEM_AUDIT_ACTOR_NAME = "RIVET billing automation";
const RECONCILIATION_ENABLED_ENV = "RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED";

function reconciliationEnabled(): boolean {
  return process.env[RECONCILIATION_ENABLED_ENV] === "1";
}

const subscriptionBoundary = renewalBoundaryOf;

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
  /** Why suspension of the overdue renewal is withheld or released (`subscriptionTerm.enforcementHold`). */
  hold: EnforcementHold;
  /**
   * The renewal invoice for a term that has begun was voided and nothing paid
   * for it: the gym keeps access and is billed nothing (launch review SUB-01).
   * The job leaves the operator's decision alone and tells the operators daily.
   */
  voidedCycle: boolean;
  /**
   * Plan-change invoices (`change:` cycle keys) past their due date and still unpaid for a term the
   * gym is already using. Nothing suspends on these by itself (launch review SUB-04, owner decision
   * pending); the operators are told once per invoice.
   */
  unpaidChangeInvoices: string[];
};

const RECONCILE_PAGE_SIZE = 50;
const RECONCILED_STATUSES = ["trial", "active", "past_due"];
const UNPAID_RENEWAL_STATUSES = ["draft", "open", "past_due"];

async function reconciliationDecision(
  ctx: Pick<QueryCtx, "db"> | Pick<MutationCtx, "db">,
  organization: Doc<"organizations">,
  now: number,
): Promise<ReconciliationDecision | undefined> {
  if (!RECONCILED_STATUSES.includes(organization.status)) return undefined;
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
  const voidedCycle = currentStatus === "void" && now >= boundary;
  const unpaidChangeInvoices = invoiceRows
    .filter((row) => {
      const data = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data as Record<string, unknown> : {};
      return typeof data.cycleKey === "string" && data.cycleKey.startsWith("change:") && ["open", "past_due"].includes(String(data.status)) && Date.parse(String(data.dueAt ?? "")) <= now;
    })
    .map((row) => row.publicId);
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
    return { boundary, dueAt, enforceFrom, cycleKey, invoiceRow, heldForCard: true, card, shouldCreate: false, shouldMarkPastDue: false, shouldMarkGymPastDue: false, shouldSuspend: false, shouldReview: false, hold: "none", voidedCycle, unpaidChangeInvoices };
  }
  if (card === "lockout") {
    const unpaid = !["paid", "void"].includes(String(currentStatus ?? "open"));
    const hold = unpaid ? enforcementHold(invoice ?? {}, now) : "none";
    return {
      boundary, dueAt, enforceFrom, cycleKey, invoiceRow, heldForCard: false, card, cardLockoutAt: cardLockoutAt(cardInput),
      shouldCreate: !invoiceRow, shouldMarkPastDue: currentStatus === "draft" || currentStatus === "open", shouldMarkGymPastDue: false,
      shouldSuspend: unpaid && (hold === "none" || hold === "expired"), shouldReview: hold === "review", hold, voidedCycle, unpaidChangeInvoices,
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
  const hold = enforcementDue ? enforcementHold(invoice ?? {}, now) : "none";
  const shouldReview = hold === "review";
  const shouldSuspend = enforcementDue && (hold === "none" || hold === "expired");
  return { boundary, cycleKey, invoiceRow, dueAt, enforceFrom, heldForCard: false, card, shouldCreate, shouldMarkPastDue, shouldMarkGymPastDue, shouldSuspend, shouldReview, hold, voidedCycle, unpaidChangeInvoices };
}

type SystemAuditInput = {
  action: string;
  entityType: string;
  entityPublicId: string;
  entityLabel: string;
  summary: string;
  reason: string;
  cycleKey: string;
  phase: "invoice_created" | "past_due" | "gym_past_due" | "suspended" | "reactivation_fee_added" | "payment_review" | "voided_cycle" | "reconcile_failed";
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

type OwnerRecipient = { reference: string; email?: string; name?: string };

async function ownerRecipient(ctx: MutationCtx, organizationId: Id<"organizations">): Promise<OwnerRecipient | null> {
  const memberships = await ctx.db.query("organizationMemberships").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect();
  const owner = memberships.find((membership) => membership.active && membership.role === "owner");
  const user = owner ? await ctx.db.get(owner.userId) : null;
  if (!user || user.status === "deactivated") return null;
  return { reference: user.publicId ?? String(user._id), email: user.email, name: user.fullName };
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

/** Kinds that carry the invoice as a PDF with where to pay: the notice the gym acts on, not every reminder (launch review SUB-10). */
const PDF_ATTACHED_KINDS: ReadonlySet<PlatformEmailKind> = new Set<PlatformEmailKind>(["platform_invoice_issued", "platform_invoice_past_due", "platform_subscription_suspended"]);

async function queuePlatformEmail(ctx: MutationCtx, input: {
  organizationId: Id<"organizations">;
  kind: PlatformEmailKind;
  invoiceId: string;
  cycleKey: string;
  recipient: OwnerRecipient;
  invoice?: Record<string, unknown>;
  /** Separates several emails of one kind for one cycle, such as each reminder. */
  dedupeSuffix?: string;
  /** The card renewal failed and stayed unpaid: the email says so. */
  cardFailure?: boolean;
}): Promise<void> {
  const invoiceFact = input.invoice ? platformInvoiceEmailFacts(input.invoiceId, input.invoice) : undefined;
  const facts = input.cardFailure && invoiceFact ? { ...invoiceFact, cardFailure: true } : invoiceFact;
  // The invoice travels with the notice, in the recipient's language, with
  // where to pay as set in the console, as the operator's own notices do.
  let attachments: Array<{ filename: string; contentType: string; contentBase64: string }> | undefined;
  if (PDF_ATTACHED_KINDS.has(input.kind) && input.invoice) {
    const organization = await ctx.db.get(input.organizationId);
    if (organization) {
      const language = resolveRecipientLanguage(undefined, organization.defaultLanguage).language;
      const customer = { name: organization.name, contactName: input.recipient.name ? `${input.recipient.name} (owner)` : undefined, contactEmail: input.recipient.email, plan: organization.subscriptionPlan ?? undefined };
      attachments = [platformInvoiceAttachment(input.invoiceId, input.invoice, customer, { locale: language, timeZone: organization.timezone, paymentDetails: (await commercialSettings(ctx)).paymentDetails })];
    }
  }
  await enqueueOperationalEmail(ctx, {
    organizationId: input.organizationId,
    kind: input.kind,
    templateVersion: input.cardFailure ? CARD_SUSPENDED_TEMPLATE : TEMPLATE_VERSIONS[input.kind],
    recipientReference: input.recipient.reference,
    recipientEmail: input.recipient.email,
    relatedEntityType: "platform_invoice",
    relatedEntityPublicId: input.invoiceId,
    ...(facts ? { facts } : {}),
    ...(attachments ? { attachments } : {}),
    dedupeKey: `${input.kind.replace(/_/g, "-")}:${input.cycleKey}${input.dedupeSuffix ? `:${input.dedupeSuffix}` : ""}`,
  });
}

type OrganizationResult = { invoiceCreated: boolean; markedPastDue: boolean; suspended: boolean };

async function reconcileOrganization(ctx: MutationCtx, organization: Doc<"organizations">, now: number, planPrices: Map<string, number>): Promise<OrganizationResult> {
  const decision = await reconciliationDecision(ctx, organization, now);
  if (!decision) return { invoiceCreated: false, markedPastDue: false, suspended: false };
  if (decision.card !== "manual") await keepCardSubscriptionInStep(ctx, organization, now);
  for (const invoiceId of decision.unpaidChangeInvoices) {
    await notifyPlatformAdmins(ctx, {
      kind: "platform_change_invoice_unpaid",
      title: "A plan change is not paid",
      titleMessage: systemMessage("communicationCompletion.notifications.changeInvoiceUnpaidTitle"),
      body: `${organization.name} · ${invoiceId}`,
      bodyMessage: systemMessage("communicationCompletion.notifications.changeInvoiceUnpaidBody", { gym: organization.name, invoice: invoiceId }),
      href: `/platform/billing?invoice=${invoiceId}`,
      dedupeKey: `subscription-change-unpaid:${invoiceId}`,
    });
  }
  if (decision.heldForCard) {
    if (decision.card === "hold") await remindCardRenewal(ctx, organization, decision, now);
    // The card is charged on the renewal date. A day after it with nothing paid
    // is the early sign of a missed webhook or a failed charge, three days
    // before access stops (launch review SUB-05).
    if (now >= decision.boundary + DAY_MS) {
      await notifyPlatformAdmins(ctx, {
        kind: "platform_card_payment_attention",
        title: "A card renewal is not paid",
        titleMessage: systemMessage("communicationCompletion.notifications.cardRenewalUnpaidTitle"),
        body: `${organization.name} · ${decision.cycleKey}`,
        bodyMessage: systemMessage("communicationCompletion.notifications.cardRenewalUnpaidBody", { gym: organization.name }),
        href: "/platform/billing",
        dedupeKey: `card-renewal-unpaid:${decision.cycleKey}`,
      });
    }
    return { invoiceCreated: false, markedPastDue: false, suspended: false };
  }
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
  // exception. Preserve that decision and never recreate the same cycle. The
  // operators are told every day while the term has begun and nothing bills
  // the gym (launch review SUB-01).
  if (String(invoice.status) === "void") {
    if (decision.voidedCycle) await alertVoidedCycle(ctx, organization, invoiceRow.publicId, cycleKey, now);
    return { invoiceCreated, markedPastDue: false, suspended: false };
  }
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
  const hold = enforcementHold(latestData, now);
  if (hold === "review") {
    // Keep the original due/past-due clocks. Submitting again never
    // manufactures a new grace period; the operators hear every day until
    // they decide (or until the ceiling, when the owner sets one).
    await holdSuspensionForReview(ctx, {
      organization, invoiceRow, invoice: latestData, cycleKey, now, recorded: { dueAt: iso(dueAt) },
      summary: "Automatic suspension withheld: submitted payment requires operator review.",
      reason: "Confirm or return the existing payment claim; the original due date and enforcement clock remain unchanged.",
    });
    return { invoiceCreated, markedPastDue, suspended: false };
  }
  // Payment details RIVET sent back leave the gym its protected days, when the owner sets any.
  if (hold === "returned_grace") return { invoiceCreated, markedPastDue, suspended: false };
  await suspendForBilling(ctx, {
    organization, listing, invoiceRow, invoice: latestData, cycleKey, now, recipient, holdExpired: hold === "expired",
    reason: `Subscription invoice ${invoiceRow.publicId} remained unpaid ${SUSPENSION_AFTER_DUE_DAYS} days after the paid term ended (or after its due date, if later), after written notice.`,
    summary: `Automated suspension applied to ${organization.name}.`,
  });
  return { invoiceCreated, markedPastDue, suspended: true };
}

function dayStamp(timestamp: number): string {
  return iso(timestamp).slice(0, 10);
}

/**
 * The renewal for a term that has begun was voided and nothing replaces it.
 * The gym keeps access and is not billed, so the operators are told once a
 * day until someone issues a new invoice or settles the term some other way.
 */
async function alertVoidedCycle(ctx: MutationCtx, organization: Doc<"organizations">, invoiceId: string, cycleKey: string, now: number): Promise<void> {
  await notifyPlatformAdmins(ctx, {
    kind: "platform_renewal_voided",
    title: "A voided renewal needs a decision",
    titleMessage: systemMessage("communicationCompletion.notifications.renewalVoidedTitle"),
    body: `${organization.name} · ${invoiceId}`,
    bodyMessage: systemMessage("communicationCompletion.notifications.renewalVoidedBody", { gym: organization.name, invoice: invoiceId }),
    href: `/platform/billing?invoice=${invoiceId}`,
    dedupeKey: `subscription-renewal-voided:${cycleKey}:${dayStamp(now)}`,
  });
  await recordSystemAudit(ctx, {
    action: "subscription.renewal_void_unresolved", entityType: "platform_invoice", entityPublicId: invoiceId, entityLabel: invoiceId,
    summary: `${organization.name}'s renewal invoice was voided and its term has begun with nothing billed.`,
    reason: "Nothing bills this gym again by itself: issue a new invoice or decide what to do with the term.",
    cycleKey, phase: "voided_cycle", before: { invoiceStatus: "void", cycleKey }, after: { operatorsAlerted: true, cycleKey }, occurredAt: now,
  });
}

/**
 * Suspension is withheld because the gym's payment details (or a card payment
 * flagged for review) wait for an operator. The operators are told once a day
 * with how long it has waited, and the audit trail records the first time.
 */
async function holdSuspensionForReview(ctx: MutationCtx, input: {
  organization: Doc<"organizations">;
  invoiceRow: Doc<"domainRecords">;
  invoice: Record<string, unknown>;
  cycleKey: string;
  now: number;
  recorded: Record<string, unknown>;
  summary: string;
  reason: string;
}): Promise<void> {
  const { organization, invoiceRow, invoice, cycleKey, now } = input;
  const claim = invoice.paymentClaim && typeof invoice.paymentClaim === "object" ? invoice.paymentClaim as Record<string, unknown> : {};
  const review = invoice.cardReview && typeof invoice.cardReview === "object" ? invoice.cardReview as Record<string, unknown> : {};
  const since = Date.parse(String(claim.status === "submitted" ? claim.submittedAt : review.at ?? ""));
  const days = Number.isFinite(since) ? Math.max(0, Math.floor((now - since) / DAY_MS)) : 0;
  await notifyPlatformAdmins(ctx, {
    kind: "platform_payment_submitted",
    title: "Gym payment to confirm",
    titleMessage: systemMessage("communicationCompletion.notifications.paymentToConfirm"),
    body: `${organization.name} · ${invoiceRow.publicId} · days waiting: ${days}`,
    bodyMessage: systemMessage("communicationCompletion.notifications.paymentWaitingBody", { gym: organization.name, invoice: invoiceRow.publicId, days }),
    href: `/platform/billing?invoice=${invoiceRow.publicId}`,
    // One a day, so a claim that waits is not forgotten.
    dedupeKey: `subscription-payment-review:${cycleKey}:${dayStamp(now)}`,
  });
  await recordSystemAudit(ctx, {
    action: "subscription.payment_review_required", entityType: "platform_invoice", entityPublicId: invoiceRow.publicId, entityLabel: invoiceRow.publicId,
    summary: input.summary, reason: input.reason,
    cycleKey, phase: "payment_review", before: { invoiceStatus: invoice.status, ...input.recorded },
    after: { reviewRequired: true, ...input.recorded }, occurredAt: now,
  });
}

/**
 * Suspends a gym for an unpaid renewal: billing-only lockout, listing hidden
 * (remembering whether it was listed, so paying restores exactly that), the
 * owner told, and the audit trail written. The manual and the card renewals
 * differ only in the reason, the email and what happens to card auto-pay.
 */
async function suspendForBilling(ctx: MutationCtx, input: {
  organization: Doc<"organizations">;
  listing: Doc<"domainRecords"> | null | undefined;
  invoiceRow: Doc<"domainRecords">;
  invoice: Record<string, unknown>;
  cycleKey: string;
  now: number;
  recipient: OwnerRecipient | null;
  reason: string;
  summary: string;
  /** A payment claim or card review held suspension for longer than the owner's ceiling. */
  holdExpired?: boolean;
  /** The card renewal stayed unpaid: card auto-pay ends, and the email says so. */
  card?: { lockoutAt: number };
}): Promise<void> {
  const { organization, invoiceRow, invoice, cycleKey, now, recipient, card } = input;
  const orgPublicId = publicId(organization);
  const updatedAt = Date.now();
  const latestListing = input.listing ? await ctx.db.get(input.listing._id) : null;
  const listingData = latestListing && latestListing.data && typeof latestListing.data === "object" && !Array.isArray(latestListing.data) ? latestListing.data as Record<string, unknown> : {};
  // Card auto-pay ends here; the sync action stops the provider subscription
  // and records it as ended. Paying the invoice any way reactivates the gym.
  await ctx.db.patch(organization._id, { status: "suspended", subscriptionStatusReason: input.reason, ...(card ? { cardAutoPayEndedReason: "payment_failed" as const } : {}), updatedAt });
  if (latestListing) {
    await ctx.db.patch(latestListing._id, { data: { ...listingData, subscriptionStatus: "suspended", isPublic: false, publicBeforeSuspension: Boolean(listingData.isPublic), subscriptionStatusReason: input.reason }, updatedAt });
  }
  // The fee (owner decision, 19 December 2026) joins the invoice the gym must pay to come back,
  // once, in the same transaction as the suspension. A claim awaiting review, a first invoice or
  // a fee already there leaves the invoice alone.
  const withFee = withReactivationFee(invoice, iso(updatedAt));
  let emailInvoice = invoice;
  if (withFee) {
    await ctx.db.patch(invoiceRow._id, { data: withFee, updatedAt });
    emailInvoice = withFee;
    await recordSystemAudit(ctx, {
      action: "invoice.reactivation_fee.added",
      entityType: "platform_invoice",
      entityPublicId: invoiceRow.publicId,
      entityLabel: invoiceRow.publicId,
      summary: `Reactivation fee added to ${invoiceRow.publicId}: ${organization.name} was suspended for non-payment.`,
      reason: input.reason,
      cycleKey,
      phase: "reactivation_fee_added",
      before: { amountMinor: invoice.amountMinor, reactivationFeeMinor: 0, cycleKey },
      after: { amountMinor: withFee.amountMinor, reactivationFeeMinor: withFee.reactivationFeeMinor, cycleKey },
      occurredAt: now,
    });
  }
  if (recipient) await queuePlatformEmail(ctx, { organizationId: organization._id, kind: "platform_subscription_suspended", invoiceId: invoiceRow.publicId, cycleKey, recipient, invoice: emailInvoice, ...(card ? { cardFailure: true } : {}) });
  await recordSystemAudit(ctx, {
    action: "subscription.suspended",
    entityType: "platform_gym",
    entityPublicId: input.listing?.publicId ?? orgPublicId,
    entityLabel: organization.name,
    summary: input.summary,
    reason: input.reason,
    cycleKey,
    phase: "suspended",
    before: { invoiceStatus: String(invoice.status), organizationStatus: organization.status, subscriptionStatus: listingData.subscriptionStatus, isPublic: latestListing ? Boolean(listingData.isPublic) : null, ...(card ? { cardAutoPay: organization.cardAutoPay ?? null } : {}), cycleKey },
    after: { invoiceStatus: String(invoice.status), organizationStatus: "suspended", subscriptionStatus: "suspended", isPublic: false, ...(card ? { cardAutoPayEndedReason: "payment_failed", lockoutAt: iso(card.lockoutAt) } : {}), ...(input.holdExpired ? { claimHoldExpired: true } : {}), cycleKey },
    occurredAt: now,
  });
  if (input.holdExpired) {
    await notifyPlatformAdmins(ctx, {
      kind: "platform_payment_submitted",
      title: "Gym suspended with a payment waiting",
      titleMessage: systemMessage("communicationCompletion.notifications.claimHoldEndedTitle"),
      body: `${organization.name} · ${invoiceRow.publicId}`,
      bodyMessage: systemMessage("communicationCompletion.notifications.claimHoldEndedBody", { gym: organization.name, invoice: invoiceRow.publicId }),
      href: `/platform/billing?invoice=${invoiceRow.publicId}`,
      dedupeKey: `subscription-claim-hold-ended:${cycleKey}`,
    });
  }
  if (card) {
    const suspended = await ctx.db.get(organization._id);
    if (suspended) await keepCardSubscriptionInStep(ctx, suspended, now);
  }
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
 * One email per term, `CARD_RENEWAL_NOTICE_DAYS` before the card is charged,
 * with the amount and the day (launch review SUB-05). Only while a charge is
 * really coming: auto-pay scheduled or active, not stopping and not failed.
 */
async function remindCardRenewal(ctx: MutationCtx, organization: Doc<"organizations">, decision: ReconciliationDecision, now: number): Promise<void> {
  if (organization.cardAutoPay !== "scheduled" && organization.cardAutoPay !== "active") return;
  const amountCents = organization.cardAutoPayPendingAmountCents ?? organization.cardAutoPayAmountCents;
  if (amountCents === undefined) return;
  // Polar's whole-day trials put the charge up to a day either side of the renewal date.
  const provider = organization.cardAutoPayPeriodEndsAt;
  const chargeAt = provider !== undefined && Math.abs(provider - decision.boundary) <= DAY_MS ? provider : decision.boundary;
  if (now < chargeAt - CARD_RENEWAL_NOTICE_DAYS * DAY_MS || now >= chargeAt) return;
  const recipient = await ownerRecipient(ctx, organization._id);
  if (!recipient) return;
  await enqueueOperationalEmail(ctx, {
    organizationId: organization._id,
    kind: "platform_card_renewal_reminder",
    templateVersion: "platform-card-renewal-reminder-v1",
    facts: { type: "card_charge", amountCents, chargeAt: iso(chargeAt) },
    recipientReference: recipient.reference,
    recipientEmail: recipient.email,
    relatedEntityType: "platform_gym",
    relatedEntityPublicId: publicId(organization),
    dedupeKey: `platform-card-renewal-reminder:${decision.cycleKey}`,
  });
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
  const listing = await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organization._id).eq("entityType", "marketplaceGym")).first();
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
  if (String(invoice.status) === "void" && decision.voidedCycle) await alertVoidedCycle(ctx, organization, invoiceRow.publicId, cycleKey, now);
  if (["paid", "void"].includes(String(invoice.status))) return { invoiceCreated, markedPastDue: false, suspended: false };
  let markedPastDue = false;
  if (["draft", "open"].includes(String(invoice.status))) {
    const updatedAt = Date.now();
    invoice = { ...invoice, status: "past_due", pastDueAt: iso(now), updatedAt: iso(updatedAt) };
    await ctx.db.patch(invoiceRow._id, { data: invoice, updatedAt });
    markedPastDue = true;
  }
  const hold = enforcementHold(invoice, now);
  if (hold === "review") {
    await holdSuspensionForReview(ctx, {
      organization, invoiceRow, invoice, cycleKey, now, recorded: { lockoutAt: iso(lockoutAt) },
      summary: "Automatic suspension withheld: a payment for this card renewal requires operator review.",
      reason: "Confirm or return the payment; the card lockout date stays unchanged.",
    });
    return { invoiceCreated, markedPastDue, suspended: false };
  }
  if (hold === "returned_grace") return { invoiceCreated, markedPastDue, suspended: false };
  await suspendForBilling(ctx, {
    organization, listing, invoiceRow, invoice, cycleKey, now, recipient, card: { lockoutAt }, holdExpired: hold === "expired",
    reason: `Card payment for subscription invoice ${invoiceRow.publicId} did not arrive within ${CARD_PAYMENT_LOCKOUT_DAYS} days of the renewal date.`,
    summary: `Automated suspension applied to ${organization.name}: its card renewal stayed unpaid.`,
  });
  return { invoiceCreated, markedPastDue, suspended: true };
}

/**
 * The hourly entry point (the cron). It reconciles nothing itself: it lists
 * gyms a page at a time and schedules `reconcileOne` for each, then schedules
 * the next page. Every gym is therefore its own transaction, so one gym whose
 * data makes the check throw is recorded (`recordReconcileFailure`) and the
 * other gyms are still invoiced, reminded and suspended on time.
 */
export const reconcileTick = internalMutation({
  args: { now: v.optional(v.number()), cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ enabled: v.boolean(), scheduled: v.number(), done: v.boolean() }),
  handler: async (ctx, args): Promise<{ enabled: boolean; scheduled: number; done: boolean }> => {
    if (!reconciliationEnabled()) return { enabled: false, scheduled: 0, done: true };
    const now = args.now ?? Date.now();
    // The first page marks a run as started; the last page marks it finished (`health:jobs`).
    if (!args.cursor) {
      await recordJobRun(ctx, RECONCILE_JOB, now);
      await sweepStaleFailures(ctx);
    }
    const page = await ctx.db.query("organizations").paginate({ numItems: RECONCILE_PAGE_SIZE, cursor: args.cursor ?? null });
    let scheduled = 0;
    for (const organization of page.page) {
      if (!RECONCILED_STATUSES.includes(organization.status)) continue;
      await ctx.scheduler.runAfter(0, internal.subscriptionReconciliation.reconcileOne, { organizationId: organization._id, now });
      scheduled += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.subscriptionReconciliation.reconcileTick, { now, cursor: page.continueCursor });
    if (page.isDone) await recordJobCompleted(ctx, RECONCILE_JOB, now);
    return { enabled: true, scheduled, done: page.isDone };
  },
});

/** Drops the failure row of every gym that will no longer be checked (deleted, suspended, cancelled, archived). */
async function sweepStaleFailures(ctx: MutationCtx): Promise<void> {
  const { from, to } = keyPrefixRange(RECONCILE_FAILURE_PREFIX);
  const rows = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.gte("key", from).lt("key", to)).take(200);
  for (const row of rows) {
    const id = ctx.db.normalizeId("organizations", row.key.slice(RECONCILE_FAILURE_PREFIX.length));
    const organization = id ? await ctx.db.get(id) : null;
    if (!organization || !RECONCILED_STATUSES.includes(organization.status)) await ctx.db.delete(row._id);
  }
}

async function clearFailureRow(ctx: MutationCtx, organizationId: Id<"organizations">): Promise<void> {
  const key = reconcileFailureKey(String(organizationId));
  const failure = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", key)).unique();
  if (failure) await ctx.db.delete(failure._id);
}

/**
 * One gym's hourly check. An action so that a failure of the mutation below
 * rolls back only that gym's writes and can then be recorded in a separate
 * transaction; catching inside a mutation would keep its partial writes.
 */
export const reconcileOne = internalAction({
  args: { organizationId: v.id("organizations"), now: v.number() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    try {
      await ctx.runMutation(internal.subscriptionReconciliation.reconcileOrganizationNow, args);
    } catch (error) {
      logRedactedServerError({ operation: `subscriptionReconciliation.reconcileOne:${args.organizationId}`, error });
      await ctx.runMutation(internal.subscriptionReconciliation.recordReconcileFailure, {
        organizationId: args.organizationId,
        now: args.now,
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
    return null;
  },
});

/** The reconciliation of one gym, in its own transaction. A success also clears that gym's earlier failure. */
export const reconcileOrganizationNow = internalMutation({
  args: { organizationId: v.id("organizations"), now: v.number() },
  returns: v.object({ invoiceCreated: v.boolean(), markedPastDue: v.boolean(), suspended: v.boolean() }),
  handler: async (ctx, args): Promise<OrganizationResult> => {
    // The operator can pause billing after the scheduler has dispatched this job.
    if (!reconciliationEnabled()) return { invoiceCreated: false, markedPastDue: false, suspended: false };
    const organization = await ctx.db.get(args.organizationId);
    // A gym that is gone, or no longer checked, must not keep the health signal failing.
    if (!organization || !RECONCILED_STATUSES.includes(organization.status)) {
      await clearFailureRow(ctx, args.organizationId);
      return { invoiceCreated: false, markedPastDue: false, suspended: false };
    }
    const result = await reconcileOrganization(ctx, organization, args.now, await loadPlanPrices(ctx));
    await clearFailureRow(ctx, args.organizationId);
    return result;
  },
});

/**
 * Keeps one row per failing gym (`health:jobs` counts them, so the uptime
 * monitor alerts) and, the first time a gym fails, one immutable audit event.
 * Holds the error's name only, never its text.
 */
export const recordReconcileFailure = internalMutation({
  args: { organizationId: v.id("organizations"), now: v.number(), errorName: v.string() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const key = reconcileFailureKey(String(args.organizationId));
    const row = await ctx.db.query("platformSettings").withIndex("by_key", (q) => q.eq("key", key)).unique();
    const previous = row?.data as { firstFailedAt?: unknown; attempts?: unknown } | undefined;
    const firstFailedAt = typeof previous?.firstFailedAt === "number" ? previous.firstFailedAt : args.now;
    const attempts = (typeof previous?.attempts === "number" ? previous.attempts : 0) + 1;
    const data = { organizationId: String(args.organizationId), firstFailedAt, lastFailedAt: args.now, attempts, errorName: args.errorName };
    if (row) await ctx.db.patch(row._id, { data, updatedAt: args.now });
    else await ctx.db.insert("platformSettings", { key, data, updatedAt: args.now });
    if (row) return null;
    const organization = await ctx.db.get(args.organizationId);
    if (!organization) return null;
    await recordSystemAudit(ctx, {
      action: "subscription.reconcile.failed",
      entityType: "platform_gym",
      entityPublicId: publicId(organization),
      entityLabel: organization.name,
      summary: `The hourly billing check could not process ${organization.name}.`,
      reason: "The check threw for this gym; its invoices, reminders and suspension are on hold until it is fixed. Other gyms are not affected.",
      cycleKey: `failed-${firstFailedAt}`,
      phase: "reconcile_failed",
      before: { errorName: null },
      after: { errorName: args.errorName },
      occurredAt: args.now,
    });
    return null;
  },
});

/**
 * Reconciles every gym in ONE transaction and returns the counts. The cron no
 * longer calls this (it uses `reconcileTick`, one transaction per gym); it
 * stays as the all-in-one pass the tests and a manual operator run use.
 * Internal: manual invoice rows without a cycle key are never altered.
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
    /** Renewals voided after their term began, with nothing billed since (launch review SUB-01). */
    voidedRenewalsToResolve: v.number(),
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
    let voidedRenewalsToResolve = 0;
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
      if (decision.voidedCycle) voidedRenewalsToResolve += 1;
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
      voidedRenewalsToResolve,
      ...(earliestBoundary === undefined ? {} : { earliestBoundary }),
      ...(latestBoundary === undefined ? {} : { latestBoundary }),
    };
  },
});
