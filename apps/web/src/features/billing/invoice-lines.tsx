"use client";

import { invoiceLineItems, type InvoiceLineItem } from "../../../convex/subscriptionAddOns";
import { REACTIVATION_FEE_MINOR } from "../../../convex/subscriptionTerm";
import type { PlatformBillingInvoice } from "@/lib/api/GymOSApi";
import { useFormat } from "@/lib/i18n/format";
import { useLocale } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils/cn";

export type InvoiceLine = InvoiceLineItem;

/** The reactivation fee as it reads in a warning, in the current language (JOD 50). */
export function useReactivationFeeText(): string {
  const { isolateLtr } = useLocale();
  const f = useFormat();
  return isolateLtr(f.money({ amount: REACTIVATION_FEE_MINOR, currency: "JOD" }));
}

/** The lines a RIVET invoice is made of: one rule for the screen, the PDF and the emails (`invoiceLineItems`). */
export function invoiceLines(invoice: PlatformBillingInvoice): InvoiceLine[] {
  return invoiceLineItems(invoice);
}

export function InvoiceLines({ invoice, plan, className }: { invoice: PlatformBillingInvoice; plan?: string; className?: string }) {
  const { t, isolateLtr } = useLocale();
  const f = useFormat();
  const currency = invoice.currency ?? "JOD";
  const money = (minor: number) => isolateLtr(f.money({ amount: minor, currency }));
  const cadence = t(invoice.billingInterval === "annual" ? "commerce.lines.annual" : "commerce.lines.monthly");
  const label = (line: InvoiceLine) => {
    if (line.key === "subscription") return plan ? t("commerce.lines.subscription", { plan, cadence }) : t("commerce.lines.subscription", { plan: "RIVET", cadence });
    if (line.key === "onboarding") return t("commerce.lines.onboarding");
    if (line.key === "website") return t("commerce.lines.website");
    if (line.key === "reactivation") return t("commerce.lines.reactivation");
    if (line.key === "promo") return t("commerce.lines.promo", { code: invoice.promoCode ?? "" });
    if (line.key === "credit") return t("commerce.lines.credit");
    return t("platformFinance.addOns.line", { name: t(`platformFinance.addOns.${line.key}`), quantity: line.quantity ?? 1 });
  };
  return (
    <div className={className}><dl className={cn("divide-y divide-line text-[13.5px]")}>
      {invoiceLines(invoice).map((line) => (
        <div key={line.key} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-ink-2">{label(line)}</dt>
          <dd className="tabular shrink-0 text-end">
            {line.key === "website" && line.free ? (
              <span className="flex items-baseline gap-2">
                {line.listMinor ? <s className="text-ink-3">{money(line.listMinor)}</s> : null}
                <span className="font-medium text-success">{t("commerce.lines.websiteFree")}</span>
              </span>
            ) : line.amountMinor < 0 ? (
              <span className="text-success">{isolateLtr(`−${f.money({ amount: -line.amountMinor, currency })}`)}</span>
            ) : (
              money(line.amountMinor)
            )}
          </dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-4 pt-3">
        <dt className="font-semibold">{t("commerce.lines.total")}</dt>
        <dd className="tabular text-[17px] font-semibold">{money(invoice.amountMinor ?? 0)}</dd>
      </div>
    </dl>
    {invoice.status === "paid" && invoice.upgradeActivation ? <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">{t("commerce.checkout.activationSummary", { funded: money(invoice.upgradeActivation.fundedSubscriptionMinor), credit: money(invoice.upgradeActivation.appliedCreditMinor), used: money(invoice.upgradeActivation.consumedCreditMinor) })}</p> : null}
    </div>
  );
}
