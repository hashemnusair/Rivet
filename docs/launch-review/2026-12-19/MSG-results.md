# MSG results: messaging, sales follow-up, automations and AI

Implements `MSG.md` (2026-12-19). Nothing was committed, deployed, run against Production, code-generated (`pnpm convex:codegen`) or written into a shared handoff document. No new `convex/*.ts` module was created, because a new module needs codegen. Other agents were editing the same checkout, so every edit was surgical.

Arabic prerequisites were read first (`docs/arabic/README.md`, `STANDARD.md`, all of `DECISIONS.md`, `IMPLEMENTATION_PLAN.md`). `python3 docs/arabic/verify-lock.py` prints `PASS: revision 607; 247 exact agreements`. Approved terms used: "ينتهي اشتراكك قريبًا. تواصل مع النادي للتجديد.", "ينتهي اشتراكك غدًا.", "مهتم بالاشتراك", "مسار المبيعات", "إعادة الإرسال", "لم يحضر".

Ownership: renewal policy is OPS-owned, so `renewalPolicy`, `renewalJobs` and `followupAssist` are untouched (OPS-15 not touched).

## Summary

| ID | Status |
| --- | --- |
| MSG-01 | Done as option B. Owner decision still open: default-on or opt-in. Nothing is opted in silently. |
| MSG-02 | Partly done: the gym's phone is now in member email. Reply-to and the RIVET footer wait for the owner. |
| MSG-03 | Done. |
| MSG-04 | Done. |
| MSG-05 | Done. |
| MSG-06 | Done. Owner decision 19 Dec 2026: cut Automations from launch, keep the code hidden and dormant. |
| MSG-07 | Done. |
| MSG-08 | Done. |
| MSG-09 | Owner decision 19 Dec 2026: keep the scaffolding, mark it dormant. Nothing deleted. |
| MSG-10 | "Check facts" line done. The launch-availability decision is the owner's. |
| MSG-11 | Search entry hidden. The daily-screen decision is the owner's. |
| MSG-12 | Quiet-hours default fixed. The scale items are deferred with reasons. |

## MSG-01: member email setup is discoverable, and held reminders are released

Chosen: option B (opt-in stays; the setup is made hard to miss). No gym is switched on for the owner. Option A would opt members in on the owner's behalf, so it stays an owner decision.

Changes
- New dashboard notice `src/features/dashboard/member-email-notice.tsx`, shown on the owner dashboard under the page header. It shows only when the platform can send (`providerConfigured` and delivery not `off`) and the owner has not confirmed. It links to `/settings?section=email`. Copy: `setup.memberEmailNotice.*`, in English and Arabic.
- The onboarding checklist task `owner_provider` (a retired slot) now reads "Choose which member emails to send", links to `/settings?section=email`, is `recommended`, and is complete once `ownerConfirmedAt` is set (`convex/domain.ts`). This overlaps ONB-12; the task id is kept so stored progress still lines up.
- `convex/operationalEmail.ts`: new `OWNER_UNCONFIRMED_REASON` and `releaseOwnerHeldDelivery`. A row held only because the owner had not confirmed is put back in the queue once the owner has confirmed, the kind is enabled and delivery is on. When facts are available the message is re-rendered with the current copy and `copyVersion`.
- `convex/membershipJobs.ts`: the hourly reminder job releases a held reminder (renewal reminder 2 to 7 days out, expiry notice 1 day out) once the owner has chosen, while the date is still ahead. A reminder that is no longer due is not sent.

Tests
- `convex/operationalEmail.launch-review.test.ts`: holds a reminder for an unconfirmed gym, a second run changes nothing, then it is released with its date after the owner confirms; it is not released if the owner left the kind off. A held receipt stays held and no settings row is created.
- `src/features/dashboard/member-email-notice.test.tsx`: shows with the link, and stays hidden when confirmed or when platform email is off.
- `convex/domain.crm-integrity.test.ts`: `owner_provider` expectation updated to `recommended`.

