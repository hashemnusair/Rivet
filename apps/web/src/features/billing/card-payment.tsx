"use client";

import { CreditCard } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/switch";
import type { BillingCheckout, GymOSApi } from "@/lib/api/GymOSApi";
import { useApiMutation } from "@/lib/hooks/use-api";
import { useFormat } from "@/lib/i18n/format";
import { useLocale } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils/cn";
import { POLAR_TAX_BEHAVIOR } from "../../../convex/polarModel";
import { useReactivationFeeText } from "./invoice-lines";

/** The card payment provider's name, shown as a brand in both languages. */
export const CARD_PROVIDER = "Polar";

/** Leaves RIVET for the provider's page. A seam so tests can watch it. */
export const cardNavigation = { go: (url: string) => window.location.assign(url) };

/**
 * Calls the provider action, then sends the whole browser to the URL it
 * returns. The button stays busy after success so a second click cannot
 * open a second checkout while the browser is leaving.
 */
function useProviderRedirect<TResult>(fn: (api: GymOSApi) => Promise<TResult>, pick: (result: TResult) => string) {
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string>();
  const mutation = useApiMutation<TResult>((api) => fn(api), {
    onSuccess: (result) => {
      setLeaving(true);
      cardNavigation.go(pick(result));
    },
    onError: (presented) => setError(presented.message),
  });
  const busy = mutation.isPending || leaving;
  const start = () => {
    if (busy) return;
    setError(undefined);
    mutation.mutate();
  };
  return { busy, error, start };
}

/** How a card payment came back from the provider, read once from `?card=`. */
export type CardReturn = "returned" | "cancelled";

export function cardReturnFrom(value: string | null): CardReturn | undefined {
  // The preview's local checkout marker stands in for the provider coming back.
  if (value === "returned" || value === "mock-checkout") return "returned";
  if (value === "cancelled") return "cancelled";
  return undefined;
}

/**
 * The card price as the owner sees it before paying: the dollar price, the
 * foreign currency fee on its own and the total. Card payments are priced in
 * US dollars (polarModel.cardChargeFor); tax is added by the provider.
 */
function useCardPrice(card: NonNullable<BillingCheckout["card"]>) {
  const { t, isolateLtr } = useLocale();
  const f = useFormat();
  const currency = card.chargeCurrency ?? "USD";
  const money = (amount: number) => isolateLtr(f.money({ amount, currency }));
  const total = money(card.amountCents ?? 0);
  const rate = isolateLtr(`${(card.feeBasisPoints ?? 200) / 100}%`);
  const breakdown = card.baseCents !== undefined && card.feeCents !== undefined
    ? t("commerce.card.price", { base: money(card.baseCents), fee: money(card.feeCents), rate, total })
    : undefined;
  const recurring = card.recurringCents !== undefined ? money(card.recurringCents) : total;
  const recurringBreakdown = card.recurringCents !== undefined && card.recurringBaseCents !== undefined && card.recurringFeeCents !== undefined && card.recurringCents !== card.amountCents
    ? t("commerce.card.price", { base: money(card.recurringBaseCents), fee: money(card.recurringFeeCents), rate, total: recurring })
    : undefined;
  return { total, breakdown, recurring, recurringBreakdown };
}

/**
 * Pay by card: what is charged and when, in US dollars with the foreign
 * currency fee on its own line, that tax is added by the provider, whether it
 * renews by itself, and the 3-day rule, all before the owner leaves RIVET.
 *
 * A gym whose signed agreement is older than 1.4 has not agreed to the card
 * payment terms (`card.termsRequired`): the owner ticks a required
 * confirmation that names them and links to them, and the checkout request
 * carries the acceptance, which the server records before it starts the
 * checkout. Older backends never ask for it.
 */
