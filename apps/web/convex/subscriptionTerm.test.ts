import { describe, expect, it } from "vitest";
import { addCalendarMonths, CARD_PAYMENT_LOCKOUT_DAYS, cardEndedManualDueAt, cardLockoutAt, cardRenewalStage, cardTermsAgreed, daysBetween, DAY_MS, INVOICE_LEAD_DAYS, invoiceAccessEndsAt, MANUAL_PAYMENT_ADVANCE_DAYS, manualRenewalDueAt, PAYMENT_TERM_DAYS, renewalEnforcementFrom, renewalInvoiceDue, renewalReminderDay, renewalSuspensionAt, SUSPENSION_AFTER_DUE_DAYS, termChange, termEnd, termStart } from "./subscriptionTerm";

const NOW = Date.parse("2026-09-04T12:00:00.000Z");
const GROWTH = 149_000;
const PRO = 249_000;
const annual = (monthly: number) => Math.round(monthly * 12 * 0.95);

describe("term dates", () => {
  it("keeps the day of the month and never spills into the next one", () => {
    expect(new Date(addCalendarMonths(Date.parse("2026-01-31T12:00:00.000Z"), 1)).toISOString()).toBe("2026-02-28T12:00:00.000Z");
    expect(new Date(termEnd(Date.parse("2026-09-04T12:00:00.000Z"), "annual")).toISOString()).toBe("2027-09-04T12:00:00.000Z");
    expect(new Date(termEnd(Date.parse("2026-09-04T12:00:00.000Z"), "monthly")).toISOString()).toBe("2026-10-04T12:00:00.000Z");
  });

  it("reads a term backwards from the day it ends", () => {
    expect(new Date(termStart(Date.parse("2027-09-04T12:00:00.000Z"), "annual")).toISOString()).toBe("2026-09-04T12:00:00.000Z");
    expect(daysBetween(termStart(Date.parse("2027-09-04T12:00:00.000Z"), "annual"), Date.parse("2027-09-04T12:00:00.000Z"))).toBe(365);
  });

  it("states the payment and enforcement windows the agreement promises", () => {
    expect(PAYMENT_TERM_DAYS).toBe(14);
    expect(SUSPENSION_AFTER_DUE_DAYS).toBe(21);
  });
});

describe("a change of plan or cadence mid-term", () => {
  it("bills one interval and no more, however much of the old term is left", () => {
    const change = termChange({
      now: NOW,
      interval: "annual",
      monthlyPriceMinor: PRO,
      outgoing: { periodEndsAt: NOW + 350 * DAY_MS, monthlyPriceMinor: GROWTH, interval: "annual" },
    });
    // The new term ends a year from today, not a year after the old one.
    expect(new Date(change.periodEndsAt).toISOString()).toBe("2027-09-04T12:00:00.000Z");
    expect(change.periodEndsAt).toBeLessThan(NOW + 366 * DAY_MS);
  });

  it("values the unused days at the price the gym actually paid", () => {
    const change = termChange({
      now: NOW,
      interval: "annual",
      monthlyPriceMinor: PRO,
      outgoing: { periodEndsAt: NOW + 183 * DAY_MS, monthlyPriceMinor: GROWTH, interval: "annual" },
    });
    const outgoingTermDays = daysBetween(termStart(NOW + 183 * DAY_MS, "annual"), NOW + 183 * DAY_MS);
    expect(change.creditDays).toBe(183);
    expect(change.creditMinor).toBe(Math.round((annual(GROWTH) * 183) / outgoingTermDays));
    expect(change.subtotalMinor).toBe(annual(PRO));
    expect(change.amountMinor).toBe(annual(PRO) - change.creditMinor);
    // An upgrade is never handed half a year of the dearer plan for free.
    expect(change.creditMinor).toBeLessThan(Math.round(annual(PRO) / 2));
  });

  it("credits sixteen unused monthly days at the monthly rate", () => {
    const change = termChange({
      now: NOW,
      interval: "annual",
      monthlyPriceMinor: GROWTH,
      outgoing: { periodEndsAt: NOW + 16 * DAY_MS, monthlyPriceMinor: GROWTH, interval: "monthly" },
    });
    const monthDays = daysBetween(termStart(NOW + 16 * DAY_MS, "monthly"), NOW + 16 * DAY_MS);
    expect(change.creditDays).toBe(16);
    expect(change.creditMinor).toBe(Math.round((GROWTH * 16) / monthDays));
    expect(change.amountMinor).toBe(annual(GROWTH) - change.creditMinor);
  });

  it("never bills a negative term, however large the credit", () => {
    const change = termChange({
      now: NOW,
      interval: "monthly",
      monthlyPriceMinor: 79_000,
      outgoing: { periodEndsAt: NOW + 300 * DAY_MS, monthlyPriceMinor: PRO, interval: "annual" },
    });
    expect(change.creditMinor).toBe(change.subtotalMinor);
    expect(change.amountMinor).toBe(0);
  });

  it("gives nothing back for a term with no time left, or none at all", () => {
    const elapsed = termChange({ now: NOW, interval: "monthly", monthlyPriceMinor: GROWTH, outgoing: { periodEndsAt: NOW - DAY_MS, monthlyPriceMinor: GROWTH, interval: "monthly" } });
    expect(elapsed).toMatchObject({ creditMinor: 0, creditDays: 0, amountMinor: GROWTH });
    const fresh = termChange({ now: NOW, interval: "monthly", monthlyPriceMinor: GROWTH });
    expect(fresh).toMatchObject({ creditMinor: 0, creditDays: 0, amountMinor: GROWTH, subtotalMinor: GROWTH });
  });
});

