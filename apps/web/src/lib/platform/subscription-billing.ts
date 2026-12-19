import type { BillingInterval } from "@/lib/api/GymOSApi";
import { termChange } from "../../../convex/subscriptionTerm";

export type SubscriptionBillingInput = {
  /** The tenant's persisted subscription status before this change. */
  currentStatus: "trial" | "pending_payment" | "active" | "overdue" | "suspended" | "cancelled";
  /** Persisted paid-period boundary, ISO string, when one exists. */
  currentPeriodEndsAt?: string;
  plan: "Basic" | "Starter" | "Growth" | "Pro" | "Enterprise";
  billingInterval: BillingInterval;
  /** Monthly catalog price in minor units for the selected plan. */
  priceMinor?: number;
  /** The plan the tenant is leaving, when it differs from the new one. */
  currentPlanPriceMinor?: number;
  currentTermValueMinor?: number;
  pendingOnboardingFeeMinor?: number;
  /** The cadence the outgoing term was billed at. */
  currentBillingInterval?: BillingInterval;
  now?: number;
};

export type SubscriptionBillingProjection = {
  /** What the gym owes today; undefined while the catalog is loading. */
  amountMinor?: number;
  /** The new term at list price. */
  subtotalMinor?: number;
  /** What the unfinished part of the outgoing term is worth. */
  creditMinor: number;
  /** Unused paid days behind that credit. */
  creditDays: number;
  /** What the unused days were worth beyond the new term's price: dropped, never carried (launch review SUB-08). */
  forfeitedMinor: number;
  /** The end of the new paid term. */
  newPeriodEnd: Date;
};

/**
 * Mirrors the server's billing rules so admin surfaces can show the exact
 * consequence before saving: a material change landing on an active
 * subscription starts a fresh term of one interval today, and the unfinished
 * part of the term it replaces comes back as money off that invoice.
 */
export function projectSubscriptionBilling(input: SubscriptionBillingInput): SubscriptionBillingProjection {
  const now = input.now ?? Date.now();
  const storedPeriodEnd = input.currentPeriodEndsAt === undefined ? undefined : Date.parse(input.currentPeriodEndsAt);
  const outgoingPrice = input.currentPlanPriceMinor ?? input.priceMinor;
  const change = termChange({
    now,
    interval: input.billingInterval,
    monthlyPriceMinor: input.priceMinor ?? 0,
    // Only a paid, running term is worth anything back.
    ...(input.currentStatus === "active" && storedPeriodEnd !== undefined && Number.isFinite(storedPeriodEnd) && input.currentTermValueMinor !== undefined
      ? { outgoing: { periodEndsAt: storedPeriodEnd, monthlyPriceMinor: outgoingPrice ?? 0, amountMinor: input.currentTermValueMinor, interval: input.currentBillingInterval ?? input.billingInterval } }
      : {}),
  });
  return {
    amountMinor: input.priceMinor === undefined ? undefined : change.amountMinor + (input.pendingOnboardingFeeMinor ?? 0),
    subtotalMinor: input.priceMinor === undefined ? undefined : change.subtotalMinor + (input.pendingOnboardingFeeMinor ?? 0),
    creditMinor: input.priceMinor === undefined ? 0 : change.creditMinor,
    creditDays: input.priceMinor === undefined ? 0 : change.creditDays,
    forfeitedMinor: input.priceMinor === undefined ? 0 : change.forfeitedMinor,
    newPeriodEnd: new Date(change.periodEndsAt),
  };
}
