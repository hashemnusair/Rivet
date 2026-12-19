import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERR } from "@/lib/api/errors";
import type { PlatformBillingInvoice } from "@/lib/api/GymOSApi";
import { MockGymOSApi } from "./MockGymOSApi";
import type { MockDb } from "./store";
import { DAY_MS } from "../../../convex/subscriptionTerm";
import { cardChargeFor } from "../../../convex/polarModel";
import { CARD_PAYMENT_TERMS_VERSION } from "../../../convex/legalAgreementText";

/**
 * The preview mirrors the Convex renewal rules (convex/subscriptionReconciliation.ts)
 * and card auto-pay (convex/polar.ts) through the same pure helpers.
 */

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const BOUNDARY = NOW + 24 * DAY_MS;

type Internal = { db: MockDb; platformInvoices: PlatformBillingInvoice[]; mockCardTerms?: unknown };
/** The demo gym signed an agreement older than 1.4; these tests accept the card terms where the rule needs it. */
const ACCEPT = { acceptCardTerms: true, cardTermsVersion: CARD_PAYMENT_TERMS_VERSION };
let api: MockGymOSApi;
let internal: Internal;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  api = new MockGymOSApi();
  api.setBehavior({ latencyMs: 0 });
  await api.switchDemoRole("owner");
  internal = api as unknown as Internal;
  internal.platformInvoices = internal.platformInvoices.filter((invoice) => !invoice.cycleKey?.startsWith("subscription:"));
  internal.db.organization.status = "active";
  internal.db.organization.billingInterval = "monthly";
  internal.db.organization.trialEndsAt = undefined;
  internal.db.organization.currentPeriodEndsAt = new Date(BOUNDARY).toISOString();
});

afterEach(() => {
  vi.useRealTimers();
});

function renewal(): PlatformBillingInvoice | undefined {
  return internal.platformInvoices.find((invoice) => invoice.cycleKey === `subscription:${internal.db.organization.id}:monthly:${BOUNDARY}`);
}

describe("manual renewals in the preview", () => {
  it("raises the invoice 24 days ahead, due 10 days early, and only the invoice falls behind before the term ends", async () => {
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS - 1)).toMatchObject({ invoicesCreated: 0 });
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS)).toMatchObject({ invoicesCreated: 1 });
    expect(renewal()).toMatchObject({ status: "open", dueAt: new Date(BOUNDARY - 10 * DAY_MS).toISOString() });

    const checkout = await api.getBillingCheckout();
    expect(checkout.paymentRules).toEqual({ paymentTermDays: 14, manualAdvanceDays: 10, cardGraceDays: 3, payBy: new Date(BOUNDARY - 10 * DAY_MS).toISOString(), renewalDate: new Date(BOUNDARY).toISOString() });
    expect(checkout.accessEndsAt).toBe(new Date(BOUNDARY + 21 * DAY_MS).toISOString());

    expect(await api.reconcilePlatformSubscriptions(BOUNDARY - 10 * DAY_MS)).toMatchObject({ markedPastDue: 1 });
    expect(renewal()?.status).toBe("past_due");
    expect(internal.db.organization.status).toBe("active");
    await api.reconcilePlatformSubscriptions(BOUNDARY);
    expect(internal.db.organization.status).toBe("past_due");
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 21 * DAY_MS - 1)).toMatchObject({ suspended: 0 });
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 21 * DAY_MS)).toMatchObject({ suspended: 1 });
  });
});

describe("the reactivation fee in the preview", () => {
  it("is added once on suspension, then an operator can waive it with a reason", async () => {
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    const plain = renewal()!.amountMinor!;
    await api.reconcilePlatformSubscriptions(BOUNDARY);
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 21 * DAY_MS)).toMatchObject({ suspended: 1 });
    expect(renewal()).toMatchObject({ amountMinor: plain + 50_000, reactivationFeeMinor: 50_000 });
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 22 * DAY_MS)).toMatchObject({ suspended: 0 });
    expect(renewal()!.amountMinor).toBe(plain + 50_000);
    await expect(api.waivePlatformInvoiceReactivationFee(renewal()!.id, " ")).rejects.toBeTruthy();
    const waived = await api.waivePlatformInvoiceReactivationFee(renewal()!.id, "Our bank was late");
    expect(waived.amountMinor).toBe(plain);
    expect(waived.reactivationFeeMinor).toBeUndefined();
    await expect(api.waivePlatformInvoiceReactivationFee(renewal()!.id, "Again")).rejects.toMatchObject({ code: ERR.CONFLICT });
  });
});

