"use client";

import { CreditCard } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { BillingCheckout, GymOSApi } from "@/lib/api/GymOSApi";
import { useApiMutation } from "@/lib/hooks/use-api";
import { useFormat } from "@/lib/i18n/format";
import { useLocale } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils/cn";
import { POLAR_TAX_BEHAVIOR } from "../../../convex/polarModel";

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
 * Pay by card: what is charged, in which currency, that tax is added by the
 * provider and that it renews by itself, all before the owner leaves RIVET.
 */
export function CardPayOption({ checkout }: { checkout: BillingCheckout }) {
  const { t, isolateLtr } = useLocale();
  const f = useFormat();
  const card = checkout.card!;
  const invoice = checkout.invoice!;
  const usd = isolateLtr(f.money({ amount: card.amountCents ?? 0, currency: card.chargeCurrency ?? "USD" }));
  const jod = isolateLtr(f.money({ amount: invoice.amountMinor ?? 0, currency: invoice.currency ?? "JOD" }));
  const cadence = t(checkout.gym.billingInterval === "annual" ? "commerce.lines.year" : "commerce.lines.month");
  const redirect = useProviderRedirect(
    (api) => api.startCardAutoPay({ invoiceId: card.invoiceId ?? invoice.id, organizationId: checkout.gym.id }),
    (result) => result.checkoutUrl,
  );
  return (
    <section aria-labelledby="pay-card" className="rounded-lg border border-line bg-surface p-5" data-testid="card-pay-option">
      <h2 id="pay-card" className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
        <CreditCard className="size-4 text-ink-3" aria-hidden />
        {t("commerce.card.title")}
      </h2>
      <ul className="mt-3 grid gap-2 text-[14px] leading-relaxed text-ink-2">
        <li>{t("commerce.card.amount", { usd, jod })}</li>
        {POLAR_TAX_BEHAVIOR === "exclusive" ? <li>{t("commerce.card.tax", { provider: CARD_PROVIDER })}</li> : null}
        <li>{t("commerce.card.renews", { usd, cadence })}</li>
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={redirect.start} loading={redirect.busy} disabled={redirect.busy}>
          {t("commerce.card.pay", { usd })}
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
export function CardAutoPayStatus({ card, organizationId, className }: { card?: BillingCheckout["card"]; organizationId?: string; className?: string }) {
  const { t } = useLocale();
  const f = useFormat();
  const redirect = useProviderRedirect(
    (api) => api.openCardPortal(organizationId ? { organizationId } : {}),
    (result) => result.portalUrl,
  );
  const state = card?.autoPay;
  if (!card || (state !== "active" && state !== "ending" && state !== "failed")) return null;
  const date = card.nextChargeAt ? f.date(card.nextChargeAt) : undefined;
  const body = state === "active"
    ? [t("commerce.card.status.active"), date ? t("commerce.card.status.next", { date }) : undefined].filter(Boolean).join(" ")
    : state === "ending"
      ? date ? t("commerce.card.status.ending", { date }) : t("commerce.card.status.endingNoDate")
      : t("commerce.card.status.failed");
  return (
    <section
      aria-labelledby="card-auto-pay"
      data-testid="card-auto-pay"
      data-state={state}
      className={cn("flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3", state === "failed" ? "border-danger/30 bg-danger-bg" : "border-line bg-surface", className)}
    >
      <div className="min-w-0">
        <h2 id="card-auto-pay" className="flex items-center gap-2 text-[13.5px] font-semibold">
          <CreditCard className="size-4 text-ink-3" aria-hidden />
          {t("commerce.card.status.title")}
        </h2>
        <p className="mt-0.5 text-[13px] text-ink-2" role={state === "failed" ? "alert" : undefined}>{body}</p>
        {redirect.error ? <p role="alert" className="mt-1 text-[13px] text-danger">{redirect.error}</p> : null}
      </div>
      {card.canManage ? (
        <Button size="sm" variant="secondary" onClick={redirect.start} loading={redirect.busy} disabled={redirect.busy}>
          {t("commerce.card.manage")}
        </Button>
      ) : null}
    </section>
  );
}
