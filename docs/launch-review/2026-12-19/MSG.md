# Messaging, sales follow-up, automations and AI: pre-launch review

All paths are under `/Users/eliashreish/Rivet2/apps/web` unless stated. Read-only review; nothing was changed or run.

## Verdict

Not ready as-is, but close, and nothing here leaks data between gyms. The AI layer (Ask RIVET / "Wazen", playbooks) is carefully gated: off for every gym by default, a platform stop, a per-gym monthly cost cap, human confirm cards for money and date changes, and server-side permission checks. Ship it off. The real launch risks are in plain email and CRM:

1. A new gym sends no member emails at all until its owner finds and saves a hidden Settings section, and every email queued before then is lost for good (MSG-01).
2. Member emails carry RIVET's phone, WhatsApp and reply address, not the gym's, and the reminder emails state no date (MSG-02, MSG-03).
3. A provider outage of more than about 36 minutes permanently fails emails, including invoices, with no way to re-send (MSG-04).
4. The lead update API accepts any field (MSG-05).
5. Automations is a full screen and code set for a feature that cannot run (paused by flag, WhatsApp/SMS retired, nothing sends "queued" messages). It is already out of the sidebar. Keep it hidden, and delete or gate its cron (MSG-06, MSG-07).

What a gym can actually send members today: (a) operational service email via Resend (receipts, renewal 7-day and expiry 1-day reminders, trial request and status, PT booking and package mails, low PT balance), once the owner has enabled them; (b) a manual WhatsApp handoff (`wa.me` link opened by staff, timeline records "opened, delivery not confirmed"). There is no SMS, no bulk or marketing email, no automated WhatsApp. Nothing in the product sends marketing, so unsubscribe handling is correctly not needed yet.

## Journeys traced

- **Member receipt email.** Payment collected (`convex/domain.ts` ~7930-7960, `payment.create`) -> `queueOperationalEmail` (domain.ts:892) -> `enqueueOperationalEmail` (`convex/operationalEmail.ts:345`) checks valid address, suppression table, `deliveryEnabled()`, owner-confirmed settings -> row in `operationalEmailDeliveries` -> 1-minute cron `processDue` -> `leaseDue` (quota, kind enabled, address suppression) -> `routeEmail` (`convex/emailMode.ts`) -> Resend `fetch` with `Idempotency-Key` -> `recordAttempt` (retry 1/5/30 min, then `failed` + supervisor notification) -> Resend webhook `recordWebhook` (bounce/complaint -> address suppression). Gym staff see none of this; only `src/app/platform/email-log`.
- **Renewal reminder.** `convex/crons.ts` hourly `membershipJobs.queueLifecycleReminders` -> 7 days: `renewal_reminder`, 1 day: `membership_expiry`; dedupe key `kind:org:membership:endDate`; also an in-app notification if the member has a customer account.
- **Trial request.** Signed-in customer posts a trial (domain.ts ~4540-4760): email comes from the authenticated identity (`saveCustomerProfile`, `user.email`), rate-limited 10/day, lead created, confirmation email queued, status emails on staff change (domain.ts ~12406). Recipient is safe against "send to arbitrary address".
- **Lead contact / WhatsApp handoff.** `src/features/crm/whatsapp-handoff.tsx` -> `api.logContactAttempt` (`src/lib/api/ConvexGymOSApi.ts:769`) -> `leads.contact` (domain.ts:12268; `crm.write`, tenant-scoped via `recordOf`) -> timeline + follow-up task resolution. Opens the popup first and logs only if it opened. Honest wording ("RIVET did not send it").
- **Automations.** `/automations` (monitoring only) -> `automations.rule.create/update/run/retry` (domain.ts:13047-13094, all call `requireAutomationsLive`, i.e. `RIVET_AUTOMATIONS_LIVE !== "true"` blocks) vs. the 15-minute cron `convex/automations.ts evaluate` (does not check that flag).
- **Ask RIVET / Wazen.** `convex/aiChat.ts` `prepareTurn` -> `chatBlocked` + `budgetBlocked` -> Claude via `aiChatModel.ts` -> tools run as the signed-in person through the domain reads -> `propose_renewal/freeze/unfreeze` produce cards -> `decideAction` (`aiChatOps.ts`) re-checks availability, membership basis, runs the normal operation as that person with its own permission and audit.
- **Standing instructions / playbooks.** `aiRuns.dispatchStanding` (5-min cron) revalidates owner authority before each slot.

