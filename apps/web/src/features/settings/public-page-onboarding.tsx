"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/chrome";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/states";
import { qk } from "@/lib/api/keys";
import { useApiQuery } from "@/lib/hooks/use-api";
import { useT } from "@/lib/i18n/provider";
import { useApp } from "@/lib/providers/app-providers";
import { GymPublicProfileSection } from "@/features/settings/gym-public-profile-section";

/**
 * First-login onboarding step. A new gym is hidden from the public until its
 * owner publishes the public page, so this step walks the owner through it.
 * It reuses the Settings editor (drafts, uploads, preview and the publish
 * rules the server enforces); it is not a second editor. Skipping is fine:
 * the gym stays hidden and the setup list keeps the step open.
 */
export function PublicPageOnboarding() {
  const t = useT();
  const { session } = useApp();
  const profile = useApiQuery(qk.gymProfile, (api) => api.getGymPublicProfile());
  const canManage = Boolean(session?.permissions.includes("profiles.manage"));
  const published = profile.data?.status === "published";

  return (
    <div className="space-y-5">
      <PageHeader title={t("setup.publicPage.title")} description={t("setup.publicPage.intro")} />
      {!canManage ? (
        <Button asChild variant="secondary"><Link href="/getting-started">{t("setup.publicPage.continue")}</Link></Button>
      ) : profile.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : profile.isError ? (
        <ErrorState layout="section" onRetry={() => profile.refetch()} />
      ) : published ? (
        <section className="panel flex flex-wrap items-center gap-3 p-4" aria-live="polite">
          <CheckCircle2 className="size-5 text-signal" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-[13.5px] font-semibold">{t("setup.publicPage.publishedTitle")}</h2>
            <p className="mt-1 text-[12px] text-ink-2">{t("setup.publicPage.publishedBody")}</p>
          </div>
          <Button asChild><Link href="/getting-started">{t("setup.publicPage.continue")}</Link></Button>
        </section>
      ) : (
        <>
          <GymPublicProfileSection />
          <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="min-w-0 flex-1 text-[12.5px] text-ink-2">{t("setup.publicPage.laterNote")}</p>
            <Button asChild variant="secondary"><Link href="/getting-started">{t("setup.publicPage.later")}</Link></Button>
          </div>
        </>
      )}
    </div>
  );
}
