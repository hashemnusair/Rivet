import { describe, expect, it } from "vitest";
import { projectSubscriptionBilling } from "./subscription-billing";
import { makeFormatters } from "../i18n/formatters";

const DAY_MS = 86_400_000;
const NOW = Date.parse("2026-08-27T12:00:00.000Z");

describe("projectSubscriptionBilling", () => {
  it("prices annual as twelve months with the published 5% saving", () => {
    const projection = projectSubscriptionBilling({ currentStatus: "active", plan: "Growth", billingInterval: "annual", priceMinor: 149_000, now: NOW });
    expect(projection.amountMinor).toBe(Math.round(149_000 * 12 * 0.95));
    expect(projection.subtotalMinor).toBe(Math.round(149_000 * 12 * 0.95));
  });

  it("credits the remaining paid days as money and still bills one interval", () => {
    const projection = projectSubscriptionBilling({
      currentStatus: "active",
      currentPeriodEndsAt: new Date(NOW + 16 * DAY_MS).toISOString(),
      currentPlanPriceMinor: 149_000,
      currentTermValueMinor: 149_000,
      currentBillingInterval: "monthly",
      plan: "Pro",
      billingInterval: "annual",
      priceMinor: 249_000,
      now: NOW,
    });
    expect(projection.creditDays).toBe(16);
    expect(projection.creditMinor).toBeGreaterThan(0);
    expect(projection.creditMinor).toBeLessThan(149_000);
    expect(projection.amountMinor).toBe((projection.subtotalMinor ?? 0) - projection.creditMinor);
    const twelveMonths = new Date(NOW);
    twelveMonths.setUTCMonth(twelveMonths.getUTCMonth() + 12);
    expect(projection.newPeriodEnd.getTime()).toBe(twelveMonths.getTime());
  });

  it("gives no credit for an unpaid, suspended or elapsed term", () => {
    expect(projectSubscriptionBilling({ currentStatus: "suspended", currentPeriodEndsAt: new Date(NOW + 10 * DAY_MS).toISOString(), plan: "Growth", billingInterval: "monthly", priceMinor: 149_000, now: NOW }).creditMinor).toBe(0);
    expect(projectSubscriptionBilling({ currentStatus: "overdue", currentPeriodEndsAt: new Date(NOW + 10 * DAY_MS).toISOString(), plan: "Growth", billingInterval: "monthly", priceMinor: 149_000, now: NOW }).creditMinor).toBe(0);
    expect(projectSubscriptionBilling({ currentStatus: "active", currentPeriodEndsAt: new Date(NOW - DAY_MS).toISOString(), plan: "Growth", billingInterval: "monthly", priceMinor: 149_000, now: NOW }).creditDays).toBe(0);
  });

  it("shows what a mid-term downgrade throws away", () => {
    // Pro (JOD 199) with 15 of 30 days left, moving to Basic (JOD 49): about JOD 99.5 is worth
    // crediting but only JOD 49 can come off the new invoice, so the rest is forfeited.
    const projection = projectSubscriptionBilling({
      currentStatus: "active",
      currentPeriodEndsAt: new Date(NOW + 15 * DAY_MS).toISOString(),
      currentPlanPriceMinor: 199_000,
      currentTermValueMinor: 199_000,
      currentBillingInterval: "monthly",
      plan: "Basic",
      billingInterval: "monthly",
      priceMinor: 49_000,
      now: NOW,
    });
    expect(projection.creditMinor).toBe(49_000);
    expect(projection.forfeitedMinor).toBeGreaterThan(40_000);
    expect(projection.amountMinor).toBe(0);
  });

  it("forfeits nothing on an upgrade or when there is no paid term", () => {
    expect(projectSubscriptionBilling({ currentStatus: "active", plan: "Growth", billingInterval: "monthly", priceMinor: 149_000, now: NOW }).forfeitedMinor).toBe(0);
    const upgrade = projectSubscriptionBilling({ currentStatus: "active", currentPeriodEndsAt: new Date(NOW + 15 * DAY_MS).toISOString(), currentPlanPriceMinor: 49_000, currentTermValueMinor: 49_000, currentBillingInterval: "monthly", plan: "Pro", billingInterval: "monthly", priceMinor: 199_000, now: NOW });
    expect(upgrade.forfeitedMinor).toBe(0);
  });
});

// Launch review SUB-09: Settings prints the term end with the shared formatter in the
// gym's time zone, the same day the invoice PDF, the emails and the Arabic page print.
describe("renewal date on Settings", () => {
  it("a term that ends at 22:00 UTC is the next day in Amman", () => {
    const boundary = "2026-09-27T22:00:00.000Z";
    expect(makeFormatters("en", "just now", "Asia/Amman").date(boundary)).toBe(makeFormatters("en", "just now", "Asia/Amman").date("2026-09-28T09:00:00.000Z"));
    expect(makeFormatters("en", "just now", "Asia/Amman").date(boundary)).toMatch(/^28 Sep(t)? 2026$/);
    expect(makeFormatters("en", "just now", "UTC").date(boundary)).toMatch(/^27 Sep(t)? 2026$/);
  });
});
