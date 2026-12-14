"use client";

import { useEffect, useState } from "react";
import { getApi } from "@/lib/api/client";
import type { WebsiteOffer } from "@/lib/api/GymOSApi";
import { useFormat } from "@/lib/i18n/format";
import { useLocale } from "@/lib/i18n/provider";
import { formatPublicJod } from "@/components/public/public-plan-copy";
import { DEFAULT_WEBSITE_PLACES, DEFAULT_WEBSITE_PRICE_MINOR } from "../../../convex/firstPayment";

/**
 * A null snapshot means the public page cannot yet advertise the offer.
 * Signup can still use the configured defaults while its invoice is pending.
 */
export function useWebsiteOffer(): WebsiteOffer | null {
  const [offer, setOffer] = useState<WebsiteOffer | null>(null);
  useEffect(() => {
    let cancelled = false;
    let stop: (() => void) | undefined;
    void getApi()
      .subscribeWebsiteOffer(
        (value) => { if (!cancelled) setOffer(value); },
        () => { if (!cancelled) setOffer(null); },
      )
      .then((dispose) => {
        if (cancelled) dispose();
        else stop = dispose;
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);
  return offer;
}

export function useOfferCopy() {
  const { t, locale, isolateLtr } = useLocale();
  const f = useFormat();
  const offer = useWebsiteOffer();
  const places = offer?.places ?? DEFAULT_WEBSITE_PLACES;
  const price = isolateLtr(formatPublicJod(offer?.priceMinor ?? DEFAULT_WEBSITE_PRICE_MINOR, f, locale));
  const claimed = Math.min(Math.max(0, offer?.claimed ?? 0), places);
  const left = places - claimed;
  return {
    offer,
    places,
    claimed,
    title: t("publicCompletion.landing.pricing.websiteOffer.title", { formatted: f.number(places) }),
    body: t("publicCompletion.landing.pricing.websiteOffer.body", { formatted: f.number(places), price }),
    status: left > 0
      ? t("publicCompletion.landing.pricing.websiteOffer.placesLeft", { count: left, formatted: f.number(left), total: f.number(places) })
      : t("publicCompletion.landing.pricing.websiteOffer.allTaken", { formatted: f.number(places) }),
  };
}
