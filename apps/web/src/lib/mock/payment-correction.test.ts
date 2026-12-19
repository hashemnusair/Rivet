import { afterEach, expect, it, vi } from "vitest";
import { MockGymOSApi } from "./MockGymOSApi";
import type { MockDb } from "./store";
import type { PlatformBillingInvoice } from "@/lib/api/GymOSApi";
afterEach(() => vi.useRealTimers());
it.each(["initial", "renewal", "suspended", "upgrade"])("mock %s correction follows the operator return and confirmation contract", async kind => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
  const api = new MockGymOSApi(); api.setBehavior({ latencyMs: 0 }); await api.switchDemoRole("owner");
  const internal = api as unknown as { db: MockDb; platformInvoices: PlatformBillingInvoice[] };
  internal.db.organization.status = kind === "initial" ? "pending_payment" : kind === "suspended" ? "suspended" : "active";
  internal.db.organization.subscriptionPlan = "Basic";
  internal.platformInvoices = [];
  let invoiceId = "correction";
  if (kind === "upgrade") invoiceId = (await api.requestPlanChange({ plan: "Pro" })).invoice!.id;
  else internal.platformInvoices.push({ id: invoiceId, gymId: "forge-fitness", gym: "Forge", status: "open", firstPayment: kind === "initial", amount: "JOD 49.000", amountMinor: 49000, date: "2026-10-10", dueAt: "2026-10-01T00:00:00Z" });
  const payment = { invoiceId, method: "cliq" as const, reference: "WRONG-1", payerName: "Owner", paidOn: "2026-10-10" };
  const sent = await api.submitPlatformPayment(payment);
  const original = structuredClone(sent.invoice!);
  const requested = await api.requestPaymentCorrection({ invoiceId, reason: "Please return this reference" });
  expect(requested.invoice!.paymentClaim).toEqual(original.paymentClaim);
  expect(requested.invoice!.dueAt).toBe(original.dueAt);
  expect(await api.requestPaymentCorrection({ invoiceId, reason: "Retry" })).toEqual(requested);
  expect((await api.submitPlatformPayment(payment)).invoice).toEqual(requested.invoice);
  await expect(api.submitPlatformPayment({ ...payment, reference: "CORRECT-2" })).rejects.toMatchObject({ code: "CONFLICT" });
  expect((await api.getBillingCheckout()).invoice).toEqual(requested.invoice);
  await api.rejectPlatformInvoicePayment({ invoiceId, reason: "Returned for correction" });
  const corrected = await api.submitPlatformPayment({ ...payment, reference: "CORRECT-2" });
  expect(corrected.invoice!.paymentClaim!.submissionId).not.toBe(original.paymentClaim!.submissionId);
  expect(corrected.invoice!.paymentClaim).toMatchObject({ reference: "CORRECT-2", amountMinor: original.amountMinor });
  expect(corrected.invoice!.dueAt).toBe(original.dueAt);
  await api.requestPaymentCorrection({ invoiceId, reason: "Another correction on the new submission" });
  expect((await api.getPlatformSnapshot()).auditEvents.filter(event => event.action === "invoice.payment_correction_requested")).toHaveLength(2);
  await api.recordPlatformInvoicePayment({ invoiceId, reference: "CORRECT-2", reason: "Matched transfer" });
  expect((await api.getPlatformSnapshot()).invoices.find(row => row.id === invoiceId)).toMatchObject({ status: "paid", paymentClaim: { status: "confirmed", reference: "CORRECT-2" } });
});

it("mock refuses to confirm submitted details whose amount no longer matches an invoice that gained a reactivation fee", async () => {
  const api = new MockGymOSApi(); api.setBehavior({ latencyMs: 0 }); await api.switchDemoRole("owner");
  const internal = api as unknown as { db: MockDb; platformInvoices: PlatformBillingInvoice[] };
  internal.db.organization.status = "active";
  internal.platformInvoices = [{ id: "fee-1", gymId: "forge-fitness", gym: "Forge", status: "past_due", amount: "JOD 49.000", amountMinor: 49000, date: "2026-10-10", dueAt: "2026-10-01T00:00:00Z" }];
  await api.submitPlatformPayment({ invoiceId: "fee-1", method: "cliq", reference: "OLD-1", payerName: "Owner", paidOn: "2026-10-10" });
  const invoice = internal.platformInvoices[0]!;
  invoice.reactivationFeeMinor = 50000; invoice.amountMinor = 99000; invoice.amount = "JOD 99.000";
  await expect(api.recordPlatformInvoicePayment({ invoiceId: "fee-1", reference: "OLD-1", reason: "Matched transfer" })).rejects.toMatchObject({
    code: "CONFLICT", message: "These payment details were sent before the reactivation fee was added. Send them back so the gym can pay the new total.",
  });
  expect(internal.platformInvoices[0]!.status).toBe("past_due");
});

it("mock restarts a suspended gym's term on the payment day even when the invoiced term has not ended, and voids older unpaid renewals", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-20T12:00:00Z"));
  const api = new MockGymOSApi(); api.setBehavior({ latencyMs: 0 }); await api.switchDemoRole("owner");
  const internal = api as unknown as { db: MockDb; platformInvoices: PlatformBillingInvoice[] };
  internal.db.organization.status = "suspended";
  internal.db.organization.subscriptionPlan = "Basic";
  const base = { gymId: "forge-fitness", gym: "Forge", amount: "JOD 49.000", amountMinor: 49000, date: "2026-10-10", billingInterval: "monthly" as const };
  internal.platformInvoices = [
    { ...base, id: "older", status: "past_due", cycleKey: "subscription:org:monthly:older", periodStart: "2026-09-10T00:00:00.000Z", periodEnd: "2026-10-10T00:00:00.000Z", dueAt: "2026-09-01T00:00:00Z" },
    { ...base, id: "current", status: "past_due", cycleKey: "subscription:org:monthly:current", periodStart: "2026-10-10T00:00:00.000Z", periodEnd: "2026-11-10T00:00:00.000Z", dueAt: "2026-10-01T00:00:00Z" },
  ];
  await api.recordPlatformInvoicePayment({ invoiceId: "current", reference: "BANK-9", reason: "Matched transfer" });
  const invoices = (await api.getPlatformSnapshot()).invoices;
  expect(invoices.find((row) => row.id === "older")).toMatchObject({ status: "void" });
  const paid = invoices.find((row) => row.id === "current")!;
  expect(paid).toMatchObject({ status: "paid", periodStart: "2026-10-20T12:00:00.000Z" });
  expect(paid.periodEnd).toBe(internal.db.organization.currentPeriodEndsAt);
  expect(Date.parse(paid.periodEnd!)).toBeGreaterThan(Date.parse("2026-11-10T00:00:00.000Z"));
  expect(internal.db.organization.status).toBe("active");
});
