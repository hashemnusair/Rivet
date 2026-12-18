# Public site, Arabic, wording and release readiness: pre-launch review

## Verdict
The public site and its pricing are in good shape: every price, limit, onboarding fee, annual discount and support-hours claim on `/` and `/ar` is built from the same plan catalogue as the product, English and Arabic landing text have the same facts, anchors and links all resolve, and the Arabic/English message files are held in parity by tests. The real launch risk is operational, not visual. Backups have never been restored, nobody would be told at 3am that the hourly billing job, the email queue or a server error is failing (no error reporting; one uptime ping on `/api/health` is the only alarm), a push to `main` deploys to Production without waiting for CI, and the main "Request a demo" button alerts nobody by email. Fix REL-01 to REL-05 before real gyms depend on RIVET; the rest can follow in the first weeks.

## Journeys traced
- Landing -> pricing -> signup: `src/app/page.tsx`, `components/marketing/landing.tsx`, `sections.tsx` (Pricing, WebsiteOffer, Questions), `lib/public/pricing.ts` (DEFAULT_PUBLIC_PRICING_PLANS vs `convex/planCatalogue.ts`), `components/public/public-plan-copy.ts`, `lib/i18n/messages/{en,ar}/landing.ts` and `publicCompletion.ts`. Numbers checked against docs/14: Basic 49 / Pro 199 JOD, onboarding 75 / 150, 300 members / 5 staff / 900 emails (Basic), annual = 12 x monthly x 0.95 (558.600 and 2,268.600), first payments 124 / 349 / 633.600 / 2,418.600. All match.
- Landing "Request a demo" -> `components/marketing/enquiry.tsx` -> `ConvexGymOSApi.requestDemo` -> `convex/gymApplications.ts:108 requestDemo` -> `demoRequests` row + `notifyPlatformAdmins` (in-app only) -> `/platform/applications?demos=1`.
- Gym application email path for comparison: `gymApplications.ts:~480-520` (`RIVET_APPLICATION_RECIPIENTS`, applicant confirmation).
- Public metadata and crawling: `app/page.tsx` generateMetadata, `app/ar/page.tsx`, `robots.ts`, `sitemap.ts`, `lib/routing/crawler-policy.ts`, `manifest.webmanifest/route.ts`, `public/sw.js`, `app/offline/route.ts`, `not-found.tsx`, `error.tsx`, `terms`, `privacy`, `lib/legal/legal-versions.ts`, `lib/rivet-contact.ts`.
- Release path: `.github/workflows/ci.yml`, `live-documents.yml`, `apps/web/vercel.json`, `package.json` build script, `scripts/validate-vercel-env.mjs`, `convex/crons.ts`, `convex/subscriptionReconciliation.ts`, `convex/http.ts`, `src/app/api/health/route.ts`, docs/12 (runbook, env table, Phase A), docs/13, docs/19.
- Arabic: `docs/arabic/verify-lock.py` (PASS, 247 decisions, revision 607), `messages.test.ts` (key parity, placeholder parity, raw-English-in-Arabic scan).

## Findings

