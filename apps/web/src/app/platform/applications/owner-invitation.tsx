"use client";
import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { getApi } from "@/lib/api/client";
import { localizeApiError } from "@/lib/api/errors";
import type { PlatformGymApplication } from "@/lib/api/GymOSApi";
import { useFormat } from "@/lib/i18n/format";
import { useLocale, useT } from "@/lib/i18n/provider";

/**
 * Where a provisioned gym's owner invitation stands, with the one thing an
 * operator can do about it: send a new invitation, to a corrected address if
 * the first one was mistyped. Hidden once the owner has signed in, because a
 * signed-in owner has nothing left to resend.
 */
export function OwnerInvitation({ application, onFeedback, onError, onRefresh }: {
  application: PlatformGymApplication;
  onFeedback: (message: string) => void;
  onError: (message: string) => void;
  onRefresh: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { locale, isolate } = useLocale();
  const invitation = application.ownerInvitation;
  const [email, setEmail] = useState(application.email);
  const [busy, setBusy] = useState(false);
  // A fresh application row (after a send, or from another tab) resets the field to what is on file.
  useEffect(() => { setEmail(application.email); }, [application.email]);
  if (!invitation) return null;
  const signedIn = invitation.status === "accepted";
  const unpaidDays = invitation.awaitingFirstPaymentSince ? Math.max(0, Math.floor((Date.now() - Date.parse(invitation.awaitingFirstPaymentSince)) / 86_400_000)) : undefined;
  const changed = email.trim().toLowerCase() !== application.email.trim().toLowerCase();

  const send = async () => {
    setBusy(true);
    try {
      const result = await getApi().resendOwnerInvitation({ applicationId: application.id, ...(changed ? { email: email.trim() } : {}) });
      if (result.status === "accepted") onFeedback(t("platformConsole.applications.ownerInviteAlreadyIn"));
      else onFeedback(t(result.emailCorrected ? "platformConsole.applications.ownerInviteSentCorrected" : "platformConsole.applications.ownerInviteSentTo", { email: isolate(result.ownerEmail) }));
    } catch (cause) {
      onError(localizeApiError(cause, locale).message || t("platformConsole.applications.ownerInviteFailed"));
    } finally {
      setBusy(false);
      onRefresh();
    }
  };

  return (
    <section className="rounded-md border border-line p-4 text-[12.5px]" aria-labelledby={`owner-invite-${application.id}`}>
      <div className="flex items-start gap-3">
        <Mail className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 id={`owner-invite-${application.id}`} className="text-[13px] font-semibold text-ink">{t("platformConsole.applications.ownerInviteHeading")}</h3>
          <p className="mt-1 text-ink-2" role="status">
            {t(`platformConsole.applications.ownerInviteStatus.${invitation.status}`)}
            {invitation.sentAt ? ` · ${t("platformConsole.applications.ownerInviteSent", { date: f.dateTime(invitation.sentAt) })}` : ""}
          </p>
          {unpaidDays !== undefined ? <p className="mt-1 text-ink-2">{t("platformConsole.applications.ownerInviteUnpaidDays", { days: unpaidDays })}</p> : null}
          {invitation.error ? <p className="mt-1 text-danger" dir="auto">{t("platformConsole.applications.ownerInviteLastError", { error: invitation.error })}</p> : null}
          {signedIn ? null : (
            <div className="mt-3 max-w-md space-y-3">
              <Field label={t("platformConsole.applications.ownerInviteEmail")} hint={t("platformConsole.applications.ownerInviteEmailHint")}>
                <Input type="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} autoComplete="off" />
              </Field>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" size="sm" variant="secondary" onClick={() => void send()} loading={busy} disabled={!email.trim()}>
                  {t(changed ? "platformConsole.applications.ownerInviteFixAndSend" : "platformConsole.applications.ownerInviteSend")}
                </Button>
                <span className="text-ink-3">{t("platformConsole.applications.ownerInviteExplain")}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
