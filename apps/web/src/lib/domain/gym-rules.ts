import { searchKey } from "../utils/text";

/** Missing settings use the original behavior of existing gyms. */
export const DEFAULT_GYM_RULES = {
  allowRenewalPrepayment: false,
  allowDirectLeadSale: false,
  requireClearBalanceToCancel: false,
  refundReviewThresholdMinor: 25_000,
};

export type GymRules = typeof DEFAULT_GYM_RULES;

/** Preserve saved rules when an older client submits only the original fields. */
export function readGymRules(input: Record<string, unknown>, current: Partial<GymRules> = {}): GymRules | null {
  const rules = { ...DEFAULT_GYM_RULES, ...current };
  for (const key of ["allowRenewalPrepayment", "allowDirectLeadSale", "requireClearBalanceToCancel"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") return null;
    rules[key] = value;
  }
  const threshold = input.refundReviewThresholdMinor;
  if (threshold !== undefined) {
    if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) || threshold < 0) return null;
    rules.refundReviewThresholdMinor = threshold;
  }
  return {
    allowRenewalPrepayment: rules.allowRenewalPrepayment,
    allowDirectLeadSale: rules.allowDirectLeadSale,
    requireClearBalanceToCancel: rules.requireClearBalanceToCancel,
    refundReviewThresholdMinor: rules.refundReviewThresholdMinor,
  };
}

/** A linked replacement plan has its own billing rules. */
export function isRenewalTerm(term: { previousMembershipId?: unknown; cancelledAt?: unknown; adjustments?: unknown }): boolean {
  return Boolean(term.previousMembershipId) && !term.cancelledAt &&
    !(Array.isArray(term.adjustments) && term.adjustments.some(change => change?.type === "plan_change"));
}

/** A direct sale must never complete a booking or bypass a day-pass payment. */
export function directSaleAllowed(enabled: unknown, stage: unknown, bookingStatus?: unknown): boolean {
  return enabled === true && stage !== "won" && stage !== "lost" &&
    (bookingStatus === undefined || bookingStatus === "cancelled" || bookingStatus === "no_show");
}

type ContactMatch = { memberId: string; fullName: string; matchedOn: string };

export function canAddFamilyMember(matches: readonly ContactMatch[], fullName: string) {
  const key = searchKey(fullName).replace(/\s+/g, " ");
  return Boolean(key) && matches.length > 0 && matches.every(match => match.matchedOn === "phone" &&
    searchKey(match.fullName).replace(/\s+/g, " ") !== key);
}

/** Recheck the operator's choice against current, visible members at sale time. */
export function resolveLeadMember(matches: readonly ContactMatch[], fullName: string, selected?: string, household: string[] = []) {
  if (selected) return !household.length && matches.some(match => match.memberId === selected) ? { memberId: selected } : null;
  if (household.length) {
    const ids = new Set(household);
    return canAddFamilyMember(matches, fullName) && ids.size === matches.length && matches.every(match => ids.has(match.memberId))
      ? { memberId: undefined } : null;
  }
  if (!matches.length) return { memberId: undefined };
  // Older clients can still reuse one exact match. A shared contact alone is insufficient.
  if (matches.length === 1 && searchKey(matches[0]!.fullName) === searchKey(fullName)) return { memberId: matches[0]!.memberId };
  return null;
}
