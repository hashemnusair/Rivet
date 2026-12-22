/**
 * One set of rules for a platform subscription term: when it ends, what the
 * gym owes for it, and what an unfinished term is worth when the plan or the
 * cadence changes mid-way.
 *
 * The module is pure and free of Convex imports so the server, the mock API
 * and the admin preview all answer the same question the same way. The dates
 * it produces are the dates the invoice prints.
 */
import { termPriceMinor, type PlanInterval } from "./planCatalogue";

export type BillingInterval = PlanInterval;

export const DAY_MS = 86_400_000;

/** Months in one term of each cadence. */
export function monthsInTerm(interval: BillingInterval): number {
  return interval === "annual" ? 12 : 1;
}

/**
 * Add calendar months without allowing Jan 31 to spill into March.
 *
 * `anchorDay` (the UTC day of the month the gym's paid terms started on)
 * keeps a term that began on the 31st on the 31st wherever the month is long
 * enough: 31 Jan, 28 Feb, 31 Mar, 30 Apr. Without it each term chains from
 * the previous end and the date drifts down after the first short month.
 */
export function addCalendarMonths(timestamp: number, months: number, anchorDay?: number): number {
  const source = new Date(timestamp);
  const day = anchorDay !== undefined && Number.isInteger(anchorDay) && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : source.getUTCDate();
  const target = new Date(Date.UTC(source.getUTCFullYear(), source.getUTCMonth() + months, 1, source.getUTCHours(), source.getUTCMinutes(), source.getUTCSeconds(), source.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.getTime();
}

/** The day of the month a paid term that starts at this instant is anchored to. */
export function billingAnchorDayOf(startMs: number): number {
  return new Date(startMs).getUTCDate();
}

/** The end of a term that starts at this instant. One interval, never more. */
export function termEnd(startMs: number, interval: BillingInterval, anchorDay?: number): number {
  return addCalendarMonths(startMs, monthsInTerm(interval), anchorDay);
}

/** The start of the term that ends at this instant. */
export function termStart(endMs: number, interval: BillingInterval): number {
  return addCalendarMonths(endMs, -monthsInTerm(interval));
}

/** Whole days between two instants, never negative. */
export function daysBetween(fromMs: number, toMs: number): number {
  return Math.max(0, Math.ceil((toMs - fromMs) / DAY_MS));
}

/**
 * Payment and enforcement windows, taken from the signed subscription
 * agreement: invoices are payable within 14 days, and access may be suspended
 * after 7 days' written notice once an invoice is more than 14 days overdue.
 */
export const PAYMENT_TERM_DAYS = 14;
export const OVERDUE_BEFORE_NOTICE_DAYS = 14;
export const SUSPENSION_NOTICE_DAYS = 7;
/** Days after the due date at which access may be suspended. */
export const SUSPENSION_AFTER_DUE_DAYS = OVERDUE_BEFORE_NOTICE_DAYS + SUSPENSION_NOTICE_DAYS;
/**
 * Manual methods (CliQ, bank transfer: every gym that is not on card
 * auto-pay) must be paid this many days before the renewal date, so RIVET
 * has time to match the transfer before the paid term ends.
 *
 * ASSUMPTION awaiting the owner's confirmation (docs/19): "CliQ having to be
 * paid 10 days in advance" read as "the renewal invoice is due 10 days
 * before the renewal date". The agreement's 14 days to pay still hold
 * because the invoice is issued `INVOICE_LEAD_DAYS` (14 + 10) days ahead.
 */
export const MANUAL_PAYMENT_ADVANCE_DAYS = 10;
/**
 * A renewal invoice is raised this many days before the term it covers
 * begins: the agreement's payment term plus the manual-payment advance, so
 * the due date lands `MANUAL_PAYMENT_ADVANCE_DAYS` before the renewal date
 * and the gym still has the full `PAYMENT_TERM_DAYS` to pay.
 */
export const INVOICE_LEAD_DAYS = PAYMENT_TERM_DAYS + MANUAL_PAYMENT_ADVANCE_DAYS;
/** Days before an unpaid renewal invoice's due date on which it is reminded by email. */
export const RENEWAL_REMINDER_DAYS = [7, 3, 1] as const;
/**
 * A gym on card auto-pay whose renewal is still unpaid (by card or any other
 * method) this many days after its renewal date is suspended until it pays.
 * Owner decision, 18 December 2026: "after 3 days if its not paid,
 * subscription is over and they are locked out till they pay."
 *
 * Agreement 1.4 (section 4, third paragraph) sets this rule out. It binds
 * only a gym that signed 1.4 or later, or accepted the card payment terms
 * before its first card checkout (`cardTermsAgreed` below). Every other gym
 * keeps its signed agreement's rule (14 days overdue plus 7 days' written
 * notice): a failed card renewal falls back to the manual rules. The text has
 * not been reviewed by counsel (docs/19).
 */
export const CARD_PAYMENT_LOCKOUT_DAYS = 3;
/** Days before a card renewal charge on which the gym owner is told the amount and the date (launch review SUB-05). */
export const CARD_RENEWAL_NOTICE_DAYS = 3;

/**
 * Owner decision (launch review SUB-02): a gym has 3 days to send payment
 * details again after RIVET sent them back, before it can be suspended.
 */
export const RETURNED_CLAIM_GRACE_DAYS = 3;
/**
 * OWNER DECISION PENDING (launch review SUB-03): the most days a submitted
 * payment claim (or a card payment flagged for review) may hold suspension
 * off. After it the job suspends and tells the operator. `undefined` keeps
 * today's rule: no limit. Proposed by the review: 7.
 */
export const SUBMITTED_CLAIM_HOLD_MAX_DAYS: number | undefined = undefined;

export interface EnforcementHoldPolicy {
  returnedGraceDays: number;
  holdMaxDays?: number;
}

/**
 * Why suspension of an overdue invoice is withheld, if it is:
 *
 * - `review`: the gym sent payment details (or a card payment was flagged)
 *   and an operator has not decided; the operator is told.
 * - `returned_grace`: the details were sent back and the gym still has the
 *   protected days after that.
 * - `expired`: a claim or card review has held suspension for longer than the
 *   ceiling, so it no longer does; the job suspends and the operator is told.
 * - `none`: nothing holds it.
 */
export type EnforcementHold = "none" | "review" | "returned_grace" | "expired";

export function enforcementHold(
  invoice: { paymentClaim?: unknown; cardReview?: unknown },
  now: number,
  policy: EnforcementHoldPolicy = { returnedGraceDays: RETURNED_CLAIM_GRACE_DAYS, holdMaxDays: SUBMITTED_CLAIM_HOLD_MAX_DAYS },
): EnforcementHold {
  const claim = invoice.paymentClaim && typeof invoice.paymentClaim === "object" ? invoice.paymentClaim as Record<string, unknown> : {};
  const review = invoice.cardReview && typeof invoice.cardReview === "object" ? invoice.cardReview as Record<string, unknown> : undefined;
  const stamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : undefined;
  const held = (since: number | undefined): "review" | "expired" =>
    policy.holdMaxDays !== undefined && since !== undefined && now >= since + policy.holdMaxDays * DAY_MS ? "expired" : "review";
  if (claim.status === "submitted") return held(stamp(claim.submittedAt));
  if (review) return held(stamp(review.at));
  const resendBy = returnedClaimDeadline(invoice, policy.returnedGraceDays);
  if (resendBy !== undefined && now < resendBy) return "returned_grace";
  return "none";
}

/** The day until which payment details RIVET sent back protect the gym from suspension, if they were sent back. */
export function returnedClaimDeadline(invoice: { paymentClaim?: unknown }, graceDays: number = RETURNED_CLAIM_GRACE_DAYS): number | undefined {
  const claim = invoice.paymentClaim && typeof invoice.paymentClaim === "object" ? invoice.paymentClaim as Record<string, unknown> : {};
  if (claim.status !== "rejected" || typeof claim.rejectedAt !== "string" || graceDays <= 0) return undefined;
  const rejectedAt = Date.parse(claim.rejectedAt);
  return Number.isFinite(rejectedAt) ? rejectedAt + graceDays * DAY_MS : undefined;
}

/** Is it time to raise the renewal invoice for a term that starts at `boundary`? */
export function renewalInvoiceDue(boundary: number, now: number): boolean {
  return now >= boundary - INVOICE_LEAD_DAYS * DAY_MS;
}

/**
 * The due date of a new manual renewal invoice issued at `issuedAt` for the
 * term that starts at `boundary`.
 *
 * - Issued on time (24 days ahead): due `MANUAL_PAYMENT_ADVANCE_DAYS` before
 *   the renewal date, exactly `PAYMENT_TERM_DAYS` after issue.
 * - Issued later (a gym already inside the window when the rule shipped, or
 *   one coming off card auto-pay): never less than the agreement's
 *   `PAYMENT_TERM_DAYS`, never earlier than the advance date. While at least
 *   14 days remain before the renewal date this is also never after it; when
 *   fewer remain the agreement's 14 days win and the due date passes the
 *   renewal date, as it did before this rule.
 */
export function manualRenewalDueAt(input: { boundary: number; issuedAt: number }): number {
  return Math.max(input.issuedAt + PAYMENT_TERM_DAYS * DAY_MS, input.boundary - MANUAL_PAYMENT_ADVANCE_DAYS * DAY_MS);
}

/**
 * The instant from which an unpaid renewal counts against the gym itself
 * (gym `past_due`, listing overdue, suspension clock): never while its paid
 * term is still running, so the later of the renewal date and the invoice's
 * due date. The invoice alone may fall past due earlier, at its due date.
 */
export function renewalEnforcementFrom(input: { boundary: number; dueAt: number }): number {
  return Math.max(input.boundary, input.dueAt);
}

/** The first day access may be suspended for an unpaid renewal. */
export function renewalSuspensionAt(input: { boundary: number; dueAt: number }): number {
  return renewalEnforcementFrom(input) + SUSPENSION_AFTER_DUE_DAYS * DAY_MS;
}

/**
 * The first day access may stop if this invoice stays unpaid, as the gym is
 * told. A renewal invoice (cycle key `subscription:`) counts from the later
 * of its term start and its due date; any other invoice from its due date. A
 * renewal raised after a failed card charge, or flagged for card review, is a
 * card renewal: access stops 3 days after the renewal date instead. Payment
 * details RIVET sent back never leave less than the protected days.
 */
export function invoiceAccessEndsAt(invoice: { dueAt?: unknown; periodStart?: unknown; cycleKey?: unknown; issuedBy?: unknown; cardReview?: unknown; paymentClaim?: unknown }, fallbackBoundary?: number): number | undefined {
  return notBeforeResendDeadline(scheduledAccessEndsAt(invoice, fallbackBoundary), invoice);
}

function notBeforeResendDeadline(at: number | undefined, invoice: { paymentClaim?: unknown }): number | undefined {
  const resendBy = returnedClaimDeadline(invoice);
  return at === undefined || resendBy === undefined ? at : Math.max(at, resendBy);
}

function scheduledAccessEndsAt(invoice: { dueAt?: unknown; periodStart?: unknown; cycleKey?: unknown; issuedBy?: unknown; cardReview?: unknown }, fallbackBoundary?: number): number | undefined {
  const dueAt = typeof invoice.dueAt === "string" ? Date.parse(invoice.dueAt) : Number.NaN;
  const start = typeof invoice.periodStart === "string" ? Date.parse(invoice.periodStart) : Number.NaN;
  const renewal = typeof invoice.cycleKey === "string" && invoice.cycleKey.startsWith("subscription:");
  if (renewal && Number.isFinite(start) && (invoice.issuedBy === "card_payment_failed" || invoice.cardReview)) return start + CARD_PAYMENT_LOCKOUT_DAYS * DAY_MS;
  const due = Number.isFinite(dueAt) ? dueAt : fallbackBoundary;
  if (due === undefined) return undefined;
  const boundary = renewal && Number.isFinite(start) ? start : fallbackBoundary;
  return boundary === undefined ? due + SUSPENSION_AFTER_DUE_DAYS * DAY_MS : renewalSuspensionAt({ boundary, dueAt: due });
}

/**
 * The renewal date a gym's next term starts on: the trial end while it is a
 * trial, else its paid-through date. The one reading of "when does the term
 * end" for the job, the card webhook and the payment page.
 */
export function renewalBoundaryOf(organization: { status?: string; trialEndsAt?: number; currentPeriodEndsAt?: number }): number | undefined {
  const boundary = organization.status === "trial" ? organization.trialEndsAt : organization.currentPeriodEndsAt ?? organization.trialEndsAt;
  return boundary !== undefined && Number.isFinite(boundary) ? boundary : undefined;
}

/**
 * The reminder due now for an invoice due at `dueAt`: the latest of the 7, 3
 * and 1 day marks already passed. A job that starts late sends only the
 * nearest one rather than all three at once.
 */
export function renewalReminderDay(dueAt: number, now: number): number | undefined {
  if (now >= dueAt) return undefined;
  const passed = RENEWAL_REMINDER_DAYS.filter((days) => now >= dueAt - days * DAY_MS);
  return passed.length > 0 ? Math.min(...passed) : undefined;
}

/**
 * Card auto-pay as RIVET records it from the provider's subscription events.
 * `scheduled`: the card is saved and first charged on the renewal date.
 */
export type CardAutoPayState = "scheduled" | "active" | "ending" | "failed" | "ended";

/**
 * The day a card gym's access stops if its renewal stays unpaid: three days
 * after the renewal date. The provider may charge up to a day after the
 * renewal instant (whole-day trials); its own period end counts then, never
 * later.
 */
export function cardLockoutAt(input: { boundary: number; providerPeriodEndsAt?: number }): number {
  const provider = input.providerPeriodEndsAt;
  const charge = provider !== undefined && provider > input.boundary && provider <= input.boundary + DAY_MS ? provider : input.boundary;
  return charge + CARD_PAYMENT_LOCKOUT_DAYS * DAY_MS;
}

/**
 * Where a card gym's renewal for the term starting at `boundary` stands:
 *
 * - `manual`: not a card renewal. The manual rules apply (every gym when
 *   card payments are off; a gym whose card auto-pay ended in an orderly way).
 * - `hold`: the card will be charged; nothing is raised, reminded or marked
 *   past due until the lockout day.
 * - `failed`: the card charge failed; the gym keeps working, is warned, and
 *   can pay the invoice any way until the lockout day.
 * - `lockout`: the lockout day has come with the renewal unpaid.
 *
 * `cardTermsAgreed`: the gym agreed to the card payment terms (signed
 * agreement 1.4 or later, or accepted them before a card checkout). Without
 * it a failed or unpaid card renewal is never `failed` or `lockout`: it is
 * `manual`, so the gym gets the manual due date and the signed agreement's
 * suspension window instead of the 3-day rule. Unset means not agreed.
 */
export type CardRenewalStage = "manual" | "hold" | "failed" | "lockout";

/**
 * Has the gym agreed to the card payment terms (agreement 1.4 section 4, or
 * the card panel's acceptance, stored as `organizations.cardPaymentTerms`)?
 */
export function cardTermsAgreed(organization: { cardPaymentTerms?: unknown }): boolean {
  return organization.cardPaymentTerms !== undefined && organization.cardPaymentTerms !== null;
}

export function cardRenewalStage(input: { state?: CardAutoPayState; failedBoundary?: number; boundary: number; providerPeriodEndsAt?: number; now: number; cardTermsAgreed?: boolean }): CardRenewalStage {
  const failedHere = input.failedBoundary === input.boundary;
  const cardCycle = input.state === "scheduled" || input.state === "active" || failedHere;
  if (!cardCycle) return "manual";
  const stage: CardRenewalStage = input.now >= cardLockoutAt(input) ? "lockout" : failedHere ? "failed" : "hold";
  return stage !== "hold" && input.cardTermsAgreed !== true ? "manual" : stage;
}

export interface AccessOrganization {
  status?: string;
  trialEndsAt?: number;
  currentPeriodEndsAt?: number;
  cardAutoPay?: CardAutoPayState;
  cardAutoPayFailedBoundary?: number;
  cardAutoPayPeriodEndsAt?: number;
  cardPaymentTerms?: unknown;
}

/** Where the gym's next card renewal stands (`cardRenewalStage`), and the day access stops if it stays unpaid. */
export function cardRenewalFor(organization: AccessOrganization, now: number): { stage: CardRenewalStage; lockoutAt?: number } {
  const boundary = renewalBoundaryOf(organization);
  if (boundary === undefined) return { stage: "manual" };
  const input = { state: organization.cardAutoPay, failedBoundary: organization.cardAutoPayFailedBoundary, boundary, providerPeriodEndsAt: organization.cardAutoPayPeriodEndsAt, now, cardTermsAgreed: cardTermsAgreed(organization) };
  const stage = cardRenewalStage(input);
  return stage === "manual" ? { stage } : { stage, lockoutAt: cardLockoutAt(input) };
}

/**
 * The one answer to "when does this gym lose access if this invoice stays
 * unpaid?", for the payment page, the workspace notice and the operator
 * console: the card lockout (3 days after the renewal date) when the invoice is
 * the card renewal of the current term, else the manual rule
 * (`invoiceAccessEndsAt`). `stage` is where the card renewal stands.
 */
export function accessEndsAt(input: {
  organization: AccessOrganization;
  invoice: { dueAt?: unknown; periodStart?: unknown; cycleKey?: unknown; issuedBy?: unknown; cardReview?: unknown; paymentClaim?: unknown };
  now: number;
  /** Used when the invoice has no dates of its own. */
  fallbackBoundary?: number;
}): { at: number | undefined; stage: CardRenewalStage } {
  const card = cardRenewalFor(input.organization, input.now);
  const boundary = renewalBoundaryOf(input.organization);
  const isCardTerm = card.lockoutAt !== undefined && boundary !== undefined && input.invoice.periodStart === new Date(boundary).toISOString()
    && typeof input.invoice.cycleKey === "string" && input.invoice.cycleKey.startsWith("subscription:");
  return { at: isCardTerm ? notBeforeResendDeadline(card.lockoutAt, input.invoice) : invoiceAccessEndsAt(input.invoice, input.fallbackBoundary), stage: card.stage };
}

/**
 * The due date of a renewal invoice whose card auto-pay ended in an orderly
 * way (the owner stopped it before the renewal date): the manual rules as if
 * the invoice were raised now, never earlier than the date it already had.
 * With fewer than 24 days left this is the transitional date (14 days to pay
 * from today, at the latest 10 days before the renewal date when possible),
 * never the 3-day card lockout.
 */
export function cardEndedManualDueAt(input: { boundary: number; previousDueAt?: number; now: number }): number {
  return Math.max(input.previousDueAt ?? Number.NEGATIVE_INFINITY, manualRenewalDueAt({ boundary: input.boundary, issuedAt: input.now }));
}

/** The outgoing term a change interrupts, when the gym has paid for one. */
export interface OutgoingTerm {
  /** When the paid term was due to end. */
  periodEndsAt: number;
  /** Stored service start when available, including short funded upgrade terms. */
  periodStartsAt?: number;
  /** The plan's monthly list price during that term, in minor units. */
  monthlyPriceMinor: number;
  /** Historical subscription value, excluding setup fees; never reprice paid history. */
  amountMinor?: number;
  /** The cadence that term was billed at. */
  interval: BillingInterval;
  /**
   * The term the gym is using today, when this (outgoing) term was paid early
   * and has not started yet (launch review SUB-07). Its unused days are
   * credited as well as the whole prepaid term, so nothing paid is forfeited.
   */
  previous?: PaidTermSlice;
}

/** One paid term, valued at what the gym paid for it. */
export interface PaidTermSlice {
  periodStartsAt: number;
  periodEndsAt: number;
  amountMinor: number;
}

/** The term in use today, only when the outgoing term was paid early and starts after `now`. */
export function unexpiredPrevious(outgoing: OutgoingTerm, now: number): PaidTermSlice | undefined {
  const previous = outgoing.previous;
  if (!previous || previous.periodEndsAt <= now || previous.periodEndsAt <= previous.periodStartsAt) return undefined;
  const outgoingStart = outgoing.periodStartsAt ?? termStart(outgoing.periodEndsAt, outgoing.interval);
  return outgoingStart > now ? previous : undefined;
}

/** The last moment the quoted credit days stay true: when the unused days of the term in use count down, else of the outgoing term. */
export function quoteCreditStableUntil(basis: OutgoingTerm, creditDays: number, now: number): number {
  const previous = unexpiredPrevious(basis, now);
  if (previous) return previous.periodEndsAt - (Math.min(daysBetween(now, previous.periodEndsAt), daysBetween(previous.periodStartsAt, previous.periodEndsAt)) - 1) * DAY_MS;
  return basis.periodEndsAt - (creditDays - 1) * DAY_MS;
}

export function samePaidTerm(left: OutgoingTerm["previous"], right: OutgoingTerm["previous"]): boolean {
  return left === undefined || right === undefined ? left === right : left.periodStartsAt === right.periodStartsAt && left.periodEndsAt === right.periodEndsAt && left.amountMinor === right.amountMinor;
}

export interface TermChangeInput {
  now: number;
  /** The cadence the new term is billed at. */
  interval: BillingInterval;
  /** The new plan's monthly list price, in minor units. */
  monthlyPriceMinor: number;
  /** The term being replaced, when it was paid and still running. */
  outgoing?: OutgoingTerm;
}

/**
 * Owner decision, 19 December 2026 (Elias): "If a gym doesn't pay, they are
 * suspended and they have to pay a JOD 50 reactivation fee instead of other
 * months stacking up." JOD 50.000 in fils. The hourly job adds it once, as its
 * own line, to the unpaid renewal invoice of a gym it suspends for
 * non-payment (and to nothing else). An operator may waive it.
 *
 * The signed agreement (up to 1.4) does not mention it: counsel must add it
 * to a new agreement and Terms version before it can be relied on (docs/19).
 */
export const REACTIVATION_FEE_MINOR = 50_000;

const REACTIVATION_UNPAID_STATUSES: readonly string[] = ["draft", "open", "past_due", "failed"];

/** The reactivation fee stored on an invoice, in fils; 0 when it has none. */
export function reactivationFeeOf(invoice: { reactivationFeeMinor?: unknown }): number {
  const fee = invoice.reactivationFeeMinor;
  return typeof fee === "number" && Number.isSafeInteger(fee) && fee > 0 ? fee : 0;
}

function jodLabel(amountMinor: number): string {
  return `JOD ${(amountMinor / 1_000).toFixed(3)}`;
}

/**
 * Whether a reactivation fee can ever follow this invoice: an unpaid RENEWAL
 * (cycle key `subscription:`), not a first invoice, not an upgrade, in JOD.
 * Every warning that promises the fee (the payment page, the workspace
 * notice, the overdue emails) asks this first, so it never promises a fee that
 * cannot be added.
 */
export function reactivationFeePossible(invoice: { cycleKey?: unknown; firstPayment?: unknown; planChange?: unknown; currency?: unknown }): boolean {
  if (typeof invoice.cycleKey !== "string" || !invoice.cycleKey.startsWith("subscription:")) return false;
  if (invoice.firstPayment === true || invoice.planChange) return false;
  return invoice.currency === undefined || invoice.currency === "JOD";
}

/**
 * The stored invoice with the reactivation fee added, or `undefined` when it
 * must not get one: not an unpaid renewal (a first invoice, an upgrade, a
 * paid or void invoice), a transfer awaiting review, a card payment held for review, or a fee already added
 * or waived on this invoice (so it is never added twice).
 */
export function withReactivationFee(invoice: Record<string, unknown>, nowIso: string): Record<string, unknown> | undefined {
  const amountMinor = invoice.amountMinor;
  if (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor)) return undefined;
  if (!REACTIVATION_UNPAID_STATUSES.includes(String(invoice.status))) return undefined;
  if (!reactivationFeePossible(invoice)) return undefined;
  const claim = invoice.paymentClaim;
  if (claim && typeof claim === "object" && (claim as Record<string, unknown>).status === "submitted") return undefined;
  // Card money already taken (an amount mismatch or a settlement failure waits for an operator): never add a fee on top.
  if (invoice.cardReview && typeof invoice.cardReview === "object") return undefined;
  if (reactivationFeeOf(invoice) > 0 || invoice.reactivationFeeWaivedAt !== undefined) return undefined;
  const credit = typeof invoice.creditMinor === "number" && invoice.creditMinor > 0 ? invoice.creditMinor : 0;
  const discount = typeof invoice.discountMinor === "number" && invoice.discountMinor > 0 ? invoice.discountMinor : 0;
  const subtotal = typeof invoice.subtotalMinor === "number" && invoice.subtotalMinor > 0 ? invoice.subtotalMinor : amountMinor + credit + discount;
  const total = amountMinor + REACTIVATION_FEE_MINOR;
  return {
    ...invoice,
    amountMinor: total,
    amount: jodLabel(total),
    subtotalMinor: subtotal + REACTIVATION_FEE_MINOR,
    reactivationFeeMinor: REACTIVATION_FEE_MINOR,
    reactivationFeeAddedAt: nowIso,
    updatedAt: nowIso,
  };
}

/** The stored invoice with its reactivation fee taken off, or `undefined` when it has none. */
export function withoutReactivationFee(invoice: Record<string, unknown>, nowIso: string): Record<string, unknown> | undefined {
  const fee = reactivationFeeOf(invoice);
  const amountMinor = invoice.amountMinor;
  if (fee === 0 || typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor) || amountMinor < fee) return undefined;
  const { reactivationFeeMinor: _fee, ...rest } = invoice;
  const total = amountMinor - fee;
  return {
    ...rest,
    amountMinor: total,
    amount: jodLabel(total),
    ...(typeof invoice.subtotalMinor === "number" ? { subtotalMinor: Math.max(0, invoice.subtotalMinor - fee) } : {}),
    reactivationFeeWaivedAt: nowIso,
    updatedAt: nowIso,
  };
}