export function CardPayOption({ checkout }: { checkout: BillingCheckout }) {
  const { t } = useLocale();
  const f = useFormat();
  const card = checkout.card!;
  const invoice = checkout.invoice;
  // An older backend sends no mode: it charges now and renews by card.
  const mode = card.mode ?? "now";
  const price = useCardPrice(card);
  const cadence = t(checkout.gym.billingInterval === "annual" ? "commerce.lines.year" : "commerce.lines.month");
  const date = card.firstChargeAt ? f.date(card.firstChargeAt) : undefined;
  const setup = mode === "setup";
  const termsRequired = card.termsRequired === true;
  const [termsAccepted, setTermsAccepted] = useState(false);
  const acceptance = termsRequired ? { acceptCardTerms: true, ...(card.termsVersion ? { cardTermsVersion: card.termsVersion } : {}) } : {};
  const redirect = useProviderRedirect(
    (api) => api.startCardAutoPay(setup ? { setup: true, organizationId: checkout.gym.id, ...acceptance } : { invoiceId: card.invoiceId ?? invoice?.id, organizationId: checkout.gym.id, ...acceptance }),
    (result) => result.checkoutUrl,
  );
  const when = mode === "scheduled" || setup
    ? date ? t(setup ? "commerce.card.setupCharge" : "commerce.card.chargeOn", { usd: price.total, date }) : undefined
    : t("commerce.card.chargeNow", { usd: price.total });
  const later = mode === "one_time"
    ? card.autoPay === "active" || card.autoPay === "scheduled" || card.autoPay === "ending"
      ? t("commerce.card.oneTimeAutoPay", { usd: price.recurring })
      : t("commerce.card.oneTime")
    : t("commerce.card.renews", { usd: price.recurring, cadence });
  const button = setup
    ? t("commerce.card.setupButton")
    : mode === "scheduled" && date ? t("commerce.card.payScheduled", { date }) : t("commerce.card.pay", { usd: price.total });
  return (
    <section aria-labelledby="pay-card" className="rounded-lg border border-line bg-surface p-5" data-testid="card-pay-option" data-mode={mode}>
      <h2 id="pay-card" className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
        <CreditCard className="size-4 text-ink-3" aria-hidden />
        {t(setup ? "commerce.card.setupTitle" : "commerce.card.title")}
      </h2>
      <ul className="mt-3 grid gap-2 text-[14px] leading-relaxed text-ink-2">
        <li>{t("commerce.card.priced")}</li>
        {price.breakdown ? <li data-testid="card-price">{price.breakdown}</li> : null}
        {when ? <li>{when}</li> : null}
        {POLAR_TAX_BEHAVIOR === "exclusive" ? <li>{t("commerce.card.tax", { provider: CARD_PROVIDER })}</li> : null}
        <li>{later}</li>
        {price.recurringBreakdown && mode !== "one_time" ? <li>{t("commerce.card.renewsPrice", { price: price.recurringBreakdown })}</li> : null}
        <li data-testid="card-lockout-rule">{t("commerce.card.lockoutRule")}</li>
      </ul>
      {termsRequired ? (
        <div className="mt-4 space-y-2" data-testid="card-terms">
          <label className="flex cursor-pointer items-start gap-3 rounded-md border border-line px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
            <Checkbox checked={termsAccepted} onCheckedChange={(checked) => setTermsAccepted(checked === true)} aria-label={t("commerce.card.terms.label")} className="mt-0.5" />
            <span>{t("commerce.card.terms.accept")}</span>
          </label>
          <p className="text-[12.5px] text-ink-3">
            <Link href="/terms#fees" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-ink">{t("commerce.card.terms.read")}</Link>
          </p>
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={redirect.start} loading={redirect.busy} disabled={redirect.busy || (termsRequired && !termsAccepted)}>
          {button}
        </Button>
        <p className="text-[12.5px] text-ink-3">{t("commerce.card.leave", { provider: CARD_PROVIDER })}</p>
      </div>
      {redirect.error ? <p role="alert" className="mt-3 text-[13px] text-danger">{redirect.error}</p> : null}
    </section>
  );
}

/** A quiet line after the owner comes back from the provider. Coming back proves nothing, so it never says "paid". */
export function CardReturnNote({ state }: { state: CardReturn }) {
  const { t } = useLocale();
  return (
    <p role="status" data-testid="card-return" className="rounded-md border border-line bg-sunken px-4 py-3 text-[13.5px] leading-relaxed text-ink-2">
      {t(state === "returned" ? "commerce.card.returned" : "commerce.card.cancelled")}
    </p>
  );
}

/**
 * The gym's card auto-pay as RIVET last heard it from the provider, with the
 * way to change the card or stop it. Shows nothing when the gym does not pay
 * by card (or card payments are off).
 */
export function CardAutoPayStatus({ card, organizationId, className, payHref }: { card?: BillingCheckout["card"]; organizationId?: string; className?: string; /** Where to pay a failed card renewal, on screens other than the payment page. */ payHref?: string }) {
  const { t, isolateLtr } = useLocale();
  const f = useFormat();
  const reactivationFee = useReactivationFeeText();
  const redirect = useProviderRedirect(
    (api) => api.openCardPortal(organizationId ? { organizationId } : {}),
    (result) => result.portalUrl,
  );
  const state = card?.autoPay;
  const endedForFailure = card?.endedReason === "payment_failed";
  if (!card || (state !== "active" && state !== "ending" && state !== "failed" && state !== "scheduled" && !endedForFailure)) return null;
  const money = (amount: number) => isolateLtr(f.money({ amount, currency: card.chargeCurrency ?? "USD" }));
  const date = card.nextChargeAt ? f.date(card.nextChargeAt) : undefined;
  const scheduledDate = card.scheduledChargeAt ? f.date(card.scheduledChargeAt) : date;
  const scheduledAmount = card.scheduledAmountCents ?? card.nextChargeCents;
  const nextAmount = card.nextChargeCents;
  // A failed renewal names the day access stops; once card auto-pay has ended for it, the gym pays the invoice another way or by card.
  // The provider may retry the card once more, and charges an open renewal as soon as the card is updated, so the
  // "update your card" hint shows only where the Manage card button does.
  const failed = endedForFailure || state === "failed" || card.lockoutAt !== undefined;
  const body = endedForFailure
    ? t("commerce.card.status.endedFailed")
    : card.lockoutAt
      ? t(card.canManage ? "commerce.card.status.failedUntil" : "commerce.card.status.failedUntilPay", { date: f.date(card.lockoutAt), fee: reactivationFee })
      : state === "scheduled"
        ? scheduledDate
          ? scheduledAmount !== undefined ? t("commerce.card.status.scheduled", { usd: money(scheduledAmount), date: scheduledDate }) : t("commerce.card.status.scheduledNoAmount", { date: scheduledDate })
          : t("commerce.card.status.active")
        : state === "active"
          ? [t("commerce.card.status.active"), date ? nextAmount !== undefined ? t("commerce.card.status.nextAmount", { usd: money(nextAmount), date }) : t("commerce.card.status.next", { date }) : undefined].filter(Boolean).join(" ")
          : state === "ending"
            ? date ? t("commerce.card.status.ending", { date }) : t("commerce.card.status.endingNoDate")
            : t(card.canManage ? "commerce.card.status.failed" : "commerce.card.status.failedPay");
  const shownState = endedForFailure ? "ended" : state;
  return (
    <section
      aria-labelledby="card-auto-pay"
      data-testid="card-auto-pay"
      data-state={shownState}
      className={cn("flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3", failed ? "border-danger/30 bg-danger-bg" : "border-line bg-surface", className)}
    >
      <div className="min-w-0">
        <h2 id="card-auto-pay" className="flex items-center gap-2 text-[13.5px] font-semibold">
          <CreditCard className="size-4 text-ink-3" aria-hidden />
          {t("commerce.card.status.title")}
        </h2>
        <p className="mt-0.5 text-[13px] text-ink-2" role={failed ? "alert" : undefined}>{body}</p>
        {redirect.error ? <p role="alert" className="mt-1 text-[13px] text-danger">{redirect.error}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {failed && payHref ? (
          <Button asChild size="sm" variant="danger">
            <Link href={payHref}>{t("commerce.notice.pay")}</Link>
          </Button>
        ) : null}
        {card.canManage ? (
          <Button size="sm" variant="secondary" onClick={redirect.start} loading={redirect.busy} disabled={redirect.busy}>
            {t("commerce.card.manage")}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