### REL-01 Backup and restore have never been proven
- Kind: Launch blocker
- Confidence: Verified
- Where: `docs/12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md:210-282` ("nothing here has been rehearsed yet"; restore rehearsal "open"); docs/12:2534 (`- [ ] Confirm the 8 August 2026 production backup/export still exists or create a fresh backup`); `docs/13_PRODUCT_AND_OPERATIONS_TODO.md:33` (item 4, filed under "Launch blockers"); `CURRENT_STATE.md:577` ("full backup recovery remain open"), `:755`.
- What is wrong: the only recovery test is a local one that copies selected tables for one synthetic gym into a fresh in-memory DB (`convex/domain.money-staff-matrix.test.ts`). The runbook itself says "It gives no recovery-time estimate" and the "snapshot and file restore rehearsal ... remains open". Nothing in the repo says whether Convex Production has automatic scheduled backups (plan-dependent); the documented method is a manual dashboard export.
- Who is affected: every gym. A bad migration, a mistaken tenant purge or a provider incident after real payments are recorded has no tested way back, and the runbook's last resort ("a snapshot restore ... loses everything written since") has never been timed.
- Proposed change: (1) In the Convex dashboard confirm whether automatic backups are on for `descriptive-meerkat-589` and their retention; if not, upgrade or schedule a manual export cadence (daily during the first month) and write the owner of that task into docs/12. (2) Run the rehearsal in docs/12:243-257 once into a non-production deployment, record snapshot time, size, restore duration and what did not come back (files). (3) Tick docs/13 item 4 and docs/12 line 2534 only with that evidence.
- Owner decision needed: yes: which Convex plan / backup cadence (cost).
- Size: M
- How to verify: a dated entry in CURRENT_STATE with snapshot time, restore duration and the checked screens (member count, a payment and receipt, today's dashboard, activity log).
- Verification: Confirmed
- Verifier notes: docs/12:212 'nothing here has been rehearsed yet', :252 restore rehearsal open, :2534 unchecked, docs/13:33 item 4 open, CURRENT_STATE.md:577 and :5827 'isolated backup restore not verified'. Manual exports exist (CURRENT_STATE.md:6146, 8015-8020) but none restored. Owner must check by hand in the Convex dashboard whether scheduled backups are on and run the rehearsal. Kind stays Launch blocker.

### REL-02 Nobody would be told at 3am that billing, email, webhooks or server errors are failing
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/telemetry.ts` (only `console.error("[rivet.server.error]")`), `src/app/error.tsx:11-15` (client error only `console.error("[rivet.client.error]")`), `src/app/api/health/route.ts`, `convex/crons.ts`, `convex/subscriptionReconciliation.ts:511-532`, docs/12:220-232 ("Watching"). No Sentry or log drain exists anywhere (grep of src, convex, docs).
- What is wrong: the only automatic alarms are (a) UptimeRobot on `/api/health` (checks that the web app and one trivial Convex query answer, nothing else), and (b) the GitHub "Live document check" (nine pages, daily and after each Production deploy). Nothing detects: the hourly `reconcile` job throwing (it would simply not run, so no renewal invoices, reminders, past-due or suspensions); the 1-minute `operationalEmail.processDue` queue backing up or the Resend webhook failing (bounces then are not suppressed); an invoice or receipt email stuck failing; a spike of `[rivet.server.error]` after a release; browser errors on the real devices of gym staff. The runbook lists "watch the Convex dashboard" as the method, which is a person looking, not an alert. Convex dashboard logs are short-lived.
- Who is affected: gyms silently not invoiced or suspended on time (or, worse, wrongly), members not receiving receipts, support learning of an outage from a gym owner.
- Proposed change: (1) Add a cheap heartbeat: have `reconcile` and `processDue` write a `lastRunAt` (and a failure count) to one platform row, and make `/api/health` (or a second `/api/health/jobs` URL for a second UptimeRobot monitor) return 503 if reconcile has not run in 3 hours or the oldest `queued` operational email is older than 30 minutes. (2) Turn on Convex log streaming or a minimal error sink (Sentry free tier) for `[rivet.server.error]` and `[rivet.client.error]`, with the existing redaction. (3) Add a second email recipient to the UptimeRobot alert so a single inbox is not the only path; consider a text/phone alert for the 9-21h support window. (4) Document each alarm and who answers in docs/12 "Watching".
- Owner decision needed: yes: which provider for error reporting (data stays redacted; cost) and who is on call.
- Size: M
- How to verify: stop the reconcile cron in a test deployment (or fake an old `lastRunAt`) and see the monitor email arrive; throw a test error in a dev function and see it in the sink.
- Verification: Confirmed
- Verifier notes: convex/telemetry.ts only console.errors; app/error.tsx:11-15 only logs; no Sentry or log drain in src, convex or package.json (grep). reconcile (subscriptionReconciliation.ts:511) and processDue have no heartbeat. Whether UptimeRobot or Convex log streaming exists is a Production fact the owner must check.

### REL-03 "Request a demo" (the main call to action) alerts nobody by email and the requester gets no confirmation
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/gymApplications.ts:108-139` (requestDemo: inserts `demoRequests`, calls `notifyPlatformAdmins` only); `convex/notificationDelivery.ts:42-45` (in-app `operationalNotifications` rows only); compare `gymApplications.ts:~490-520` where real applications enqueue emails to `RIVET_APPLICATION_RECIPIENTS` and to the applicant. Landing promise: `lib/i18n/messages/en/landing.ts` `outcome: "We'll contact you by email to agree on a time."` (Arabic same, `ar/landing.ts` `outcome`).
- What is wrong: a demo request creates a bell notification for platform admins and a row under `/platform/applications?demos=1`. If no admin has the console open, the lead waits until someone looks. The requester receives no acknowledgement email. Duplicate submissions within 24 hours silently return the same "received" result.
- Who is affected: every prospect who uses the primary landing button (header, hero, closing section); lost leads and a first impression of silence.
- Proposed change: in `requestDemo`, enqueue `operationalEmail.enqueue` to `RIVET_APPLICATION_RECIPIENTS` (kind `demo_request_internal`) using the same pattern as gym applications, and a short acknowledgement to the requester in their language. Add tests next to the existing demo tests.
- Owner decision needed: no (the landing copy already promises email contact).
- Size: S
- How to verify: convex-test that a demo request enqueues two emails; on an isolated fixture submit once and check the sandboxed mail log (docs/12 step 1).
- Verification: Confirmed
- Verifier notes: gymApplications.ts:131-137 inserts demoRequests and calls notifyPlatformAdmins, which only inserts in-app operationalNotifications (notificationDelivery.ts:41-45); no email to requester or RIVET. Landing copy en/landing.ts:161 promises email contact. Existing test (gymApplications.email-queue.test.ts:232-238) pins only the row, not email.

### REL-04 One bad gym record can stop renewal billing and suspensions for every gym, with no alert
- Kind: Fix before launch
- Confidence: Likely (read code; no failing record exists today)
- Where: `convex/subscriptionReconciliation.ts:511-531`: `const organizations = await ctx.db.query("organizations").collect(); for (...) await reconcileOrganization(...)` inside one `internalMutation`; no per-gym try/catch; `crons.ts` runs it hourly. Production switch `RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED=1` since 26 Nov (docs/12 env table).
- What is wrong: a Convex mutation is atomic, so an exception for any one organization (bad plan row, missing owner, a bug in the new card/lockout branches `keepCardSubscriptionInStep`, `enforceCardLockout`) rolls back the whole run for all gyms, every hour, and only an unalerted log line shows it. The same single-transaction shape also hits Convex per-transaction read/write limits as gym count grows (each gym does several indexed reads and may insert an invoice, email and audit row). The 15-minute `automations.evaluate` (`convex/automations.ts:184`) uses the same "collect every organization" shape.
- Who is affected: all gyms (late or missing invoices, wrong suspension timing) as soon as one gym's data trips the code; most likely during the first weeks as new card and manual-payment rules meet real data.
- Proposed change: make the cron an action/mutation fan-out: one internal mutation lists organization ids, then `ctx.scheduler.runAfter(0, internal.subscriptionReconciliation.reconcileOne, {organizationId})` per gym, each wrapped so a failure is recorded (`subscriptionReconcileFailures` or an audit row + the heartbeat in REL-02) without blocking the rest. Keep the summary counts for the preview.
- Owner decision needed: no
- Size: M
- How to verify: test with two gyms where one throws in `reconcileOrganization`; the other still gets its invoice; the failure is visible to the heartbeat.
- Verification: Confirmed
- Verifier notes: subscriptionReconciliation.ts:511-531: one internalMutation loops every organization with no try/catch (grep finds none in the file), so one throw rolls back the whole run. Likely confidence is fair since no failing record is known.

### REL-05 Arabic exists only if a build-time flag is set, and the Production build check does not require it
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/lib/i18n/config.ts:7-25` (`env.flag === "1" || env.demoAuthBypass || !env.convexUrl`); `scripts/validate-vercel-env.mjs` (no `NEXT_PUBLIC_RIVET_ARABIC` in its required list; grep returns nothing); docs/12:10 ("Preserve `NEXT_PUBLIC_RIVET_ARABIC=1`"). The comment still says "Arabic stays hidden from real customers until the founders' terminology list is applied", which was done on 3 October.
- What is wrong: if the variable is dropped from Vercel (new project, env copy, "rotate all env vars") the next build silently ships English only: no language switch, `/ar` renders English, Arabic gym staff and members lose their language, and no test or check fails (the CI build uses the mock path where the flag is forced on).
- Who is affected: all Arabic-reading staff and members; hard to notice because the English site looks healthy.
- Proposed change: preferred: delete the flag (Arabic is approved and shipped) so `ARABIC_ENABLED` is always true, update the comment and docs/12:10. Minimum: add `NEXT_PUBLIC_RIVET_ARABIC` to the Production required list in `validate-vercel-env.mjs` and its test.
- Owner decision needed: no (confirm Arabic is meant to be on for everyone)
- Size: S
- How to verify: `validate-vercel-env.test.mjs` case; or unit test that `ARABIC_ENABLED` is true with an unset flag and a Convex URL.
- Verification: Partly right
- Verifier notes: config.ts:7-25 and no mention in validate-vercel-env.mjs (grep) are confirmed. Corrections: the docs line is docs/12:8 (also :1122), and docs/12:1122 says to keep the production gate unchanged until explicit authorization, so deleting the flag is an owner decision; the minimum option (require the variable in the Production check) is safe. Owner must check by hand that Production Vercel has NEXT_PUBLIC_RIVET_ARABIC=1 (docs/12:1114 says it did).

### REL-06 A push to `main` deploys to Production before CI finishes, and nothing guards frontend/backend order
- Kind: Fix before launch
- Confidence: Verified
- Where: `apps/web/vercel.json` (no `ignoreCommand`, no CI dependency; only a stale `codex/pilot-correctness` entry); `.github/workflows/ci.yml` (runs in parallel on push to `main`; nothing deploys Convex); docs/12:2571 (`- [ ] After release verification, protect main with pull requests and required static/codegen checks`); docs/12:348-370 (auto-deploy restored 29 Oct), memory rule "push straight to main".
- What is wrong: CI is advisory. A red commit is live within minutes; the only post-deploy tripwire is `live-documents.yml` (nine pages, signed out). The Convex backend is released by hand (`pnpm convex:deploy`), so a frontend commit that calls a new Convex function goes live against an old backend until someone remembers; there is no automatic check that the deployed backend has the functions the deployed frontend calls. The known 25 November outage (HTTP 500 on every page for two days) is the example the repo already learned from.
- Who is affected: all users during any window between a bad push and its rollback.
- Proposed change: (1) Cheapest: in Vercel set "Ignored Build Step" / "Require CI to pass" (Vercel Git settings, deployment checks) so Production waits for the GitHub CI check; (2) add a `deploy-order` smoke to `live-documents.yml`: after Production deploy call a read-only Convex query that returns a `backendVersion` constant and fail if it is older than the frontend's expected value (a one-line constant in `convex/health.ts` and in the web build); (3) enable branch protection on `main` for the typecheck/unit/build jobs even if pushes stay direct for the owner (allow admin bypass).
- Owner decision needed: yes: is the owners' habit of direct pushes to `main` to remain without a CI gate?
- Size: S for (1) and (3), M for (2)
- How to verify: push a deliberately failing test on a throwaway branch and confirm Vercel does not promote; check the health version mismatch fails the workflow.
- Verification: Intended behaviour
- Verifier notes: Auto-deploy of main is a documented decision by Hashem (docs/12 'Git automatic deployments restored - 29 October 2026': Ignored Build Step unset, pushes to main deploy Production) and docs/12:2571 already lists branch protection as open. Facts check out (vercel.json has no ignoreCommand; only a stale `codex/pilot-correctness` entry, while docs claim `deploymentEnabled: true`). The residual risks (red commit live, frontend before backend) are real but need an owner decision; keep the Kind but treat as a policy choice, not a defect.

### REL-07 The go-live checklists contradict each other, so nobody can tell what is verified
- Kind: Fix before launch
- Confidence: Verified
- Where: docs/12:2523-2571 (Phase A, ~20 unchecked boxes: Clerk issuer/secret, `ENTRY_PASS_SIGNING_SECRET`, pepper, `RESEND_API_KEY`, `RIVET_APPLICATION_RECIPIENTS`, `RIVET_EMAIL_MODE=allowlist`, "Confirm the 8 August backup", Clerk dashboard items, DMARC at `p=none`); docs/19:309-314 (Resend callback "[ ]", template review "[ ]", two weeks in allowlist "[ ]") versus CURRENT_STATE:1754 (Resend webhook created and secret saved 9 Nov), :1769 (DMARC now `p=quarantine`), and the live state "RIVET_EMAIL_MODE live since 10 Nov"; docs/13:1383 (`[ ] Resolve the Convex above-Free-plan-limit warning`) versus docs/13:1328 (`[x]`, resolved 14 Sep); docs/17 is still the August plan ("148 Vitest files / 913 tests") and says capacity is a hard gate.
- What is wrong: the same fact is open in one document and closed in another. Phase A also says `RIVET_EMAIL_MODE` should be `allowlist` while Production is `live`. A new owner or agent cannot use these as a go/no-go list.
- Who is affected: whoever signs the launch; risk of both skipping a real check and wasting time on closed ones.
- Proposed change: write one "Launch checklist" section at the top of docs/12 containing only items that are open today (the list under "Known open items" below is a starting point), each with owner and evidence link; mark the old Phase A and docs/19 boxes "superseded by the launch checklist"; add a banner to docs/17 and the stale docs/13 items saying historical.
- Owner decision needed: no
- Size: S
- How to verify: one list; every box either ticked with a CURRENT_STATE reference or open with a named owner.
- Verification: Confirmed
- Verifier notes: docs/12:2532 says RIVET_EMAIL_MODE should be allowlist while Production is live; docs/19:309-314 boxes open vs CURRENT_STATE.md:1754, 1769 done; docs/13:1383 open vs :1328 ticked. Documentation fix only, size S.

### REL-08 RIVET's own payment details may not be entered in Production
- Kind: Fix before launch
- Confidence: Likely (statement in CURRENT_STATE says "Not checked")
- Where: `CURRENT_STATE.md:909-911` ("Not checked: that RIVET's CliQ alias and bank details are entered in console -> Billing -> Where gyms pay (without them /billing tells the gym to contact RIVET)... Nobody has opened the banner or /billing on Production with a real sign-in since the switch"); docs/19:1017-1019; `BRAND_LEGAL` bank details intentionally empty.
- What is wrong: automatic renewal invoices have been on since 26 Nov. If the details are empty, every invoice email and `/billing` page asks the gym to "contact RIVET" to learn where to pay.
- Who is affected: every gym with an invoice; slows or loses the first payments.
- Proposed change: check console -> Billing -> Where gyms pay on Production (read-only) and the invoice PDF; enter CliQ alias, bank name and IBAN if empty; open `/billing` as a real owner once.
- Owner decision needed: no (founders hold the account details)
- Size: S
- How to verify: Production invoice PDF and `/billing` show the alias.
- Verification: Confirmed
- Verifier notes: CURRENT_STATE.md:909-911 says 'Not checked' and docs/19:1017-1019 says empty details make /billing tell gyms to contact RIVET. Repo cannot show whether Production has them; the owner must open console Billing, Where gyms pay, and an invoice by hand.

### REL-09 "Free website for the first 3 gyms" promises an undefined deliverable on the public pricing section
- Kind: Fix before launch
- Confidence: Verified
- Where: `sections.tsx:276-295` WebsiteOffer; `lib/i18n/messages/en/publicCompletion.ts:76-81` ("Ask for a custom website when you apply. The first {formatted} gyms we approve get it free. After that it costs {price}.", `{price}` default JD 150.000 from `convex/firstPayment.ts:9-11`); Arabic `ar/publicCompletion.ts:77-82`; docs/19:1037-1040 (open [decide]: "What the website includes (pages, domain, hosting, how long RIVET runs it, who edits it later)... The public copy promises no specifics"); docs/14 ("Website fulfillment itself remains an operator task").
- What is wrong: the page does promise a free "custom website" (shown only when the operator switch `websiteOffer.enabled` is on) and a JD 150 price afterwards, with no scope, domain, hosting or term. Both languages agree with each other, but not with the open decision that says no specifics are promised. Terms and agreement have no website clause (docs/19:1037).
- Who is affected: the first three gyms and whoever sells the website later (a dispute over what "custom website" meant).
- Proposed change: either switch the offer off in the console until the decision is made, or add one line of scope to the copy ("one-page website on a RIVET address") and a Terms/agreement paragraph; update en and ar together.
- Owner decision needed: yes: what exactly a gym gets for the website and for how long.
- Size: S
- How to verify: Production `/` pricing section either does not show the offer or shows the agreed scope in both languages.
- Verification: Confirmed
- Verifier notes: en/publicCompletion.ts:76-81 promises a free custom website and a price; docs/19:1037-1040 lists the scope as an open [decide] item with no Terms wording. Whether the offer switch is on in Production must be checked by hand.

### REL-10 The 404 and error pages show English to Arabic users
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/app/not-found.tsx:30-34` ("Page not found", "We could not find this page", "It may have been removed, or the link may be wrong. Check the address, or go back."); `src/app/error.tsx:21-26` ("This page could not open", "Your last action may already be saved. Check before you try it again.", "Reload page"). The other labels on the same pages use `t(...)`.
- What is wrong: six literal English strings in otherwise translated pages. The error page is the one a gym sees when something breaks, in the middle of a payment, so the message ("may already be saved") matters most there. Neither page offers a way to reach support.
- Who is affected: Arabic-speaking staff and members at the worst moment.
- Proposed change: add keys to `messages/en/common.ts` and `ar/common.ts` (`common.states.notFoundTitle`, `notFoundBody`, `errorHeading`, `errorBody`, `errorReload`), use them in both files, and add the support WhatsApp link (`RIVET_CONTACT.whatsappHref`) to `error.tsx`. Arabic wording needs a founder read per docs/arabic/STANDARD.md.
- Owner decision needed: no
- Size: S
- How to verify: `messages.test.ts` passes; render `error.tsx` with `?lang=ar` cookie in a unit test and assert no Latin text.
- Verification: Confirmed
- Verifier notes: not-found.tsx:30-34 and error.tsx:21-26 hold six hardcoded English strings (heading, body, 'Reload page' and the not-found trio) beside t() labels.

### REL-11 Developer wording reaches staff in error messages and a few busy screens
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/lib/i18n/messages/en/apiErrors.ts` (22 lines containing idempotency, persisted, snapshot, correlation, entitlement), e.g. `"thisIdempotencyKeyWasAlreadyUsedForADifferentPayment": "This idempotency key was already used for a different payment."`, `"thisGymHasNoConfiguredWorkspaceEntitlementPlan"`, `"workspaceNotEntitled": "Workspace module is not included in this plan: {modules}"`; `en/dashboard.ts:214` + `features/dashboard/reception-dashboard.tsx:117` ("Outstanding members"), `dashboard.ts:275` ("This reflects the current persisted records."), `communicationCompletion.ts:130` ("read the persisted conversation"). docs/22 word list: say "unpaid/owes", never outstanding, entitled, module.
- What is wrong: these break docs/22 rules 1, 4, 5 and the word list on the reception dashboard and in money error paths. Retried payments are the case most likely to show the idempotency error to a receptionist.
- Who is affected: second-language front-desk staff; they cannot act on "idempotency key".
- Proposed change: rewrite the 22 lines to what happened and what to do ("This payment was already recorded with different details. Check the receipt before trying again."); change "Outstanding members" to "Members who owe money"; remove the `noAlertsDetail` sentence or use "Nothing needs attention right now."; translate both languages together and re-run `messages.test.ts`.
- Owner decision needed: no
- Size: S
- How to verify: grep the two message dirs for the banned words returns nothing outside accounting screens.
- Verification: Confirmed
- Verifier notes: apiErrors.ts has 21 matching lines (not 22), e.g. :886 idempotency payment message and :1051 workspaceNotEntitled; dashboard.ts:214 and reception-dashboard.tsx:117 'Outstanding members'; dashboard.ts:275 and communicationCompletion.ts:130 'persisted'. Count is a nit.

### REL-12 Retired or switched-off code is still scheduled and shipped
- Kind: Simplification
- Confidence: Verified
- Where:
  - `convex/crons.ts:5,14-18`: five AI crons (1 min lease recovery, 5 min standing instructions, 15 min, hourly x2) run for every deployment while AI assistance is off for every gym (`convex/aiPolicy.ts` availability default "no row means no"). About 6,500 lines in `convex/ai*.ts` plus the Ask RIVET / Wazen UI.
  - `convex/crons.ts:4`: `automations.evaluate` every 15 minutes collects all organizations and their rules, while the Automations screen is `AutomationComingSoon` and `RIVET_AUTOMATIONS_LIVE` is not `true` (`convex/domain.ts:173`).
  - Arabic review room: `convex/arabicReview.ts`, `arabicReviewModel.ts`, `arabicReviewCatalog.json` (168 KB), 3 schema tables (`schema.ts:162-170`), `src/features/arabic-review/review-room.tsx` (1,023 lines), `src/app/platform/arabic-room`, and the public file `public/arabic-implementation-prompt.txt` (an internal agent prompt served at a public URL). All 247 decisions are locked (verify-lock PASS).
  - Retired messaging: `convex/messagingWorker.ts` (a stub returning `{processed:0, disabled:true}` "for already scheduled invocations"), `messagingQueue.ts`, `messagingMode.ts`, table `messagingWorkerState`, WhatsApp/SMS channel branches in `automations.ts:248`.
  - Web push: `public/sw.js` push handlers and `NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` in `components/pwa/member-pwa.tsx:44` while docs/13:75 lists push delivery as a later feature.
  - Mock-only API hooks (`src/lib/mock/MockGymOSApi.ts`): `dispatchDueStandingInstructions`, `getBehavior`, `reconcilePlatformSubscriptions`, `setMockCardPaymentsEnabled`, `simulateCardOutcome` have no Convex counterpart; fine as test hooks, but no gym-facing screen depends on them (the Convex class implements the rest of `GymOSApi`; `setBehavior` is a no-op).
  - `apps/web/vercel.json` `"codex/pilot-correctness": false` (dead branch entry).
- What is complicated: each is correct today but adds scheduled work, reads and review surface for features no gym can use. Convex read usage already caused a plan problem once (docs/13:1328).
- Proposed change: after launch, in separate small commits: delete the Arabic review room and its tables (after exporting the approved decisions, already in `docs/arabic/`), delete `public/arabic-implementation-prompt.txt` now, remove the messaging stubs once the Convex scheduler has no pending `messagingWorker.processDue` jobs, gate the AI crons behind a cheap "any gym enabled" early return or remove their registration until AI is accepted, and either delete `automations.evaluate` or early-return when `automationsGloballyPaused()`.
- Owner decision needed: yes for AI and automations: keep the code dormant, or remove until accepted?
- Size: M (each item S)
- How to verify: `pnpm typecheck`, `pnpm convex:typecheck`, `pnpm test`; Convex dashboard cron list shorter; no references to removed names.

### REL-13 Permanent flags and an env alias that can be deleted
- Kind: Simplification
- Confidence: Verified
- Where: `RIVET_OPERATIONAL_EMAIL_LIVE` (deprecated alias of `RIVET_EMAIL_MODE`, docs/12 env table; read in `convex/messagingMode.ts`/email code, grep shows ~15 reads), `NEXT_PUBLIC_RIVET_ARABIC` (REL-05), `RIVET_IN_BETA = true` constant (`lib/release/beta.ts`; intended, flips at general release), `RIVET_AUTH_EMAIL_PROVIDER` (Clerk to Resend relay: "optional and off", `app/api/webhooks/clerk-email/route.ts`; docs/19:299 says not a launch step).
- What is complicated: three ways to say "email is live" and a webhook route nobody will use at launch.
- Proposed change: remove the alias and its fallback, delete the Clerk email relay or leave it with a clear "unused" header; keep `RIVET_IN_BETA`.
- Owner decision needed: no
- Size: S
- How to verify: grep for removed names; email mode tests still pass.

### REL-14 Docs clutter that hides the live ones
- Kind: After launch
- Confidence: Verified
- Where: `docs/` has two files numbered 13 (`13_NEXT_IMPLEMENTATION_ROADMAP.md`, `13_PRODUCT_AND_OPERATIONS_TODO.md`) and two numbered 14; `docs/17` and `docs/11`, `02`, `04`, `10` are historical plans; `docs/12` is 2,830 lines with the live runbook at the top and a long history below; `CURRENT_STATE.md` is 9,597 lines; the top runbook says `#region` is a preserved landing anchor (docs/12:25) but no element has `id="region"` (the section is `#network`, `landing.tsx:302`).
- Proposed change: move closed history into `docs/history/`, keep one live checklist (REL-07), and either add the `#region` alias or drop it from the runbook.
- Owner decision needed: no
- Size: M
- How to verify: `docs/` root lists only living documents.

### REL-15 Health endpoint reports OK when Convex is not configured
- Kind: After launch
- Confidence: Verified
- Where: `src/app/api/health/route.ts:~20`: `if (!process.env.NEXT_PUBLIC_CONVEX_URL) return Response.json({ status: "ok", web: "ok", convex: "not_configured" ...})` with status 200.
- What is wrong: if that env var ever went missing at runtime the uptime monitor stays green. The Production build refuses to build without it (`validate-vercel-env.mjs:55`), so this is a low risk.
- Proposed change: return 503 for `not_configured` when `VERCEL_ENV === "production"`.
- Owner decision needed: no
- Size: S
- How to verify: extend `health/route.test.ts`.

## Known open items collected from the docs (still open as of 19 Dec 2026, with source)
Dropped as closed by later entries: Resend webhook configured (CURRENT_STATE:1754), DMARC `p=quarantine` (:1769), `RIVET_EMAIL_MODE=live` (10 Nov), reconciliation on (26 Nov), Convex over-limit resolved (docs/13:1328), Jev retired, Convex 1.48 secret-output patch.
1. Backup restore rehearsal and recovery time: docs/12:282, docs/13:33, CURRENT_STATE:577 (REL-01).
2. Edge/WAF rules for public forms, capacity check at pilot load, owners' confirmation of the runbook: docs/12:279-282.
3. Supervised two-device operating day; nothing clicked through on Production with a real sign-in: CURRENT_STATE:526-535, :1014; docs/13:42-52 (item 3).
4. Real-account acceptance (owner, reception, trainer, member), real Clerk path in a browser: docs/13:42, CURRENT_STATE:3663.
5. Counsel review of Terms 1.4 / Agreement 1.4 / Privacy 1.2 and the card paragraph; legal entity, registration, tax facts: CURRENT_STATE:140, docs/19:996-1008, docs/13:51-55 (item 5). `RIVET_CONTACT.legalName` is just "RIVET" (`lib/rivet-contact.ts`).
6. Card payments: switch on only after one test payment; Polar sandbox end-to-end (trial timing, period moves, product switch), refunds of double payments manual, not checked in a browser: CURRENT_STATE:198-208; `RIVET_CARD_PAYMENTS_ENABLED` absent in Production.
7. Arabic: founder review of card, legal and auto-pay strings; `docs/arabic/source-inventory.json` stale: CURRENT_STATE:140, :283-289.
8. Pilot gym rules and the 31-calendar-days convention for a 30-day plan ("verify that convention against the gym's register"): CURRENT_STATE:644-648.
9. Production payment details ("Where gyms pay"): CURRENT_STATE:909 (REL-08).
10. Website offer scope; whether owner signs the agreement before paying; 21-day grace; public promo codes: docs/19:1037-1047 (REL-09).
11. Email: template review in Arabic and English, two weeks in `allowlist` (superseded by going live), real-inbox checks of invoices/receipts/agreement copy in Gmail and Outlook: docs/19:311-314, docs/13:15-23.
12. AI (Wazen / Ask RIVET): decision sheet, budgets, live acceptance AI-2.7, 5.6, 6.5, 6.6, 7.7; stays off: docs/13:63-69, CURRENT_STATE:591-596.
13. Final UI acceptance, refreshed screenshot references (macOS 390px agreement reference stale since the 16 Dec Beta badge), member app on real iPhone and Android: docs/13:56-60, CURRENT_STATE:76-82.
14. Landing: scroll feel measured only in emulation, not on a real phone: CURRENT_STATE:60-66 (Hashem owns this area).
15. Cancel-request flow, late-payment banner, membership-cancel money question: not verified on Production or in a browser: CURRENT_STATE:830, :1010, :1014.
16. Sign-in: signed-in visitor on `www` passes through the dark `/login` page; member sign-up and invitation acceptance have their own finishing steps: CURRENT_STATE:1296-1305; live Convex timing and a real phone: :1448.
17. Hosted contention, identity and inbox checks for the operating day; hosted capacity not established: CURRENT_STATE:577, :755-758.
18. A paid day pass: "trial request" wording still used in trial emails; no online CliQ check: docs/13:75-80.

## Feature flags and env switches (launch value, and whether the code still needs it)
Intended Production values are from docs/12 env table (line ~2440-2470) unless noted.
| Switch | Intended launch value | Still needed? |
| --- | --- | --- |
| `NEXT_PUBLIC_DATA_MODE` | `convex` (enforced by `validate-vercel-env.mjs`) | Yes; fails closed |
| `NEXT_PUBLIC_RIVET_DEPLOYMENT_CLASS` | `preview` only for mock preview builds; never in Production. Not in docs/12 env table | Yes; add to docs |
| `NEXT_PUBLIC_RIVET_DEMO_AUTH` | unset (build refuses `1`) | Yes |
| `NEXT_PUBLIC_RIVET_ARABIC` | `1` | No, delete (REL-05) |
| `RIVET_EMAIL_MODE` | `live` since 10 Nov (docs/12 table still says allowlist) | Yes |
| `RIVET_EMAIL_ALLOWLIST`, `RIVET_EMAIL_SANDBOX_TO` | irrelevant in `live` | Yes, for staging/rollback |
| `RIVET_OPERATIONAL_EMAIL_LIVE` | deprecated alias | No (REL-13) |
| `RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES` | documented as global type allowlist | Check still read in `live` |
| `RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED` | `1` since 26 Nov | Yes until confident; then remove the off path |
| `RIVET_CARD_PAYMENTS_ENABLED` | absent until one test payment | Yes |
| `RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS` | absent, or the one test gym | Temporary; remove after rollout |
| `POLAR_*` (token, webhook secret, env, three product ids) | set only when card goes live | Yes |
| `RIVET_AUTOMATIONS_LIVE` | unset (paused) | Dormant (REL-12) |
| `RIVET_AI_*` (mode, key, budgets) | unset / assistance off | Dormant |
| `RIVET_ALLOW_DEMO_SEED` | never set in Production | Yes |
| `RIVET_PUBLIC_REQUEST_ALLOW_FALLBACK` | unset or 0 | Yes |
| `RIVET_PROVISIONING_FAULT_MODE` | unset; only works with `sk_test_` Clerk keys (`platformProvisioningAction.ts:21`) | Test hook; undocumented in env table |
| `RIVET_AUTH_EMAIL_PROVIDER` | unset (Clerk sends sign-in mail) | No (REL-13) |
| `NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` | unset | Dormant |
| `RIVET_IN_BETA` (code constant) | `true` until general release | Yes |
| Per-gym "gym rules" switches (advance renewal payments, sales without a trial, full balance before cancellation) | all start off | Yes |

## Unverified leads
- Whether the GitHub secret `CONVEX_DEPLOY_KEY` is set. The codegen drift and `_generated` checks in `ci.yml` (`HAS_CONVEX_DEPLOY_KEY`) are skipped with only a notice when it is absent; if it is missing, a new Convex module without regenerated types would not fail CI. Check Settings -> Secrets and the latest run log for the "skipped" notice.
- Whether Convex Production has automatic backups (REL-01) and what the current Convex plan limits are for function calls with the extra crons in REL-12.
- Does every operation inside the 10,000-line `domain.ts` dispatcher check a permission? `security.surface.test.ts` only verifies that each exported public function authenticates; the per-operation permission inside `queryData`/`mutationData` (`domain.ts:6267`, `:9532`) relies on convention plus `domain.authorization.test.ts`. A test that scans every operation name for a permission mapping would close this; the authorization reviewer should confirm.
- Whether `contact` details work: `hello@rivetjo.com` (Purelymail), `+962 77 837 8608` (tel and wa.me), `instagram.com/rivet.jo`. Format and wiring are correct in code; delivery was tested by Elias on 9 Nov per CURRENT_STATE:1771. A final send/receive test is cheap.
- Terms/Privacy contents beyond contact blocks (counsel pending). Privacy 1.2 (10 Nov) mentions "payment partners" only generically while card payments (Polar, US dollars, data to a US processor) are about to be offered; the processor named in the card text of Terms 1.4 is "payment partner". Counsel item.
- The 14 browser journeys skipped in CI need real Clerk/staging credentials; Clerk sign-in, invitation acceptance and the Resend/Polar webhooks have unit tests but no end-to-end run in CI.
- Google/Facebook-style link previews: `public/brand/rivet-social-preview.png` exists and metadata references it; not rendered by a real crawler here.

## What looked solid
- Landing pricing: prices, limits, onboarding, annual discount and first-payment lines derive from `planCatalogue` through `lib/public/pricing.ts`; a test pins the fallback table to the catalogue. No mismatch with docs/14. Terms say "applicable tax is excluded" and the landing says "before applicable tax".
- English/Arabic landing parity: same keys (test-enforced), same facts and support hours (Saturday to Thursday, 9 to 9 Amman) as `RIVET_CONTACT.supportHours`; every footer, menu and button anchor (`#journey`, `#operations`, `#pricing`, `#faq`, `#member`, `#accountability`, `#contact`, `#demo`) has a target; `/login/member/create`, `/customer/discover`, `/signup?plan=&interval=`, `/privacy`, `/terms` exist.
- Message catalogues: `messages.test.ts` enforces equal keys, equal `{placeholders}`, plural forms, no empty strings, no raw English in Arabic and no Arabic in English; `verify-lock.py` passes; grep of gym-facing `.tsx` found hard-coded English only in `error.tsx`, `not-found.tsx` and example placeholders ("Omar Khalil", "Life Fitness"); no `toast.*("English")` literals.
- Robots/sitemap/metadata: per-host robots (public site indexable, member app partial, everything else closed), canonical and hreflang, Open Graph and Twitter image, JSON-LD, noindex on offers/billing; manifest only on member pages; service worker caches only `/offline` and two images and refuses non-GET.
- Release safeguards: `pnpm build` runs env validation and the server-bundle check; Live document check after Production deploys and daily; safe Convex CLI wrapper tests; `pnpm audit --prod` and clean-worktree checks in CI; 141 Convex test files including authorization, money, tenant purge, Polar and invoice tests; `security.surface.test.ts` guards new public functions.
- Public abuse controls on the demo and application forms: honeypot, per-email and global rate limits, 24-hour de-duplication (`gymApplications.ts:116-130`).
- Production mock safety: `dataMode()` fails closed and `MockGymOSApi.unavailable.ts` replaces the mock in production bundles.