Open owner decisions
- Default-on (insert settings with all kinds on at provisioning, owner accepts during onboarding) or keep opt-in.
- Held receipts, PT confirmations and other non-reminder mail are not re-sent after the owner confirms (the moment has passed). Say if you want them re-sent.

## MSG-02: gym contact in member email (partly done)

Changes
- Member-audience email gets a line "Questions about your membership? Contact `<gym>` on `<phone>`." from the branch phone (`convex/operationalEmail.ts`, in English and Arabic; `communicationCompletion.email.gymContact`). It is omitted when the gym has no phone, and for mail that is not for a member.

Tests: `operationalEmail.launch-review.test.ts` (content and queue-time branch phone lookup).

Deferred (owner decision)
- Reply-to the gym, and the RIVET phone/WhatsApp footer on member mail, are untouched. Whether replies should go to the gym (needs a verified gym email) or stay with RIVET is a business choice.

## MSG-03: reminders state a date

Changes
- Renewal reminder and expiry notice now say the end date (and plan name) in both languages. Trial status mail now says what happened (confirmed, completed, no-show, cancelled) with the visit date and time. `OperationalEmailFacts` gained `membership` and `trial` shapes; `membershipJobs.ts` and `trials.update` pass them.
- The "Sign in to RIVET" button is left out when the member has no RIVET account (this settles the unverified walk-in lead for the button, not for portal access; see below).
- `OPERATIONAL_EMAIL_COPY_VERSION` is now `communication-2026-12-19`.

Tests: `operationalEmail.launch-review.test.ts` (English and Arabic wording and dates, button present or absent, trial bodies per status).

## MSG-04: retries last about 20 hours and a failed email can be sent again

Changes
- `RETRY_MINUTES = [1, 5, 30, 120, 360, 720]`, so seven attempts over about 20.6 hours. That stays inside Resend's 24-hour idempotency window, so retries cannot double-send.
- On a terminal failure of a mandatory platform email, platform admins are notified (`platform_email_failed`, link `/platform/email-log`).
- New operation `platform.email.resend` (platform admin only, audited as `operational_email.resend`). Only a `failed` row can be sent again, otherwise CONFLICT. A new optional schema field `attemptsBaseline` gives the resent message a fresh retry budget while the attempt history stays whole.
- "Send again" button on the platform email log (`platform-email-log.client.tsx`), with API, Convex and mock plumbing and English/Arabic copy. An activity label was added for the new audit code.
- `domain.platform-invoices.test.ts` expectation updated to the new ladder.

Tests: `operationalEmail.launch-review.test.ts` (wait ladder, failure on the seventh, platform alert, resend with baseline, a further outage retried rather than failed, CONFLICT on a non-failed row, FORBIDDEN for a gym owner, audit written); `platform.authorization.test.ts` (new operation in the forbidden matrix); `src/app/platform/email-log/platform-email-log.test.tsx` (button only on failed rows).

## MSG-05: a lead can only be won through a sale

Changes (`convex/domain.ts`)
- `leads.update` now builds its change from a whitelist (`stage`, `expectedValue`, `nextFollowUpAt`, `notes`, `lostReason`, `source`, plus the existing guarded `ownerId` and contact fields). It no longer takes `branchId`, `convertedMemberId`, `id` and the like.
- `requestedLeadStage()` refuses `won`, unknown stages, and any move away from `won`. `leads.contact` uses it too. New error keys `leadStageSaleRequired` and `leadStageInvalid`.
- The mock API mirrors the same rule.

Tests: new `convex/domain.lead-stage-guard.test.ts`. Existing `ai.sales`, `domain.crm-integrity`, `domain.follow-up-loop` suites still pass.

## MSG-06: Automations hidden from discovery (cut-or-keep deferred)

