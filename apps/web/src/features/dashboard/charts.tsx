"use client";

import type { DashboardData } from "@/lib/domain/types";
import { useLocale } from "@/lib/i18n/provider";
import { MoneyText } from "@/components/shared/data-display";

/**
 * Branch comparison. Answers: "which branch carries the business this month?"
 */
export function BranchRevenueBars({ data }: { data: DashboardData["branchRevenue"] }) {
  const { t } = useLocale();
  const max = Math.max(...data.map((b) => b.collected.amount), 1);
  return (
    <div className="space-y-4">
      {data.map((b) => (
        <div key={b.branchId}>
          <div className="flex items-baseline justify-between gap-2">
            <p className="min-w-0 text-[13px] font-medium [overflow-wrap:anywhere]"><bdi>{b.branchName}</bdi></p>
            <MoneyText money={b.collected} className="text-[13.5px]" />
          </div>
          <div className="mt-1.5 h-2 w-full rounded-full bg-sunken">
            <div
              className="h-full rounded-full bg-ink"
              style={{ width: `${Math.max(2, (b.collected.amount / max) * 100)}%` }}
            />
          </div>
          <p className="mt-1 text-[12px] text-ink-3 tabular">
            {t("dashboard.chart.activeMembers", { count: b.activeMembers })} · {t("dashboard.chart.checkInsToday", { count: b.checkInsToday })}
          </p>
        </div>
      ))}
    </div>
  );
}
