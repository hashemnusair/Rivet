"use client";
import { canAddFamilyMember, directSaleAllowed } from "@/lib/domain/gym-rules";
import { useLocale, useT, type TKey } from "@/lib/i18n/provider";


import { Banknote, CalendarClock, Check, CheckCircle2, CreditCard, Phone, UserCheck, UserX } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ERR, isApiError, localizeApiError } from "@/lib/api/errors";
import { qk } from "@/lib/api/keys";
import { deriveLeadProgressFacts } from "@/lib/crm/lead-progression";
import { contactOutcomeLabel, leadSourceLabel } from "@/features/crm/crm-labels";
import { leadStageProgress } from "@/lib/crm/lead-stage-progress";
import { LEAD_STATUS_LABEL_KEYS, leadStatusKey } from "@/lib/crm/lead-status";
import type { MembershipPlan, TrialBookingStatus, WeekdayKey } from "@/lib/domain/types";
import { useApiMutation, useApiQuery, useInvalidate } from "@/lib/hooks/use-api";
import { useRealtimeApiQuery } from "@/lib/hooks/use-realtime-api";
import { useApp, usePermissions } from "@/lib/providers/app-providers";
import { addDays, todayISODate } from "@/lib/utils/dates";
import { exponentFor, money, readMoneyInput, toMajorString } from "@/lib/utils/money";
import { latinDigits } from "@/lib/utils/text";
import { Breadcrumbs } from "@/components/shared/chrome";
import { DateTimeText, MoneyText, RelativeText } from "@/components/shared/data-display";
import { StatusChip } from "@/components/shared/status-chip";
import { TimelineFeed } from "@/components/shared/timeline-feed";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ErrorState, NotFoundState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { LogContactDialog } from "@/features/crm/contact-work-panel";
import { EditLeadContactDialog } from "@/features/crm/edit-lead-contact-dialog";
import { LeadContactConsent } from "@/features/crm/lead-contact-consent";
import { OfferWorkPanel } from "@/features/crm/offer-work-panel";
import { WhatsAppHandoff } from "@/features/crm/whatsapp-handoff";
import { DayPassFacts, RecordDayPassPaymentDialog } from "@/features/crm/day-pass-payment";
import { dayPassAwaitsPayment, isDayPassBooking } from "@/lib/domain/day-pass";
import { useFormat } from "@/lib/i18n/format";
import { replaceQueryInPlace } from "@/lib/routing/replace-query";
import { useLeadScreen } from "@/features/ask-rivet/screens";

type TrialOutcome = Extract<TrialBookingStatus, "completed" | "no_show" | "cancelled">;

const TRIAL_STATUS_KEYS = {
  requested: "crmCompletion.lead.trialStatus.requested",
  confirmed: "crmCompletion.lead.trialStatus.confirmed",
  completed: "crmCompletion.lead.trialStatus.completed",
  no_show: "crmCompletion.lead.trialStatus.noShow",
  cancelled: "crmCompletion.lead.trialStatus.cancelled",
  converted: "crmCompletion.lead.trialStatus.converted",
} satisfies Record<TrialBookingStatus, TKey>;

function trialStatusLabel(status: TrialBookingStatus, t: ReturnType<typeof useT>): string {
  return Object.hasOwn(TRIAL_STATUS_KEYS, status) ? t(TRIAL_STATUS_KEYS[status]) : status;
}