describe("manual payments are due ten days before the renewal date", () => {
  const boundary = Date.parse("2026-12-31T12:00:00.000Z");

  it("issues 24 days ahead so the 10-day advance still leaves the agreement's 14 days", () => {
    expect(MANUAL_PAYMENT_ADVANCE_DAYS).toBe(10);
    expect(INVOICE_LEAD_DAYS).toBe(PAYMENT_TERM_DAYS + MANUAL_PAYMENT_ADVANCE_DAYS);
    expect(INVOICE_LEAD_DAYS).toBe(24);
    expect(renewalInvoiceDue(boundary, boundary - 24 * DAY_MS - 1)).toBe(false);
    expect(renewalInvoiceDue(boundary, boundary - 24 * DAY_MS)).toBe(true);
  });

  it("is due 10 days before the renewal date when issued on time", () => {
    const issuedAt = boundary - 24 * DAY_MS;
    expect(manualRenewalDueAt({ boundary, issuedAt })).toBe(boundary - 10 * DAY_MS);
    expect(manualRenewalDueAt({ boundary, issuedAt }) - issuedAt).toBe(14 * DAY_MS);
  });

  it("never gives less than 14 days to an invoice issued late, and never makes it due before the advance date", () => {
    // Inside the window when the rule shipped: still before the renewal date.
    expect(manualRenewalDueAt({ boundary, issuedAt: boundary - 20 * DAY_MS })).toBe(boundary - 6 * DAY_MS);
    expect(manualRenewalDueAt({ boundary, issuedAt: boundary - 14 * DAY_MS })).toBe(boundary);
    // Fewer than 14 days left: the agreement wins and the due date passes the renewal date.
    expect(manualRenewalDueAt({ boundary, issuedAt: boundary - 3 * DAY_MS })).toBe(boundary + 11 * DAY_MS);
    // Coming off card auto-pay after the renewal date: 14 days from today.
    expect(manualRenewalDueAt({ boundary, issuedAt: boundary + 3 * DAY_MS })).toBe(boundary + 17 * DAY_MS);
    // Issued very early (an operator raised it by hand): still the advance date.
    expect(manualRenewalDueAt({ boundary, issuedAt: boundary - 40 * DAY_MS })).toBe(boundary - 10 * DAY_MS);
  });

  it("only counts against the gym once its paid term has ended", () => {
    const dueAt = boundary - 10 * DAY_MS;
    expect(renewalEnforcementFrom({ boundary, dueAt })).toBe(boundary);
    expect(renewalSuspensionAt({ boundary, dueAt })).toBe(boundary + SUSPENSION_AFTER_DUE_DAYS * DAY_MS);
    // A late invoice keeps today's clock: from its own due date.
    expect(renewalEnforcementFrom({ boundary, dueAt: boundary + 11 * DAY_MS })).toBe(boundary + 11 * DAY_MS);
  });

  it("tells the gym an access date that never moves earlier than the old rule's", () => {
    const early = { cycleKey: "subscription:org:monthly:1", periodStart: new Date(boundary).toISOString(), dueAt: new Date(boundary - 10 * DAY_MS).toISOString() };
    expect(invoiceAccessEndsAt(early)).toBe(boundary + 21 * DAY_MS);
    const late = { ...early, dueAt: new Date(boundary + 11 * DAY_MS).toISOString() };
    expect(invoiceAccessEndsAt(late)).toBe(boundary + 32 * DAY_MS);
    // Any other invoice counts from its due date, as before.
    expect(invoiceAccessEndsAt({ cycleKey: "first:org", dueAt: new Date(boundary).toISOString() })).toBe(boundary + 21 * DAY_MS);
    // The workspace notice passes the term end as the fallback boundary.
    expect(invoiceAccessEndsAt({ dueAt: new Date(boundary - 10 * DAY_MS).toISOString() }, boundary)).toBe(boundary + 21 * DAY_MS);
  });

  it("reminds 7, 3 and 1 days before the due date", () => {
    const dueAt = boundary - 10 * DAY_MS;
    expect(renewalReminderDay(dueAt, dueAt - 8 * DAY_MS)).toBeUndefined();
    expect(renewalReminderDay(dueAt, dueAt - 7 * DAY_MS)).toBe(7);
    expect(renewalReminderDay(dueAt, dueAt - 2 * DAY_MS)).toBe(3);
    expect(renewalReminderDay(dueAt, dueAt - DAY_MS)).toBe(1);
    expect(renewalReminderDay(dueAt, dueAt)).toBeUndefined();
  });
});

