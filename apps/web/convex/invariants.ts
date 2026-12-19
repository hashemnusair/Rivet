import { canonicalPhoneKey } from "../src/lib/utils/contact";

export type ServerMembershipStatus = "active" | "expiring" | "frozen" | "expired" | "cancelled" | "depleted" | "scheduled";

function dayNumber(value: string): number {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(year || 1970, (month || 1) - 1, day || 1) / 86_400_000);
}

function diffDays(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

export function deriveServerMembershipStatus(input: { cancelledAt?: unknown; freezeStatus?: unknown; freezeStartDate?: unknown; freezeEndDate?: unknown; startDate: string; endDate: string; totalVisits?: unknown; remainingVisits?: unknown }, today: string): ServerMembershipStatus {
  if (typeof input.cancelledAt === "string" && input.cancelledAt) return "cancelled";
  if (input.freezeStatus === "active" && typeof input.freezeStartDate === "string" && typeof input.freezeEndDate === "string" && input.freezeStartDate <= today && today <= input.freezeEndDate) return "frozen";
  if (diffDays(input.startDate, today) < 0) return "scheduled";
  if (diffDays(today, input.endDate) < 0) return "expired";
  if (input.totalVisits != null && typeof input.remainingVisits === "number" && input.remainingVisits <= 0) return "depleted";
  if (diffDays(today, input.endDate) <= 14) return "expiring";
  return "active";
}

/**
 * Whether a term counts as a current subscriber: running, about to end, or
 * paused by a freeze. One rule for the Plans page and the dashboard's branch
 * member counts, so the two screens agree.
 */
export function countsAsActiveSubscriber(status: string): boolean {
  return status === "active" || status === "expiring" || status === "frozen";
}

export function isValidMinorUnit(amount: unknown, allowNegative = false): amount is number {
  return typeof amount === "number" && Number.isSafeInteger(amount) && (allowNegative || amount >= 0);
}

/** A boolean is explicit only when it is truly a boolean; omitted legacy data
 * is represented as false at boolean-only compatibility boundaries and its
 * separate preference status remains `unknown`. */
export function marketingPreference(value: unknown): boolean {
  return value === true;
}

export interface DuplicateMemberCandidate {
  id?: unknown;
  fullName?: unknown;
  memberNumber?: unknown;
  phone?: unknown;
  email?: unknown;
  status?: unknown;
}

export interface DuplicateMemberMatch {
  memberId: string;
  fullName: string;
  memberNumber: string;
  matchedOn: "phone" | "email";
}

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * Finds active member matches without deciding whether the caller should
 * merely warn or reject. Manual member creation warns; lead conversion rejects.
 */
export function duplicateMemberMatches(
  members: readonly DuplicateMemberCandidate[],
  input: { phone?: unknown; email?: unknown },
  defaultCountryCallingCode?: string,
): DuplicateMemberMatch[] {
  const phone = typeof input.phone === "string" ? canonicalPhoneKey(input.phone, defaultCountryCallingCode) : "";
  const email = normalizeEmail(input.email);
  if (!phone && !email) return [];

  return members.flatMap<DuplicateMemberMatch>((member) => {
    if (member.status === "archived") return [];
    const memberId = typeof member.id === "string" ? member.id : "";
    if (!memberId) return [];
    if (phone && typeof member.phone === "string" && canonicalPhoneKey(member.phone, defaultCountryCallingCode) === phone) {
      return [{ memberId, fullName: typeof member.fullName === "string" ? member.fullName : "", memberNumber: typeof member.memberNumber === "string" ? member.memberNumber : "", matchedOn: "phone" }];
    }
    if (email && normalizeEmail(member.email) === email) {
      return [{ memberId, fullName: typeof member.fullName === "string" ? member.fullName : "", memberNumber: typeof member.memberNumber === "string" ? member.memberNumber : "", matchedOn: "email" }];
    }
    return [];
  });
}

export function paymentAllocation(amount: number, outstanding: number): { ok: true; remaining: number } | { ok: false; code: "VALIDATION_ERROR" | "AMOUNT_EXCEEDS_OUTSTANDING" } {
  if (!isValidMinorUnit(amount) || amount <= 0 || !isValidMinorUnit(outstanding)) return { ok: false, code: "VALIDATION_ERROR" };
  if (amount > outstanding) return { ok: false, code: "AMOUNT_EXCEEDS_OUTSTANDING" };
  return { ok: true, remaining: outstanding - amount };
}

export function refundAllocation(requested: number | undefined, remaining: number):
  | { ok: true; amount: number }
  | { ok: false; code: "PAYMENT_ALREADY_REFUNDED" | "REFUND_EXCEEDS_AMOUNT" } {
  if (!isValidMinorUnit(remaining) || remaining <= 0) return { ok: false, code: "PAYMENT_ALREADY_REFUNDED" };
  const amount = requested ?? remaining;
  if (!isValidMinorUnit(amount) || amount <= 0 || amount > remaining) return { ok: false, code: "REFUND_EXCEEDS_AMOUNT" };
  return { ok: true, amount };
}

export function formatPaymentAuditEntityLabel(input: {
  receiptNumber?: unknown;
  memberName?: unknown;
  memberNumber?: unknown;
  memberId?: unknown;
}): string {
  const part = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  const receipt = part(input.receiptNumber) ?? "Payment";
  const member = [part(input.memberName), part(input.memberNumber)].filter((value): value is string => Boolean(value)).join(" · ");
  return `${receipt} · ${member || part(input.memberId) || "Unknown member"}`;
}

export function approvalPermissionForAction(action: string):
  | "payments.discount"
  | "payments.refund"
  | "reconciliation.approve_variance"
  | null {
  if (action === "membership.discount") return "payments.discount";
  if (action === "payment.refund") return "payments.refund";
  if (action === "shift.close_variance") return "reconciliation.approve_variance";
  return null;
}

export function checkInDecisionOrder(input: {
  duplicate: boolean;
  memberActive: boolean;
  hasMembership: boolean;
  membershipStatus?: ServerMembershipStatus;
  visitsRemaining?: number;
  branchAllowed: boolean;
  expiresSoon: boolean;
  outstanding: boolean;
}): "duplicate" | "inactive" | "no_membership" | "membership_blocked" | "visits_depleted" | "wrong_branch" | "warning" | "allowed" {
  if (input.duplicate) return "duplicate";
  if (!input.memberActive) return "inactive";
  if (!input.hasMembership) return "no_membership";
  if (input.membershipStatus === "expired" || input.membershipStatus === "scheduled" || input.membershipStatus === "cancelled" || input.membershipStatus === "frozen") return "membership_blocked";
  if (input.visitsRemaining != null && input.visitsRemaining <= 0) return "visits_depleted";
  if (!input.branchAllowed) return "wrong_branch";
  if (input.expiresSoon || input.outstanding) return "warning";
  return "allowed";
}

export type TrialLifecycleStatus = "requested" | "confirmed" | "completed" | "no_show" | "cancelled" | "converted";

const TRIAL_STATUS_TRANSITIONS: Record<TrialLifecycleStatus, readonly TrialLifecycleStatus[]> = {
  requested: ["confirmed", "completed", "no_show", "cancelled"],
  confirmed: ["completed", "no_show", "cancelled"],
  completed: [],
  no_show: [],
  cancelled: [],
  converted: [],
};

export function trialTransitionAllowed(current: string, next: string): boolean {
  return (TRIAL_STATUS_TRANSITIONS[current as TrialLifecycleStatus] ?? []).includes(next as TrialLifecycleStatus);
}

export { dashboardRevenueSummary, type DashboardPaymentInput, type DashboardRevenueSummary } from "../src/lib/dashboard/collections";