/** Only collected money or a carried paid credit can fund the next term. */
export function fundedSubscriptionValue(invoice: { status?: unknown; subtotalMinor?: unknown; amountMinor?: unknown; onboardingFeeMinor?: unknown; reactivationFeeMinor?: unknown; creditMinor?: unknown; websiteMinor?: unknown; subscriptionDiscountMinor?: unknown; upgradeActivation?: unknown }): number | undefined {
  if (invoice.status === "void") return undefined;
  if (invoice.status === "paid" && invoice.upgradeActivation && typeof invoice.upgradeActivation === "object" && "fundedSubscriptionMinor" in invoice.upgradeActivation) {
    const funded = invoice.upgradeActivation.fundedSubscriptionMinor;
    return typeof funded === "number" && Number.isSafeInteger(funded) && funded >= 0 ? funded : undefined;
  }
  // A first invoice can also carry a website and a promo discount; neither is
  // subscription value a later term change should credit back.
  const nonSubscription = (typeof invoice.onboardingFeeMinor === "number" ? invoice.onboardingFeeMinor : 0)
    + reactivationFeeOf(invoice)
    + (typeof invoice.websiteMinor === "number" ? invoice.websiteMinor : 0)
    + (typeof invoice.subscriptionDiscountMinor === "number" ? invoice.subscriptionDiscountMinor : 0);
  const gross = invoice.status === "paid"
    ? (typeof invoice.subtotalMinor === "number" ? invoice.subtotalMinor : invoice.amountMinor)
    : invoice.creditMinor;
  const value = typeof gross === "number" ? gross - (invoice.status === "paid" ? nonSubscription : 0) : 0;
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export interface TermChange {
  /** The new term ends exactly one interval from today. */
  periodEndsAt: number;
  /** The new term at list price. */
  subtotalMinor: number;
  /** What the unused days of the outgoing term are worth, capped at the subtotal. */
  creditMinor: number;
  /** Unused days behind that credit, for the wording on the invoice. */
  creditDays: number;
  /** What the gym owes today. */
  amountMinor: number;
  /**
   * What the unused days were worth beyond the new term's price: dropped, not
   * carried. Non-zero on a mid-term downgrade or an annual to monthly switch
   * (launch review SUB-08); the operator is shown it before saving.
   */
  forfeitedMinor: number;
}

/**
 * A plan or cadence change that starts a new paid term today.
 *
 * The new term is exactly one interval long. The unfinished part of the
 * outgoing term is not carried as extra time, which would compound and hand
 * over months of a more expensive plan for free; it is valued in money at the
 * rate the gym actually paid and deducted from the new invoice. The deduction
 * never exceeds the invoice, so no term is ever billed as a negative amount.
 */
export function termChange(input: TermChangeInput): TermChange {
  const subtotalMinor = termPriceMinor(input.monthlyPriceMinor, input.interval);
  const periodEndsAt = termEnd(input.now, input.interval);
  const outgoing = input.outgoing;
  if (!outgoing || outgoing.periodEndsAt <= input.now) {
    return { periodEndsAt, subtotalMinor, creditMinor: 0, creditDays: 0, amountMinor: subtotalMinor, forfeitedMinor: 0 };
  }
  const outgoingStart = outgoing.periodStartsAt ?? termStart(outgoing.periodEndsAt, outgoing.interval);
  const termDays = daysBetween(outgoingStart, outgoing.periodEndsAt);
  const creditDays = Math.min(daysBetween(input.now, outgoing.periodEndsAt), termDays);
  const outgoingPrice = outgoing.amountMinor ?? termPriceMinor(outgoing.monthlyPriceMinor, outgoing.interval);
  const prepaidWorth = termDays === 0 ? 0 : Math.round((outgoingPrice * creditDays) / termDays);
  // Paid early: the unused days of the term in use come back too (SUB-07).
  const previous = unexpiredPrevious(outgoing, input.now);
  const previousTermDays = previous ? daysBetween(previous.periodStartsAt, previous.periodEndsAt) : 0;
  const previousDays = previous ? Math.min(daysBetween(input.now, previous.periodEndsAt), previousTermDays) : 0;
  const previousWorth = previous && previousTermDays > 0 ? Math.round((previous.amountMinor * previousDays) / previousTermDays) : 0;
  const worth = prepaidWorth + previousWorth;
  const creditMinor = Math.max(0, Math.min(subtotalMinor, worth));
  return { periodEndsAt, subtotalMinor, creditMinor, creditDays: creditMinor > 0 ? creditDays + previousDays : 0, amountMinor: subtotalMinor - creditMinor, forfeitedMinor: Math.max(0, worth - creditMinor) };
}


export interface UpgradeActivation {
  quotedPeriodStart?: string;
  quotedPeriodEnd?: string;
  quotedCreditMinor: number;
  appliedCreditMinor: number;
  consumedCreditMinor: number;
  fundedSubscriptionMinor: number;
  nominalSubscriptionMinor: number;
  periodStart: string;
  periodEnd: string;
}

/**
 * Preserve cash and historical invoice amounts while consuming old-plan time
 * only once. Review never backdates new service or consumes the service bought
 * by the transfer. Only the still-unused part of the quoted credit funds it.
 */
export function upgradeActivation(input: { now: number; interval: BillingInterval; amountMinor: number; subtotalMinor: number; onboardingFeeMinor: number; creditMinor: number; outgoing?: OutgoingTerm }): UpgradeActivation {
  const nominal = input.subtotalMinor - input.onboardingFeeMinor;
  const cash = input.amountMinor - input.onboardingFeeMinor;
  if (!Number.isSafeInteger(nominal) || nominal <= 0 || !Number.isSafeInteger(cash) || cash < 0 || !Number.isSafeInteger(input.creditMinor) || input.creditMinor < 0 || cash + input.creditMinor !== nominal) throw new Error("Invalid upgrade funding.");
  const outgoing = input.outgoing;
  const sourceStart = outgoing ? outgoing.periodStartsAt ?? termStart(outgoing.periodEndsAt, outgoing.interval) : input.now;
  const sourceDuration = outgoing ? outgoing.periodEndsAt - sourceStart : 0;
  const unusedDuration = outgoing ? Math.max(0, Math.min(sourceDuration, outgoing.periodEndsAt - input.now)) : 0;
  const prepaidRemaining = outgoing && sourceDuration > 0 ? Math.round((outgoing.amountMinor ?? termPriceMinor(outgoing.monthlyPriceMinor, outgoing.interval)) * unusedDuration / sourceDuration) : 0;
  const previous = outgoing ? unexpiredPrevious(outgoing, input.now) : undefined;
  const previousRemaining = previous ? Math.round(previous.amountMinor * (previous.periodEndsAt - input.now) / (previous.periodEndsAt - previous.periodStartsAt)) : 0;
  const remaining = prepaidRemaining + previousRemaining;
  const credit = Math.min(input.creditMinor, remaining);
  const funded = cash + credit;
  const fullEnd = termEnd(input.now, input.interval);
  const end = input.now + Math.ceil((fullEnd - input.now) * (funded / nominal));
  return { quotedCreditMinor: input.creditMinor, appliedCreditMinor: credit, consumedCreditMinor: input.creditMinor - credit, fundedSubscriptionMinor: funded, nominalSubscriptionMinor: nominal, periodStart: new Date(input.now).toISOString(), periodEnd: new Date(end).toISOString() };
}
