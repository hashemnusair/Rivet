"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { getApi } from "@/lib/api/client";
import { ApiError, isApiError } from "@/lib/api/errors";
import type { DeskOutcome, DeskWrite } from "@/lib/api/GymOSApi";
import { useInvalidate } from "@/lib/hooks/use-api";
import { useT } from "@/lib/i18n/provider";
import { useApp } from "@/lib/providers/app-providers";
import { receiptHref } from "@/lib/utils/receipt-links";

// Store only an opaque attempt identifier. Never persist a draft, name, amount
// or payment reference. Storage may be disabled on a managed reception device.
function remember(scope: string, key?: string) {
  try {
    if (key) sessionStorage.setItem(scope, key);
    else sessionStorage.removeItem(scope);
  } catch { /* The open dialog still owns the attempt. */ }
}

function remembered(scope: string) {
  try { return sessionStorage.getItem(scope); } catch { return null; }
}

export function useDeskAttempt(open: boolean, memberId: string, kind: DeskWrite) {
  const { session } = useApp();
  const t = useT();
  const invalidate = useInvalidate();
  const scope = JSON.stringify(["rivet.desk.v1", session?.organization.id, session?.user.id, memberId, kind]);
  const [state, setState] = useState<"ready" | "unknown" | "checking" | "absent" | "saved">("ready");
  const [outcome, setOutcome] = useState<DeskOutcome>();
  const [checkFailed, setCheckFailed] = useState(false);
  const current = useRef<{ scope: string; key: string } | null>(null);
  useEffect(() => {
    if (!open) return;
    const key = remembered(scope) ?? (current.current?.scope === scope ? current.current.key : undefined);
    current.current = key ? { scope, key } : null;
    setState(key ? "unknown" : "ready");
    setCheckFailed(false);
    setOutcome(undefined);
  }, [open, scope]);

  const blocked = state === "unknown" || state === "checking" || state === "saved";
  const warning = kind === "payment" ? "apiErrors.unknownPayment" : "apiErrors.unknownSale";
  const unknown = () => ApiError.of("DESK_OUTCOME_UNKNOWN", t(warning), { message: { key: warning } });

  async function submit<T>(write: (key: string) => Promise<T>, freshKey?: string): Promise<T> {
    if (blocked) throw unknown();
    const existing = current.current?.scope === scope ? current.current.key : remembered(scope);
    if (existing && state !== "absent") {
      current.current = { scope, key: existing };
      setState("unknown");
      throw unknown();
    }
    const key = existing ?? freshKey ?? crypto.randomUUID();
    current.current = { scope, key };
    remember(scope, key);
    try {
      const result = await write(key);
      remember(scope);
      current.current = null;
      setState("ready");
      return result;
    } catch (error) {
      if (!isApiError(error) || ["INTERNAL_ERROR", "NETWORK_ERROR", "TIMEOUT", "PAYMENT_OUTCOME_UNKNOWN", "UNKNOWN_PAYMENT_OUTCOME"].includes(error.code)) {
        setState("unknown");
        throw unknown();
      }
      // A rejected retry tells us nothing about an earlier request still
      // in flight. Keep its key even if a shift or permissions changed.
      if (existing) setState("unknown");
      else {
        remember(scope);
        current.current = null;
        setState("ready");
      }
      throw error;
    }
  }

  async function check() {
    const pending = current.current;
    if (!pending || pending.scope !== scope) return;
    setState("checking");
    setCheckFailed(false);
    try {
      const saved = await getApi().getDeskOutcome({ kind, memberId, idempotencyKey: pending.key });
      if (pending !== current.current) return;
      if (!saved) {
        // The first write may still be in transit. Keep its key for the retry.
        setState("absent");
        return;
      }
      remember(scope);
      current.current = null;
      setOutcome(saved);
      setState("saved");
      void invalidate();
    } catch {
      if (pending !== current.current) return;
      setCheckFailed(true);
      setState("unknown");
    }
  }

  const notice = state === "ready" ? null : (
    <div role={state === "saved" ? "status" : "alert"} className="space-y-2 rounded-md border border-line bg-sunken p-3 text-[13px]">
      <p>{t(state === "saved" ? "apiErrors.checkedSaved" : state === "absent" ? "apiErrors.checkedAbsent" : warning)}</p>
      {checkFailed ? <p>{t("apiErrors.unexpected")}</p> : null}
      {state === "unknown" || state === "checking" ?
        <Button type="button" variant="secondary" loading={state === "checking"} onClick={() => void check()}>{t("apiErrors.checkSaved")}</Button> : null}
      {outcome ? <Link className="underline" href={outcome.receiptId ? receiptHref(outcome.receiptId) : "/members/" + memberId}>
        {t(outcome.receiptId ? "renewFlow.payment.openReceipt" : "apiErrors.checkProfile")}
      </Link> : null}
    </div>
  );
  return { submit, blocked, notice, saved: state === "saved" };
}
