"use client";
import { useLocale, useT } from "@/lib/i18n/provider";
import { useFormat, useFormattingTimeZone } from "@/lib/i18n/format";

import { useState } from "react";
import { ArrowUpDown, Ban, CircleAlert, MoreHorizontal, RotateCcw } from "lucide-react";
import Link from "next/link";
import { PlatformPanel, PlatformPanelHeader } from "@/components/platform/platform-page";
import { SubscriptionStatusBadge } from "@/components/platform/platform-status";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils/cn";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MarketplaceGym } from "@/lib/public/experience-data";
import { useApiMutation } from "@/lib/hooks/use-api";
import { money } from "@/lib/utils/money";
import { ChangeGymPlanDialog } from "./change-gym-plan-dialog";

/** A gym's card auto-pay in a few words, as RIVET last heard it from the provider. */
function cardAutoPayLabel(card: NonNullable<MarketplaceGym["cardAutoPay"]>, t: ReturnType<typeof useT>, date: (value: string) => string): string {
  if (card.state === "active") return card.nextChargeAt ? t("platformFinance.subscriptions.cardAutoPay.activeNext", { date: date(card.nextChargeAt) }) : t("platformFinance.subscriptions.cardAutoPay.active");
  if (card.state === "ending") return card.nextChargeAt ? t("platformFinance.subscriptions.cardAutoPay.ending", { date: date(card.nextChargeAt) }) : t("platformFinance.subscriptions.cardAutoPay.endingNoDate");
  if (card.state === "scheduled") return card.nextChargeAt ? t("platformFinance.subscriptions.cardAutoPay.scheduledOn", { date: date(card.nextChargeAt) }) : t("platformFinance.subscriptions.cardAutoPay.scheduled");
  if (card.endedReason === "payment_failed") return t("platformFinance.subscriptions.cardAutoPay.endedFailed");
  return t(`platformFinance.subscriptions.cardAutoPay.${card.state}`);
}

type StatusAction = { gym: MarketplaceGym; kind: "suspend" | "cancel" | "reactivate" };
const NEXT_STATUS = { suspend: "suspended", cancel: "cancelled", reactivate: "active" } as const;

/**
 * Every provisioned gym with its plan, status and paid-through date. Gyms
 * move up a plan themselves; RIVET changes any plan, billing cycle or
 * Enterprise price here, and suspends, cancels or reactivates, each with a
 * reason. Reactivating or re-pricing an active gym starts a new term and
 * bills it.
 */