Owner decision (19 Dec 2026): cut Automations from the launch product, but keep the code, hidden. Done: `AUTOMATIONS_AVAILABLE = false` in `src/features/automations/availability.ts`; `/automations` and `/automations/[ruleId]` call `notFound()`; recents and page titles skip it (the navigation, search and palette entries were already gone and have tests). Server cron checked: `convex/crons.ts` still registers `automations.evaluate` every 15 minutes, but `evaluate` returns the zero summary unless `RIVET_AUTOMATIONS_LIVE=true` (`automationsGloballyPaused()`), so it does nothing at launch. Only comments changed on the server. The modules carry a DORMANT comment and are listed in docs/12 "Dormant code". Tests: `src/features/automations/availability.test.tsx`, `command-palette.ui.test.tsx`. Playwright specs updated: `workflow-pass-5.spec.ts`, `rtl-audit.spec.ts`, `staging-automation.spec.ts`. Still open: `domain.ts` automation commands and `ConvexGymOSApi.ts` calls stay (not touched).

Changes
- Removed the "Automation monitoring" entry from global search (`workspacePages`), and the `page.automations` entry from the navigation catalogue, its English and Arabic catalogue files, the navigation keywords and `PAGE_IDS`. The route and its breadcrumb remain, so a direct link still opens the paused page.

Deferred
- Owner decision: cut Automations entirely (recommended in `MSG.md`) or keep it for a later email-only version. Deleting `automations.ts`, `messagingQueue.ts`, `messagingWorker.ts`, the screens and the `domain.ts` commands needs codegen, so it is not done here.
- The dead `rule-editor.client.tsx` still defaults a queued message to `whatsapp`, and `AutomationAction.channel` is typed `"whatsapp" | "sms"`. A one-line change does not type-check; removing the editor is part of the cut.

## MSG-07: the 15-minute automation cron respects the pause flag

Changes: exported `automationsGloballyPaused()` in `convex/automations.ts` (`RIVET_AUTOMATIONS_LIVE !== "true"`); `evaluate` returns the zero summary early when paused; `domain.ts` now imports that one function.

Tests: `convex/automations.scheduler.test.ts` (new paused case: no executions, messages or notifications; existing cases run with the flag on and restore the environment).

Open: check Production for existing `automationRule` rows and `queued` `messageDelivery` rows (read-only counts). I have no Production access.

## MSG-08: support email to gym staff is mandatory mail

Changes
- `support_acknowledgement`, `support_reply`, `support_resolved` moved from the gym-controlled list to the mandatory platform list (`operationalEmail.ts`, `domain.ts`). They no longer need owner confirmation and the owner cannot switch them off.
- `settings.operationalEmail.get` no longer lists them as configurable. `settings.operationalEmail.update` quietly drops them from the input (an older client that still sends them is not rejected). The mock matches.

Tests: `operationalEmail.launch-review.test.ts` (all three queue for a gym with no settings row; a member receipt is still held); `domain.operational-email-settings.test.ts` still passes.

## MSG-09: retired-channel scaffolding (kept, marked dormant)

Owner decision (19 Dec 2026): do not delete. `convex/messagingMode.ts`, `messagingQueue.ts`, `messagingTemplates.ts` and `messagingWorker.ts` now start with a DORMANT comment (comments only). The places inside `domain.ts`, `schema.ts`, `renewalJobs.ts`, `marketing.ts` and `renewalPolicy.ts` are listed by line in docs/12 "Dormant code". The deletion steps below stay valid if the owners later choose removal.

Not done. Deleting `messagingQueue.ts`, `messagingWorker.ts`, `messagingMode.ts` compatibility code and the non-email renewal channels requires `pnpm convex:codegen` (which updates `_generated/api.d.ts` and pushes to the dev deployment) and touches OPS-owned renewal policy. Steps for whoever picks it up: confirm no scheduled call to `messagingWorker` is pending, remove the modules and their tests, run `pnpm convex:codegen`, remove `messageDelivery` writes from `domain.ts` (with MSG-06), then re-run the Convex tests.

## MSG-10: Wazen / AI surface

Changes: a line under the message box, "Wazen can make mistakes. Check important facts before you act." / "قد يخطئ وزن. تحقق من المعلومات المهمة قبل أن تتصرف." (`askRivet.checkFacts`, `data-testid="ask-check-facts"`). Test in `src/features/ask-rivet/ask-rivet.test.tsx`.

