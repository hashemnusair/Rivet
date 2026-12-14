"use client";

import { useEffect, useState } from "react";
import { getApi } from "@/lib/api/client";
import type { DemoEnquiry } from "@/lib/api/GymOSApi";
import { useT } from "@/lib/i18n/provider";
import { useFormat } from "@/lib/i18n/format";

export function DemoRequests({ expanded }: { expanded: boolean }) {
  const t = useT();
  const f = useFormat();
  const [open, setOpen] = useState(expanded);
  const [rows, setRows] = useState<DemoEnquiry[] | null>();
  useEffect(() => {
    if (!open) return;
    let active = true;
    void getApi()
      .listDemoRequests()
      .then(
        (value) => {
          if (active) setRows(value);
        },
        () => {
          if (active) setRows(null);
        },
      );
    return () => {
      active = false;
    };
  }, [open]);
  return (
    <details
      open={open}
      className="shrink-0 border-b border-line pb-3 text-sm"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) setRows(undefined);
      }}
    >
      <summary className="cursor-pointer font-medium">{t("landing.demoQueue")}</summary>
      <div className="mt-3 max-h-48 overflow-auto" role="status">
        {rows === undefined ? (
          t("landing.loading")
        ) : rows === null ? (
          t("landing.loadError")
        ) : !rows.length ? (
          t("landing.empty")
        ) : (
          <>
            <p className="text-xs text-ink-3">{t("landing.latest")}</p>
            {rows.map((row) => (
              <div
                key={row.submittedAt + row.email + row.interest}
                className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line py-3"
              >
                <bdi>{row.gym}</bdi>
                <bdi>{row.name}</bdi>
                <a dir="ltr" className="underline" href={"mailto:" + encodeURIComponent(row.email).replace("%40", "@")}>
                  {row.email}
                </a>
                <span>
                  {t(`landing.form.options.${row.interest}`)} ·{" "}
                  <bdi>{row.language === "ar" ? "العربية" : "English"}</bdi>
                </span>
                <time className="ms-auto" dateTime={row.submittedAt}>
                  {f.dateTime(row.submittedAt)}
                </time>
              </div>
            ))}
          </>
        )}
      </div>
    </details>
  );
}