export function GymSubscriptions({ gyms, focusedGymId }: {
  gyms: MarketplaceGym[];
  focusedGymId?: string;
}) {
  const t = useT();
  const { isolate, isolateLtr } = useLocale();
  const timeZone = useFormattingTimeZone();
  const f = useFormat(timeZone);
  const [action, setAction] = useState<StatusAction>();
  const [changingPlan, setChangingPlan] = useState<MarketplaceGym>();
  const [reason, setReason] = useState("");
  const tenants = gyms.filter((gym) => gym.isProvisioned === true && !gym.isArchived);

  const applyStatus = useApiMutation((api) => {
    if (!action) throw new Error(t("platformFinance.subscriptions.chooseAction"));
    return api.updatePlatformGym({ gymId: action.gym.id, status: NEXT_STATUS[action.kind], reason: reason.trim() });
  }, {
    onSuccess: () => { setAction(undefined); setReason(""); },
    successMessage: t("platformFinance.subscriptions.saveAudit"),
  });

  return (
    <PlatformPanel className="mt-5 overflow-hidden" aria-labelledby="gym-subscriptions-heading">
      <PlatformPanelHeader id="gym-subscriptions-heading" title={t("platformFinance.billingPage.gyms")} description={t("platformFinance.billingPage.gymsDescription")} />
      {tenants.length === 0 ? <p className="px-5 py-10 text-center text-[12.5px] text-ink-3">{t("platformFinance.subscriptions.empty")}</p> : (
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead className="ps-4 sm:ps-5">{t("shell.topbar.gym")}</TableHead>
              <TableHead>{t("platformFinance.billingPage.col.plan")}</TableHead>
              <TableHead>{t("common.label.status")}</TableHead>
              <TableHead>{t("platformFinance.subscriptions.paidThrough")}</TableHead>
              <TableHead className="pe-4 text-end sm:pe-5"><span className="sr-only">{t("common.label.actions")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tenants.map((gym) => {
              const active = gym.subscriptionStatus === "active" || gym.subscriptionStatus === "trial" || gym.subscriptionStatus === "overdue";
              return (
                <TableRow key={gym.id} id={`platform-gym-${gym.id}`} className={cn(focusedGymId === gym.id && "bg-sunken/60")}>
                  <TableCell className="ps-4 sm:ps-5"><Link href={`/platform/gyms/${gym.id}`} className="text-[13px] font-semibold underline-offset-4 hover:underline">{gym.name}</Link></TableCell>
                  <TableCell className="text-[13px] text-ink-2"><bdi dir="ltr">{gym.rivetPlan}</bdi> · {gym.billingInterval === "annual" ? t("platformFinance.wizard.annual") : t("platformFinance.wizard.monthly")}{gym.rivetPlan === "Enterprise" && gym.quotedPriceMinor ? <span className="block text-[12.5px] text-ink-3">{t("platformFinance.subscriptions.perMonth", { amount: isolateLtr(f.money(money(gym.quotedPriceMinor, "JOD"))) })}</span> : null}</TableCell>
                  <TableCell><SubscriptionStatusBadge status={gym.subscriptionStatus} />{gym.cancelRequest ? <span className="mt-1 block text-[12.5px] font-medium text-danger" data-testid="gym-cancel-asked">{t("platformFinance.subscriptions.cancelAsked", { date: isolate(f.date(gym.cancelRequest.requestedAt)) })}</span> : null}{gym.cardAutoPay ? <span className={cn("mt-1 block text-[12.5px]", gym.cardAutoPay.state === "failed" || gym.cardAutoPay.endedReason === "payment_failed" ? "font-medium text-danger" : "text-ink-2")} data-testid="gym-card-auto-pay" data-state={gym.cardAutoPay.state}>{cardAutoPayLabel(gym.cardAutoPay, t, (value) => isolate(f.date(value)))}</span> : null}</TableCell>
                  <TableCell className="whitespace-nowrap text-[12.5px] text-ink-2">{gym.subscriptionStatus === "trial" && gym.trialEndsAt ? t("platformFinance.subscriptions.trialEnds", { date: f.date(gym.trialEndsAt) }) : gym.currentPeriodEndsAt ? f.date(gym.currentPeriodEndsAt) : t("platformFinance.subscriptions.notRecorded")}</TableCell>
                  <TableCell className="pe-4 sm:pe-5">
                    <div className="flex justify-end">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label={t("platformFinance.billingPage.gymMore", { gym: isolate(gym.name) })}><MoreHorizontal /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setChangingPlan(gym)}><ArrowUpDown /> {t("platformFinance.subscriptions.changePlan")}</DropdownMenuItem>
                          {active ? <DropdownMenuItem onClick={() => { setReason(""); setAction({ gym, kind: "suspend" }); }}><CircleAlert /> {t("platformFinance.subscriptions.suspend")}</DropdownMenuItem> : null}
                          {gym.subscriptionStatus !== "cancelled" ? <DropdownMenuItem onClick={() => { setReason(""); setAction({ gym, kind: "cancel" }); }}><Ban /> {t("platformFinance.subscriptions.cancelSubscription")}</DropdownMenuItem> : null}
                          {gym.subscriptionStatus === "suspended" || gym.subscriptionStatus === "cancelled" ? <DropdownMenuItem onClick={() => { setReason(""); setAction({ gym, kind: "reactivate" }); }}><RotateCcw /> {t("platformFinance.subscriptions.reactivateAndBill")}</DropdownMenuItem> : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {changingPlan ? <ChangeGymPlanDialog gym={changingPlan} onOpenChange={(open) => { if (!open) setChangingPlan(undefined); }} /> : null}

      <Dialog open={Boolean(action)} onOpenChange={(open) => { if (!applyStatus.isPending && !open) setAction(undefined); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action ? t(`platformFinance.subscriptions.${action.kind}Title`, { gym: isolate(action.gym.name) }) : ""}</DialogTitle>
            <DialogDescription>{action ? t(`platformFinance.subscriptions.${action.kind}Description`) : ""}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {action?.kind === "cancel" && action.gym.cancelRequest ? (
              <div className="mb-4 rounded-md border border-line bg-sunken/50 px-3.5 py-3 text-[13px] leading-5 text-ink-2" data-testid="gym-cancel-request">
                <p>{t("platformFinance.subscriptions.cancelAskedBy", { name: isolate(action.gym.cancelRequest.requestedByName), date: isolate(f.date(action.gym.cancelRequest.requestedAt)) })}</p>
                <p className="mt-1" dir="auto">{t("platformFinance.subscriptions.cancelAskedReason", { reason: isolate(action.gym.cancelRequest.reason) })}</p>
              </div>
            ) : null}
            <Field label={t("platformFinance.subscriptions.reason")} htmlFor="subscription-status-reason"><Textarea id="subscription-status-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("platformFinance.subscriptions.auditReasonPlaceholder")} /></Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setAction(undefined)} disabled={applyStatus.isPending}>{t("platformFinance.subscriptions.keepAsIs")}</Button>
            <Button variant={action?.kind === "reactivate" ? "primary" : "danger"} loading={applyStatus.isPending} disabled={!reason.trim()} onClick={() => applyStatus.mutate()}>{action?.kind === "suspend" ? <><CircleAlert />{t("platformFinance.subscriptions.suspendGym")}</> : action?.kind === "reactivate" ? <><RotateCcw />{t("platformFinance.subscriptions.reactivateAndBill")}</> : <><Ban />{t("platformFinance.subscriptions.cancelSubscription")}</>}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PlatformPanel>
  );
}