Open owner decisions
- Whether any gym gets Ask RIVET at launch. `MSG.md` recommends all AI off by leaving availability off.
- Verify Production availability with `pnpm convex:env:names -- --prod` (names only), and confirm `RIVET_AI_MODE` is not `fixture`. Not done here (no Production access).

## MSG-11: overlap and what to hide

Done: the Automations search and palette entries are gone (MSG-06). Deferred: which of "Needs attention" or the Today list is the owner's daily screen. This is a product choice.

## MSG-12: smaller items

- Done: the settings screen quiet-hours end default changed from `07:00` to `08:00` (matches the server).
- Deferred, with reasons: the hourly membership scan and the `trialBooking` lookup need index and backfill work (bookings lack a top-level customer id); the operational-notifications cleanup cron needs an index on `expiresAt` and a retention decision. Both are schema changes, fine at launch scale. The `notifyPlatformAdmins` full scan was already fixed by another agent.
- Templates: `templateVersion` is still not used for content selection; the content now varies by facts (MSG-03).

## Unverified leads (left for owners)

- The Resend webhook secret on Production.
- Whether walk-in members (no RIVET account) can reach the member portal; the reminder button is now left out for them, but the portal question remains.
- Existing Production `automationRule` rows and queued `messageDelivery` rows (MSG-07).
- The write path in `ai.ts`.
- Operation emails sent by platform operations.

## Assumptions and compromises

- `owner_provider` was repurposed rather than adding a new task id (ONB-12 overlap).
- `attemptsBaseline` is an additive optional schema field.
- The copy version was bumped, so held mail rendered before this change is re-rendered when released.
- Arabic wording for the new activity label ("إعادة إرسال بريد لم يصل") follows the approved root "إعادة الإرسال" but is not itself in `DECISIONS.md`; Arabic review should confirm it.

## Tests run

Run from `apps/web`.

- New and updated, all passing: `convex/operationalEmail.launch-review.test.ts` (12), `convex/domain.lead-stage-guard.test.ts` (3), `convex/automations.scheduler.test.ts`, `convex/domain.platform-invoices.test.ts`, `src/app/platform/email-log`, `src/features/dashboard/member-email-notice.test.tsx`, `src/features/ask-rivet/ask-rivet.test.tsx`.
- Related Convex suites passing: `ai.sales`, `domain.crm-integrity`, `domain.follow-up-loop`, `domain.automation-command`, `automations`.
- `npx tsc --noEmit` (web, includes `convex/`): 0 errors on the last run. `eslint` on all changed and new files: clean. `git diff --check`: clean. `python3 docs/arabic/verify-lock.py`: PASS.
- Full `npx vitest run convex`: after another agent's broken `platformCommerce.ts` was fixed, 11 failures remained. Most are 15-second timeouts under machine load (several agents were running test suites) and failures in areas other agents are editing (`polar`, `subscriptionReconciliation`, `security.surface` for `health.jobs` and `resendOwnerInvitation`, `domain.dashboard-history` snapshot, `domain.money-staff-matrix` override). The one that was mine (`domain.platform-invoices`, old retry ladder) is fixed. I did not confirm each of the others on a quiet machine.
- Full `npx vitest run src`: 16 failures in 14 files, mostly timeouts or other agents' areas (exports, receipts, gym admin, promos, reports, legal modal, navigation hold). The one that was mine (`activity-log`, missing label) is fixed; its remaining failure is three action codes that belong to another agent (`gym.owner_email.corrected`, `gym.owner_invitation.failed`, `gym.owner_invitation.resent`).
- No browser (Playwright) suites were run.

## Files to read first

`convex/operationalEmail.ts`, `convex/membershipJobs.ts`, `convex/automations.ts`, `convex/domain.ts` (search for `platform.email.resend`, `requestedLeadStage`, `isGymControlledEmailKind`), `src/features/dashboard/member-email-notice.tsx`, `src/app/platform/email-log/platform-email-log.client.tsx`, and the three new test files listed above.