export default function LeadDetailPageClient() {
  const { t, locale } = useLocale();
  const { leadId } = useParams<{ leadId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useInvalidate();
  // Today and the queues link here with ?action=contact so the outcome can be
  // recorded without hunting for the button; closing the dialog drops the flag.
  const [contactOpen, setContactOpen] = useState(searchParams.get("action") === "contact");
  const closeContact = () => {
    setContactOpen(false);
    if (searchParams.get("action") === "contact") replaceQueryInPlace(router, `/crm/leads/${leadId}`);
  };
  const [saleOpen, setSaleOpen] = useState(false);
  const [notSuccessfulOpen, setNotSuccessfulOpen] = useState(false);
  const [notSuccessfulReason, setNotSuccessfulReason] = useState("");
  const [trialOutcome, setTrialOutcome] = useState<TrialOutcome>();
  const [trialNote, setTrialNote] = useState("");
  const [trialDate, setTrialDate] = useState(() => addDays(todayISODate(), 1));
  const [trialTime, setTrialTime] = useState("18:00");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [contactEditOpen, setContactEditOpen] = useState(false);
  const [dayPassOpen, setDayPassOpen] = useState(false);
  const { can } = usePermissions();
  const { session } = useApp();
  const format = useFormat(session?.organization.timezone);

  const leadQuery = useRealtimeApiQuery({
    queryKey: qk.lead(leadId),
    query: (api) => api.getLead(leadId),
    subscribe: (api, onValue, onError) => api.subscribeLead(leadId, onValue, onError),
  });
  const settingsQuery = useApiQuery(qk.settings, (api) => api.getOrganizationSettings());
  const plansQuery = useApiQuery(qk.plans({ status: "active", pageSize: 100 }), (api) => api.listPlans({ status: "active", pageSize: 100 }));
  useLeadScreen(leadQuery.data ? { id: leadQuery.data.id, fullName: leadQuery.data.fullName } : undefined);

  const trialWindow = useMemo(() => {
    const weekday = weekdayForDate(trialDate);
    const schedule = settingsQuery.data?.operationalPolicies.trialSchedules.find((item) => item.branchId === leadQuery.data?.branchId);
    return weekday ? schedule?.days[weekday] : undefined;
  }, [leadQuery.data?.branchId, settingsQuery.data?.operationalPolicies.trialSchedules, trialDate]);

  useEffect(() => {
    if (!trialWindow?.enabled) return;
    if (trialTime < trialWindow.opensAt || trialTime > trialWindow.closesAt) setTrialTime(trialWindow.opensAt);
  }, [trialTime, trialWindow]);

  const markNotSuccessful = useApiMutation(
    (api, reason: string) => api.updateLead(leadId, { stage: "lost", lostReason: reason }),
    {
      onSuccess: async () => {
        toast.success(t("crmCompletion.lead.markedNotSold"));
        setNotSuccessfulOpen(false);
        setNotSuccessfulReason("");
        await invalidate();
      },
    },
  );

  const updateTrial = useApiMutation(
    (api, input: { bookingId: string; status: Extract<TrialBookingStatus, "confirmed" | "completed" | "no_show" | "cancelled">; note?: string }) =>
      api.updateTrialBooking(input.bookingId, { status: input.status, note: input.note }),
    {
      onSuccess: async (updated) => {
        toast.success(updated.trialBooking?.status === "completed" ? t("crmCompletion.lead.trialToast.completed") : updated.trialBooking?.status === "no_show" ? t("crmCompletion.lead.trialToast.noShow") : updated.trialBooking?.status === "cancelled" ? t("crmCompletion.lead.trialToast.cancelled") : t("crmCompletion.lead.trialToast.confirmed"));
        setTrialOutcome(undefined);
        setTrialNote("");
        await invalidate();
      },
    },
  );

  const scheduleTrial = useApiMutation(
    (api) => api.scheduleLeadTrial(leadId, { preferredDate: trialDate, preferredTime: trialTime }),
    {
      onSuccess: async () => {
        toast.success(t("crm.lead.trialScheduled"));
        setScheduleOpen(false);
        await invalidate();
      },
      onError: (error) => toast.error(isApiError(error) ? localizeApiError(error, locale).message : t("crmCompletion.lead.scheduleFailed")),
    },
  );

  if (leadQuery.isLoading) {
    return <div className="space-y-4"><Skeleton className="h-6 w-56" /><Skeleton className="h-28 w-full" /><Skeleton className="h-80 w-full" /></div>;
  }
  if (leadQuery.isError && !leadQuery.data) {
    return isApiError(leadQuery.error) && leadQuery.error.code === "NOT_FOUND"
      ? <NotFoundState title={t("crm.lead.notFound")} />
      : <ErrorState onRetry={() => leadQuery.refetch()} />;
  }
  if (!leadQuery.data) {
    return <div className="space-y-4"><Skeleton className="h-6 w-56" /><Skeleton className="h-28 w-full" /><Skeleton className="h-80 w-full" /></div>;
  }

  const lead = leadQuery.data;
  const trialStatus = lead.trialBooking?.status;
  const progressFacts = lead.progressFacts ?? deriveLeadProgressFacts(lead);
  const progression = leadStageProgress(lead);
  const trialMilestone = progression.find((item) => item.stage === "trial_completed");
  const saleMilestone = progression.find((item) => item.stage === "won");
  const trialDone = progressFacts.hasTrialCompletion && Boolean(trialMilestone);
  const saleDone = progressFacts.hasConversion && Boolean(saleMilestone);
  const saleFailed = progressFacts.hasLoss;
  const direct = directSaleAllowed(settingsQuery.data?.operationalPolicies.membership.allowDirectLeadSale, lead.stage, trialStatus);
  const readyForSale = trialDone || direct;
  const canSell = can("crm.write") && can("members.write") && can("memberships.sell");
  const trialStopped = progressFacts.hasTrialNoShow || progressFacts.hasTrialCancellation;
  const dayPass = Boolean(lead.trialBooking && isDayPassBooking(lead.trialBooking));
  const dayPassUnpaid = Boolean(lead.trialBooking && dayPassAwaitsPayment(lead.trialBooking));
  const canRecordDayPass = (["payments.collect", "memberships.sell", "members.write"] as const).every((permission) => session?.permissions.includes(permission));
  // The chip, the steps and the trial panel read the same facts, so they never
  // disagree (a stage saved by an old call outcome used to say "Trial done"
  // beside "Schedule the trial first").
  const statusKey = leadStatusKey(progressFacts, lead.lastContactOutcome);
  const status: { label: string; tone: "green" | "red" | "amber" | "neutral" } = saleDone
    ? { label: t("crm.lead.membershipSold"), tone: "green" }
    : saleFailed
      ? { label: t("crm.lead.notSold"), tone: "red" }
      : trialStopped && trialStatus && !trialDone
        ? { label: trialStatusLabel(trialStatus, t), tone: "red" }
        : dayPass && statusKey === "trial_booked"
          ? { label: t("crmCompletion.dayPass.label"), tone: "amber" }
          : { label: t(LEAD_STATUS_LABEL_KEYS[statusKey]), tone: statusKey === "trial_booked" || statusKey === "trial_done" || statusKey === "offer_sent" ? "amber" : "neutral" };
  const trialAgreedOnCall = progressFacts.hasTrialBooking && !lead.trialBooking;

  return (
    <div className="animate-settle space-y-4">
      {leadQuery.isBackgroundError ? <ErrorState layout="inline" title={t("crmCompletion.lead.leadRefreshFailed")} onRetry={() => leadQuery.refetch()} /> : null}
      <Breadcrumbs items={[{ label: t("crm.pipeline.title"), href: "/crm/pipeline" }, { label: lead.fullName }]} />

      <header className="panel px-5 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="min-w-0 font-display text-[26px] font-semibold leading-tight tracking-tight [overflow-wrap:anywhere]" dir="auto">{lead.fullName}</h1>
              <StatusChip tone={status.tone} dot>{status.label}</StatusChip>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-2">
              <a href={`tel:${lead.phone.replace(/\s/g, "")}`} className="inline-flex items-center gap-1.5 text-[13px] hover:text-ink" dir="ltr"><Phone className="size-3.5 text-ink-3" /> {lead.phone}</a>
              <span className="min-w-0 [overflow-wrap:anywhere]" dir="auto">{lead.branchName}</span>
              <span>{leadSourceLabel(t, lead.source)}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!saleDone ? <LogContactDialog subject="lead" leadId={lead.id} currentStage={lead.stage} open={contactOpen} onOpenChange={(next) => { if (next) setContactOpen(true); else closeContact(); }} /> : null}
            <WhatsAppHandoff
              subject="lead"
              subjectId={lead.id}
              recipientName={lead.fullName}
              phone={lead.phone}
              organizationName={settingsQuery.data?.organization.name}
              defaultCountryCallingCode={settingsQuery.data?.organization.phoneCountryCallingCode}
            />
            {saleDone && lead.convertedMemberId ? (
              <Button onClick={() => router.push(`/members/${lead.convertedMemberId}`)}>{t("crm.lead.openMember")}{" "}<UserCheck /></Button>
            ) : null}
          </div>
        </div>

        <ol className="mt-5 grid grid-cols-3 gap-2" aria-label={t("crmCompletion.lead.salesSteps")} data-testid="lead-stage-progress">
          <SimpleStep number={1} title={dayPass ? t("crmCompletion.dayPass.label") : t("crm.lead.trial")} state={trialDone ? "done" : trialStopped ? "stopped" : direct || saleDone ? "waiting" : "current"} detail={trialDone ? t("crm.lead.completed") : trialStatus ? trialStatusLabel(trialStatus, t) : progressFacts.hasTrialBooking ? t("memberProfile.pt.bookingStatus.reserved") : saleDone ? t("settingsDetails.noTrial") : direct ? t("settingsDetails.trialOptional") : t("crmCompletion.lead.notBooked")} />
          <SimpleStep number={2} title={t("crm.lead.membershipSale")} state={saleDone ? "done" : saleFailed ? "stopped" : readyForSale ? "current" : "waiting"} detail={saleDone ? t("crm.lead.membershipSold") : saleFailed ? t("crm.lead.notSold") : readyForSale ? t("crm.lead.ready") : t("crm.lead.afterTrial")} />
          <SimpleStep number={3} title={t("crm.lead.member")} state={saleDone ? "done" : saleFailed ? "stopped" : "waiting"} detail={saleDone ? t("crmCompletion.lead.memberAdded") : t("crmCompletion.lead.addedAfterSale")} />
        </ol>
      </header>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
        <div className="space-y-4 self-start">
          {plansQuery.isError || plansQuery.isBackgroundError ? <ErrorState layout="inline" title={t("crmCompletion.lead.plansLoadFailed")} onRetry={() => plansQuery.refetch()} /> : null}
          <section className="panel p-4" data-testid="trial-workflow">
            <div className="flex items-start justify-between gap-3">
              <div>

                <h2 className="mt-1 font-display text-[16px] font-semibold">{dayPass ? t("crmCompletion.dayPass.label") : t("crm.lead.trial")}</h2>
              </div>
              {trialStatus ? <Badge variant={trialDone ? "success" : trialStatus === "no_show" || trialStatus === "cancelled" ? "signal" : "warning"}>{trialStatusLabel(trialStatus, t)}</Badge> : null}
            </div>

            {lead.trialBooking ? (
              <>
                <p className="mt-3 text-[13px] font-medium"><bdi>{format.date(lead.trialBooking.preferredDate)}</bdi>{dayPass ? null : <> · <bdi>{format.clock(lead.trialBooking.preferredTime)}</bdi></>}</p>
                {lead.trialBooking.goal && !dayPass ? <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{lead.trialBooking.goal}</p> : null}
                {dayPass ? <DayPassFacts booking={lead.trialBooking} /> : null}
                {dayPassUnpaid && canRecordDayPass ? (
                  <Button className="mt-4 w-full" data-testid="record-day-pass-payment" onClick={() => setDayPassOpen(true)}><Banknote />{" "}{t("crmCompletion.dayPass.record")}</Button>
                ) : null}
                {trialStatus === "requested" ? (
                  <Button className={dayPassUnpaid && canRecordDayPass ? "mt-2 w-full" : "mt-4 w-full"} variant={dayPassUnpaid && canRecordDayPass ? "secondary" : undefined} loading={updateTrial.isPending} onClick={() => updateTrial.mutate({ bookingId: lead.trialBooking!.id, status: "confirmed" })}><CalendarClock />{" "}{dayPass ? t("crmCompletion.dayPass.confirm") : t("crm.lead.confirmTrial")}</Button>
                ) : trialStatus === "confirmed" ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {dayPassUnpaid ? null : <Button onClick={() => setTrialOutcome("completed")}><CheckCircle2 />{" "}{t("crm.lead.completed")}</Button>}
                    <Button variant="secondary" onClick={() => setTrialOutcome("no_show")}><UserX />{" "}{t("crm.lead.noShow")}</Button>
                    <Button variant="ghost" onClick={() => setTrialOutcome("cancelled")}>{t("crm.lead.cancelled")}</Button>
                  </div>
                ) : trialDone ? (
                  <div className="mt-4 rounded-md border border-success/30 bg-success-bg/50 p-3 text-[13px] text-success-deep">{t("crmCompletion.lead.trialComplete")}</div>
                ) : (
                  <p className="mt-4 rounded-md border border-line bg-sunken p-3 text-[12.5px] text-ink-2">{t("crmCompletion.lead.trialDidNotHappen")}</p>
                )}
              </>
            ) : saleDone ? <p>{t("settingsDetails.noTrial")}</p> : (
              <div className="mt-3">
                <p className="text-[12.5px] text-ink-2">{trialAgreedOnCall ? t("crmCompletion.lead.agreedOnCallHint") : t("crmCompletion.lead.scheduleHint")}</p>
                <Button className="mt-4 w-full" onClick={() => setScheduleOpen(true)}><CalendarClock />{" "}{t("crm.lead.scheduleTrial")}</Button>
                <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>{t("crm.lead.scheduleTrial")}</DialogTitle>
                      <DialogDescription>{t("crmCompletion.lead.scheduleDescription")}</DialogDescription>
                    </DialogHeader>
                    <DialogBody className="space-y-4">
                      <div className="grid grid-cols-2 gap-2">
                        <Field label={t("crm.lead.date")} required><Input type="date" dir="ltr" min={todayISODate(session?.organization.timezone)} value={trialDate} onChange={(event) => setTrialDate(event.target.value)} /></Field>
                        <Field label={t("crm.lead.time")} required><Input type="time" dir="ltr" min={trialWindow?.enabled ? trialWindow.opensAt : undefined} max={trialWindow?.enabled ? trialWindow.closesAt : undefined} disabled={!trialWindow?.enabled} value={trialTime} onChange={(event) => setTrialTime(event.target.value)} /></Field>
                      </div>
                      {(settingsQuery.isError || settingsQuery.isBackgroundError) ? <ErrorState layout="section" title={t("crmCompletion.lead.trialHoursLoadFailed")} onRetry={() => settingsQuery.refetch()} /> : settingsQuery.isLoading ? <p className="text-[12px] text-ink-3">{t("crmCompletion.lead.loadingTrialHours")}</p> : trialWindow?.enabled ? <p className="text-[12px] text-ink-3">{t("crmCompletion.lead.availableFrom", { start: format.clock(trialWindow.opensAt), end: format.clock(trialWindow.closesAt) })}</p> : <p role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-[12px] text-ink-2">{t("crmCompletion.lead.noTrialsThisDay")}</p>}
                    </DialogBody>
                    <DialogFooter><Button variant="secondary" onClick={() => setScheduleOpen(false)}>{t("common.action.cancel")}</Button><Button disabled={!trialDate || !trialTime || !trialWindow?.enabled || trialTime < trialWindow.opensAt || trialTime > trialWindow.closesAt} loading={scheduleTrial.isPending} onClick={() => scheduleTrial.mutate()}><CalendarClock />{" "}{t("crm.lead.scheduleTrial")}</Button></DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
            )}
          </section>

          {readyForSale && canSell && !saleDone && !saleFailed ? (
            <section className="panel p-4" data-testid="membership-sale-step">

              <h2 className="mt-1 font-display text-[16px] font-semibold">{t(direct ? "settingsDetails.sellNow" : "crm.lead.wasSold")}</h2>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">{t("crmCompletion.lead.saleAddsMember")}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button data-testid="sell-membership" onClick={() => setSaleOpen(true)}><CreditCard />{" "}{t(direct ? "settingsDetails.sellNow" : "crm.lead.membershipSold")}</Button>
                {trialDone ? <Button variant="secondary" onClick={() => setNotSuccessfulOpen(true)}>{t("crm.lead.notSold")}</Button> : null}
              </div>
            </section>
          ) : null}

          {saleFailed ? (
            <section className="panel border-signal/25 p-4">
              <h2 className="font-display text-[15px] font-semibold">{t("crm.lead.notSold")}</h2>
              <p className="mt-2 text-[12.5px] text-ink-2" dir="auto">{lead.lostReason ?? t("crmCompletion.lead.noReasonGiven")}</p>
            </section>
          ) : null}

          {!saleDone && !saleFailed ? <OfferWorkPanel leadId={lead.id} leadName={lead.fullName} phone={lead.phone} organizationName={settingsQuery.data?.organization.name ?? session?.organization.name ?? "RIVET"} currency={settingsQuery.data?.organization.currency ?? session?.organization.currency ?? "JOD"} defaultCountryCallingCode={settingsQuery.data?.organization.phoneCountryCallingCode} offers={lead.offers} plans={plansQuery.data?.items ?? []} /> : null}


          <section className="panel p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="font-display text-[14px] font-semibold">{t("crm.lead.contact")}</h2>
              {session?.permissions.includes("crm.write") ? <Button variant="secondary" size="sm" onClick={() => setContactEditOpen(true)}>{t("crmCompletion.lead.editContact")}</Button> : null}
            </div>
            <dl className="space-y-2 text-[12.5px]">
              <ContextRow label={t("crm.newLead.email")}><span dir={lead.email ? "ltr" : undefined}>{lead.email ?? "—"}</span></ContextRow>
              <ContextRow label={t("crm.lead.ownerLabel")}><span dir="auto">{lead.ownerName ?? t("crmCompletion.pipeline.card.unassigned")}</span></ContextRow>
              <LeadContactConsent lead={lead} canEdit={Boolean(session?.permissions.includes("crm.write"))} />
              <ContextRow label={t("crm.queues.lastContact")}>{lead.lastContactAt ? <>{contactOutcomeLabel(t, lead.lastContactOutcome) ?? t("crmCompletion.queues.contacted")} · <RelativeText iso={lead.lastContactAt} /></> : t("crmCompletion.lead.notContacted")}</ContextRow>
              <ContextRow label={t("crm.lead.nextFollowUp")}>{lead.nextFollowUpAt ? <RelativeText iso={lead.nextFollowUpAt} className={lead.overdue ? "font-medium text-danger" : undefined} /> : "—"}</ContextRow>
              <ContextRow label={t("crmCompletion.lead.added")}><DateTimeText iso={lead.createdAt} /></ContextRow>
            </dl>
          </section>
        </div>

        <section className="panel self-start px-5 py-4">
          <h2 className="mb-3 font-display text-[14px] font-semibold">{t("crm.lead.history")}</h2>
          <TimelineFeed events={lead.activities} empty={t("crmCompletion.lead.noActivity")} />
        </section>
      </div>

      <CompleteSaleDialog email={lead.email} leadId={lead.id} fullName={lead.fullName} phone={lead.phone} branchId={lead.branchId} open={saleOpen} onOpenChange={setSaleOpen} />
      {lead.trialBooking && dayPass ? <RecordDayPassPaymentDialog booking={lead.trialBooking} open={dayPassOpen} onOpenChange={setDayPassOpen} /> : null}
      <EditLeadContactDialog leadId={lead.id} fullName={lead.fullName} phone={lead.phone} email={lead.email} open={contactEditOpen} onOpenChange={setContactEditOpen} />

      <Dialog open={Boolean(trialOutcome)} onOpenChange={(next) => { if (!next) { setTrialOutcome(undefined); setTrialNote(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{trialOutcome === "completed" ? t("memberProfile.contact.stage.trial_completed") : trialOutcome === "no_show" ? t("crmCompletion.lead.trialNoShowHeading") : t("crmCompletion.lead.trialCancelledHeading")}</DialogTitle>
            <DialogDescription>{trialOutcome === "completed" ? t("crmCompletion.lead.nextRecordSale") : t("crmCompletion.lead.writeShortReason")}</DialogDescription>
          </DialogHeader>
          <DialogBody><Field label={trialOutcome === "completed" ? t("crmCompletion.lead.noteOptional") : t("common.label.reason")} required={trialOutcome !== "completed"}><Input value={trialNote} dir="auto" onChange={(event) => setTrialNote(event.target.value)} placeholder={trialOutcome === "completed" ? t("crmCompletion.lead.optionalNote") : trialOutcome === "no_show" ? t("crmCompletion.lead.noShowReasonPlaceholder") : t("crmCompletion.lead.cancelReasonPlaceholder")} /></Field></DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setTrialOutcome(undefined)}>{t("common.action.back")}</Button>
            <Button disabled={!lead.trialBooking || !trialOutcome || (trialOutcome !== "completed" && trialNote.trim().length < 3)} loading={updateTrial.isPending} onClick={() => lead.trialBooking && trialOutcome && updateTrial.mutate({ bookingId: lead.trialBooking.id, status: trialOutcome, note: trialNote.trim() || undefined })}>{t("common.action.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={notSuccessfulOpen} onOpenChange={setNotSuccessfulOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("crm.lead.notSoldHeading")}</DialogTitle><DialogDescription>{t("crmCompletion.lead.lossReasonPrompt")}</DialogDescription></DialogHeader>
          <DialogBody>
            <Field label={t("common.label.reason")} required>
              <Select value={notSuccessfulReason} onValueChange={setNotSuccessfulReason}>
                <SelectTrigger aria-label={t("crmCompletion.lead.lossReasonLabel")}><SelectValue placeholder={t("crm.lead.chooseReason")} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Not interested after trial">{t("crmCompletion.lead.lossReason.notInterested")}</SelectItem>
                  <SelectItem value="Price did not work">{t("crmCompletion.lead.lossReason.price")}</SelectItem>
                  <SelectItem value="Timing did not work">{t("crmCompletion.lead.lossReason.timing")}</SelectItem>
                  <SelectItem value="Could not reach after trial">{t("crmCompletion.lead.lossReason.couldNotReach")}</SelectItem>
                  <SelectItem value="Chose another gym">{t("crmCompletion.lead.lossReason.anotherGym")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </DialogBody>
          <DialogFooter><Button variant="secondary" onClick={() => setNotSuccessfulOpen(false)}>{t("common.action.back")}</Button><Button variant="signal" disabled={!notSuccessfulReason} loading={markNotSuccessful.isPending} onClick={() => markNotSuccessful.mutate(notSuccessfulReason)}>{t("common.action.save")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SimpleStep({ number, title, detail, state }: { number: number; title: string; detail: string; state: "done" | "current" | "waiting" | "stopped" }) {
  return (
    <li className={`min-w-0 border-t px-2 py-2.5 sm:px-3 ${state === "current" ? "border-ink bg-sunken" : state === "done" ? "border-success/35 bg-success-bg/40" : state === "stopped" ? "border-signal/25 bg-signal-bg/30" : "border-line"}`} aria-current={state === "current" ? "step" : undefined}>
      <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2">
        <span className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-[10.5px] font-mono ${state === "done" ? "border-success bg-success text-white" : state === "current" ? "border-ink bg-ink text-paper" : "border-line-3 text-ink-3"}`}>{state === "done" ? <Check className="size-3" /> : number}</span>
        <span className="min-w-0 text-[12.5px] font-medium leading-tight">{title}</span>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-ink-3 sm:ps-7">{detail}</p>
    </li>
  );
}

function CompleteSaleDialog({ leadId, fullName, phone, email, branchId, open, onOpenChange }: { email?: string; leadId: string; fullName: string; phone: string; branchId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, locale, isolate } = useLocale();
  const { session } = useApp();
  const router = useRouter();
  const queryClient = useQueryClient();
  const plansQuery = useApiQuery(qk.plans({ status: "active" }), (api) => api.listPlans({ status: "active", pageSize: 100 }));
  const [homeBranchId, setHomeBranchId] = useState(branchId);
  const [preferredLanguage, setPreferredLanguage] = useState<"en" | "ar">("en");
  const [gender, setGender] = useState<"male" | "female" | "">("");
  const [marketingOptIn, setMarketingOptIn] = useState(true);
  const [marketingPreferenceSource, setMarketingPreferenceSource] = useState<"system_default" | "staff_selected">("system_default");
  const [mode, setMode] = useState<"existing" | "custom">("existing");
  const [planId, setPlanId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const currency = session?.organization.currency ?? "JOD";
  const customPriceRead = readMoneyInput(customPrice, currency);
  // A malformed price is named beside the field while the draft stays as typed.
  const customPriceProblem = !customPriceRead.ok && customPriceRead.problem !== "empty" ? customPriceRead.message : undefined;
  const [customDurationDays, setCustomDurationDays] = useState("30");
  const [customPtSessions, setCustomPtSessions] = useState("0");
  const customDurationValue = parseCount(customDurationDays, 1, 730);
  const customPtSessionsValue = parseCount(customPtSessions, 0, 100);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [recipient, setRecipient] = useState("");
  const contacts = useApiQuery(["lead-sale-contacts", leadId], (api) => api.checkMemberDuplicates({ phone, email }),
    { enabled: open, staleTime: 0 });
  const matches = contacts.data ?? [];
  const addingFamily = recipient === "new-family";
  const existingId = recipient && !addingFamily ? recipient : "";
  const profile = useApiQuery(qk.member(existingId), (api) => api.getMember(existingId), { enabled: open && Boolean(existingId) });
  const selectedBranch = profile.data?.homeBranchId ?? homeBranchId;
  const selectedGender = profile.data?.gender ?? gender;
  const recipientReady = contacts.isSuccess && !contacts.isFetching && (addingFamily ? canAddFamilyMember(matches, fullName)
    : recipient ? matches.some(match => match.memberId === recipient) : matches.length === 0);
  const [duplicateMemberId, setDuplicateMemberId] = useState<string | null>(null);
  const [navigationPending, setNavigationPending] = useState(false);

  const availablePlans = useMemo(() => (plansQuery.data?.items ?? []).filter((plan) => plan.branchAccess === "all" || plan.branchIds.includes(selectedBranch)), [selectedBranch, plansQuery.data?.items]);
  const selectedPlan = availablePlans.find((plan) => plan.id === planId);

  useEffect(() => {
    if (!open) return;
    setHomeBranchId(branchId);
    setPreferredLanguage("en");
    setGender("");
    setMarketingOptIn(true);
    setMarketingPreferenceSource("system_default");
    setStartDate(todayISODate(session?.organization.timezone));
    setIdempotencyKey(crypto.randomUUID());
    setServerError(null);
    setRecipient("");
    setDuplicateMemberId(null);
    setNavigationPending(false);
  }, [branchId, open, session?.organization.timezone]);

  useEffect(() => {
    if (mode === "existing" && !availablePlans.some((plan) => plan.id === planId)) setPlanId(availablePlans[0]?.id ?? "");
  }, [availablePlans, mode, planId]);

  const mutation = useApiMutation(
    (api) => {
      if (!selectedGender) throw new Error(t("crmCompletion.lead.genderRequired"));
      return api.completeLeadSale(leadId, {
      existingMemberId: existingId || undefined,
      confirmedFamilyMemberIds: addingFamily ? matches.map(match => match.memberId) : undefined,
      homeBranchId: selectedBranch,
      gender: selectedGender,
      preferredLanguage: profile.data?.preferredLanguage ?? preferredLanguage,
      ...(!existingId ? { marketingOptIn, marketingPreferenceSource } : {}),
      startDate,
      idempotencyKey,
      membership: mode === "existing"
        ? { mode: "existing", planId }
        : { mode: "custom", name: customName.trim(), price: customPriceRead.ok ? customPriceRead.money : money(0, currency), durationDays: customDurationValue ?? 0, includedPtSessions: customPtSessionsValue ?? 0 },
      });
    },
    {
      onSuccess: (result) => {
        const memberHref = `/members/${result.member.id}`;
        setNavigationPending(true);
        queryClient.setQueryData(qk.member(result.member.id), result.member);
        void queryClient.invalidateQueries({ queryKey: qk.members() });
        void queryClient.invalidateQueries({ queryKey: qk.leads() });
        toast.success(t("crmCompletion.lead.saleSuccess", { name: isolate(result.member.fullName), plan: isolate(result.plan.name) }));
        onOpenChange(false);
        router.replace(memberHref);
      },
      onError: (error) => {
        setServerError(isApiError(error) ? localizeApiError(error, locale).message : t("renewFlow.sale.errors.saveFailed"));
        if (isApiError(error) && error.code === ERR.DUPLICATE_MEMBER) {
          const first = Array.isArray(error.details?.matches) ? error.details.matches[0] : undefined;
          if (first && typeof first === "object" && typeof (first as { memberId?: unknown }).memberId === "string") setDuplicateMemberId((first as { memberId: string }).memberId);
        }
      },
    },
  );

  const customValid = customName.trim().length >= 2 && customPriceRead.ok && customDurationValue !== undefined && customPtSessionsValue !== undefined;
  const canSubmit = Boolean(recipientReady && (!existingId || profile.data) && selectedBranch && selectedGender && startDate && idempotencyKey && (mode === "existing" ? planId : customValid));

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!navigationPending) onOpenChange(nextOpen); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{navigationPending ? t("crmCompletion.lead.openingMember") : t("crmCompletion.lead.completeSale")}</DialogTitle><DialogDescription>{navigationPending ? t("crmCompletion.lead.saleCompleteOpening") : t("crmCompletion.lead.saleIncludes")}</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <div className="rounded-md border border-line bg-sunken p-3 text-[13px]"><p className="font-medium" dir="auto">{fullName}</p><p className="font-mono text-[12px] text-ink-3" dir="ltr">{phone}</p></div>
          {contacts.isError || contacts.isBackgroundError ? <ErrorState layout="section" title={t("settingsDetails.checkContacts")} onRetry={() => contacts.refetch()} /> : null}
          {existingId && profile.isError ? <ErrorState layout="section" onRetry={() => profile.refetch()} /> : null}
          {matches.length ? (
            <fieldset className="space-y-2 rounded-md border border-line p-3 text-[13px]">
              <legend className="font-semibold">{t("settingsDetails.chooseMember")}</legend>
              <p className="text-ink-2">{t("settingsDetails.memberChoiceHint")}</p>
              {matches.map(match => <label key={match.memberId} className="flex min-h-9 items-center gap-2">
                <input type="radio" name="recipient" value={match.memberId} checked={recipient === match.memberId} onChange={() => setRecipient(match.memberId)} />
                <bdi>{match.fullName}</bdi> · <bdi dir="ltr">{match.memberNumber}</bdi>
              </label>)}
              {canAddFamilyMember(matches, fullName) ? <label className="flex min-h-9 items-center gap-2">
                <input type="radio" name="recipient" value="new-family" checked={addingFamily} onChange={() => setRecipient("new-family")} />
                {t("settingsDetails.familyOption")}
              </label> : null}
            </fieldset>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("crm.lead.membership.homeBranch")} required>
              <Select value={selectedBranch} disabled={Boolean(existingId)} onValueChange={setHomeBranchId}><SelectTrigger aria-label={t("crm.lead.membership.homeBranch")}><SelectValue /></SelectTrigger><SelectContent>{session?.branches.map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label={t("crm.lead.membership.starts")} required><Input type="date" dir="ltr" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></Field>
          </div>
          {!existingId || !profile.data?.gender ? <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("memberProfile.details.gender")} required>
              <select aria-label={t("memberProfile.details.gender")} className="h-9 w-full rounded-md border border-line-2 bg-surface px-3 text-[13.5px]" value={gender} onChange={(event) => setGender(event.target.value as "male" | "female" | "")} disabled={navigationPending} required>
                <option value="" disabled>{t("crmCompletion.lead.chooseGender")}</option>
                <option value="female">{t("memberProfile.details.female")}</option>
                <option value="male">{t("memberProfile.details.male")}</option>
              </select>
            </Field>
            <Field label={t("crm.lead.membership.preferredLanguage")} required>
              <select
                aria-label={t("crm.lead.membership.preferredLanguage")}
                className="h-9 w-full rounded-md border border-line-2 bg-surface px-3 text-[13.5px]"
                value={preferredLanguage}
                onChange={(event) => setPreferredLanguage(event.target.value as "en" | "ar")}
                disabled={navigationPending}
              >
                <option value="en">{t("crm.lead.membership.english")}</option>
                <option value="ar">{t("crm.lead.membership.arabic")}</option>
              </select>
            </Field>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-sunken/40 px-3 py-3">
            <div>
              <p className="text-[13px] font-medium">{t("members.header.marketingMessages")}</p>
              <p className="text-[12px] text-ink-3">{t("crmCompletion.lead.marketingConsentNote")}</p>
            </div>
            <Switch
              checked={marketingOptIn}
              onCheckedChange={(checked) => {
                setMarketingOptIn(checked);
                setMarketingPreferenceSource("staff_selected");
              }}
              aria-label={t("crmCompletion.lead.marketingConsentAria")}
              disabled={navigationPending}
            />
          </div>
          </> : null}
          <Field label={t("crm.lead.membership.heading")} required>
            <Select value={mode} onValueChange={(value) => setMode(value as "existing" | "custom")}><SelectTrigger aria-label={t("crmCompletion.lead.planOrCustom")}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="existing">{t("crm.lead.membership.chooseExisting")}</SelectItem><SelectItem value="custom">{t("crm.lead.membership.enterCustom")}</SelectItem></SelectContent></Select>
          </Field>

          {mode === "existing" ? (
            <>
              <Field label={t("crm.lead.membership.plan")} required>
                <Select value={planId} onValueChange={setPlanId} disabled={plansQuery.isLoading}><SelectTrigger aria-label={t("crm.lead.membership.planLabel")}><SelectValue placeholder={plansQuery.isLoading ? t("renewFlow.adjust.planChange.loadingPlans") : t("renewFlow.sale.errors.choosePlan")} /></SelectTrigger><SelectContent>{availablePlans.map((plan) => <SelectItem key={plan.id} value={plan.id}>{plan.name}</SelectItem>)}</SelectContent></Select>
              </Field>
              {selectedPlan ? <PlanSummary plan={selectedPlan} /> : !plansQuery.isLoading ? <p className="rounded-md border border-line bg-sunken p-3 text-[12.5px] text-ink-2">{t("crmCompletion.lead.noPlans")}</p> : null}
            </>
          ) : (
            <div className="space-y-3 rounded-md border border-line bg-sunken/40 p-3">
              <Field label={t("crm.lead.membership.name")} required><Input value={customName} dir="auto" onChange={(event) => setCustomName(event.target.value)} placeholder={t("crm.lead.membership.namePlaceholder")} /></Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label={t("crmCompletion.lead.price", { currency: isolate(currency) })} required error={customPriceProblem}><Input inputMode="decimal" dir="ltr" value={customPrice} aria-invalid={customPriceProblem ? true : undefined} onChange={(event) => setCustomPrice(event.target.value)} placeholder={toMajorString(money(120 * 10 ** exponentFor(currency), currency))} /></Field>
                <Field label={t("crm.lead.membership.duration")} required><Input type="text" inputMode="numeric" dir="ltr" min={1} max={730} value={customDurationDays} onChange={(event) => setCustomDurationDays(event.target.value)} /></Field>
                <Field label={t("crm.lead.membership.ptSessions")}><Input type="text" inputMode="numeric" dir="ltr" min={0} max={100} value={customPtSessions} onChange={(event) => setCustomPtSessions(event.target.value)} /></Field>
              </div>
              <p className="text-[12px] leading-relaxed text-ink-3">{t("crmCompletion.lead.planSavedNote")}</p>
            </div>
          )}

          {navigationPending ? <p role="status" className="rounded-md border border-success/30 bg-success-bg/40 px-3 py-2.5 text-[13px] text-success-deep">{t("crm.lead.openingMember")}</p> : null}
          {serverError ? <div role="alert" className="rounded-md border border-danger/30 bg-danger-bg/50 px-3 py-2.5 text-[13px] text-danger"><p>{serverError}</p>{duplicateMemberId ? <Link href={`/members/${duplicateMemberId}`} className="mt-1 inline-flex font-medium underline underline-offset-2">{t("crm.lead.membership.openExistingMember")}</Link> : null}</div> : null}
        </DialogBody>
        <DialogFooter><Button variant="secondary" disabled={navigationPending} onClick={() => onOpenChange(false)}>{t("common.action.cancel")}</Button><Button data-testid="confirm-membership-sale" disabled={!canSubmit || navigationPending} loading={mutation.isPending || navigationPending} onClick={() => mutation.mutate()}>{t(existingId ? "settingsDetails.sellNow" : "crmCompletion.lead.addMember")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PlanSummary({ plan }: { plan: MembershipPlan }) {
  const t = useT();
  return <div className="grid grid-cols-3 divide-x divide-line rounded-md border border-line bg-sunken text-center text-[12px]"><div className="p-2"><p className="text-ink-3">{t("crm.lead.membership.priceColumn")}</p><p className="mt-0.5 font-medium"><MoneyText money={plan.basePrice} /></p></div><div className="p-2"><p className="text-ink-3">{t("crm.lead.membership.durationColumn")}</p><p className="mt-0.5 font-medium">{plan.kind === "time" ? t("crmCompletion.lead.durations", { count: plan.durationDays ?? 0 }) : t("crmCompletion.lead.visits", { count: plan.visitAllowance ?? 0 })}</p></div><div className="p-2"><p className="text-ink-3">{t("memberProfile.tabs.pt")}</p><p className="mt-0.5 font-medium">{t("crmCompletion.lead.ptSessions", { count: plan.includedPtSessions })}</p></div></div>;
}

function ContextRow({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-3"><dt className="shrink-0 text-ink-3">{label}</dt><dd className="text-end">{children}</dd></div>;
}

function parseCount(value: string, min: number, max: number): number | undefined {
  const normalized = latinDigits(value).trim();
  if (!/^\d+$/.test(normalized)) return undefined;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

function weekdayForDate(date: string): WeekdayKey | undefined {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[day];
}
