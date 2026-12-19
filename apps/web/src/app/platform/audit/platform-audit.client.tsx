"use client";

import { useEffect, useMemo, useState } from "react";
import { History, Search } from "lucide-react";
import { qk } from "@/lib/api/keys";
import { getApi } from "@/lib/api/client";
import type { PlatformAuditEntry } from "@/lib/api/GymOSApi";
import { useApiQuery } from "@/lib/hooks/use-api";
import { useFormat } from "@/lib/i18n/format";
import { activityActionLabel } from "@/lib/i18n/activity-log";
import { useLocale, useT } from "@/lib/i18n/provider";
import { PageHeader } from "@/components/shared/chrome";
import { PlatformPage, PlatformPanel } from "@/components/platform/platform-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { EmptyState, QueryErrorState } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/**
 * Platform console: the operator activity log. Reads page by page, newest
 * first. Rows that share a millisecond can repeat across a page boundary, so
 * rows are de-duplicated by id before they are shown.
 */
export function PlatformAudit() {
  const t = useT();
  const f = useFormat();
  const { locale } = useLocale();
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [older, setOlder] = useState<PlatformAuditEntry[]>([]);
  const [nextBefore, setNextBefore] = useState<number | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);

  // Wait for a short pause in typing so each keystroke is not a server read.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const query = useApiQuery(qk.platformAudit(search), (api) => api.listPlatformAudit(search ? { search } : {}));
  const firstPage = query.data;

  // A new search or a refreshed first page starts the list again.
  useEffect(() => {
    setOlder([]);
    setNextBefore(firstPage?.nextBefore);
    setOlderFailed(false);
  }, [firstPage]);

  const rows = useMemo(() => {
    const seen = new Set<string>();
    return [...(firstPage?.events ?? []), ...older].filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
  }, [firstPage, older]);

  async function loadOlder() {
    if (nextBefore === undefined) return;
    setLoadingOlder(true);
    setOlderFailed(false);
    try {
      const page = await getApi().listPlatformAudit({ ...(search ? { search } : {}), before: nextBefore });
      setOlder((current) => [...current, ...page.events]);
      setNextBefore(page.nextBefore);
    } catch {
      setOlderFailed(true);
    } finally {
      setLoadingOlder(false);
    }
  }

  if (query.isLoading) return <PlatformPage><div className="space-y-3" role="status" aria-label={t("platformConsole.audit.loading")}><Skeleton className="h-8 w-56" /><Skeleton className="h-64 w-full" /></div></PlatformPage>;
  if (query.isError || !firstPage) return <PlatformPage><QueryErrorState error={query.error} onRetry={() => void query.refetch()} /></PlatformPage>;

  return (
    <PlatformPage className="space-y-5" data-testid="platform-audit">
      <PageHeader title={t("platformConsole.audit.title")} description={t("platformConsole.audit.description")} />
      <label className="relative block max-w-md">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <Input className="ps-9" placeholder={t("platformConsole.audit.search")} value={typed} onChange={(event) => setTyped(event.target.value)} aria-label={t("platformConsole.audit.searchLabel")} />
      </label>
      {rows.length === 0 ? <EmptyState layout="page" icon={History} title={t("platformConsole.audit.empty")} description={t("platformConsole.audit.emptyDescription")} /> : (
        <PlatformPanel className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("platformConsole.audit.date")}</TableHead>
                <TableHead>{t("platformConsole.audit.action")}</TableHead>
                <TableHead>{t("platformConsole.audit.person")}</TableHead>
                <TableHead>{t("platformConsole.audit.gym")}</TableHead>
                <TableHead>{t("platformConsole.audit.reason")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} data-testid="platform-audit-row">
                  <TableCell className="whitespace-nowrap text-[12px] text-ink-3">{f.dateTime(row.occurredAt)}</TableCell>
                  <TableCell><span className="block text-[13px]">{activityActionLabel(t, row.action, locale)}</span><span className="block max-w-[360px] text-[11.5px] text-ink-3" dir="auto">{row.summary}</span></TableCell>
                  <TableCell className="text-[12.5px]" dir="auto">{row.actorName}</TableCell>
                  <TableCell className="text-[12.5px]" dir="auto">{row.entityLabel || "—"}</TableCell>
                  <TableCell className="max-w-[320px] text-[12px] text-ink-2" dir="auto">{row.reason ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </PlatformPanel>
      )}
      {nextBefore !== undefined ? (
        <div className="flex flex-col items-start gap-2">
          {rows.length === 0 ? <p className="text-[12px] text-ink-3">{t("platformConsole.audit.searchedLimit")}</p> : null}
          <Button type="button" variant="secondary" loading={loadingOlder} onClick={() => void loadOlder()} data-testid="platform-audit-older">{t("platformConsole.audit.loadOlder")}</Button>
          {olderFailed ? <p role="alert" className="text-[12px] text-danger">{t("platformConsole.audit.loadOlderFailed")}</p> : null}
        </div>
      ) : null}
    </PlatformPage>
  );
}
