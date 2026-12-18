import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERR } from "@/lib/api/errors";
import type { PlatformBillingInvoice } from "@/lib/api/GymOSApi";
import { MockGymOSApi } from "./MockGymOSApi";
import type { MockDb } from "./store";
import { DAY_MS } from "../../../convex/subscriptionTerm";
import { filsToUsdCents } from "../../../convex/polarModel";

/**
 * The preview mirrors the Convex renewal rules (convex/subscriptionReconciliation.ts)
 * and card auto-pay (convex/polar.ts) through the same pure helpers.
 */

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const BOUNDARY = NOW + 24 * DAY_MS;

type Internal = { db: MockDb; platformInvoices: PlatformBillingInvoice[] };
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

describe("card auto-pay in the preview", () => {
  it("is not offered until the preview turns it on", async () => {
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    expect((await api.getBillingCheckout()).card).toMatchObject({ available: false, reason: "not_configured", canManage: false });
    await expect(api.startCardAutoPay({ invoiceId: renewal()!.id })).rejects.toMatchObject({ code: ERR.CONFIGURATION });
  });

  it("offers card for the renewal, returns a local marker and settles only when the outcome is simulated", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    const invoice = renewal()!;
    const before = await api.getBillingCheckout();
    expect(before.card).toMatchObject({ available: true, invoiceId: invoice.id, amountCents: filsToUsdCents(invoice.amountMinor ?? 0), chargeCurrency: "USD", jodFilsPerUsd: 709 });

    const { checkoutUrl } = await api.startCardAutoPay({ invoiceId: invoice.id });
    expect(checkoutUrl.startsWith("/billing?card=mock-checkout")).toBe(true);
    // Coming back is not paying.
    expect(renewal()?.status).toBe("open");

    await api.simulateCardOutcome({ outcome: "paid", invoiceId: invoice.id });
    expect(renewal()).toMatchObject({ status: "paid", paymentMethod: "card", cardPayment: { provider: "polar", currency: "USD" } });
    expect(internal.db.organization.currentPeriodEndsAt).toBe(invoice.periodEnd);
    const after = await api.getBillingCheckout();
    expect(after.card).toMatchObject({ autoPay: "active", canManage: true });
    expect(await api.openCardPortal()).toEqual({ portalUrl: "/billing?card=mock-portal" });
  });

  it("holds the next cycle for the card, then falls back to a normal invoice with 14 days", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    await api.simulateCardOutcome({ outcome: "paid", invoiceId: renewal()!.id });
    const next = Date.parse(internal.db.organization.currentPeriodEndsAt!);
    await api.simulateCardOutcome({ outcome: "active", periodEndsAt: new Date(next - 20 * DAY_MS).toISOString() });
    const cycle = () => internal.platformInvoices.find((invoice) => invoice.cycleKey === `subscription:${internal.db.organization.id}:monthly:${next}`);
    expect(await api.reconcilePlatformSubscriptions(next - 24 * DAY_MS)).toMatchObject({ invoicesCreated: 0 });
    expect(await api.reconcilePlatformSubscriptions(next + 3 * DAY_MS - 1)).toMatchObject({ invoicesCreated: 0 });
    expect(await api.reconcilePlatformSubscriptions(next + 3 * DAY_MS)).toMatchObject({ invoicesCreated: 1 });
    expect(cycle()?.dueAt).toBe(new Date(next + 17 * DAY_MS).toISOString());
  });

  it("falls back to the manual rules at once when the card fails", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.simulateCardOutcome({ outcome: "failed" });
    expect(await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS)).toMatchObject({ invoicesCreated: 1 });
    expect((await api.getBillingCheckout()).card).toMatchObject({ available: false, reason: "already_on_card", autoPay: "failed" });
  });

  it("keeps staff who cannot pay away from card checkout", async () => {
    api.setMockCardPaymentsEnabled(true);
    await api.reconcilePlatformSubscriptions(BOUNDARY - 24 * DAY_MS);
    await api.switchDemoRole("receptionist");
    await expect(api.startCardAutoPay({ invoiceId: renewal()!.id })).rejects.toMatchObject({ code: ERR.FORBIDDEN });
  });
});
