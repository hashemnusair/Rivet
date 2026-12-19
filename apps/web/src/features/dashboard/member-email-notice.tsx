"use client";

import { MailWarning } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { useApiQuery } from "@/lib/hooks/use-api";
import { useT } from "@/lib/i18n/provider";

/**
 * Member email is held until the owner has looked at the choices and saved
 * them: nothing is switched on for them. This tells the owner so, once, where
 * they will see it, and goes away the moment they save. It stays out of the way
 * when mail cannot go out anyway (no provider, or delivery off), and for anyone
 * who may not change email settings.
 */
export function MemberEmailSetupNotice() {
  const t = useT();
  const settings = useApiQuery(["settings", "operational-email"], (api) => api.getOperationalEmailSettings(), { retry: false });
  const data = settings.data;
  if (!data || data.ownerConfirmed || !data.providerConfigured || data.deliveryMode === "off") return null;
  return (
    <section role="status" data-testid="member-email-setup-notice" className="panel flex flex-wrap items-center gap-x-4 gap-y-2 bg-warning-bg px-4 py-3">
      <MailWarning className="size-4 shrink-0 text-warning-deep" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-warning-deep">{t("setup.memberEmailNotice.title")}</p>
        <p className="mt-0.5 text-[12.5px] leading-5 text-ink-2">{t("setup.memberEmailNotice.body")}</p>
      </div>
      <Button asChild size="sm" variant="secondary"><Link href="/settings?section=email">{t("setup.memberEmailNotice.action")}</Link></Button>
    </section>
  );
}
