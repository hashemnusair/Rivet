import type { CashShift, ShiftTotals } from "@/lib/domain/types";

/**
 * The one rule for the cash a drawer should hold: starting cash, plus cash
 * taken, minus cash refunds, minus cash paid to suppliers, plus supplier cash
 * returned. The server uses the same sum when a shift is closed. It can be
 * below zero when refunds paid out today belong to money taken on an earlier
 * shift.
 */
export function expectedCashMinor(shift: Pick<CashShift, "openingFloat">, totals: ShiftTotals): number {
  return shift.openingFloat.amount + totals.cashPayments.amount - totals.cashRefunds.amount - totals.supplierCashPayments.amount + totals.supplierCashReversals.amount;
}

/** Expected cash for `shift`, or undefined when the totals are for another or an already closed shift. */
export function authoritativeExpectedCash(
  shift: CashShift,
  current: { shift: CashShift; totals: ShiftTotals } | null | undefined,
): number | undefined {
  if (!current || current.shift.id !== shift.id || current.shift.status !== "open") return undefined;
  return expectedCashMinor(shift, current.totals);
}