describe("card auto-pay in the preview", () => {
  it("is not offered until the preview turns it on", async () => {
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    expect((await api.getBillingCheckout()).card).toMatchObject({ available: false, reason: "not_configured", canManage: false });
    await expect(api.startCardAutoPay({ invoiceId: renewal()!.id })).rejects.toMatchObject({ code: ERR.CONFIGURATION });
  });

  it("offers card for the renewal in US dollars with the fee, saves it for the renewal date, and settles only when the outcome is simulated", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    const invoice = renewal()!;
    const charge = cardChargeFor({ plan: internal.db.organization.subscriptionPlan, interval: "monthly", lines: invoice.lines, amountMinor: invoice.amountMinor ?? 0 })!;
    expect(charge.totalCents).toBe(charge.baseCents + charge.feeCents);
    const before = await api.getBillingCheckout();
    // 24 days ahead: the card is saved now and charged on the renewal date.
    expect(before.card).toMatchObject({ available: true, mode: "scheduled", invoiceId: invoice.id, amountCents: charge.totalCents, baseCents: charge.baseCents, feeCents: charge.feeCents, feeBasisPoints: 200, chargeCurrency: "USD", trialDays: 24, firstChargeAt: new Date(BOUNDARY).toISOString(), lockoutDays: 3 });
    expect(before.card).not.toHaveProperty("jodFilsPerUsd");

    expect(before.card).toMatchObject({ termsRequired: true, termsVersion: CARD_PAYMENT_TERMS_VERSION });
    await expect(api.startCardAutoPay({ invoiceId: invoice.id })).rejects.toMatchObject({ code: ERR.CONFLICT });
    const { checkoutUrl } = await api.startCardAutoPay({ invoiceId: invoice.id, ...ACCEPT });
    expect((await api.getBillingCheckout()).card).toMatchObject({ termsRequired: false });
    expect(checkoutUrl.startsWith("/billing?card=mock-checkout")).toBe(true);
    expect(renewal()).toMatchObject({ status: "open", cardCheckout: { mode: "scheduled", amountMinor: charge.totalCents } });

    await api.simulateCardOutcome({ outcome: "scheduled", invoiceId: invoice.id });
    const scheduled = await api.getBillingCheckout();
    expect(scheduled.card).toMatchObject({ autoPay: "scheduled", scheduledChargeAt: new Date(BOUNDARY).toISOString(), scheduledAmountCents: charge.totalCents, canManage: true });
    // No reminders and nothing past due while the card waits for the renewal date.
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY - 10 * DAY_MS)).toMatchObject({ markedPastDue: 0, suspended: 0 });
    expect(renewal()?.status).toBe("open");

    await api.simulateCardOutcome({ outcome: "paid", invoiceId: invoice.id });
    expect(renewal()).toMatchObject({ status: "paid", paymentMethod: "card", cardPayment: { provider: "polar", currency: "USD", amountMinor: charge.totalCents, baseAmountMinor: charge.baseCents, feeAmountMinor: charge.feeCents } });
    expect(internal.db.organization.currentPeriodEndsAt).toBe(invoice.periodEnd);
    const after = await api.getBillingCheckout();
    expect(after.card).toMatchObject({ autoPay: "active", canManage: true });
    expect(await api.openCardPortal()).toEqual({ portalUrl: "/billing?card=mock-portal" });
  });

  it("holds the next cycle for the card, then stops access 3 days after the renewal date", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    await api.startCardAutoPay({ invoiceId: renewal()!.id, ...ACCEPT });
    await api.simulateCardOutcome({ outcome: "paid", invoiceId: renewal()!.id });
    const next = Date.parse(internal.db.organization.currentPeriodEndsAt!);
    const cycle = () => internal.platformInvoices.find((invoice) => invoice.cycleKey === `subscription:${internal.db.organization.id}:monthly:${next}`);
    expect(await api.reconcilePlatformSubscriptions(next - 24 * DAY_MS)).toMatchObject({ invoicesCreated: 0 });
    expect(await api.reconcilePlatformSubscriptions(next + 3 * DAY_MS - 1)).toMatchObject({ invoicesCreated: 0, suspended: 0 });
    expect(await api.reconcilePlatformSubscriptions(next + 3 * DAY_MS)).toMatchObject({ invoicesCreated: 1, suspended: 1 });
    expect(cycle()).toMatchObject({ status: "past_due", dueAt: new Date(next + 3 * DAY_MS).toISOString() });
    expect(internal.db.organization.status).toBe("suspended");
    const checkout = await api.getBillingCheckout();
    expect(checkout.card).toMatchObject({ autoPay: "ended", endedReason: "payment_failed" });
  });

  it("gives a failed card renewal until the lockout day, with the date on the payment page", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    await api.startCardAutoPay({ invoiceId: renewal()!.id, ...ACCEPT });
    await api.simulateCardOutcome({ outcome: "scheduled", invoiceId: renewal()!.id });
    vi.setSystemTime(BOUNDARY + DAY_MS);
    await api.simulateCardOutcome({ outcome: "failed" });
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 2 * DAY_MS)).toMatchObject({ markedPastDue: 0, suspended: 0 });
    const checkout = await api.getBillingCheckout();
    expect(checkout.card).toMatchObject({ autoPay: "failed", lockoutAt: new Date(BOUNDARY + 3 * DAY_MS).toISOString(), available: true, mode: "one_time" });
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 3 * DAY_MS)).toMatchObject({ suspended: 1 });
  });

  it("never locks out a gym that has not accepted the card terms: a failed card renewal follows the manual rules", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    await api.simulateCardOutcome({ outcome: "scheduled", invoiceId: renewal()!.id });
    vi.setSystemTime(BOUNDARY + DAY_MS);
    await api.simulateCardOutcome({ outcome: "failed" });
    expect((await api.getBillingCheckout()).card).not.toHaveProperty("lockoutAt");
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 3 * DAY_MS)).toMatchObject({ suspended: 0 });
    expect(internal.db.organization.status).not.toBe("suspended");
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY + 21 * DAY_MS)).toMatchObject({ suspended: 1 });
  });

  it("treats a card that was stopped as manual straight away", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.simulateCardOutcome({ outcome: "ended" });
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS)).toMatchObject({ invoicesCreated: 1 });
    expect(renewal()?.dueAt).toBe(new Date(BOUNDARY - 10 * DAY_MS).toISOString());
  });

  it("keeps staff who cannot pay away from card checkout", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    await api.switchDemoRole("receptionist");
    await expect(api.startCardAutoPay({ invoiceId: renewal()!.id })).rejects.toMatchObject({ code: ERR.FORBIDDEN });
  });
});