## Findings

### MSG-01 New gyms send no member email until the owner saves a hidden setting, and earlier emails are lost
- Kind: Launch blocker
- Confidence: Verified
- Where: `convex/operationalEmail.ts:357-363` and `:451-457`; `convex/domain.ts:283`, `:6986`, `:13245-13257`; `src/features/settings/operational-email-section.tsx`; `src/features/settings/settings-sections.tsx:1186-1188`. No code creates `operationalEmailSettings` at provisioning (grep: only `domain.ts` update and `tenantPurge.ts`).
- What is wrong: `enqueueOperationalEmail` sets `suppressionReason = "The gym owner has not confirmed operational email preferences"` when `settings?.ownerConfirmedAt` is missing, for every kind except the mandatory platform ones. A new gym has no settings row, so receipts, renewal/expiry reminders, trial confirmations, PT booking mail and low-balance mail are all stored as `suppressed` and never sent. The row is final: nothing re-queues it later, and the dedupe key is already used. The only trace is the platform-admin email log. The Notifications screen says "Renewal reminders ... are sent by email when enabled" with a link; the owner has to tick boxes in a separate section and give no default.
- Who is affected: every new gym. Members expect a receipt and a renewal reminder; none arrives. The owner is never told. Reminders for memberships that expire before the owner finds the section are lost permanently.
- Proposed change: pick one. (A) At gym provisioning (or first owner sign-in) insert `operationalEmailSettings` with all `GYM_CONTROLLED_OPERATIONAL_EMAIL_KINDS` enabled and `ownerConfirmedAt` set by the owner's acceptance during onboarding. (B) Keep opt-in but add a Today/dashboard prompt and a setup-checklist item "Turn on member emails", and have `queueLifecycleReminders` re-evaluate rows that were suppressed only for this reason. Also split the three support kinds out of the gym-controlled list (see MSG-08).
- Owner decision needed: yes. "Should member service emails (receipts, reminders, trial and PT mail) be on by default for a new gym, with the owner able to switch kinds off?"
- Size: S for (A), M for (B)
- How to verify: Convex test: provision a gym, collect a payment with a member email, assert the delivery row is `queued`, not `suppressed`. Manual: new gym in staging with `RIVET_EMAIL_MODE=allowlist`, collect a payment, see the message arrive.
- Verification: Confirmed
- Verifier notes: Fresh gym has no `operationalEmailSettings` row (only writers: domain.ts:13255-13256 on owner save, nothing at provisioning). operationalEmail.ts:359-361 then sets suppressionReason, inserts status `suppressed` with `nextAttemptAt` undefined (:395-401); `kindEnabled` (:451-457) also rejects it, so the worker never leases it. Nothing re-queues: `queueLifecycleReminders` (membershipJobs.ts:104-120) calls enqueue, which returns the existing row by dedupe key (operationalEmail.ts:336-337), so a suppressed reminder or receipt stays final. The gate is deliberate and documented (docs/19:557-560 'an unconfirmed gym's member mail is held'; CURRENT_STATE.md:6168 shows suppressed rows in Production), so this is a missing default/prompt, not a bug; the Notifications panel does link to the section (settings-sections.tsx:1186-1188), so 'hidden' is slightly strong. Kind stays Launch blocker (owner decision).

### MSG-02 Member emails show RIVET's contact details and reply to RIVET, not the gym
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/emailTemplate.ts:101-121` (`footerLines`: RIVET city, phone, WhatsApp, Instagram, support hours, `BRAND_CONTACT.email` for every audience); `convex/operationalEmail.ts` `processDue` (`reply_to: process.env.RESEND_REPLY_TO_EMAIL?.trim() || BRAND_CONTACT.email`).
- What is wrong: a receipt or renewal reminder is "for" the gym ("Sent by RIVET for {gym}") but the footer says to call RIVET on 077 837 8608 and any reply goes to RIVET's inbox. The reminder body says "contact the gym" but gives no gym phone or email.
- Who is affected: members who reply or call about their membership reach RIVET support, which cannot help and cannot see their gym; the gym looks unreachable.
- Proposed change: for `audience: "member"`, show the gym's name plus the gym's phone/email (already on the organization/branch record) in the footer, drop RIVET's phone/WhatsApp/support hours (keep a small "sent by RIVET" line), and set `reply_to` to the gym's contact email when it has one, falling back to RIVET's. Touch `emailTemplate.ts footerLines/footerHtml/footerText`, `operationalEmailContent` BrandContext, `processDue` (store reply-to on the delivery at queue time so a retry matches).
- Owner decision needed: yes. "Should members reply to the gym or to RIVET?" (Replying to the gym is the usual expectation.)
- Size: M
- How to verify: render a member email in `emailTemplate` tests for a gym with and without a contact email and assert footer and reply-to.
- Verification: Confirmed
- Verifier notes: emailTemplate.ts:101-121 footer prints RIVET city/phone/WhatsApp/email for every audience; operationalEmail.ts:793 sets reply_to to `RESEND_REPLY_TO_EMAIL` or RIVET's email. docs/12:2445 describes that variable only as gym-application reply-to, yet it applies to all mail.

### MSG-03 Renewal and expiry reminder emails contain no date and no gym contact
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/lib/i18n/messages/en/communicationCompletion.ts:113-122` (and the `ar` file); `convex/membershipJobs.ts:119-132` (enqueue passes no `facts`); `convex/operationalEmail.ts` `OperationalEmailFacts` has only `receipt` and `invoice` types.
- What is wrong: "Your current membership term is approaching its renewal date. Sign in to RIVET to review the current term, upcoming invoice, and gym contact details." No end date, no plan, and the member must sign in to see them. Members the front desk created may have no RIVET customer account at all (the link goes to `/customer/my-gyms`; the in-app notice only exists if `customerUserForMember` finds an account, `membershipJobs.ts:35-41`). Trial status mail is the same: "Your gym updated the status of your trial request" never says confirmed or cancelled (en line 103-107; the status is only in `templateVersion`).
- Who is affected: second-language members reading a vague message; walk-in members with no login get an instruction they cannot follow.
- Proposed change: add a `membership` facts type (plan name, end date, gym name) and a `trial` facts type (status word, date, time) to `OperationalEmailFacts`/`factRows`, pass them from `queueLifecycleReminders` and the trial status call (domain.ts ~12406), and reword the body to state the date. Drop "Sign in to ..." from reminders unless the recipient has an account.
- Owner decision needed: no
- Size: M
- How to verify: Unit test `operationalEmailContent("renewal_reminder", "ar", ctx, undefined, facts)` shows the date in both languages.
- Verification: Confirmed
- Verifier notes: en/communicationCompletion.ts:113-122 bodies contain no date or plan; membershipJobs.ts:109-120 passes no `facts`. Trial status body at :105 is also status-less.

### MSG-04 Email retries stop after 36 minutes and failed mail cannot be re-sent
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/operationalEmail.ts:24-26` (`RETRY_MINUTES = [1, 5, 30]`, `MAX_ATTEMPTS = 4`), `recordAttempt` (status becomes `failed`, no further schedule); no requeue operation exists (grep of domain.ts for resend/requeue; `src/app/platform/email-log` is read-only).
- What is wrong: a Resend outage, bad API key, or rate limit that lasts over ~36 minutes turns every queued email into a terminal `failed`, including mandatory ones (platform invoice issued/paid, agreement copies, card failure). Only the gym owner gets an in-app "A gym email could not be delivered" notice; RIVET staff are not alerted and cannot re-send, so a failed invoice email is a support-ticket-and-manual-fix. A 4xx configuration error (`provider_http_401/422`) is correctly terminal, but 5xx/429 should survive longer.
- Who is affected: a gym that never receives its invoice or agreement; RIVET billing, if no one notices.
- Proposed change: extend backoff for retryable errors (for example 1m, 5m, 30m, 2h, 6h, 24h; raise `MAX_ATTEMPTS`), and add a platform-admin "Send again" action on a `failed` row (reset to `queued`, keep the same dedupe key and Idempotency-Key window caveat: Resend keys expire after 24 h, so a manual resend after a day can duplicate only if the first one really was accepted, which `failed` rules out). Also notify platform admins (`notifyPlatformAdmins`) when a mandatory kind fails.
- Owner decision needed: no
- Size: M
- How to verify: extend `convex/operationalEmail*.test.ts`: provider 503 for N attempts, assert the delivery is still `retrying` after the old limit and `queued` after the platform re-send.
- Verification: Confirmed
- Verifier notes: operationalEmail.ts:20-21 gives 1+5+30 minutes, 4 attempts; recordAttempt (:621-631) goes terminal with no resend path (no requeue in domain.ts or email-log). Gym-owner notice only (:651), as stated.

### MSG-05 `leads.update` and `leads.contact` accept any field and any stage value
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:12182-12190` (`const patch: Data = { ...input, updatedAt }`, only `leadId` and `doNotContact` removed), `:12268-12275` (`nextStage = optionalString(input.stage)` with no allow-list); `convex/domain.ts:132-139` (`input: v.any()`); `patchRecord` domain.ts:1593 (forces only `id` and `organizationId`).
- What is wrong: the server merges whatever the caller sends into the stored lead. A user with `crm.write` (reception, sales) can set `stage: "won"` or any string, `convertedMemberId`, `branchId`, `source`, an unvalidated `fullName`/`phone`/`email` (skipping `normalizedLeadName/Phone/Email`) and so on, bypassing the sale/convert path that requires `memberships.sell` and `members.write` (`leads.complete_sale`, domain.ts:12660). The UI never sends these; a crafted request does. Not cross-tenant (id and organizationId are forced), but it corrupts the pipeline and reports and sidesteps audit.
- Who is affected: pipeline and funnel numbers; any gym with a disgruntled or careless staff account.
- Proposed change: whitelist fields in `leads.update` (`source`, `ownerId` already guarded, `expectedValue`, `nextFollowUpAt`, `notes`, `stage` restricted to the pre-sale stages `new|attempted|contacted|trial_booked|offer_sent|...` and `lost` with the existing reason rule); refuse `won` there. In `leads.contact` validate `stage` against the same list. Check `LEAD_STAGES` (src/lib/domain) for the canonical list.
- Owner decision needed: no
- Size: S
- How to verify: Convex test: `leads.update` with `{ stage: "won" }`, `{ branchId: "x" }`, `{ convertedMemberId: "x" }` is rejected or ignored.
- Verification: Confirmed
- Verifier notes: domain.ts:12182-12183 spreads whole `input` into the patch, deleting only leadId/doNotContact; `input: v.any()` at :132-139; leads.contact stage unchecked at :12269. Only `lost` has a guard. Size S is right.

### MSG-06 Automations: a whole feature that cannot deliver, still wired in
- Kind: Simplification (hide at launch; decide cut vs. keep)
- Confidence: Verified
- Where: `convex/domain.ts:170-183` (`RIVET_AUTOMATIONS_LIVE !== "true"` pauses create/update/run/retry), `:13047-13094`; `:9034-9060` (`queue_message` creates a `messageDelivery` row with status `queued`, `channel: "sandbox"`, which no code ever sends: `convex/messagingWorker.ts` is a no-op returning `{ processed: 0, disabled: true }`, `convex/messagingQueue.ts` has no importer apart from tests); `src/app/(app)/automations/**`, `src/features/automations/**` (`coming-soon.tsx` is not used by any page, only its own test); `src/app/(app)/automations/[ruleId]/rule-editor.client.tsx:225` defaults a queue-message action to `channel: "whatsapp"` while `normalizedAutomationActions` (domain.ts:4833) rejects every channel except `email` with the retired-channel message; `src/features/settings/settings-sections.tsx:1130` forces `automationDeliveryMode: "sandbox"` and `domain.ts:13238` forces it again, yet `automations.ts:195` and `domain.ts:9003` still branch on `"live"`.
- What is wrong: even with the flag turned on, "Queue message" cannot be created from the editor (it defaults to the retired channel) and, if created through `email`, produces a `queued` message that nobody delivers while the screen reports it as queued. The page is "view only" with a "paused" banner and a "connected services" panel. It is not in the sidebar (`nav-config.test.ts` asserts that), but it is reachable by URL and appears in global search (`domain.ts:6216`, "Automation monitoring"). Two parallel implementations of "run a rule": `automations.ts evaluate` (cron) and `domain.ts executeAutomationCandidate` (run now).
- Who is affected: a gym that finds the page sees a paused feature; staff who see "queued" assume a message goes out.
- Proposed change: for launch, remove the search entry (domain.ts:6216) so the page is not discoverable; leave the route. After launch, either delete the whole feature (`convex/automations.ts`, `messagingQueue.ts`, `messagingWorker.ts`, `messagingMode.ts` compat code, the `domain.ts` automation commands, the `/automations` screens, `renewalDeliveries` non-staff-task channels) or rebuild around the working email path: one executor shared by cron and run-now, `queue_message` calls `enqueueOperationalEmail` directly, no `messageDelivery` table.
- Owner decision needed: yes. "Cut Automations entirely, or keep it for a later email-only version?" My recommendation is cut: the only working actions (create task, notify manager) duplicate the renewal call tasks and Today queue.
- Size: S for hiding from search; L for removal
- How to verify: global search for "automation" returns nothing; grep shows no importer of the removed modules; `pnpm convex:codegen` clean.

### MSG-07 The 15-minute automation cron ignores the pause flag
- Kind: Fix before launch
- Confidence: Verified (cron and code); Likely (whether any production rule exists)
- Where: `convex/crons.ts:6` (`evaluate` every 15 min), `convex/automations.ts:181-243` (no check of `RIVET_AUTOMATIONS_LIVE`; only `organization.status`), versus `domain.ts:172-183` (only user-triggered operations are blocked).
- What is wrong: any `automationRule` with `enabled !== false` in any gym runs on its own and creates tasks, `messageDelivery` rows and manager notifications even though the product says automation is paused. Rules cannot be created while paused, but any created before the pause, or seeded (`convex/seed.ts:270` seeds one enabled "Renewals - 7 days" rule, which is a dev seed), would run. It also scans every organization's `automationRule` rows each quarter hour.
- Who is affected: any gym with a legacy rule gets unexplained tasks; every deployment pays a recurring scan for nothing.
- Proposed change: early-return from `evaluate` when `process.env.RIVET_AUTOMATIONS_LIVE !== "true"` (or remove the cron if MSG-06 is cut). Check Production for `automationRule` rows (platform tool or a read-only Convex query) before launch.
- Owner decision needed: no
- Size: S
- How to verify: Convex test with an enabled rule and the flag unset: `evaluate` returns zero executions.
- Verification: Confirmed
- Verifier notes: crons.ts:6 runs `internal.automations.evaluate` every 15 min; automations.ts:181-215 never reads RIVET_AUTOMATIONS_LIVE (only domain.ts:173 does). Note: automations.scheduler.test.ts:29-60 calls evaluate with the flag unset and expects it to run, so that test must change with the fix. Whether Production has rules must be checked by hand.

### MSG-08 Support emails to gym staff are gated by the member-email switchboard
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:283` (`support_acknowledgement`, `support_reply`, `support_resolved` are in `GYM_CONTROLLED_OPERATIONAL_EMAIL_KINDS`); `convex/operationalEmail.ts:357-363`; senders at `domain.ts:10851`, `:11120`.
- What is wrong: a reply or resolution from RIVET support to the gym's staff member is not mandatory mail. It is suppressed unless the owner confirmed settings and ticked "support reply" (see MSG-01), and the owner can switch off RIVET's support replies. The settings screen describes these as "gym-controlled member service email types" (error text at domain.ts:13247), but they go to staff.
- Who is affected: a gym waiting on a support answer that was emailed to nobody; the in-app notification (`insertOperationalNotification`) is the only signal.
- Proposed change: move the three support kinds to `MANDATORY_PLATFORM_KINDS` (both copies: `operationalEmail.ts:50` and `domain.ts:284`) and out of the owner's checkbox list, keeping their in-app notice.
- Owner decision needed: no
- Size: S
- How to verify: Convex test: support reply for a gym with no email settings row is queued (not suppressed).
- Verification: Confirmed
- Verifier notes: domain.ts:283 lists the three support kinds as gym-controlled; operationalEmail.ts:359-361 suppresses them without owner confirmation; senders at domain.ts:10851 and :11120 go to staff. Correction: the mandatory copy in operationalEmail.ts is at line 57 (not 50); domain.ts:284 is right.

### MSG-09 Retired-channel scaffolding is still everywhere
- Kind: Simplification
- Confidence: Verified
- Where: `convex/messagingQueue.ts` (no importer; only `messagingQueue.test.ts`), `convex/messagingWorker.ts` (no-op compat; only its test), `convex/messagingMode.ts` (`resolveMessagingMode` always `off`, `routeMessage` always `drop`, still imported by `automations.ts`, `domain.ts`, `messagingTemplates.ts`, the mock), `convex/renewalJobs.ts:140-146` (cancels any non-`staff_task` delivery), `convex/followupAssist.ts:1-10` imports consent/quiet-hours helpers from `renewalPolicy` for channels that no longer exist, `convex/marketing.ts` (`normalizeMarketingChannel` returns `"whatsapp"` by default), `messageDelivery` and `renewalDeliveries` channel enums. `src/features/crm/whatsapp-handoff.tsx:19` imports from `../../../convex/followupAssist` into a client component.
- What is wrong: dead and compat modules keep alive a vocabulary (whatsapp/sms channels, sandbox/allowlist/live for messaging, quiet hours) that the product no longer has, and make the real email path harder to read. Retired Jev code, by contrast, is fully gone (grep for `jev` across `src`, `convex`, `e2e`, `scripts` finds only docs).
- Who is affected: the next engineer; reviewers looking for what actually sends mail.
- Proposed change: after launch, delete `messagingQueue.ts`, `messagingWorker.ts` and tests, drop the unused `_generated/api.d.ts` entries via `pnpm convex:codegen`, keep only the helpers `followupAssist` really uses (move `toE164`, templates into a `crm/` module), and remove the `"whatsapp"|"sms"` channel union once no stored rows need it (a migration, so after launch).
- Owner decision needed: no
- Size: M
- How to verify: `pnpm typecheck` and the Convex test suite after deletion; `grep -rn "messagingQueue\|messagingWorker" convex src` is empty.

### MSG-10 AI surface is large; launch with all of it off
- Kind: Simplification
- Confidence: Verified
- Where: `convex/ai*.ts` (about 4,500 lines), `src/lib/ai/**`, `src/features/assist/**` (22 files), `src/features/ask-rivet/**` (18 files), 15 capability keys (`src/lib/ai/capabilities.ts:109`), 7 playbooks (same file, 87-93), crons `convex/crons.ts:15-19`, twelve assistance tables. Docs: `CURRENT_STATE.md` ~line 529 and ~594 ("Keep assistance off ... until AI-5.6, AI-6.5, AI-6.6 and AI-7.7 have live evidence").
- What I verified about safety (so nobody re-checks): availability row defaults to off per gym (`aiPolicy.ts platformAvailable`: `Boolean(row?.available)`); platform stop (`globalStopped`); `adapterConfig` is `off` unless `RIVET_AI_MODE` is set; live mode spends nothing without `RIVET_AI_MAX_MONTHLY_COST_MICROS` (`model.ts budgetBlocked`); every chat send, retry and turn re-checks the cap (`aiChatOps.ts:203,254`, `aiChat.ts:77,165`); chat reads run as the signed-in person; only three write actions exist (renew, freeze, early unfreeze) and each needs a confirm click, a stale-basis check, `memberships.sell`/`memberships.freeze`, and writes a normal audit plus `ai.chat.action.confirm`; standing instructions re-check the owner's access each slot and self-revoke; no external delivery is possible through agents (`capabilities.ts:139`). Model failure returns a typed category (`model_unavailable`, `model_timeout`, `ai_off`) with no retry inside a write; no key means `model_unavailable`.
- Residual risks (not blockers): per-gym cap is the same global number for every gym and plan (no per-plan or per-gym override, no billing of AI to the gym); chat concurrency per gym is not limited, so several simultaneous questions can each pass the pre-check and overshoot a $5 month by a few calls; Wazen answers are free text in the person's language and are not marked as unverified beyond the product copy (I found no "can make mistakes" string); `RIVET_AI_MODE=fixture` in Production would show canned answers as real, so make sure it is never set there.
- Proposed change: before launch confirm in Convex Production (names only: `pnpm convex:env:names -- --prod`) that no gym has `aiAvailability.available = true` except an intended pilot, and add one visible "Check important facts before acting" line to the Wazen panel. Do not enable for customers until the live acceptance items pass.
- Owner decision needed: yes. "Do any gyms get Ask RIVET at launch? If not, say so on the pricing/feature pages."
- Size: S
- How to verify: `ai.platform.availability` list shows only intended gyms; the launcher (`src/features/ask-rivet/launcher.tsx:31`) is absent for any other gym.

### MSG-11 Overlap and what to hide
- Kind: Simplification
- Confidence: Likely (judgement based on code read)
- Where: `src/features/brief/needs-attention.tsx` plus `convex/operatingBrief.ts`; Today queue (`src/lib/dashboard/today-queue`); `src/features/followup/**`, `convex/followupAssist.ts` (deterministic, not AI); `src/features/assist/**` (AI); `src/features/ask-rivet/**` (AI); `/crm/queues` (at-risk + renewals).
- What is complicated: "assist" in a file name does not mean AI: `followupAssist.ts`, `branchOpsAssist.ts` and `operatingBrief.ts` are plain rules. The dashboard shows "Needs attention" sentences (`operatingBrief`) built from the same items as the Today list below it (the file's own comment says so), and `/crm/queues` shows the same renewals and at-risk members a third time. Four names (assist, ask-rivet, brief, followup) for three things.
- What I would hide at launch: (1) all AI (assist and Ask RIVET) by leaving availability off, which already hides launcher, settings section and member surfaces; (2) Automations (search entry, MSG-06); (3) pick one of "Needs attention" or the Today list on the dashboard, not both, once the owner decides which is the daily screen. Keep: manual WhatsApp handoff, lead and member contact logging, renewal call tasks, `/crm/pipeline`, trial requests, operational email.
- Proposed change: no code change needed for (1); small removals for (2) and (3).
- Owner decision needed: yes. "Which is the daily screen: Today list or Needs-attention sentences?"
- Size: S
- How to verify: sign in as owner of a normal gym and confirm no AI entry, no Automations in search.

### MSG-12 Smaller verified items
- Kind: After launch
- Confidence: Verified
- `convex/membershipJobs.ts:77-80` loads all membership records of every active gym with `.collect()` every hour; `convex/domain.ts:4663` loads every `trialBooking` of every gym to find one customer's open request; `notifyPlatformAdmins` (`convex/notificationDelivery.ts:50`) scans the whole `users` table. Fine at launch scale; use indexes (`by_organization_status`, a per-customer index) before about a few hundred gyms.
- `src/features/settings/settings-sections.tsx:1131` defaults `quietHoursEnd` to `"07:00"` while the server default is `"08:00"` (`domain.ts:168`, `automations.ts:195`); harmless while automations are paused, wrong if they return.
- `operationalEmailContent` `trial_status` and other kinds use one fixed body per kind; the `templateVersion` such as `trial-cancelled-v1` is not used for content (covered by MSG-03).
- Operational notifications have no cleanup cron (only some carry `expiresAt`); the table grows.
- Owner decision needed: no. Size: S each.

## Unverified leads

- Whether the Production Resend webhook (`RESEND_WEBHOOK_SECRET`) is configured: the settings screen shows "webhook not set" when it is not (`domain.ts:6990`), and without it bounces and complaints never reach `operationalEmailSuppressions`, so bad addresses are retried and each retry counts against the gym's monthly quota. Check the Settings -> email screen on a Production gym.
- Whether walk-in members (created by staff, no RIVET customer account) can reach the portal the emails point to; the linking flow was not traced (`customerMembership` inserts at `domain.ts:3932`, `:9377`). If they cannot, MSG-03's "Sign in to RIVET" wording is wrong for them.
- Existing Production `automationRule` rows (MSG-07), and whether any `messageDelivery` rows sit in `queued` (a read-only count by status would tell).
- I did not read `convex/ai.ts` (1,002 lines), `aiActions.ts`, `aiPlaybooks.ts` line by line or the member-facing AI surfaces; the cross-gym question was answered through the shared actor/domain-read path and the `chat` tools only. A focused read of `ai.ts` write paths (`class.book`, `task.create_*`, `shift.propose_variance_review`) for permission and tenant checks is worth an hour if any gym will get playbooks.
- Platform operations that email gym owners (invoice issued, past due, suspension) were not traced end to end; `docs/19` says automated reconciliation emails depend on a separate flag that was absent in Production.

## What looked solid

- Email mode gate: `emailMode.ts` and `processDue` (`off` drops, `sandbox` redirects with a subject marker, `allowlist` is a strict recipient gate, `live` sends); unrecognised values fall back to off; every mode is recorded on the attempt.
- Language: member mail resolves the recipient's own language, then the gym default (`resolveRecipientLanguage`), captured at queue time so retries keep it; gym-addressed mail uses the gym's chosen language, never the operator's.
- No duplicate sends: delivery `dedupeKey` is unique (`by_dedupe`), Resend `Idempotency-Key` carries it, leases (`LEASE_MS`) with a token check in `recordAttempt`, reminders keyed on membership and end date; receipts keyed on receipt id; card-paid email keyed on the Polar order id.
- Recipient safety: member email comes from the authenticated identity or the member record; recipient is validated by regex and checked against a global bounce/complaint suppression table, which hides the other gym's detail (`publicSuppressionReason`).
- Quota: member kinds reserve a monthly allowance in the gym's `Asia/Amman` month, defer rather than drop when exhausted, and sandbox/allowlist drops do not consume it.
- Consent: nothing sends marketing; service mail carries no unsubscribe line by design; the old marketing logic fails closed (`marketing.ts`: unknown preference is suppressed); a lead's do-not-contact is audited (`leads.contact_preference`).
- WhatsApp handoff: logs only when the popup opened, never claims delivery, keeps the draft on a failed log, builds the draft in the recipient's language.
- CRM server checks: `crm.write` / `crm.assign` / `memberships.sell` enforced in `domain.ts`; tenant isolation through `recordOf` and forced `organizationId`; follow-up tasks resolved when a contact is logged.
- Jev: nothing remains in `src`, `convex`, `e2e` or `scripts`; only docs mention it.
- AI gates and confirm cards as listed in MSG-10.
