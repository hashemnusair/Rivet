"use client";
// Rendered on any page, the home included, so it uses the home's small stylesheet.
import "@/components/marketing/home.css";
import { useT } from "@/lib/i18n/provider";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { RIVET_CONTACT } from "@/lib/rivet-contact";

export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  useEffect(() => {
    console.error("[rivet.client.error]", {
      digest: error.digest ?? "unassigned",
      errorName: error.name || "Error",
    });
  }, [error.digest, error.name]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center" role="alert">
      <p className="text-[12px] font-medium text-ink-3">{t("common.states.errorTitle")}</p>
      <h1 className="mt-2 font-display text-[26px] font-semibold leading-tight tracking-tight">{t("common.states.pageErrorHeading")}</h1>
      <p className="mt-2 max-w-sm text-[13.5px] leading-relaxed text-ink-2">
        {t("common.states.pageErrorBody")}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Button onClick={() => window.location.reload()}>{t("common.states.pageErrorReload")}</Button>
        <Button variant="secondary" onClick={() => window.history.back()}>{t("common.action.goBack")}</Button>
      </div>
      <p className="mt-5 text-[12px] text-ink-3">
        <a href={RIVET_CONTACT.whatsappHref} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-ink">{t("common.beta.reportProblem")}</a>
      </p>
    </div>
  );
}