describe("card renewals: charged on the renewal date, access stops 3 days later if unpaid", () => {
  const boundary = Date.parse("2026-12-31T12:00:00.000Z");

  it("stops access 3 days after the renewal date", () => {
    expect(CARD_PAYMENT_LOCKOUT_DAYS).toBe(3);
    expect(cardLockoutAt({ boundary })).toBe(boundary + 3 * DAY_MS);
  });

  it("counts from the provider's charge when it comes up to a day after the renewal date, never later", () => {
    expect(cardLockoutAt({ boundary, providerPeriodEndsAt: boundary + 6 * 3_600_000 })).toBe(boundary + 6 * 3_600_000 + 3 * DAY_MS);
    expect(cardLockoutAt({ boundary, providerPeriodEndsAt: boundary + 5 * DAY_MS })).toBe(boundary + 3 * DAY_MS);
    expect(cardLockoutAt({ boundary, providerPeriodEndsAt: boundary - 20 * DAY_MS })).toBe(boundary + 3 * DAY_MS);
  });

  it("holds the renewal for the card until the lockout day, then locks out", () => {
    for (const state of ["scheduled", "active"] as const) {
      expect(cardRenewalStage({ state, boundary, now: boundary - 24 * DAY_MS, cardTermsAgreed: true })).toBe("hold");
      expect(cardRenewalStage({ state, boundary, now: boundary + 3 * DAY_MS - 1, cardTermsAgreed: true })).toBe("hold");
      expect(cardRenewalStage({ state, boundary, now: boundary + 3 * DAY_MS, cardTermsAgreed: true })).toBe("lockout");
    }
  });

  it("gives a failed charge until the lockout day, for that renewal only", () => {
    expect(cardRenewalStage({ state: "failed", failedBoundary: boundary, boundary, now: boundary + DAY_MS, cardTermsAgreed: true })).toBe("failed");
    expect(cardRenewalStage({ state: "failed", failedBoundary: boundary, boundary, now: boundary + 3 * DAY_MS, cardTermsAgreed: true })).toBe("lockout");
    // An old failure (the renewal was paid another way since) does not count.
    expect(cardRenewalStage({ state: "failed", failedBoundary: boundary - 30 * DAY_MS, boundary, now: boundary - DAY_MS, cardTermsAgreed: true })).toBe("manual");
  });

  it("never holds a gym that has not agreed to the card terms to the 3-day rule", () => {
    for (const cardTermsAgreed of [false, undefined]) {
      // The card is still charged on the renewal date...
      expect(cardRenewalStage({ state: "active", boundary, now: boundary - DAY_MS, cardTermsAgreed })).toBe("hold");
      // ...but a failed or missing charge falls back to the manual rules.
      expect(cardRenewalStage({ state: "failed", failedBoundary: boundary, boundary, now: boundary + DAY_MS, cardTermsAgreed })).toBe("manual");
      expect(cardRenewalStage({ state: "failed", failedBoundary: boundary, boundary, now: boundary + 3 * DAY_MS, cardTermsAgreed })).toBe("manual");
      expect(cardRenewalStage({ state: "active", boundary, now: boundary + 3 * DAY_MS, cardTermsAgreed })).toBe("manual");
    }
    expect(cardTermsAgreed({})).toBe(false);
    expect(cardTermsAgreed({ cardPaymentTerms: { termsVersion: "1.4 · 18 December 2026" } })).toBe(true);
  });

  it("leaves every gym without card auto-pay, and one that stopped it, on the manual rules", () => {
    for (const state of ["ending", "ended", undefined] as const) {
      expect(cardRenewalStage({ state, boundary, now: boundary + 10 * DAY_MS })).toBe("manual");
    }
  });

  it("gives a gym that stopped card auto-pay the manual due date, at least 14 days from today", () => {
    // Stopped 30 days ahead: the normal 10-days-ahead date.
    expect(cardEndedManualDueAt({ boundary, now: boundary - 30 * DAY_MS })).toBe(boundary - 10 * DAY_MS);
    // Stopped 5 days ahead: never less than 14 days to pay.
    expect(cardEndedManualDueAt({ boundary, now: boundary - 5 * DAY_MS })).toBe(boundary + 9 * DAY_MS);
    // Never earlier than a due date the invoice already had.
    expect(cardEndedManualDueAt({ boundary, previousDueAt: boundary + 20 * DAY_MS, now: boundary - 30 * DAY_MS })).toBe(boundary + 20 * DAY_MS);
  });
});
