import { describe, expect, it } from "vitest";
import type { CashShift, ShiftTotals } from "@/lib/domain/types";
import { authoritativeExpectedCash, expectedCashMinor } from "./expected-cash";

const JOD = (amount: number) => ({ amount, currency: "JOD" });
const shift = { id: "s1", status: "open", openingFloat: JOD(10_000) } as unknown as CashShift;
const totals = { cashPayments: JOD(30_000), cashRefunds: JOD(5_000), supplierCashPayments: JOD(8_000), supplierCashReversals: JOD(1_000) } as unknown as ShiftTotals;

describe("expected drawer cash", () => {
  it("takes cash paid to suppliers out and cash returned by a reversal back in", () => {
    expect(expectedCashMinor(shift, totals)).toBe(28_000);
  });

  it("gives the dashboard and the close dialog the same number", () => {
    expect(authoritativeExpectedCash(shift, { shift, totals })).toBe(expectedCashMinor(shift, totals));
  });

  it("can be below zero when refunds are paid out from an earlier shift's cash", () => {
    const refundOnly = { ...totals, cashPayments: JOD(0), cashRefunds: JOD(30_000), supplierCashPayments: JOD(0), supplierCashReversals: JOD(0) } as unknown as ShiftTotals;
    expect(expectedCashMinor(shift, refundOnly)).toBe(-20_000);
  });

  it("is unknown for another shift or a closed one", () => {
    expect(authoritativeExpectedCash(shift, { shift: { ...shift, id: "other" } as CashShift, totals })).toBeUndefined();
    expect(authoritativeExpectedCash(shift, { shift: { ...shift, status: "closed" } as CashShift, totals })).toBeUndefined();
    expect(authoritativeExpectedCash(shift, null)).toBeUndefined();
  });
});
