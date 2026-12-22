# 12 — System Maps and Release Runbook

## Launch checklist

As of 19 December 2026 this is the go/no-go list. The [review](launch-review/2026-12-19/README.md) records the original findings. Record the date, responsible person, release revision and redacted results in [CURRENT_STATE](../CURRENT_STATE.md) before marking a check complete. Roles below describe who can verify each item. Founder assignments are pending.

- [ ] **Founders and release operator** · Confirm backup owner, cadence, retention, latest successful snapshot and acceptable data loss. Complete the [isolated restore rehearsal](#restore-rehearsal) and time recovery. [REL-01](launch-review/2026-12-19/REL.md#rel-01-backup-and-restore-have-never-been-proven)
- [ ] **Release operator** · Verify tenant capacity, public form limits, edge protection, operator MFA, redacted alerts and on-call routing. Exercise a test alert and confirm receipt. [Security review](launch-review/2026-12-19/SEC.md)
- [ ] **Engineering** · Reconcile unresolved launch findings, run CI on the exact release, check bilingual build, backend compatibility, rollback and post-deploy health. [Release review](launch-review/2026-12-19/REL.md)
- [ ] **Founders and pilot gym** · Verify real Clerk access for owner, reception, trainer and member. Complete a two-device operating day including receipt, refund, shift close, audit and membership date checks. [Pilot scenarios](13_PRODUCT_AND_OPERATIONS_TODO.md)
- [ ] **Finance owner** · In Production open platform console → Billing → Where gyms pay. Compare the approved CliQ alias and bank details with a current invoice PDF and the signed-in gym owner's /billing page. Record only pass/fail per surface. Resolve missing or mismatched details before collecting payments. [REL-08](launch-review/2026-12-19/REL.md)
- [ ] **Founders and counsel** · Confirm legal identity, tax, website offer, activation and suspension rules, Terms and Agreement 1.4, Privacy 1.2 and Arabic copy. [Commercial decisions](19_GO_LIVE_MESSAGING_EMAIL_LEGAL_PRICING.md)
- [ ] **Messaging owner** · Confirm service email defaults and verify bilingual receipts, invoices and agreements in controlled Gmail and Outlook inboxes, delivery callbacks and suppression. [Messaging review](launch-review/2026-12-19/MSG.md)
- [ ] **Hashem and product owner** · Verify mobile landing scroll, member app on iPhone and Android, refreshed visual references and bilingual acceptance. [UI backlog](13_PRODUCT_AND_OPERATIONS_TODO.md)
- [ ] **Billing owner, before enabling cards** · Exercise Polar sandbox renewal timing, plan changes, failures and duplicate handling. Confirm a single authorized pilot payment reconciles before broad rollout. [Billing review](launch-review/2026-12-19/SUB.md)
- [ ] **Product owner, before enabling AI** · Approve budgets and complete live acceptance. Keep disabled pending sign-off. [AI backlog](13_PRODUCT_AND_OPERATIONS_TODO.md)

## Release order (current rule)

This is the one current statement of the rule. Older dated sections below are history.

1. **The Convex backend is released first, the frontend second.** The backend is released by hand with `pnpm convex:deploy -- --yes` (review the guarded dry run first). Release it before the commit that needs it reaches `main`.
2. **A push to `main` deploys the frontend to Production** (since 29 October 2026). It does not wait for CI and it does not deploy Convex.
3. **After the deploy, run `pnpm --filter web check:live`.** It checks the main live pages for server errors and asks `/api/health` whether the backend is the one this web build expects. It fails on `backend_behind`.

The order check only works if a commit whose web app needs a new Convex function or field also raises `BACKEND_VERSION` in `apps/web/src/lib/release/backend-version.ts`.

## Operator tasks

**In the console, no developer needed:**

| Task | Where |
|---|---|
| Resend the owner invitation, or correct a wrong owner email, while it is still pending | Applications, open the application |
| Archive a gym (locks it out) and restore it | Gyms, open the gym. Archived gyms are listed at the bottom of Gyms |
| Waive the reactivation fee on an unpaid invoice | Billing, the invoice's menu |
| Clear a card payment marked for checking | Billing, the card payments to check |

**Still needs a developer.** Follow the secret-safe rules in `AGENTS.md` for every command. Try each step on a non-Production deployment first.

| Task | How | Who | Record |
|---|---|---|---|
| Delete a gym on request | `apps/web/convex/tenantPurge.ts`, using the [purge procedure](#fresh-start-removing-the-production-test-gyms-14-september-2026). Archive the gym and take a `convex export` first. The owner runs the destructive step, never an agent. | Developer with the owner present | Archive reason in the activity log, and the saved export |
| Give or remove operator access | Internal function `seed:grantPlatformAdmin` from the Convex dashboard (`platformAdmin: false` removes it). Then set the person's second factor in Clerk, and update `RIVET_OPERATOR_EMAILS` if it is used. | Developer with the owner's approval | Who and when, in the owner handoff |
| Export one gym's data when its owner cannot sign in | A gym owner who can sign in exports from the app. Otherwise take a `convex export` and filter it by that organization offline. | Developer | Who received the file |
| Repair an owner membership the console cannot | Internal function `accessMaintenance:repairApprovedOwnerMembership` | Developer | Audit event on the application |

## Verifying the December launch changes

These steps apply to the new build. They do not certify the currently deployed release.

1. After the backup check, confirm the intended revision passed CI and review the guarded Convex dry run for schema and index changes. Release the backend first. Wait for indexes to finish building before switching traffic to a client that needs them. On the web release, check `/api/health` for `deployOrder: in_step`. A healthy HTTP response with `backend_behind` still requires a release correction.
2. In the provider dashboard, preserve the existing approved operational email kinds. Confirm that `RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES` includes `demo_request_internal`, `demo_request_received_applicant`, `platform_payment_submitted_internal`, `platform_provisioning_failed_internal`, `platform_approval_unprovisioned_internal` and `platform_first_invoice_unpaid_internal` for the corresponding notifications. `demo_request_received_applicant` is limited in code: at most one acknowledgement per inbox per day and 40 a day in total (the constant `DEMO_ACKNOWLEDGEMENTS_PER_DAY` in `convex/gymApplications.ts`, which the owner may change). Past a limit the demo request is still saved and the operator is still notified; only the visitor's email is skipped. Review the monitored `RIVET_APPLICATION_RECIPIENTS` inbox and the optional `RIVET_PAYMENT_RECIPIENTS` override. The override routes all four operator alerts. A queued record marked suppressed does not reach an inbox. Check configuration **names only** from the CLI using `pnpm convex:env:names -- --prod`.
3. In an isolated environment, verify one demo confirmation, its internal copy, a payment notice, and a provisioning failure alert with controlled inboxes. Retry each request and check for duplicate mail and notifications. Confirm approved templates, language, actual delivery and callback status. In the original signup tab, amend a pending plan. In a fresh session, confirm the same contact details cannot change it or disclose its plan.
4. Add a second uptime monitor for `/api/health/jobs` and send a test alert to both designated responders. Confirm that billing has run at least once and email delivery is enabled where expected. A deliberately disabled job can report HTTP 200. Investigate `never_run` or `stale` in the billing cron, `failing` in the platform audit under `subscription.reconcile.failed`, and `backlog` in the operational email queue. Check the next scheduled run after resolving the cause. Never replay a payment to clear an alert.
5. Verify webhook delivery and suppression in the provider dashboard separately. The queue check cannot establish that callbacks are arriving. Decide on an error reporting service, confirm redaction with a synthetic event and record the responder, alert time and acknowledgement in [CURRENT_STATE](../CURRENT_STATE.md).

## Bot check on the public forms (Turnstile) · 19 December 2026

The gym application (`/signup`) and the demo request form can carry a Cloudflare Turnstile check. It is off until both values exist, so nothing breaks before the owners create the keys. The existing rate limits and caps stay in force either way.

| Variable | Local mock preview / CI | Isolated dev Convex (test) | Production Convex | Vercel / Next.js |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Unset: no widget (the mock data mode never shows it) | Unset | Never | Production: the widget's site key (public by design). Needs a redeploy because it is built into the page |
| `TURNSTILE_SECRET_KEY` | Unset | Optional, a Cloudflare test secret | Set in the Convex dashboard. While unset, verification is off | Never |

Steps for the owner:
1. In the Cloudflare dashboard, create a Turnstile widget (mode Managed) for the public hostname, for example `www.rivetjo.com`. Copy the site key and the secret key.
2. Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in Vercel (Production). Set the site key first, so the widget is never missing while the check is on.
3. Set `TURNSTILE_SECRET_KEY` in the Convex Production dashboard. Never through chat, a shell command or a file in the repository. Check with `pnpm convex:env:names -- --prod` (names only).
4. Redeploy the frontend, and the backend if it has not been released since this change (`pnpm convex:deploy -- --yes`).
5. Submit one test application and one demo request on the live site. Both should succeed. If the check cannot be reached, the forms refuse with "try again or email RIVET" (they fail closed). When the server cannot verify with Cloudflare, operators get a console notification (at most one an hour) and the Convex log shows `[rivet.public_challenge]`. A widget that never loads in the visitor's browser raises no alert; the visitor is told to reload or email RIVET. To switch the check off in an incident, remove `TURNSTILE_SECRET_KEY` in the Convex dashboard.

The secret is read only inside `convex/publicChallenge.ts` and sent only to Cloudflare. The browser token is the only visitor data sent. The Content-Security-Policy already allows `https://challenges.cloudflare.com`.

## Public site · 14 December 2026 · release procedure

The public host serves the root, `/ar`, signup and legal pages. The home
routes share signed-in routing, locale handling and a single Next.js page.
The existing account hosts and registration flows are unchanged. Preserve
`NEXT_PUBLIC_RIVET_ARABIC=1` for bilingual production builds. Keep the
per-request locale and authentication checks when configuring caches.

After explicit release authorization, release the additive Convex schema
and functions with the guarded `pnpm convex:deploy` workflow before
publishing the web build. No backfill or new provider settings are needed.
The existing signup mutation, invoicing and operational mail remain separate.
A web rollback can leave the new table in place.

1. On an isolated fixture, request a demo, retry once and check the single
   `demoRequests` row and admin notification. Identical requests within
   24 hours reuse the confirmation. No gym application or account is created.
   Only platform admins can read the inbox at `/platform/applications?demos=1`.
   Treat the names, emails and gym details as private contact information.
2. In mock mode, check the explicit unsent message. Never use a production
   contact or submit a live enquiry for smoke testing.
3. Check both languages, the photo controls and stack with reduced motion,
   the member directory, the annual plan link into signup and the existing
   signed-in handoff. Preserve inbound fragments including `#product`, `#day`,
   `#accountability`, `#network`, `#member`, `#pricing` and `#contact`.
4. From `apps/web` run `pnpm typecheck`, `pnpm convex:typecheck`, `pnpm lint`,
   `pnpm test` and `pnpm build`. Against an isolated mock build, run
   `PLAYWRIGHT_SERVER_MODE=start pnpm exec playwright test e2e/landing*.spec.ts e2e/two-plan-pricing.spec.ts e2e/page-motion.spec.ts e2e/public-experience.spec.ts e2e/arabic-browser-verification.spec.ts`.
   Set `PLAYWRIGHT_PORT` to reuse an already running local mock server.

## Pilot operating day · 13 December 2026

**Local candidate only.** This rehearsal uses generated records, simulated
identities and intercepted provider responses. It never needs a deployment
or an inbox. The earlier release history below still applies.

### If reception loses a confirmation

1. Keep the original tab, staff account and branch open. Do not ask for a
   second payment. In the payment, sale or renewal dialog, choose **Check
   saved result**. This only reads the outcome. Open the returned receipt
   or member profile and check the amount, member, term and branch.
2. If the check fails, keep the attempt pending. If nothing was found,
   verify the transaction list and cash or terminal record. When the
   original entry really is missing, retry the same details in that dialog.
   It reuses the original request ID even if a late first write arrives.
   A payment recorded here represents money taken separately at the desk.
3. On another device, after the tab is gone, or if storage is blocked,
   have the shift lead reconcile receipts, membership dates and the payment
   record first. The original request ID may be unavailable. Keep one
   numbered paper entry for unresolved collections. Assign one person to
   clear the list against the till before close. Escalate any discrepancy
   to the named support contact. Never enter another payment to fix a
   missing confirmation.

### Repeat the synthetic checks

Run these from the repository root. Leave provider evaluation disabled.

```sh
RIVET_AI_LIVE_EVAL=0 pnpm test
pnpm typecheck && pnpm convex:typecheck && pnpm lint
python3 -B docs/arabic/verify-lock.py
git diff --check
RIVET_LARGE_IMPORT_TEST=1 pnpm --filter web exec vitest run convex/domain.member-import.test.ts
RIVET_DASHBOARD_BENCH=1 pnpm --filter web exec vitest run --disableConsoleIntercept convex/domain.hot-paths.bench.test.ts convex/domain.dashboard-history.bench.test.ts
pnpm --filter web exec vitest run convex/domain.money-staff-matrix.test.ts convex/ai.chat.test.ts src/lib/ai/evals/chat.test.ts
```

The branch-day case in `domain.money-staff-matrix.test.ts` retries an
invitation after a delivery failure. Two desks try to open a shift. One
opens with 5 JOD. Sales creates a 50 JOD membership. Reception records the
cash and recovers one receipt after a repeated request. Two scans produce
one entry and one duplicate. The drawer closes at 55 JOD with zero variance.
The owner's branch report shows 50 JOD collected and one visit. The other
branch shows zero for both.

The test copies the selected tables for this scenario and a synthetic file
into a fresh in-memory database. It checks the restored timeline, audit,
staff access and language, linked file, shift, dashboard and payment replay.
Queues, provider accounts and the rest of the database are outside this
exercise. It gives no recovery-time estimate. The separate snapshot and
file restore rehearsal below remains open.

### Before the first live shift

- Confirm the candidate revision and the backend serving it. The backend
  needs the additive `by_org_type_member_occurred` index and `desk.outcome`
  query before the matching frontend ships. Verify visit summaries are
  ready (`member_visit_summary_v1`). Exercise the actual roster size,
  including members who rarely visit, during the busiest expected shift.
- On an approved test gym with synthetic data, repeat the day on two
  devices using distinct accounts. Verify invitations, member sign-in,
  receipts and reminders in controlled inboxes. Check the Arabic desk on
  a phone and desktop. Confirm manager, trainer, member and other-branch
  restrictions. Include a refund, manager review and a deliberate cash
  discrepancy. Record device, build, role, timings and totals.
- Name a lead and backup for migration, opening, closing and outages.
  Reconcile each branch's imported members, dates, exceptions, balances
  and history against the source before cutover. Confirm the gym's renewal
  convention, payment rules, hardware needs and fallback for entry. Keep
  the prior register available until the owner signs off the totals.
- Hold the switch if a payment is unexplained, access crosses branches,
  restoration is unproven or support is uncovered. Leave Wazen disabled
  for the pilot until its separate acceptance is signed off.

## A page can load and still be failing — 25 November 2026

From 23 to 25 November 2026 every Production page answered HTTP 500 with
Next's error document while looking normal in a browser, because the browser
rebuilds a page whose server render failed. Cause and fix are in
`CURRENT_STATE.md` (an application import of a Next.js internal file that
Vercel's functions cannot load). Three things now guard it:

1. `pnpm build` ends with `scripts/check-server-bundle.mjs`; a build with
   that fault fails on Vercel instead of going live.
2. After every successful Production deployment, and once a day, the GitHub
   workflow **Live document check** asks the live site for nine pages on the
   four hosts and fails on a server error or Next's error document. A red
   run of that workflow means the live site is serving broken documents:
   treat it as an incident.
3. **Every release smoke check includes this command**, signed out, and it
   must pass:

   ```bash
   pnpm --filter web check:live
   ```

"The page opened" and "`/api/health` is ok" do not show this failure. Never
import `next/dist/...` at run time in application code; a unit test enforces
it.

## One "Signing you in…" screen — 25 November 2026

Frontend only (no Convex deploy, no Clerk setting). After the password, and a
code when Clerk asks for one, a single full-screen cover says "Signing you
in…" until the page for that account is ready; the address changes once.
Details and the before/after list are in `CURRENT_STATE.md`.

Release check, with a real account (an agent cannot do this; nobody types a
password or code for someone else):

1. In Chrome, open `dashboard.rivetjo.com/login/gym`, sign in as a gym owner.
   Expect: button spins, then one light screen "Signing you in…", then the
   dashboard. The address bar shows `/login/gym`, then `/dashboard`, nothing
   else. No "Signed in as" card, no "Loading your gym".
2. The same in Safari or on an iPhone. The address bar may flash Clerk's host
   once on the way to `/dashboard`; the sign-in page must not appear again.
3. Sign in at the gym door with a member account: "This account is not on a
   gym team" appears with its sign-out, not a stuck cover.
4. A selected-branch staff account with two branches: "Choose a branch"
   appears; after choosing, the same cover, then `/reception` or `/dashboard`.
5. `app.rivetjo.com/login/member` and `platform.rivetjo.com/login/admin`: the
   same single screen, landing on `/customer/my-gyms` and `/platform`.

If the sign-in page visibly loads a second time about 4 seconds after the
password, the safety net fired (the door did not take over from the form):
sign-in still completes, but report it. If sign-in stalls, the cover gives
the page back after 15 seconds. Reverting the commit restores the previous
flow with no data change.

**Checked so far:** on 25 November 2026, after the Production 500 fix, Elias
signed in once at `dashboard.rivetjo.com` and reported "Looks right" (step 1;
browser not stated). Steps 2 to 5 have not been reported by anyone.

**Open at the time of this release, fixed later the same day:** every
Production page answered HTTP 500 with an empty server render. See the next
section.

## Domain and sign-in production release — 10 November 2026

Released application commit `cd1fadc8a03ec862b1437d58f7a803a25fe435cc` to `main`
at Elias's request. Convex Production `descriptive-meerkat-589` was deployed first
through the guarded dry run/deploy workflow at about 21:32 UTC on 9 November
(00:32 Amman on 10 November): no index deletions, schema validation passed,
`health:check --prod` returned `ok`. Vercel Production
`dpl_8XHvhzD1giFK9FonzXfMUKDh4kzz` succeeded at 21:36:40 UTC. Full
[CI run 42703525865](https://github.com/hashemnusair/Rivet/actions/runs/42703525865)
passed; local build and all 111 focused tests also passed.

Live read-only checks confirmed the corrected `www.rivetjo.com` 404 link, the
gym owner's rejection on the member login portal with an account-switch option,
and successful access through Gym team to Test Gym's dashboard. No account was
switched for this check; automated tests cover the six wrong-role combinations
and fresh authentication. Public `/api/health` reported web/Convex `ok` at
21:38:28 UTC. No DNS, environment, permission or gym-setting changes accompanied
this deployment. New agreement versions 1.3/1.3-ar correct the domain only;
prior signed text and fingerprints remain reproducible.

## Sign-in portal correction — 10 November 2026, released

The frontend fix keeps explicit Gym team / Gym member / Platform
administration sign-ins on their selected portal until its Convex identity check
passes. Previously generic session redirects and a role-based cross-host redirect
could bypass that portal check and open the account's own, different area.
Focused tests verify all six wrong-role/portal combinations on production hosts,
existing sessions, password completion, and direct member API rejection. Generic
account resolution, backend authorization and provider settings are unchanged.

For release verification, a member opening `/login/gym` must see “This account is
not on a gym team” and an account-switch action, with no member-host redirect;
repeat with both an existing session and a fresh sign-in. A real gym owner should
still reach their gym. The separate read-only What visitors book check passed on
the earlier live release on 10 November; post-release login evidence is above.
This frontend fix needs no Convex deploy by itself; the agreement-domain
correction in the same bundle was released backend first.

## Rollback, restore and incidents — runbook (9 November 2026, draft for the owners)

Written from the release evidence in this file; nothing here has been rehearsed yet.
Names marked *proposed* are the agent's suggestion (they match the AI decision sheet
in docs/09) and stand only once Hashem and Elias confirm them.

**Owners (proposed).** Incident owner and platform stop: Hashem. Backup: Elias, who
also holds the provider keys (Claude, Resend) and the Convex deploy. One of them is
reachable during gym opening hours; the other knows the plan.

**Watching.** `GET /api/health` on any RIVET host (for example
`https://www.rivetjo.com/api/health`) answers `200 {"status":"ok"}` only when the
website and Convex both answer, and `503` otherwise; it reads no data. Elias selected
the free UptimeRobot monitor **RIVET health** on 9 November 2026: that URL,
five-minute interval, email alerts to `elias@rivetjo.com`, no delay/repeat.
Monitor `804610341` was saved and observed **Up**. Also watch: GitHub CI on `main`,
Vercel deployment status, the Convex dashboard's function errors (server errors are
logged as `[rivet.server.error]` with a correlation id, never with personal data),
Clerk sign-in errors, and Resend bounces once email is live.

**Rolling back a bad release**, fastest first. Each step needs no code change.

1. Frontend: Vercel → `rivet-web` → Deployments → the last good Production
   deployment → *Instant Rollback*. Vercel may then stop promoting new pushes to
   Production on its own until the rollback is undone (not verified here); once the
   fix is on `main`, check that its deployment is the one serving Production.
   Roll back the frontend before the backend, never the other way round: a frontend
   expects the backend it shipped with or a newer one.
2. Backend, only if the frontend rollback is not enough: from a clean checkout of the
   last good `main` commit, the guarded `pnpm convex:deploy -- --dry-run --yes`, read
   what it would change (stop if it would delete an index or table that holds data),
   then the deploy and `health:check --prod`. Schema changes in this project are
   additive, so an older function set normally accepts the newer data.
3. Data, last resort: a Convex snapshot restore replaces every table with the
   snapshot and loses everything written since, including payments and check-ins.
   Prefer correcting records through the product's audited actions. Never replay
   payments or provider messages; an uncertain payment is checked before it is
   recorded again.

Record each rollback in CURRENT_STATE: what, when (UTC), who, the deployment ids, and
how it was verified.

### Restore rehearsal

Run before the pilot and quarterly thereafter. Use an empty restricted target with scheduled work paused and no external delivery, payment or production identity credentials. Confirm the target deployment independently before importing. If isolation cannot be guaranteed, stop. Record UTC snapshot time, size, file coverage, restore start and finish, discrepancies, cleanup and next rehearsal date. Keep personal data and download links out of the evidence.

1. Production: Convex dashboard → `descriptive-meerkat-589` → Settings → Backup &
   Restore → export a snapshot (with file storage). Note the time and size.
2. Restore it into a non-production deployment only (a staging or a fresh dev
   deployment), following Convex's current import instructions; never with `--prod`.
   The snapshot holds real personal data: restrict that deployment to the two owners
   and delete it after the rehearsal.
3. Point a local build at that deployment and check: sign-in as a test owner, member
   count, a member's payments and receipts, today's dashboard numbers, and the
   activity log, against the same screens on Production at the snapshot time.
4. Record in CURRENT_STATE the snapshot time, how long the restore took, what was
   checked, and anything that did not come back (for example expired files).

**When something goes wrong.**

1. *Assess*: one gym or all; members, staff or both; is money or entry affected.
2. *Stop the harm*: the platform stop for the assistant; Vercel rollback for a bad
   frontend; tell front desks to record payments on paper with receipt numbers if
   recording payments is affected, and to enter them later in RIVET (not twice).
3. *Tell people*: affected gym owners by phone or WhatsApp within the hour, with what
   still works; members only through their gym unless member sign-in is down.
4. *Fix or roll back*, then verify with `/api/health`, a sign-in, and the affected
   screen on Production (read-only; no test payments on Production).
5. *Record*: a short incident note in CURRENT_STATE (start, detection, impact, cause,
   fix, follow-ups). Audit and timeline records are never edited to hide an incident.

**Still open** (docs/13 finalisation list, item 4): the edge/WAF rules in Vercel's firewall for the public forms (the
server already rate-limits them), the first restore rehearsal, a capacity check at
pilot load, and the owners' confirmation of this runbook.

## Email provider setup and domain correction — 9 November 2026

Production Convex now sends application notifications to `hello@rivetjo.com`;
the email allowlist retains `elias@rivetjo.com,hashem@rivetjo.com` and adds
`hello@rivetjo.com`. The email mode was left unchanged. The `rivetjo` Resend team's
enabled callback targets the production `/webhooks/resend` HTTP action and listens
for delivered, bounced, complained, failed and suppressed events. Its signing
secret is configured as `RESEND_WEBHOOK_SECRET`; never print or copy it into docs.
Purelymail forwards `dmarc@rivetjo.com` to `elias@rivetjo.com`.

The real agreement-copy test passed for signed agreement `RVT-20260927-CU4U6`:
the Elias copy arrived at 20:15:01 UTC in the Rivetjo Inbox (inspected in Apple Mail
at Elias's request), and Purelymail's Authentication-Results report SPF, DKIM and
DMARC **pass**. RIVET's `/platform/email-log` shows **Delivered** for both RIVET
copies. Both Resend delivered callbacks succeeded with **200 OK**, response `ok`,
on their first attempt; the Elias callback's message ID matches the inbox copy.

After those checks passed, only Spaceship's existing `_dmarc` TXT was updated from
`v=DMARC1; p=none;` to
`v=DMARC1; p=quarantine; rua=mailto:dmarc@rivetjo.com`. The refreshed DNS page
confirmed that value at 20:43 UTC, with the record count still 23. All other DNS
records were left untouched. The read-only release UI check passed on
10 November after Elias signed in as the gym owner: Test Gym → Settings →
Hours & trials (`https://dashboard.rivetjo.com/settings?section=hours`) shows
**What visitors book**, **Free trial** selected, and the Day pass option.
No gym settings were changed. All seven requested setup/check parts are complete.

The released source also corrects the 404 website label/link and metadata fallback, and
adds domain-only agreement versions 1.3 / 1.3-ar while preserving all prior signed
text/hashes. It was deployed on 10 November in `cd1fadc8`: Convex through the
guarded `pnpm convex:deploy` workflow before the matching frontend, because
signing accepts only the backend's current versions. No database
migration, agreement invalidation, DNS edit or additional environment change is
needed for the code correction. See CURRENT_STATE for the completed browser
checks and the sign-in release evidence.

## Input hardening, member restore and day passes — Convex released 9 November 2026

**Released** 9 November 2026, about 16:10 UTC, from `1cb7c063` (main, which also carries the
hello@rivetjo.com contact change) to Production `descriptive-meerkat-589` through
the guarded wrapper. Env names checked, the dry run reported no index deletions
and schema validation passed, the deploy succeeded, and `health:check --prod`
returned `ok`. `www.rivetjo.com/api/health` returned 200. The read-only Settings
visibility check below passed on 10 November (see above); public-page and
end-to-end test-gym day-pass checks remain outside this setup task.

The 6 November input-hardening commit (CURRENT_STATE, docs/09) changes Convex
functions only: `members.update` / `plans.update` allowlists and value checks, the
free-text limit on every `domain.mutate` request, automation maxima, the
calling-code rule and the discount-above-price refusal. The 9 November commits add
the `members.restore` operation, day passes (`trialOffer` in the operational
policies, the day-pass booking in `customer.trial.create`, `trials.collect_day_pass`)
and the trial-booking fix (a booking keeps the saved member profile). No schema,
index or data change; settings saved before day passes read as a free trial. The
frontend shipped with the pushes. Until this deploy: **Restore member…** and the
day-pass settings and payment show an error, and member trial requests from a gym
page keep failing on the 25 October profile gender rule.

After the deploy, check read-only on Production: Settings → Hours & trials shows
"What visitors book"; a gym page still offers a free trial; then, on a test gym
only, a day pass end to end (book with CliQ, record the payment, open the receipt). Release them through the guarded procedure from
that commit: `CONVEX_DEPLOY_KEY='' pnpm convex:env:names -- --prod` (names only),
`pnpm convex:deploy -- --dry-run --yes` (expect no index change), then the deploy
and `health:check --prod`. Record the SHA, deployment and time here.

## Git automatic deployments restored — 29 October 2026

Hashem explicitly requested restoring automatic deployments. This supersedes the
24 October hold below and all historical instructions to keep that hold in place.
The verified target is `rivet-web` (`prj_dVyAughprKk3YwuHc1UrXp1Rcaah`) in team
`team_hlhaLaU5AqDpSTDOCI4Oy7Qq`, GitHub `hashemnusair/Rivet`, root `apps/web`,
production branch `main`.

- `apps/web/vercel.json` sets `git.deploymentEnabled: true`.
- Project Ignored Build Step is unset (`commandForIgnoringBuildStep: null`),
  restored from `exit 0` and verified by provider readback.
- GitHub deployment creation and automatic production-domain assignment are
  enabled. Pushes to `main` deploy Production; other branches can create Previews.
- Convex remains a separate release through `pnpm convex:deploy`; release a
  required backend change before merging its dependent frontend into `main`.

Do not restore the old global deployment hold as part of routine implementation.
For future source-only work, agree on its branch/deployment policy explicitly.
Preview isolation and all existing secret-safe release rules still apply.
The Wazen backend is already released at `0f938e4a`; this configuration change
restores the Git-triggered frontend path. Deployment outcome belongs in the chat
receipt; historical acceptance evidence below retains its original scope.

## Historical Git deployment hold — 24 October 2026 (superseded 29 October)

Hashem authorized a source merge and later AI branch publication, with **no
deployment**. `rivet-web` remains linked to GitHub `hashemnusair/Rivet`, root
`apps/web`, production branch `main`. To enforce that boundary:

- `apps/web/vercel.json` sets `git.deploymentEnabled: false` for all branches.
- The Vercel project Ignored Build Step is `exit 0` (previously unset), also
  protecting older branches that lack this configuration. An ignored attempt
  may appear as CANCELED; it must not build or replace the live release.
- GitHub CI builds/tests source but contains no deployment step. Keep the hold
  for all AI worktree pushes and PRs; do not copy production environment links.

Official behavior: [Git deployment configuration](https://vercel.com/docs/project-configuration/git-configuration)
and [Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step).
Inspection found that earlier source pushes did automatically create Previews,
including `2cb1519e`; prior direct-action handoffs did not establish otherwise.
The production deployment before this hold is `dpl_8RnoByETV17fHPsda81oHAhHiPtv`.

For a later **explicitly authorized** release, verify current provider settings,
source/target and credentials, release the billing backend before the frontend,
then complete the isolated real-identity acceptance matrix below. Decide whether
to retain manual releases or restore Git deployment; resetting the Ignored Build
Step to its prior unset value and changing `git.deploymentEnabled` are deliberate
release-policy changes, never incidental AI implementation work. The hold does
not prevent manual CLI/API deployment, which remains unauthorized for this task.

## Export workspace-selection follow-up — 24 October 2026 (unreleased)

Source fix `440600ff` removes the loading dead end when an owner with several
active gyms opens a cancelled gym's permitted exports. The restricted export
frame and chooser do not depend on choosing an active workspace or use its stale
session. Existing server authorization, 30-day cancellation window and 24-hour
file expiry remain authoritative. No additional backend/schema/provider change
is required by this UI fix; the earlier billing/export batch still requires its
backend-first release order and credentialed acceptance. Include two active gyms
plus one/several cancelled gyms in that acceptance matrix.

Main's docs-only AI plan `8b75353f` is integrated by merge `72f22e0b`, without
runtime changes or duplicate planning sections. The AI implementation remains
separate, isolated work. CURRENT_STATE records this fix's verification; neither
this merge nor the branch push is deployment evidence.

## Planned AI execution ownership — 24 October 2026, no runtime released

[Docs/23](23_AI_NATIVE_AGENTIC_IMPLEMENTATION_PLAN.md) specifies the requested
AI-native expansion. This is a future release contract, not a change to today's
deployment topology. Convex remains the business-data and authorization owner;
Clerk authenticates users; UI access remains through `GymOSApi`. AI-0 must name
the model-call runtime and durable checkpoint owner, especially if an external
agent runtime is selected. Only authorized domain commands commit business state.

Before enabling a capability, record its exact source/model/prompt/tool versions,
environment and selected tenants, preparation/write mode, allowed grants,
processing/retention policy, budgets, owner, and evaluation evidence. Verify
revocation, source-change invalidation, duplicate-event handling, crash after a
commit, cancellation with in-flight effects, and a model outage with ordinary
workflows still available. Live provider evidence is separate from mock CI.

Stop controls must prevent new runs and pending writes while making already
committed effects visible. Preserve audit/history and specify compensation only
for supported domain actions. Prove recovery before increasing standing authority.
Use the existing guarded Convex deployment and secret-safe diagnostics procedure;
no provider activation or production write is performed by this planning change.
Manual WhatsApp and existing Resend delivery gates remain unchanged. Release
evidence belongs here and in CURRENT_STATE; work status stays in docs/13.

### AI environment ownership — implementation branch, 24 October 2026

The implementation (`codex/ai-native-rivet`) places the model call in Convex
internal actions (docs/09 AI-0 decision). Configuration therefore belongs to the
Convex deployment that runs those actions. None of these variables exists in
production; leaving them unset keeps AI off. The production values are set only
during "AI release to production" below, after the backend release.

| Variable | Local mock preview / CI | Isolated dev Convex (test) | Production Convex | Vercel / Next.js |
| --- | --- | --- | --- | --- |
| `RIVET_AI_MODE` | Mock adapter only; Convex tests set `fixture` in-process | `fixture` first, `live` only for an approved endpoint test | Unset (off) until the release below; then `live` for the Hashem Test acceptance | Never |
| `RIVET_AI_PROTOCOL` | — | `anthropic_messages` for Claude; `openai_chat_json` only for another endpoint whose contract is verified | `anthropic_messages` at the release below | Never |
| `RIVET_AI_API_KEY` | Live evaluation only: git-ignored `apps/web/.env.ai-eval.local`, created by the key holder | Entered by the key holder (Hashem or Elias) in the dashboard; never in Git, shell, logs or chat | Pasted by Elias in the Convex Production dashboard after the backend release; never in Git, shell, logs or chat | Never (`NEXT_PUBLIC_` forbidden) |
| `RIVET_AI_MODEL` | — | `claude-sonnet-5-5` | `claude-sonnet-5-5` at the release below | Never |
| `RIVET_AI_BASE_URL` | — | Unset for `anthropic_messages` (defaults to `https://api.anthropic.com`); required https URL for `openai_chat_json` | Unset | Never |
| `RIVET_AI_INPUT_PRICE_MICROS_PER_MTOK`, `RIVET_AI_OUTPUT_PRICE_MICROS_PER_MTOK` | — | Only for a model missing from the price table in `src/lib/ai/model.ts` (Claude Sonnet 5.5, Opus 5.5 and Haiku 5.5 are listed); live mode is not ready without a price | Unset | Never |
| `RIVET_AI_PROCESSING_APPROVED` | — | Unset (synthetic data only) until processing terms are approved; then `member_data` | Unset until the docs/09 data-processing decision is made; then `member_data` (availability keeps every gym except Hashem Test off) | Never |
| `RIVET_AI_TIMEOUT_MS`, `RIVET_AI_MAX_RUN_COST_MICROS` | — | Optional | Timeout unset (default); run cap as decided (proposed `500000`, $0.50) | Never |
| `RIVET_AI_MAX_MONTHLY_COST_MICROS` | — | **Required for any live call**: the approved per-gym monthly budget in micro-units of the provider's billing currency (micro-dollars for Claude: `5000000` is $5); unset means live mode spends nothing | As decided (proposed `5000000`, $5 per gym per month) | Never |
| `RIVET_AI_CHAT_EFFORT` | — | Optional: `low` (default), `medium` or `high` for Ask RIVET answers | Unset (`low`) unless answer quality on Test Gym calls for more; higher effort thinks longer before the first word and costs more | Never |

Inspect names only with `pnpm convex:env:names` (or the appropriate selector) and
never `convex env get`. Gym availability (platform admin, `/platform/assistance`),
the gym-level switch (Settings → Roles & access → Assistance), the platform stop and
capability modes are stored in Convex tables; every gym starts unavailable and off.

#### Connecting Claude with a key holder's API key

These steps measure Claude before any deployment. The production connection, with
acceptance on the "Hashem Test" gym, is "AI release to production" below (Hashem's
decision of 25 October 2026; it replaces the separate staging acceptance).

1. **Measure, with no deployment.** The key holder creates
   `apps/web/.env.ai-eval.local` in an editor with the single line
   `RIVET_AI_API_KEY=` followed by the key (never through a shell command, chat or
   commit; the file is git-ignored), then runs `pnpm ai:eval:live` from the repository
   root. It sends the held-out reader cases (written for the evaluation, no real
   member data) to Claude Sonnet 5.5 and stops at a $1 spend limit
   (`RIVET_AI_EVAL_MAX_COST_MICROS`); a full run is about 60 short calls. It prints
   the scores, cost and latency and writes
   `apps/web/test-results/ai-eval/live-report.json`. Record the result in
   CURRENT_STATE and in the pilot record below. `RIVET_AI_MODEL` and
   `RIVET_AI_TIMEOUT_MS` may be set in the same file to compare models or timeouts.
2. **Optional: isolated development deployment** (`fleet-otter-621`; deploying this branch's
   functions there needs Hashem's explicit approval). In the Convex dashboard for that
   deployment only, under Settings → Environment Variables: `RIVET_AI_MODE=live`,
   `RIVET_AI_PROTOCOL=anthropic_messages`, `RIVET_AI_MODEL=claude-sonnet-5-5`,
   `RIVET_AI_MAX_MONTHLY_COST_MICROS` (for example `5000000`), and `RIVET_AI_API_KEY`
   pasted by the key holder. Set `RIVET_AI_PROCESSING_APPROVED=member_data` only
   while that deployment holds synthetic records; until then reading notes and
   drafting stay blocked and only list filters and run corrections reach Claude,
   and only once the gym allows external processing. Then turn assistance on
   for the seeded gym (Settings → Roles & access → Assistance, including external
   processing). Check names with `pnpm convex:env:names`, never values.
3. **Production**: follow "AI release to production" below after Hashem merges.
   Until then every production variable stays unset (off).

AI implementation must use a separate feature worktree and an isolated test
backend/identity environment. Verify every connected target before preview tests;
a preview frontend can otherwise still point to production. Docs/23 records
future endpoint configuration and secret placement by model-call runtime. This
docs-only publication to main does not authorize merging or activating the AI
implementation itself.

### AI release verification, stops and pilot record — implementation branch

**Local and CI verification (no provider, no credentials).** From the repository
root: `pnpm install --frozen-lockfile`, `pnpm test` (includes the AI evaluation gate),
`pnpm ai:eval` (prints the evaluation and writes
`apps/web/test-results/ai-eval/report.json`), `pnpm typecheck`,
`pnpm convex:typecheck`, `pnpm lint`, `pnpm build`, `pnpm audit --prod`,
`python3 docs/arabic/verify-lock.py`, `git diff --check`, credential-free codegen
against a worktree-local anonymous backend (no `_generated` diff), and the built
mock preview with the full Playwright suite plus `e2e/ai-assist.spec.ts`. These are
deterministic and local evidence only; they say nothing about a real provider. The
live evaluation runs on the deployment itself through `aiEvaluation:runLive`
(below).

**Stops and what they do.** Every stop takes effect at the next step of a run,
inside the step's transaction; committed effects are reported, never "rolled back".
Ordinary workflows never depend on assistance.

| Stop | Who | Effect | Rehearsal (real Convex functions) |
| --- | --- | --- | --- |
| Platform stop (`aiControls` key `global`) | Platform admin at `/platform/assistance` (from the account page), `ai.platform.stop` with reason (platform audit) | Every gym: no new runs; running work stops at the next step; a waiting prepared change can be rejected but not approved | `convex/ai.delegation.test.ts` "platform-wide stop" |
| Gym availability removed (`aiAvailability`) | Platform admin at `/platform/assistance` → "Gyms that can use assistance", `ai.platform.availability.set` with reason (platform audit `ai.gym.available` / `ai.gym.unavailable`) | That gym only: every assistance gate reads it as off, its Settings → Assistance is hidden, running work stops at the next step, waiting prepared changes can only be rejected; its own saved choices are kept and apply again only if a platform admin makes it available again. No gym is available by default, and its owner cannot turn assistance on until it is | "stops that gym's running work at the next step when availability is removed", "reads a gym without availability as off at every gate" |
| Gym switch off | Owner, Settings → Roles & access → Assistance | That gym's runs stop; screens return to ordinary; waiting prepared changes can only be rejected | "turns assistance off mid-run" |
| One capability off | Owner | Only that capability's runs stop | "only that capability is turned off" |
| Run cancel | Requester, owner or manager | Stops at the next step; reports what was saved | "stops at the next step when cancelled" |
| Lost access / revoked grant | Automatic | Pending writes stop; standing work revoked | "loses access between steps", standing-instruction test |
| Deactivated person | Automatic | Actor rebuilt from records has no authority | "a deactivated person has no authority" |
| Worker crash | Automatic | Lease expiry and recovery cron resume without repeating a committed step | "resumes after a worker stops right after a commit", lease fencing test |

**Pilot release record (fill one per activation; leave blank fields blank).**

| Field | Value |
| --- | --- |
| Source SHA and branch | |
| Target deployment (production `descriptive-meerkat-589` for the Hashem Test acceptance) and its Convex/Clerk/Vercel identifiers (names only) | |
| `RIVET_AI_MODE`, protocol, model name and version | |
| Prompt versions (`PROMPT_VERSIONS`) and tool versions (`TOOLS`) | |
| Capabilities enabled and their modes | |
| Tenants made available (platform audit time and reason) and branches used | |
| Deterministic evaluation report (set, date, result) | |
| Live provider evaluation report (`aiEvaluation:runLive` on the deployment, or `pnpm ai:eval:live` locally: set, sample sizes, cost, p95 latency, result), or "not run" | |
| Provider data-handling approval and `RIVET_AI_PROCESSING_APPROVED` state | |
| Per-run and monthly budget caps | |
| Incident owner and stop owner (names) | |
| Rollback: stop used, how verified, who verified | |

Nothing on the implementation branch activates assistance or deploys anything; the
production release and acceptance are the next section.

### AI release to production — Hashem's procedure after the merge (not yet run)

Written on 25 October 2026 by the implementation pass. **Nothing in this section has
been run.** It replaces the separate staging acceptance of AI-2.7 and AI-5.6 (Hashem's
decision, docs/09): acceptance happens on production, and only the disposable
**"Hashem Test"** gym is made available. Hashem runs every step; Elias pastes the
provider key. Run commands from the repository root of a clean checkout of the merged
`main`, at the exact SHA you record. `CONVEX_DEPLOY_KEY=''` stops a local
development key in `.env.local` from redirecting a `--prod` command (as in earlier
releases); it never prints anything.

**This release also ships work that is on main but not in production.** The last
Convex Production release is from `22e5157b` (22 October 2026, runtime `8babeeb9`),
and production's frontend before the deployment hold is
`dpl_8RnoByETV17fHPsda81oHAhHiPtv`. Deploying the merged main therefore also
releases, for the first time, the billing and export fixes merged on 24 October:
submitted payments protected before invoice replacement (`46997109`), purchased
Basic add-ons in recurring revenue (`561876f9`), overdue submitted claims routed to
operator review (`236d5ed3`), paid value kept across delayed upgrades (`e61bd2e6`),
cancelled-gym exports (`f3acfbf1`), billing audit evidence (`9db78ef5`), payment
corrections through operator support (`ffb66be3`), and billing scoped to the
displayed gym (`b8b2f512`, `afceb7e9`, `8d7d20a1`); and, with the frontend, their
screens, the export workspace-selection fix (`440600ff`), unlimited-capacity labels
(`475f3f33`) and the patched Next.js 16.4.2 and Zod 4.6.7 (`253e1760`, `dda48254`).
Their own release checks (Mixed owner access, Termination exports, Delayed-upgrade
release verification, Audit correctness release checks, above) still apply; this
procedure does not replace them.

**a) Backend first: dry run, then deploy.**

1. Take a fresh snapshot export of `descriptive-meerkat-589` from the Convex
   dashboard (Settings → Backup & Restore) and note its time.
2. `CONVEX_DEPLOY_KEY='' pnpm convex:env:names -- --prod` and confirm the target
   is Production. No `RIVET_AI_*` name should be present yet.
3. `CONVEX_DEPLOY_KEY='' pnpm convex:deploy -- --dry-run --yes`. Expect only
   additions: the twelve assistance tables (`aiSettings`, `aiAvailability`,
   `aiControls`, `aiGrants`, `aiRuns`, `aiRunSteps`, `aiProposals`, `aiMemories`,
   `aiArtifacts`, `aiModelCache`, `aiUsage`, `aiFeedback`) and their indexes, with no
   index or table deletion. **Stop if the dry run would delete anything.**
4. `CONVEX_DEPLOY_KEY='' pnpm convex:deploy -- --yes`, then
   `CONVEX_DEPLOY_KEY='' pnpm --filter web exec convex run health:check --prod`
   (expect `ok`). Record the SHA, deployment name, time, deploy result and health
   time in CURRENT_STATE.

With no `RIVET_AI_*` variable set and no gym available, the deployed backend changes
nothing for any gym: every assistance gate reads off.

**b) Compatibility, proved before the deploy.** The live frontend keeps running
against the new backend until step c, so the new backend must accept everything that
frontend calls. CURRENT_STATE (AI checkpoint 6) records the check against both
`origin/main` and the production frontend's source (`3ed7d3d2`, the same application
source as `22e5157b`): the schema change is additive only (new tables and new
optional fields; no field, table or index removed or narrowed); no public Convex
function or argument that frontend uses is removed or renamed; every `domain.query` /
`domain.mutate` operation it names still exists with the same arguments. The one
visible difference for an old frontend is a possible "A prepared change is waiting for
approval" item on Today, which only appears once a gym is available and its owner has
turned assistance on. Re-run the dry run if anything merged after that check.

**c) Frontend, only when Hashem says.** Keep the hold until then. When Hashem decides
to release the frontend, choose one, as a deliberate release-policy change:
restore Git deployment (a reviewed commit removing `git.deploymentEnabled: false` from
`apps/web/vercel.json`, and the project's Ignored Build Step reset from `exit 0` to
its earlier unset value), or keep the hold and promote one manual production
deployment of the exact merged SHA from Vercel. Either way, confirm the deployment is
READY at that SHA on all five canonical aliases (website, app, platform, admin,
dashboard) and record its ID. On the Hobby plan Vercel blocks a CLI deployment whose
latest commit's author is not the account owner (`readyState: BLOCKED`,
`TEAM_ACCESS_REQUIRED`); deploy instead from an exact `git archive <sha>` export with
the project's `.vercel` link copied in, and record the SHA yourself (used for the
26 October release, CURRENT_STATE). The new frontend needs the new backend, so never
release it before step a.

**d) Production environment variables (names and non-secret values).** Set in the
Convex dashboard for `descriptive-meerkat-589` only (Settings → Environment
Variables), never through a shell command. Convex applies them to the next function
call; no redeploy is needed. Set `RIVET_AI_MODE` last.

| Name | Value | Set by |
| --- | --- | --- |
| `RIVET_AI_PROTOCOL` | `anthropic_messages` | Hashem |
| `RIVET_AI_MODEL` | `claude-sonnet-5-5` | Hashem |
| `RIVET_AI_MAX_MONTHLY_COST_MICROS` | The decided monthly budget per gym (proposed `5000000`, $5); without it live mode spends nothing | Hashem |
| `RIVET_AI_MAX_RUN_COST_MICROS` | The decided per-run cap (proposed `500000`, $0.50) | Hashem |
| `RIVET_AI_PROCESSING_APPROVED` | `member_data` only once the docs/09 data-processing decision is made; unset keeps notes and drafts away from Claude, and only list filters and run corrections reach it | Hashem |
| `RIVET_AI_API_KEY` | The key from Elias's Claude API account, pasted into the dashboard | Elias |
| `RIVET_AI_MODE` | `live` | Hashem, last |

Leave `RIVET_AI_BASE_URL`, `RIVET_AI_TIMEOUT_MS` and the two price overrides unset
(Sonnet 5.5 is in the price table). Check with
`CONVEX_DEPLOY_KEY='' pnpm convex:env:names -- --prod` (names only). At
`/platform/assistance` the status should read "Deployment setting: live provider".

**Server-side live evaluation.** Before any gym uses it, run the held-out evaluation on
the deployment itself, where the key is:

```
CONVEX_DEPLOY_KEY='' pnpm --filter web exec convex run aiEvaluation:runLive '{"maxCostMicros":1000000}' --prod
```

It sends only the evaluation's own written cases (no gym's data), stops at the given
limit ($1 here; never above $5), is not charged to any gym's budget, and prints scores,
counts, cost and p95 latency, never the key, prompts or case notes. `ran: false` with a
reason means the configuration is incomplete (for example `ai_off` or a missing
budget). Continue only if `report.meetsMinimums` is `true` and
`report.live.stoppedAtCostLimit` is `false`; record the result in CURRENT_STATE and the
pilot record. Never add `--verbose` or any other diagnostic flag.

**e) Make "Hashem Test" available.** A platform admin opens `/platform/assistance` on
the platform host → "Gyms that can use assistance" → chooses Hashem Test → "Make
available", reason "Production acceptance (Hashem's decision of 25 October 2026)". The
platform activity log shows "Made RIVET assistance available". Then Hashem Test's
owner, in the gym app, opens Settings → Roles & access → Assistance, chooses "Prepare
and save work", turns on the capabilities below, and ticks "Allow member details to be
sent to RIVET's assistant": nothing typed reaches Claude without it, and notes and
drafts also need `RIVET_AI_PROCESSING_APPROVED=member_data`. No other gym is made
available.

**f) Acceptance on Hashem Test.** Use records created in Hashem Test for this purpose
only; never another gym's members. Nothing here sends a message: drafts stay drafts.

Journeys (the same ones `e2e/ai-assist.spec.ts` walks on the mock preview):

1. Before step e, Hashem Test's Settings shows no Assistance link; after it, the link
   shows "Now: Off" until the owner turns it on.
2. Member details before a call on a test member.
3. Read a contact note ("Call back tomorrow evening, interested in evening classes")
   into the contact form; the original note is kept. Read the same note again within
   15 minutes: the same reading comes back and the month's usage does not grow (the
   kept answer). Use "Hide suggestions" once.
4. Prepare renewal follow-ups from Members; the call tasks are saved, explained and
   still there after leaving the page; switch to Arabic and check their titles; mark
   one "Not needed".
5. Prepare lead follow-ups from Leads; mark one test lead "Asked not to be
   contacted" first and check it is left out with that reason. Do not send a draft.
6. Prepare a report with checked totals and a shift handover.
7. Cash difference: look into a drawer difference, and see it say plainly when
   nothing recorded matches. The approval journey needs a cash payment and a drawer
   closed short by it in Hashem Test: these are real records in that gym's reports.
   Do it only if Hashem accepts that; otherwise rely on the local evidence. If done,
   the waiting change appears on the approver's Today list and is approved there.
8. A plain request turned into the members list's own filters.
9. An unsaved collections call list beside the owes-money filter.
10. Find a class for a test member and book it through the roster rules.
11. Arabic on a phone (390px): no horizontal scrolling.
12. Settings → Assistance: the month's summary counts the hidden suggestion and the
    call marked not needed; usage and spend match the Claude console within a cent.

Rehearse the three stops on production while a renewal preparation is running:

- **Platform stop**: "Stop assistance for every gym" with a reason; the run stops at its
  next step and reports what it saved; screens are ordinary; a waiting prepared change
  (journey 7, if done) shows no Approve button and can only be rejected; then "Resume
  assistance".
- **Gym off**: the owner sets "Off"; the same result for Hashem Test only; turn it back on.
- **Availability removed**: a platform admin removes Hashem Test; Assistance disappears
  from its Settings, running work stops, the owner cannot turn it on; make it available
  again and check its saved choices returned.

Check the platform activity log and the gym's Activity log for each change, then fill
the pilot release record above (one row per field; leave unknowns blank).

**g) Rollback**, fastest first; each needs no code change:

1. Platform stop (every gym) or removing Hashem Test's availability (that gym only).
2. Unset `RIVET_AI_MODE` in the Convex Production dashboard: no provider calls, every
   gym's screens are ordinary. Elias can also revoke the key in the Claude console.
3. Frontend: Vercel instant rollback to the previous production deployment
   (`dpl_8RnoByETV17fHPsda81oHAhHiPtv`), which works with the new backend (step b).
   Roll back the frontend before the backend, never the other way round.
4. Backend, only if the stops are not enough: redeploy the previous main revision
   through the same guarded dry run and deploy, after reading what the dry run would
   remove. This also withdraws the billing and export fixes listed above. The snapshot
   from step a is the way back for data.

### Wazen balance evaluation · AI-6.6

The local candidate adds `aiEvaluation:runChatLive`, an internal action
for a separately authorized, billable check. It has no automatic trigger.
It accepts only a positive integer `stopAtMicros` up to 1,000,000 (USD 1).
The platform stop and spending threshold are checked before each model
call. The last call can cross the threshold. Missing usage stops the run.
Costs are outside any gym's allowance. No live run was made in this pass.

The four questions cover one member and an outstanding list in English
and Arabic. The reader serves only a fixed synthetic roster. Each line
must link the correct person to the exact three-decimal JOD amount.
The list must include Lina at 27.500 and Sami at 6.750, omit Nour at zero
and come from a successful lookup. The check also rejects action cards.
Record the candidate revision, model, four passing case IDs, call count,
cost, timings and stop status. A partial run is inconclusive. The check
covers these balances only. Steps 4–6 below and the three live action
cards in AI-7.7 still require signed-in testing.

### Ask RIVET release and acceptance (steps 1–3 done 28 October 2026; steps 4–6 pending)

Ask RIVET (docs/09 "Ask RIVET decisions", docs/13 AI-6) needs no new provider or
environment variable: it uses the deployment's existing `RIVET_AI_*` settings, the
same per-gym availability, gym switch, member-data approval and spend caps. It adds
four tables (`aiChats`, `aiChatMessages`, `aiChatStreams`, `aiChatFiles`), their
indexes, an hourly retention cron and the public action `aiChat.respond`. Nothing is
backfilled and no existing record changes.

1. Merge to `main` only after Hashem's review; CI must pass all jobs.
2. Backend first, from a clean checkout of the merged `main`: the guarded dry run with
   `pnpm convex:deploy` must show only the added tables' indexes and no deletion; then
   deploy and run `health:check --prod`. Until the frontend ships, nothing calls it.
3. Frontend: one production deployment of the same SHA (the deployment hold and the
   Hobby-plan note in "AI release to production" step c apply).
4. On Test Gym, as its owner (assistance already on, member details allowed): Settings →
   Assistance shows "Ask RIVET" on. Open a member, press ⌘J: the member is attached,
   the questions name them. Ask "Brief me before I call …": the steps show while Claude
   works, fold when it answers, and the member is a link. Ask "Which members owe
   money?" and follow the list link. Attach a screenshot and ask about it. Stop an
   answer mid-way. Switch to Arabic and ask in Arabic. On a phone the panel is full
   screen. Settings → Assistance usage grows by the answers' cost, and matches the
   Claude console within a cent.
5. Stops: turning Ask RIVET off in the gym's assistance settings hides it; the platform
   stop fails an answer at its next step with "RIVET paused assistance"; removing Test
   Gym's availability hides it.
6. Record the result in CURRENT_STATE and the pilot record. Rollback is the existing
   order: platform stop or the gym switch, then unset `RIVET_AI_MODE`, then the
   frontend, then the backend.

## Mixed owner access — review follow-up, 24 October 2026 (unreleased)

Billing remains the default destination for an owner with a payment-restricted
gym. A cancelled gym’s export capability is independent: `/exports` must remain
reachable from scoped links on both restricted pages. Links name the organization;
several gyms require a deliberate selection. Billing query/payment scope travels
per request and must not rebind the operational session. Retain an already
selected branch when the explicit organization matches the workspace; discard it
on an organization switch. Verify an active owner assigned multiple branches
can query/submit payment in the selected branch and that unassigned branches fail
without effects. Scope every checkout mutation, including quote refresh, to the
displayed organization and update its checkout cache. With an active workspace
and a restricted companion, a rejected refresh must not create an invoice in the
active gym; Support links must not point through that gym into the companion’s
case. Keep the authorized dashboard return. Cancelled gyms never
receive workspace membership or billing permission from this navigation.

Release the additive billing/correction backend before the matching frontend.
There is no schema/index migration, backfill, provider change or job activation.
In isolated acceptance use one real owner with a cancelled gym plus (separately)
a pending-payment and a suspended gym. Navigate billing → cancelled exports →
billing, create/retrieve a CSV, and verify the displayed organization and original
30-day deadline each time. Also test multiple choices, foreign IDs, staff,
archived gyms, the exact deadline and independent 24-hour file expiry. Verify an
active gym retains its normal workspace and exports.

For submitted mistakes, checkout’s correction request opens/reuses the existing
operator support case, including first-payment owners without workspace access.
Verify the operator sees the request, returns it with a reason, and the owner
corrects/resubmits before confirmation. Compare original amount, due/notice dates
and audit history; identical retries create no extra request. Returned upgrades
retain existing quote-validity checks. No live transfer or email is needed for
local tests. Real Clerk/inbox acceptance remains a separately credentialed gate.

## Dependency and verification receipt — review follow-up, 24 October 2026

Use the patched manifest and lockfile together: Next.js/lint peers 16.4.2,
sharp 0.35.5 and Zod 4.6.7 throughout the resolved graph. The official advisories
set patched floors of [Next.js 16.4.1](https://github.com/advisories/GHSA-2464-fhr4-w9xw)
(also [cache RCE](https://github.com/advisories/GHSA-673q-mjm6-r5xr) and
[Server Actions DoS](https://github.com/advisories/GHSA-p3m5-59mp-jv5r)) and
[Zod 4.6.6](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
No threshold/suppression/override change was used. Check resolved transitive
versions, not just package declarations.

Final local receipt: 2,398 unit/component tests plus 14 repository safety checks,
both typechecks, zero-warning lint/secret audit, plain production build,
Arabic lock, frozen installation and diff check pass. All 21 selected journeys
pass against the optimized approved mock Preview bundle; exact commands and
captures are in the latest CURRENT_STATE checkpoint. The plain build matters:
`/billing` needs its localized Suspense fallback around search-parameter reads.
Never infer static-production validity solely from the dynamic design preview.
Generated API/schema signatures did not change; require the normal exact-head
CI generated-file check before release. No local Convex/Vercel deploy was run.

`pnpm audit --prod` is clean. The optional full `pnpm audit` remains nonzero for
16 dev-only toolchain findings also present in reviewed `9db78ef5` (20 before
removing the four requested advisories). None were introduced. Keep that separate
remediation visible in docs/13; do not disable or suppress the existing CI gate.
Real multi-gym Clerk and inbox acceptance still require isolated credentials.

## Termination exports — 24 October 2026 (unreleased)

Release backend authorization/identity before the frontend export routing. No
schema migration, index, retention job, provider setting or automation activation
is required. A cancelled owner must sign in directly to `/exports` with an export
frame and the existing seven datasets, without workspace or billing access.
Check a normal active owner too. In isolated fixtures verify owner versus staff,
selected branches, foreign tenants, multiple-gym selection, archived organizations,
missing/future cancellation timestamps, the exact 30-day cutoff and the independent
24-hour file expiry. A repeat cancelled-status save must retain the original
termination timestamp. Backend guards recheck the deadline on every create/read;
a previously open tab cannot extend it. Keep production deletion/renewal jobs off.


## Delayed-upgrade release verification — 24 October 2026 (unreleased)

Release Convex before the matching checkout UI. No migration/index or provider
configuration is required; new optional invoice JSON preserves old readers and
historical amounts. In isolated staging check monthly/annual Basic with paid
add-ons: request, expire/refresh, submit, return/resubmit and confirm after the
old term ends. Verify original transfer amount is fixed, new service starts at
confirmation, and only cash plus still-unused credit funds its duration. Verify
`upgradeActivation` and the upgrade audit agree with the organization boundary;
old paid invoices and signed documents must be unchanged. Confirm a pending
one-time setup fee survives quote return/refresh exactly once and never funds
service credit. Inspect activation evidence in both invoice UI and PDF; original
quoted periods/amounts remain auditable. Changing the source
paid boundary or funded value after a quote must reject confirmation without side
effects, including when another invoice is paid while its claim awaits review. Do
not infer release from a Git push or enable production renewals for this check.
See docs/14 for the explicit value-preserving billing-date decision.

## Audit correctness release checks — 24 October 2026 (unreleased)

Source publication does not release these fixes. Keep subscription reconciliation
and provider delivery in their existing disabled/paused states. In isolated tests,
create a renewal, submit its payment and advance to due +21 days: preview must
count an operator review rather than suspension; reruns must deduplicate review
notifications/audits. Return the payment and verify the same original due date
controls suspension. Repeated claims must not restart a payment clock. Deploy
backend functions through the guarded workflow only in a separately authorized
release; no environment or provider change is required by this correction.


## Pending release batch — reconciled 17 October 2026

PRs #19 and #20 are merged; reviewed application source `00786778` has the
same tree as the fully checked #20 head `343c2a9d`. #19 is frontend-only. The
latest implementation entries explicitly leave the following Convex work
undeployed. A successful Vercel Production deployment does not close this gate.
The PR review/reconciliation session does not deploy Convex, activate providers
or mutate Production data.

Vercel Production completed for `00786778` at 17:35 UTC on 17 October
(deployment `3pXbsBW6BurP1xZDGXbh17Abe2uC`, GitHub deployment `7143270685`).
The documentation reconciliation preserves the same application source.

| Pending backend work | Release implications |
| --- | --- |
| Dashboard and front-desk/CRM history reads | Two additive `domainRecords` indexes: `by_organization_type_occurred` and `by_organization_member_type_kind`; the visit-summary backfill cron and its completion check below. |
| Platform prospects | New `platformProspects` table with `by_public_id` / `by_code` indexes. A real platform-admin check remains open. The optional Amman-list import is a separate explicit write, not a deploy step. |
| Operational email beta branding | Convex template/worker/application-mail changes. Deploying these does not configure callbacks, change delivery mode or cut over Clerk templates. |
| PR #20 member payment reads | Existing index only; no schema change or additional backfill. Keep the reviewed fix that retains the historical member ID after cross-branch merges. |

For the selected reviewed main revision, use the existing exact-target and
backup procedure, then `pnpm convex:deploy -- --dry-run --yes` and the matching
`pnpm convex:deploy` release. Do not infer a successful backend release from
code generation or from a frontend Git SHA. Record the source SHA, deployment
name, time, guarded deploy result, health result and backfill completion.

Verify the dashboard, reception, member list/profile, CRM queues, member
payments/receipts and platform prospects after release. Refund writes belong
in isolated staging with disposable records; read-only Production verification
must not create financial transactions. The visit-summary steps and rollback
caveat below still apply. Email/provider acceptance, the real-role staging day,
restore rehearsal and founder device acceptance remain separate open work in
the canonical backlog. Provider configuration observations below are dated
evidence, not a fresh inspection made on 17 October.

## Front desk and CRM reads scale with today, not history — 16 October 2026 (same Convex deploy)

The second performance pass (see its CURRENT_STATE.md entry) changes
`apps/web/convex/domain.ts` and `schema.ts` on top of the dashboard change
below. One `pnpm convex:deploy` ships both; follow the release order below.
The deploy adds a second index, `domainRecords.by_organization_member_type_kind`
(member, record type and `data.type`: the CRM queues read a member's call
attempts without the check-in events). Like the first it is additive, deletes
nothing and needs no environment variable. After step 4 below, also open
Reception (today's list and "inside now"), the members list, a member's
profile, the leads list and both follow-up queues: each must show what it
showed before the deploy. The members list and the at-risk queue use the same
visit summaries as the dashboard, so until the backfill reports `completed`
they read every check-in, as they do today. Checking a member in does not wait
for the backfill.

## Dashboard reads scale with today, not history — 15 October 2026 (Convex deploy owed)

On main since 16 October 2026 (pushed with the Arabic catalogue split, which is
web only); see its CURRENT_STATE.md entry. This change is in
`apps/web/convex/**`, so the Vercel deploy from that push did not ship it.
Release order:

1. Elias runs `pnpm convex:deploy` (the guarded wrapper; never a raw or
   verbose deploy). The deploy adds one index,
   `domainRecords.by_organization_type_occurred`, and Convex builds it before the
   new functions go live. It deletes no index and needs no new environment
   variable.
2. The `backfill member visit summaries` cron starts within 15 minutes and then
   runs batch after batch until every check-in is folded in. Until it finishes,
   the dashboard's at-risk list keeps reading every check-in, so nothing is wrong
   in the meantime; it is only slower.
3. Check in the Convex dashboard's data view (read-only): table
   `maintenanceState` has a row with key `member_visit_summary_v1` and
   status `completed`. `member_visit_backfill_v1` holds the walk's counts.
4. Open the owner dashboard. Figures, at-risk list and Today queue must match
   what they showed before the deploy.

Rollback: redeploying the previous functions is safe. The extra index and the
`memberVisit` rows are additive and ignored by older code; do not delete them
by hand. Older code does not write visit summaries, so before shipping this
change again after a rollback, rename both state keys in
`convex/qolMaintenance.ts` (`member_visit_backfill_v1`,
`member_visit_summary_v1`) to `_v2`. The backfill then runs again and folds in
the check-ins taken while the old code was live; summaries only move forward,
so existing rows stay correct.

## PR #9 · 11 October 2026 · previous homepage

The previous homepage shipped at `60b1bdb`. Its font installer and film
pipeline have been retired in the December candidate.

## PR #8 — frontend motion release, 10 October 2026

Released as `316a337` after all 13 checks passed in PR CI run `38068415483`.
Vercel Production `37iDcx6H5eVZ3toT4taKngyCNz3B` is READY at that revision;
the live signed-in workspace opens and its loading curtain clears. See the newest
CURRENT_STATE.md entry for local-work preservation and the subsequent test-only
supplier-dialog readiness correction.

The final test-only follow-up `ad18a2b` passed all 13 jobs in main CI `38069565212`;
Production deployment `2JY35PBkF8v5FN7T98qp3Gpobyu8` is READY and assigned to the
production domains. Its application source is identical to merge `316a337`.

The integrated motion source preserves current main's signup night treatment and
interactive sign-in machine. This is frontend-only; no Convex deployment or data
migration is required. Read the PR #8 integration entry in CURRENT_STATE.md.

Release only after the PR's full CI is green, using its checked head SHA. Confirm
Vercel Production reports success for the resulting main revision. On the live
public host check home → signup with plan/cadence preserved, home → sign-in and
Back/Forward; on the sign-in hosts check form visibility and the chooser's pin.
Same-origin public transitions animate; cross-host links retain normal navigation.
Use the approved mock preview for gym/platform curtain and role-routing checks;
production verification is read-only. Do not publish the local font picker or
untracked historical Jev/import artifacts. Keep FRONTEND_HANDOFF.md frozen.

## Nonlegal launch release — 7 October 2026

**Deployed:** PR #6 merged as `b95150b18d330ef77dd04351018238077c297f89`, with
the same tree as candidate `d74eb80` (all 13 CI jobs passed in run 37645426531).
Convex Production deploy succeeded with two additive indexes, no deletions and
healthy post-deploy response. Vercel Production `9pAjghspDCDRtRjZLByTUPdYanqk`
completed at that merge SHA. Live pricing matches the launch catalogue; public,
signup and three role-specific sign-in hosts return HTTP 200. The catalogue
preview required no migration. See CURRENT_STATE.md for the approved mode-0600
backup path, hash and integrity evidence. Backup approval and GitHub push errors
are resolved; provider/inbox, real-role staging and restore acceptance remain open.

Read the newest CURRENT_STATE.md entry before the historical release evidence below.
The candidate adds enforced commercial capacities, one-time onboarding billing,
funded-invoice proration, monthly member-email reservations, persistent delivery
suppression and strict allowlist routing. It does not enable automated WhatsApp.

Release sequence:

1. Run unit/component suites, web/Convex types, lint/secret audit, production build and focused mock-browser journeys. Validate the unchanged Arabic decision lock.
2. Run `pnpm convex:deploy -- --dry-run --yes`; inspect index changes. The installed CLI asks the same generic push prompt in dry-run mode; `--yes` only removes that prompt and `--dry-run` is passed through to finalization.
3. Verify a current approved production backup before production mutation. For this release the user explicitly approved the database/file-storage export to `/private/tmp/rivet-prelaunch-2026-10-07.zip`; owner-only permissions and ZIP integrity passed. This is export evidence, not restore acceptance.
4. Deploy the reviewed source through `pnpm convex:deploy`, release the same frontend revision, verify exact deployed revision/health/CI, and preview `launchCatalogue:migrateDefaults` with `apply` omitted before an authorized apply. It migrates only untouched old defaults, preserves custom rows, and audits each update. The current read-only Production query returned no platformPlan rows, so no data migration is needed at that inspected state. Never overwrite custom packages to make a release check pass.
5. Configure the signed Resend callback and Clerk relay in their respective provider environments. Operational mail defaults to the configured Reply-To or `hello@rivetjo.com`; verify that inbox is monitored. Keep explicit pilot recipients in the strict allowlist. Reconciliation remains off unless `RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED=1`; activating a job affecting real subscriptions needs a reviewed preview and approved targets.
6. Validate fresh owner/staff/auth mail separately from operational triggers in Spacemail Inbox/Junk, including receiver headers. Provider acceptance or delivery events do not prove Inbox placement. Run an isolated real-role operating day and restore rehearsal before claiming those gates complete.

Names-only production inspection during this pass confirmed the Resend key/from,
mode and allowlist names are present; webhook secret, Reply-To override, global
application-kind gate and reconciliation enablement names are absent. Values
were not read. Signed-in provider/inbox inspection is blocked by the locked Mac.

## Messaging topology — 7 October 2026

Confirmed launch scope: **manual WhatsApp; all email transported by Resend**.
This supersedes the older Twilio/automated WhatsApp setup notes in this runbook.
No WhatsApp API credentials, template approvals or inbound opt-out webhook are
needed for this scope. Existing history remains readable.

- **Staff WhatsApp:** profile/follow-up button → editable draft → `wa.me` in the
  staff member's browser/app. RIVET records only the handoff; staff send manually.
- **Member and platform email:** Convex jobs/domain actions → durable
  `operationalEmailDeliveries` → Resend, subject to existing service-email gates.
  Member renewal/expiry checkpoints are 7/1 days. Staff call tasks are separate.
- **Auth email after cutover:** Clerk generates invitation/code and emits signed
  `email.created` → Vercel `POST /api/webhooks/clerk-email` → Resend. Server-only
  Vercel settings: `CLERK_WEBHOOK_SIGNING_SECRET`, `RESEND_API_KEY`,
  `RESEND_FROM_EMAIL`, `RIVET_AUTH_EMAIL_PROVIDER=resend`. Operational Convex
  secrets alone do not configure the Vercel relay. Never paste secret values
  into tools or logs; set them in provider dashboards outside the transcript.
- **Resend event callback:** existing Convex `POST /webhooks/resend`, separate
  from Clerk's email-creation webhook. Its `RESEND_WEBHOOK_SECRET` and provider
  endpoint are missing at the inspected production baseline. Receiver Inbox
  checks are required even after an event says Delivered.
- **Polar card payments (18 December 2026, off by default):** Convex
  `POST /webhooks/polar` on the deployment's `.convex.site` origin (the same
  origin as `/webhooks/resend`). Standard Webhooks signature with
  `POLAR_WEBHOOK_SECRET`, five-minute timestamp tolerance, one idempotent
  mutation per delivery (`paymentProviderEvents`, keyed by `webhook-id`).
  Subscribe the endpoint to `order.paid`, `subscription.created`,
  `subscription.active`, `subscription.updated`, `subscription.canceled`,
  `subscription.uncanceled`, `subscription.revoked` and
  `subscription.past_due`. Gym-side actions `polar:startCardCheckout` and
  `polar:openCardPortal` call the Polar REST API (`Polar-Version: 2026-10`);
  the internal action `polar:syncCardSubscription` keeps each gym's Polar
  subscription on RIVET's price and dates (`PATCH`/`DELETE
  /v1/subscriptions/{id}`, `POST /v1/products/`).
  **Polar products (owner decisions of 18 December 2026; create them in the
  Polar dashboard, sandbox first):**

  | Env name | Kind | Interval | Name (suggested) | Price |
  | --- | --- | --- | --- | --- |
  | `POLAR_PRODUCT_ID_MONTHLY` | Recurring | month | RIVET subscription (monthly) | Any fixed USD placeholder; RIVET sets the price per checkout |
  | `POLAR_PRODUCT_ID_ANNUAL` | Recurring | year | RIVET subscription (yearly) | Same |
  | `POLAR_PRODUCT_ID_ONE_TIME` | One-time | — | RIVET invoice | Same; first invoices with one-time charges and upgrades |

  Every checkout sets one ad-hoc fixed USD price: the dollar price plus the
  2% foreign currency fee, tax added by Polar on top (`exclusive`). When a
  card gym's plan, add-ons or interval change, `polar:syncCardSubscription`
  creates a **private** recurring product for the new amount (stored in
  `platformSettings` key `polarRecurringProducts`) and moves the subscription
  to it from the next period. Polar settings the owner must keep: the access
  token needs `checkouts:write`, `customer_sessions:write`,
  `subscriptions:write` and `products:write`; organization setting **prevent
  trial abuse off** (else a returning customer is charged at checkout instead
  of on the renewal date); trials keep requiring a payment method. Setup steps
  and open owner decisions: `CURRENT_STATE.md` (18 December 2026) and docs/19
  "Card payments in US dollars — owner decisions of 18 December 2026".

This release removes the sender cron and leaves `messagingWorker.processDue` as
an inert target for already scheduled invocations. No schema/index deletion.
Pending historical WhatsApp/SMS renewal rows are cancelled with an event on
reconciliation; old automation rows are retained without a sender. Removed
worker internals are not public APIs. Apply via the standard guarded
`pnpm convex:deploy` workflow when releasing the selected reviewed revision.
See the 7 October section in CURRENT_STATE.md for the selected release revision
and production verification evidence.

Follow the staged auth cutover and rollback in docs/19. Do not disable Clerk
email delivery before its Resend relay is deployed/configured/tested. Validate
staff invitations, owner invitations and verification separately from member
renewal/expiry email; inspect Spacemail Inbox/Junk and headers without retaining
codes/tokens. A verified domain or provider acceptance does not prove Inbox
placement. Resend idempotency covers 24 hours; do not manually replay old
successful auth events as a substitute for requesting fresh codes/invitations.


Release verification: runtime `885ba363600769f9f462c275c83d6b47b1319f2e` is on
main, Vercel deployment `3gtTR72PfYYnyHN7UfgeRqxZ8P3q` reports success for it,
and the guarded Convex Production deployment succeeded with no index deletions.
Health is `ok` (`1791371380873`); the legacy sender is confirmed disabled in
production. Public and three role-specific sign-in hosts return HTTP 200.
[CI 37611531668](https://github.com/hashemnusair/Rivet/actions/runs/37611531668)
passed all 13 jobs. Read CURRENT_STATE.md for the complete evidence and limits.
The live auth relay deliberately returns 503 until its provider configuration
is supplied; template delivery has not been switched away from Clerk.



## Arabic audit rollout — 3 October 2026

Hashem authorized the main-branch release for founder testing. Read `docs/arabic/AUDIT_2026-10-03.md` and the newest `CURRENT_STATE.md` section first. The candidate-only authorization/status below is historical.

The additive Convex production deployment to `descriptive-meerkat-589` succeeded after a guarded dry run. It retains the existing `domainRecords.by_organization_branch_type_created` index; no indexes were deleted. Schema validation, generated bindings and the post-deploy health query passed (`1791042936518`). Final application runtime `11b0125` is live on READY Vercel production `dpl_7jhsudPuBnPHENwiB5np4F4iGf9t` on all canonical domains with `NEXT_PUBLIC_RIVET_ARABIC=1`. Fresh-browser switching, reload and public/platform sign-in preference sharing passed. The release follow-up fixes the portable Arabic evidence directory, ensures Plex renders Arabic ahead of the Latin fallback, restores the gym paid-through date, and refreshes the reviewed Linux gym-record reference. Tolerances remain unchanged. All 13 jobs passed in [CI run 37136204894](https://github.com/hashemnusair/Rivet/actions/runs/37136204894) at that exact application source. No backend release remains owed; later handoff-only commits do not change this verified runtime.

Language selection is available in the public menu, sign-in header, platform header, staff account menu and the member profile’s ⋯ menu. A disabled flag now overrides saved Arabic for presentation without erasing the saved preference. Disable the flag and rebuild to hide the feature; retain additive data and signed documents. Local release evidence is 1,999 tests, 14 CLI guards, 211 baseline browser passes and 39 affected browser passes after repairs. The 14 credential-dependent tests remain unrun. No customer messages were sent. Real account/provider acceptance and messaging delivery gates remain as described below.

## Arabic implementation candidate — 3 October 2026 (not deployed)

The integrated candidate is on `codex/complete-arabic-support`. Arabic history, current main behavior and the approved revision-607 evidence are preserved. See `CURRENT_STATE.md`, `docs/arabic/EXECUTION.md`, the 75-page/offline ledger, and the decision map for the final local evidence. Earlier release SHAs below remain historical production evidence; they do not describe this candidate.

The language switch is exposed outside mocks/previews only by `NEXT_PUBLIC_RIVET_ARABIC=1`. Keep the current production gate unchanged until release acceptance and explicit deployment authorization. UI locale is stored on the current authenticated user; presentation cookies are shared only across recognized RIVET hosts and never authorize access. Communication language follows recipient preference and then gym default, independently of the viewer's UI. New descriptor and locale fields are additive; old clients/records retain original English and legacy export behavior.

For an authorized rollout, deploy the additive Convex schema/functions first using the guarded `pnpm convex:deploy` workflow, then the exact matching frontend. Check generated bindings through the configured isolated non-production workflow before rollout; this local pass validates their TypeScript shape but does not upload code to an unidentified deployment. Preserve signed agreement versions, original event/audit text, queued language/template versions and stored rendered delivery bodies. Do not re-render historical content as a migration. Roll back by disabling the frontend Arabic flag/reverting the runtime while retaining additive data and frozen documents.

Required external acceptance: an isolated Clerk/Convex staging account for real account/host transitions and persistence; provider-controlled verification/CAPTCHA language; rendered founder review; and the messaging provider gates in `docs/19_GO_LIVE_MESSAGING_EMAIL_LEGAL_PRICING.md`. WhatsApp catalogue 1.1 is not Meta approval. Inbound opt-out is still absent; use mock/sandbox evidence for localization and do not enable live sending until that separate gate is met. Never send real messages merely to test translation. Staff and lead recipients still use the gym default where no independent language preference exists.

Recheck locally with `python3 docs/arabic/verify-lock.py`, `pnpm typecheck`, `pnpm convex:typecheck`, `pnpm lint`, `pnpm test`, the approved mock preview build, and Playwright. Use an isolated `NEXT_DIST_DIR`/port for browser runs; keep generated output out of source. Local results: 1,997 tests in 318 files plus 14 CLI guards, both typechecks, lint/secret audit, Arabic-enabled production preview build, decision lock, and 36 Arabic browser checks passed. The full regression run was 173/175; both failed journeys passed separate focused reruns after restoring baseline English copy and correcting the billing-preview locator. Exact commands, evidence and remaining acceptance are in the final section of `docs/arabic/EXECUTION.md`.

## Public Arabic review — 1 October 2026

- **Superseded 10 November 2026:** the room is closed to the public again. It lives at `https://platform.rivetjo.com/platform/arabic-room`, every review endpoint calls `requirePlatformAdmin`, and `/arabic-room` redirects into the platform console. The line below is history.
- Hashem explicitly requested a standalone, unauthenticated room with an Elias/Hashem picker. Canonical route is now `https://www.rivetjo.com/arabic-room`; old `/platform/arabic-room` links redirect before the platform shell mounts and preserve the question parameter. The name picker appears on opening/reload; a Switch name action is available after saving drafts.
- Review endpoints deliberately accept only the self-selected keys `elias` and `hashem`. Anyone with the link can read and edit either review identity. This is not account authentication and grants no access to gym/platform data. Shared server persistence, live queries, history, presence/following, conflicts, exports and dual approvals remain. Public mutations are rate-limited.
- Review-table identity validators now accept strings, retaining compatibility with legacy user IDs. The internal idempotent `arabicReview:migrateNamedReviewers` function remaps only review data and preserves answers, comments, history and approvals; it refuses duplicate answer conflicts and validates the old founder accounts. The pre-change production export showed zero answers, but migration is still run at release to catch intervening edits. No account permissions are changed.
- Updated the implementation prompt and review-room guide for the public route and self-declared identities. The questionnaire/version and all 247 questions are unchanged. An unrelated mock subscription test had a fixed September 30 expiry that failed on October 1; its asserted future boundaries now use relative dates.
- Verified locally: all 1,688 tests in 266 files, 14 CLI/environment guards, both typechecks, lint, production build and the updated browser journey pass. The browser journey covers old-link redirect, name selection/switching, keyboard answers, saving, export and 360/390/768/1440 layouts. Recheck with `pnpm test`, `pnpm typecheck`, `pnpm convex:typecheck`, `pnpm lint`, `pnpm build`, and `pnpm --filter web exec playwright test e2e/arabic-review.spec.ts`.
- Released runtime `83efaef043e6f125f783b8a47711647496c38f58` to `main`. Guarded Convex Production dry run/deploy passed with no index deletions; the internal migration completed (zero existing answers/history/rooms) and health returned `ok` at `1790844996513`. Anonymous production snapshot queries return the two fixed reviewer names. Vercel Production `dpl_9VHkXjinxQJcCnrjf3HWkcHcYJyU` is READY at that exact runtime SHA. A signed-out hosted browser followed the old link to the new public route, chose both names and showed connected live data without a login prompt or page errors. The hosted prompt download matches the committed file. [CI run 36839515858](https://github.com/hashemnusair/Rivet/actions/runs/36839515858) passed all 13 jobs, including all eight browser shards. No deployment commands remain owed.
- Read `docs/arabic/README.md`, `docs/arabic/IMPLEMENTATION_PROMPT.md`, and `apps/web/convex/arabicReview.ts` first.

## Arabic review room — 30 September 2026

- Canonical route: `https://platform.rivetjo.com/platform/arabic-room`, protected by existing Clerk/platform identity and server-side `requirePlatformAdmin` checks on all review endpoints. Intended reviewers are the existing two founder admins; additional active platform admins would join the required approval roster.
- Adds four platform-only tables: `arabicReviewVotes`, `arabicReviewHistory`, `arabicReviewRooms`, `arabicReviewPresence`. No tenant schema contract, money operation, authorization role or messaging setting changes. Additive schema must be deployed with `pnpm convex:deploy` before exposing the frontend route.
- Answers/comments persist per user, card and catalog version. Matching answers from all reviewers plus each person's approval produce `readyForImplementation`. Any edit or reviewer-roster change invalidates approval. Questionnaire changes require a version bump; old answers must not approve new options.
- Export the reviewed preferences in the room or through the read-only internal query: `CONVEX_DEPLOY_KEY='' pnpm --filter web exec convex run arabicReview:exportForImplementation --prod`. Output contains review comments, not credentials; keep it within the implementation task. Do not create votes or approvals on behalf of the founders.
- Source inventory, usage/architecture notes and the whole-product implementation prompt live in `docs/arabic/`. The prompt is also downloaded from the room. Actual Arabic implementation remains future work, based on the approved choices.
- Local tests: 1,686 tests, 14 CLI/environment guards, both typechecks, lint, build and review-page browser journey pass.

**Release verified:** runtime commit `5d3e562b13c0e822615486177744d8c5384df524` is pushed to `main`. Guarded Convex Production deployment to `descriptive-meerkat-589` succeeded after a clean dry run; the four review tables and six indexes (including the admin lookup index) are additive, with no index deletions. Health returned `ok` at `1790790287551`. The production export confirms exactly two reviewers (Elias Hreish Admin and Hashem Nusair admin), all 247 questions, revision 0 and no fabricated votes. An anonymous production query is rejected with `UNAUTHENTICATED`. Vercel Production `dpl_FxwPYGWd4JJ7eQEbRW1Rqx1poYT7` is READY at the same runtime SHA on all canonical domains. The review page and prompt download return HTTP 200; the downloaded prompt exactly matches the committed file. [GitHub CI run 36753603971](https://github.com/hashemnusair/Rivet/actions/runs/36753603971) passed all 13 jobs, including all eight browser shards. The founders can begin at https://platform.rivetjo.com/platform/arabic-room. No server deploy remains owed.

## Plain-language follow-up — 30 September 2026

Before this follow-up, Elias’s frontend commit `0970df0` was live on deployment
`dpl_8PHZ2LzSaANiShidYzt3QLuTsWBa`. It changes the Needs attention response
contract and therefore requires the matching Convex update.

- Guarded dry run and deployment from `de6960d` selected Production
  `descriptive-meerkat-589`; schema validation passed and no indexes were
  deleted. `health:check` returned `ok` at `1790784535383`.
- This releases Elias’s attention/renewal fixes and removes the obsolete
  Resolve function. It also changes new server error/notification wording.
  Existing stored audit events and notifications are preserved.
- Final server wording deployed from `2636398` through a second guarded dry
  run and release. No indexes were deleted; health returned `ok` at
  `1790784838755`. All 1,667 unit/component tests, both typechecks, lint,
  production build, dependency audit and 14 CLI/environment guards pass.
- Mac and Linux references were recaptured and inspected without changing
  screenshot thresholds. The complete standard browser suite passed on
  `b7cb6e3`; that run failed only its newly indexed dependency audit.
- Patched Vercel Production `dpl_CxJtxLfQ5k2kSPMnT881YDTsppr1` is READY at
  `8027f36a6bf1f94dd82b7f84dee82c79d4f45f93` on all canonical domains.
  Signup and all three sign-in doors return HTTP 200. Final CI passed all
  13 jobs at that exact source SHA (linked below). No backend deploy is owed.
- The repaired staging automation journey reads the paused monitor and
  history as owner and manager. It creates no rules and sends no messages.
  Staging credentials are still needed to exercise that live journey.
- Arabic localization is excluded. No account, payment, messaging setting or
  production data mutation is needed to verify this copy release.

**Release-gate follow-up:** standard CI `36743388036` built successfully but
its dependency audit detected newly indexed Next.js advisory
[GHSA-vcvr-r3jv-pc5j](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j).
Next.js and its ESLint packages are patched from 16.3.3 to 16.3.6 with the
lockfile updated. This small security update is required to close the release
gate; it does not change the product scope. The application has no `next/og`
`ImageResponse` usage. The patched local production audit reports no known
vulnerabilities. The patched production build, lint and all 1,667 unit/component
tests pass. All eight browser shards passed in the standard `b7cb6e3` run;
its only failure was the dependency audit. Patched hosted verification passed
all 13 jobs in [run 36744034609](https://github.com/hashemnusair/Rivet/actions/runs/36744034609)
at exact `8027f36a6bf1f94dd82b7f84dee82c79d4f45f93`.

## Walkthrough follow-up release, 28 September 2026

**Verified release:** all 13 jobs passed in
[run 36437542914](https://github.com/hashemnusair/Rivet/actions/runs/36437542914)
at `c2866dc119f936da282bfe83afa529278db168c1`. Vercel Production
`dpl_9tSuRKWHxDXgbE3cuwLALxcZPPJ3` is READY at that exact SHA on all canonical
domains. Convex was deployed from `c310a9c`; its backend and frontend runtime
source is unchanged through `c2866dc` (only tests/references/handoff changed).
No backend release remains owed for the feedback pass. Later handoff-only
commits do not change this runtime evidence. Signup and all three sign-in
doors returned HTTP 200.

Hashem authorized closing the feedback-pass release and will retest manually
later. The 27 September exploratory walkthrough already happened; see the
coverage and email findings at the top of `CURRENT_STATE.md`.

- Backup with file storage: owner-only local archive
  `~/.local/share/rivet/backups/production-before-jev-retirement-2026-09-28.zip`.
- Source `c310a9c` deployed with `CONVEX_DEPLOY_KEY='' pnpm convex:deploy -- --yes`
  after the guarded dry run selected Production `descriptive-meerkat-589`.
  Schema validation passed. Seven retired Jev indexes were removed as expected;
  all four populated retired tables retain the same record IDs as the backup.
  This release does not purge data or reactivate Jev.
- Post-deploy `health:check` returned `ok` at `1790605964359`.
- Local verification: both typechecks, lint/secret audit, production build,
  1,676 unit/component tests plus 14 CLI/environment guards, and 40 targeted
  preview browser journeys passed. Hosted run `36436717162` passed 12 of 13
  jobs; its sole failure was the stale equipment screenshot. The inspected
  replacement references and manual-intake assertions pass locally and in
  the final hosted run linked above.
- Vercel `dpl_2EBmR1Lct5uUNmiZ3KP2NFwZWN8p` is READY at exact `c310a9c`
  on the canonical domains. The one-hour project 5xx query returned no entries.
- Email: Production has 8 provider-accepted allowlist attempts among the latest
  16 deliveries. Other rows are suppressed for preference/type/provider reasons.
  `RESEND_WEBHOOK_SECRET` is absent by names-only inspection. The accessible
  Resend account does not own RIVET's domain. No send/retry, preference change,
  live-mode activation, DNS change or secret change was performed. Resolve
  provider access and inspect the actual invitation headers before declaring
  inbox delivery fixed; Hashem owns later manual acceptance.


The original feedback-pass publication did not deploy Convex. The follow-up
release above records the subsequent authorized backend deployment.

## Jev assistance retirement — 28 September 2026

Jev suggestions and their AI Gateway integration are retired from the active
runtime and setup path. Do not configure Jev feature flags, AI Gateway keys,
model settings, or gym-level Jev switches for new deployments. The historical
design and rollout record remains in `docs/21_JEV_ASSIST_FOUNDATION.md` and the
older entries in `CURRENT_STATE.md` for audit context only.

The removal is code and configuration cleanup, not a production data purge.
Unused `jev*` table definitions have been removed from the application schema;
existing deployment data is retained and is no longer included by the active
tenant-purge table list. Convex's deployment schema view and
`DefineSchemaOptions` documentation describe the schema/data boundary:
[deployment schema guidance](https://docs.convex.dev/dashboard/deployments/schema)
and [`DefineSchemaOptions`](https://docs.convex.dev/api/interfaces/server.DefineSchemaOptions).
Before any future retention decision, take the normal deployment backup and
obtain explicit approval for a targeted data operation. Never purge production
Jev rows as part of this retirement.

Release verification confirms the active package manifest, environment example,
and setup documentation contain no Jev or AI Gateway configuration. The
remaining product surfaces should continue to operate through their ordinary
deterministic paths after the feature files are removed.

## Deployment target selection

Production is `rivet:rivet:production` / `descriptive-meerkat-589`;
Development is `fleet-otter-621`. The local `apps/web/.env.local` deploy-key
override previously made a plain `--prod` inspection target Development.
For a deliberately authorized Production release, suppress that local override
with `CONVEX_DEPLOY_KEY='' pnpm convex:deploy -- --dry-run --yes` and verify
the target before applying the release. Names-only Production inspection uses
`CONVEX_DEPLOY_KEY='' pnpm convex:env:names -- --prod`. These empty overrides
do not expose or change the stored key. Retired Jev walkthrough instructions
are archived in `docs/21_JEV_ASSIST_FOUNDATION.md`, not active release steps.

## Fresh start: removing the Production test gyms, 14 September 2026

Elias decided on 14 September 2026 to delete the Production test gym and start
Production fresh. **Executed by Elias on 17 September 2026** (results in
`CURRENT_STATE.md`); the procedure stays here for any future test tenant.
The tooling behind it is the set of internal Convex functions in
`apps/web/convex/tenantPurge.ts` (tests in `tenantPurge.test.ts`). The web app
cannot reach them: they run only from the Convex dashboard's function runner
or `convex run` by an operator who holds the Production deployment.

What "fresh" means here. A test organization is removed with everything it
owns: every row in every table that carries an `organizationId` (the test
verifies that list against the schema), its stored media files, and the gym
applications that provisioned it. Its Clerk organization is deleted and the
pending RIVET invitations that pointed at it are revoked. Afterwards the
accounts that belong to no gym and are not platform administrators, and any
leftover applications, are listed and removed only by explicit choice.
Platform administrators, the platform audit trail, the plan catalogue and the
global configuration rows stay. `platformAuditEvents` receives a start event
with the reason, a completion event with per-table counts, and the Clerk
outcome for every purge, so the trail explains why a gym disappeared.

### Before you start

1. Release the current `main` through the guarded flow (`pnpm convex:deploy
   -- --dry-run --yes`, then `pnpm convex:deploy -- --yes`). The purge
   functions must be on Production before they can be run; they were not
   deployed by the session that wrote them.
2. Take a fresh snapshot export from the Convex dashboard (Settings → Backup
   & Restore) and note its time. It is the only way back.
3. Confirm `RIVET_EMAIL_MODE` is not `live` (the
   names-only check: `pnpm convex:env:names -- --prod` proves presence, not
   value; the dashboard shows the value). Nothing about a deleted gym should
   be mid-delivery while its rows disappear.
4. Decide which accounts must survive. Everyone who will use Production
   afterwards, Elias and Hashem included, must either be a platform
   administrator or simply not be passed to the residue deletion in step 6.
   The purge itself never deletes a user.

### Procedure

Run every command from `apps/web` in a shell where no `CONVEX_DEPLOY_KEY` is
exported, so `--prod` selects the Production deployment of the linked project
(the CLI warns when a deploy key overrides it). Never add `--verbose`; the
secret-safe command policy below still applies. Results contain counts,
slugs and masked emails only; they are safe to paste into the handoff.

1. List the organizations and note the exact `slug` and `name` of each test
   gym. On 17 September 2026 there were five, all test or demo tenants:
   `forge-fitness` ("Forge Fitness Club", the seeded demo tenant),
   `elias-gym-aa87cea8990b` ("elias gym"), `rivet-qa-gym-20260808-8dcc74222ced`
   ("RIVET QA Gym 20260808"), `hashem-test-5fb83293ee76` ("Hashem Test") and
   `elias-test-gym-1-2159fbd31f08` ("elias test gym 1"):

   ```bash
   pnpm --filter web exec convex run tenantPurge:listOrganizations --prod
   ```

2. Inventory one gym (read-only, repeatable): per-table counts, the linked
   applications, and whether a Clerk organization id is recorded.

   ```bash
   pnpm --filter web exec convex run tenantPurge:inventory '{"slug":"<slug>"}' --prod
   ```

3. Purge that gym. All four guards must match: the slug, the organization's
   exact name, a reason of at least ten characters, and the acknowledgement
   sentence verbatim. `clerk: "delete"` also removes the Clerk organization
   and revokes its pending invitations; `"keep"` leaves Clerk untouched.

   ```bash
   pnpm --filter web exec convex run tenantPurge:purge '{"slug":"<slug>","confirmName":"<exact name>","reason":"Retiring the Production test gym before launch","acknowledge":"permanently delete this organization and everything it owns","clerk":"delete"}' --prod
   ```

   The result lists rows deleted per table, stored files deleted, linked
   applications deleted, and the Clerk outcome (`completed`, `skipped: …`,
   `partial: …` or `failed: …`). Rows are removed in bounded pages (100 per
   transaction by default; add `"batch":25` if a table with very large rows,
   such as exports, trips a transaction limit). A run that stops part-way is
   re-run with the same arguments and continues; once the organization row is
   gone the slug no longer resolves. If the Clerk outcome is not `completed`,
   finish it in the Clerk dashboard (Organizations → delete; Invitations →
   revoke) and record that.

4. Repeat steps 2 and 3 for the other test gym.

5. List the residue: the organizations left (none, if both test gyms are
   gone), the platform administrator count, the accounts attached to no gym
   (masked email, and whether a Clerk user exists behind the account or it is
   a placeholder that never signed in), and the applications.

   ```bash
   pnpm --filter web exec convex run tenantPurge:listResidue --prod
   ```

6. Delete only the accounts and applications you choose. Each account is
   re-checked at deletion time (platform administrators and accounts that
   meanwhile joined a gym are skipped and reported); `clerk: "delete"` also
   deletes the matching Clerk users.

   ```bash
   pnpm --filter web exec convex run tenantPurge:deleteResidue '{"userPublicIds":["<publicId>","…"],"applicationPublicIds":["<publicId>","…"],"reason":"Fresh start before launch","acknowledge":"permanently delete these accounts and applications","clerk":"delete"}' --prod
   ```

7. Verify: `tenantPurge:listOrganizations` returns `[]`, `tenantPurge:listResidue`
   shows only the accounts you kept, `health:check` returns `ok`, the public
   gym directory is empty, the platform console lists no gyms, a kept account
   signs in and lands on its area, and Clerk's Organizations page no longer
   shows the test gyms.

8. Record the value-free results (counts and outcomes, the snapshot time, the
   Production deployment name) in `CURRENT_STATE.md`, and close the
   "two test gyms are publicly listed" and "restore the test gym" items in
   docs/13.

### What survives on purpose

- Global rows without tenant data: `platformAuditEvents` (including the purge
  events), `publicRequestGuards`, `publicRequestIdempotency`,
  `marketingPreferenceMigrations`, `messagingWorkerState`,
  `maintenanceState`, `operationalEmailWebhookEvents`, `platformProspects`
  (the platform console's pilot prospect list).
- Users with `platformAdmin: true`, always. Other users only go through
  `deleteResidue`, by the ids you pass.

### Do not

- Do not clear tables from the dashboard or import an empty snapshot instead:
  that also removes platform administrators, role catalogues and the audit
  trail, and leaves the Clerk organizations behind.
- Do not run `seed:seedDemoTenant` on Production afterwards; a fresh
  Production gets its first gym through a real application and provisioning.
- Do not run any of this against Production from an agent session. The
  session that built the tool ran it only against the in-memory test harness.

## Domain routing release, 11 September 2026

All four hosts serve the same `rivet-web` Next.js deployment. Route ownership is enforced in `src/lib/routing/host-routing.ts`, before Clerk redirects in `src/proxy.ts`, and on cached browser navigation by `HostRouteGuard`.

| Host | Entry and owned routes |
| --- | --- |
| `rivetjo.com` | Permanent redirect to `www`, or directly to the owner of an old app URL |
| `www.rivetjo.com` | Landing `/` and `/ar`, gym application `/signup`, terms and privacy. The landing is never shown to a signed-in account: it hands off to `/login`, which opens `dashboard`, `app` or `platform` by role. Terms and privacy stay readable when signed in. |
| `dashboard.rivetjo.com` | Root opens `/dashboard`; all gym workspace routes, `/login/gym` and invitation acceptance. Includes employed trainers. |
| `app.rivetjo.com` | Root opens `/customer/discover`; `/customer/*`, member login/signup and public offers. `/signup` redirects to `/login/member/create`. Includes member PT booking. |
| `platform.rivetjo.com` | Root opens `/platform`; `/platform/*` and `/login/admin`. Convex platform-admin authorization remains required. |
| `admin.rivetjo.com` | Legacy alias, redirects to the canonical route owner. |

`/login` is a shared identity resolver. A successful password sign-in always goes through it. It reads the Convex role, opens `/login` on the account's destination host before initializing member/branch state, and then opens the workspace. A `next` continuation survives when it belongs to that account's area. Browser-normalized external paths, auth loops and requests for another area use the role's default instead. Deep-link query strings are retained; explicit browser handoffs retain fragments. Generic login, API endpoints, Clerk handshakes and assets remain local on the four canonical hosts. Localhost and Vercel preview URLs do not redirect to production.

Clerk uses the existing production instance for the root domain. [Clerk supports shared sessions across subdomains by default](https://clerk.com/docs/guides/dashboard/dns-domains/subdomain-allowlist); this setup does not require satellite domains. The provider explicitly allows redirects among the four origins and apex. If Clerk's Allowed Subdomains restriction is enabled, it must contain `www`, `dashboard`, `app` and `platform` under `rivetjo.com`. No cookies or tokens are copied through application URLs or browser storage.

Release checks:

- Run `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`.
- Run `CI=1 PLAYWRIGHT_PORT=3123 pnpm --filter web exec playwright test e2e/host-routing.spec.ts e2e/role-routing.spec.ts --retries=0`. The hostname tests send production host headers to the local mock server. Client handoffs have unit coverage; role journeys run on localhost because Clerk development initialization is not a production-domain session test.
- Check that the same Ready production deployment serves all four canonical hosts.
- Verify `www/login/gym` → `dashboard/login/gym`, `www/customer/my-gyms` → `app/customer/my-gyms`, `www/platform` → `platform/platform`, and `app/signup` → `app/login/member/create`. Use HTTPS URLs and check preserved query strings without credentials.
- In a real signed-in browser, test owner/manager/receptionist, member and platform-admin role handoffs, branch selection, sign-out and opening an old URL. Provider session checks require an existing authorized account; mock-role tests do not establish Clerk production session continuity.

No Convex deployment or DNS change is required for this frontend release. Do not deploy unrelated backend work to release these routing changes. Deployment evidence and test outcomes are recorded in `CURRENT_STATE.md`.

## Before Hashem and Elias's walkthrough

1. Pick the test environment and a disposable gym. Record the site URL, Vercel project, Convex deployment and Clerk instance. Keep the existing live messaging pause in place. Note that the Production test gyms are scheduled for removal (see "Fresh start" above); after that removal the walkthrough gym must come from a real application and provisioning.
2. Agree on the release commit. From a clean main checkout, run `git pull --ff-only` and `git rev-parse HEAD`. In GitHub Actions, open the run for that exact commit and inspect every job. A successful build or code-generation job alone does not establish a passing browser suite or a deployment.
3. In Vercel, open the deployment serving the walkthrough domain. Check its source commit, Ready status, environment and domain assignment. Check each separately deployed app/console domain that the walkthrough uses. An unrelated Ready preview does not prove that the intended domain serves the chosen commit.
4. Have Elias confirm the Convex target and successful release from the agreed checkout. Done for `db43d7d` on 11 September 2026. Since then the backend commits `7687434`, `65f3858`, `c53666a`, `eba4696`, `936da61`, `8c83f47`, `05d3f65` and `7948027` (payables precision, trainer-account rule and deactivated identity projection, currency text in audit/timeline/notifications, trainer profile archived on deactivation) are on `main` but not released; the guarded dry run from `bef1656` on 14 September 2026 confirmed the Production target `descriptive-meerkat-589`, clean schema validation and no index deletions, and Elias then deployed those commits through the guarded flow on 14 September 2026; a later read-only dry run showed no remaining schema or index change. On 17 September 2026, on Elias's instruction, the agent session released `0d938f5` (WhatsApp-only worker, `tenantPurge` functions, public-surface guard test) through the guarded wrapper: dry run clean, deploy succeeded, post-deploy `health:check` ok; no schema or index change. Repeat the dry run and deploy for any later backend commit. Use the guarded `pnpm convex:deploy` workflow and the additive ordering below if that release is still pending. Record the source SHA, deployment name, time and deploy result. Convex code generation and the frontend Git SHA do not prove backend deployment; do not assume the dashboard exposes a matching Git SHA automatically.
5. Confirm that the frontend points to that Convex target and that its Clerk instance matches the backend authentication configuration. Compare target names/URLs and instance identities in provider dashboards; do not copy secret values into chat, logs or this document. The existing safe environment-name command can establish presence, not verify secret values.
6. Use separate real staff/member browser sessions. Verify the new class cancellation, purchase-date update and checklist assignment once on synthetic records, then run the business-day scenario below. Record expected versus actual behavior and the exact release identifiers for each failure.

Deployment confirmation is a separate step from this code change. No new Convex release or live-provider activation is claimed here.

## Repository workflow release requirements, 8 September 2026

This section supersedes the earlier integrity-only statement that no new indexes or public operations are required. The full coding batch in `CURRENT_STATE.md` has not been released to Convex by this task. The deploy command remains `pnpm convex:deploy`; never use raw deploy or verbose output.

1. Verify the exact Git SHA and target environment before release. Drain in-flight messaging actions using the existing controls. The new code still includes the earlier renewal lease-token protection.
2. Deploy additive schema/indexes and backend functions together before allowing the new frontend actions. New indexes are `domainRecords.by_message_due`, `domainRecords.by_message_lease`, and `renewalDeliveries.by_status_channel_due`. Convex builds them over existing records; there are no duplicate queue-projection columns or custom messaging data migrations. The singleton `messagingWorkerState` table records source rotation.
3. New optional fields cover purchase expected delivery dates, checklist assignee snapshots, identity backfill issue markers, and maintenance cursors/skipped counts. Existing records validate without invented delivery dates or staff assignments. The new operations are dated class cancellation, purchase delivery-date update, checklist assignee listing and dated assignment.
4. The existing 15-minute identity maintenance cron now uses `customer_membership_identity_v2` and visits 100 records per run through a stable cursor. Member reads retain compatibility scanning until v2 completes. Inspect only safe counts/status plus synthetic fixture outcomes; `skippedCount` includes profile-only and identity-less records, whose per-record issue markers allow a separate recovery review. Completion means the scan finished, not that every historical identity was repairable.
5. In a synthetic runtime, verify cancellation twice, cancelled-date booking refusal, next-week availability, purchase-date edits through receiving, branch-ineligible assignment refusal, and correcting a previous-day checklist without modifying today. Confirm both queue sources make progress, expired leases are reclaimed, disabled gyms advance behind the due window, and the identity cursor reaches later records.
6. Release the corresponding frontend and record its SHA plus backend/environment verification. Restore messaging controls only after safe checks. Hashem's joint business-day walkthrough and live-provider activation remain explicitly deferred.

Rollback must keep all stored optional fields and the new table accepted. A frontend rollback cannot undo recorded cancellations, reassignment audits, receipt/stock facts or backfill projections. Do not erase those records or automatically replay provider requests. No historical money repair is included.

## Backend integrity release requirements, 8 September 2026

The backend integrity commits listed in `CURRENT_STATE.md` are code changes only. No Convex deployment or provider activation was performed. Main publication remains separate from backend release; the inspected GitHub workflow runs checks and credential-gated codegen, while Vercel builds with `pnpm build`.

For a later authorized release, first verify the exact target and exercise the changes with synthetic data in an independently owned, non-production runtime. Have the operator drain in-flight messaging actions using the existing delivery controls before replacing worker code. Deploy schema and functions together through `pnpm convex:deploy`, then verify attempt ownership, opt-out suppression and cleanup progress before restoring the previous delivery settings. Do not use live messages to prove the change.

`renewalDeliveries.leaseToken` is optional, so existing rows validate without a migration. A legacy queued row receives its token when next leased. In-flight workers from old code have no stored token, so their late completion is rejected; draining them avoids unnecessarily repeating an ambiguous provider request. No indexes or public API operations change, and no generated files need regeneration for this schema-only type addition.

Rollback must keep the optional field accepted while stored rows contain it. An application rollback alone neither rolls back Convex nor restores expired files/CSV bodies removed by cleanup. Suppressed messages, attempt events and member timelines are durable facts; do not erase or replay them automatically. No historical financial repair is part of this release.

## Purpose

This is the orientation and release-control document for RIVET. Use it to answer four questions:

1. Which product surface am I looking at?
2. Which identity, role, tenant, and branch authorize the action?
3. Which provider owns each part of the workflow?
4. What must be verified before a real gym is invited?

Never record secret values in this file, screenshots, commits, issues, or chat. Record variable names, environment ownership, verification result, date, and operator only.

## Current repository state — 31 August 2026

### Combined dated-class and daily-operations batch — 31 August 2026

- Additive Convex tables are `classOccurrences`, `classBookings`,
  `classMemberStats`, `checklistTemplates`, and `checklistRuns`. The analytics
  work also adds `domainRecords.by_organization_type_created`. Treat all of
  these as one deployment unit; do not publish only the frontend surfaces.
- Dated class writes own capacity, membership/branch access, audience policy,
  waitlists, attendance finalization, promotion, no-show projection,
  substitution, timeline, and audit evidence. Coach payout and all analytics
  operations are read-only and create no money or ledger facts.
- Daily checklist runs are idempotent per template and branch-local date.
  Templates snapshot into a run so later edits do not rewrite completed work;
  failures/corrections are reasoned and audited, and maintenance escalation
  uses the existing operations contract.
- Reports use server branch scope and tenant-local boundaries. Class
  utilization derives untouched weekly timetable dates in the requested range
  as zero-booking capacity, then overlays saved occurrence/booking facts. This
  avoids the false claim that only interacted-with classes were offered.
- Application history preserves the parallel branch through merge `6a970cd`;
  the class-utilization completion is `6cc54a6`. No provider was enabled and no
  Production tenant record was mutated by this implementation batch.
- The combined static gate passed both TypeScript checks, zero-warning
  lint/secret audit, 176 Vitest files / 1,054 tests plus 14 repository-safety
  tests, the 59-route Production build, dependency audit, and diff check.
- The final clean-server Playwright run passed all 47 credential-free journeys;
  the 14 isolated-staging journeys were explicitly skipped and no journey
  failed.
- Application tip `fdd6dac` is pushed on matching local/GitHub `main`.
  GitHub Actions run `33349634901` passed all three jobs, and Vercel deployment
  `A9RNZUP3tK2taFs2vU7VVD9Mho19` completed for that exact SHA.
- The guarded names-only check and dry run selected Production
  `descriptive-meerkat-589`. The matching deploy completed schema validation,
  added 21 class/checklist/reporting indexes, deleted none, and returned
  `status: ok` from the read-only health operation. No provider activation,
  seed, import, restore, or Production tenant-data write occurred.

### Credentialed Development release pass — 31 August 2026

- Role-specific Development sessions passed owner settings, staff
  authorization, membership lifecycle, reception, finance reconciliation,
  member portal, isolation/audit, personal training, and realtime coverage.
  Cleanup evidence is now executable: any planned, failed, or abandoned entry
  fails the journey instead of merely being attached to the report.
- Live checks corrected legacy-role capability compatibility and the dedicated
  staff-invitation action argument contract. The fixes have unit, permission,
  adapter, and credentialed browser coverage.
- Public trial/CRM and gym provisioning remain intentionally blocked until the
  Development deployment `fleet-otter-621` receives a private
  `RIVET_PUBLIC_REQUEST_PEPPER`; do not record or pass its value through a
  command or agent transcript. Refresh the Development salesperson browser
  state before rerunning the trial journey. Automation remains disabled.
- The local static gate passed both typechecks, lint/secret audit, 169 Vitest
  files / 1,013 tests plus 14 repository-safety tests, the 58-page Production
  build, a focused two-role class browser regression, dependency audit, and
  diff check. The pushed GitHub workflow owns the clean-server, complete
  credential-free Playwright result for the release commit.
- Release tip `b1da867` is pushed on matching local/GitHub `main`. Vercel is
  green for the exact SHA. The guarded Convex dry run and deploy explicitly
  selected Production `descriptive-meerkat-589`, passed schema validation, and
  deleted no indexes. Production health is `ok`; the renewal aggregate is zero;
  subscription reconciliation remains disabled and previewed zero invoice,
  past-due, or suspension writes across five organizations.
- The authenticated owner session passed Audit, Operations, Finance/Statements,
  and Settings after a hard reload, with no recovery banner or browser errors.
  Renewal recovery was visibly off and external delivery disabled. GitHub run
  `33341837875` passed all three jobs, including the clean-server
  credential-free browser suite.

### Membership-state migration and referral-sharing batch — 30 August 2026

- The file-first CSV/XLSX importer accepts profile-only rows or mapped
  active/scheduled membership state at an explicit cutoff date: source plan,
  start/end, remaining visits, current freeze, opening balance, and read-only
  historical paid-total evidence. Source plan labels must be mapped to an
  active RIVET plan before commit.
- Imported terms are not sales and use zero sale price. Opening balances are
  migration receivables with accounting-source posting disabled. Historical
  paid totals are evidence records, not payments or receipts. This prevents a
  migration from inventing cash, revenue, tax, or shift history.
- Batch resume, rejected-row export, seven-day undo, and audit provenance cover
  every artifact created by an import. Undo succeeds only while the exact row
  versions are untouched and no later operational or financial reference
  exists. The original workbook body is never retained.
- Member referral URLs use opaque tokens. Creation is authenticated and tied
  to the member's exact portal/operational membership; public trial submission
  validates the token against the target tenant/gym and a live referrer. Only
  the resulting CRM lead carries `referredByMemberId`; the public token is not
  persisted on the trial booking.
- A completed trial sale creates the referred member with that attribution and
  then uses the existing one-time referral reward rules. Gym-configured enable,
  reward days, rolling cap, active-referrer membership, and immutable reward/
  audit evidence remain authoritative.
- Application commits are `d4a66c8`, `24e3749`, `fe54838`, and `31eae98`,
  following partner-preserving merge `d2a45e2`. The local gate passed both
  TypeScript checks, lint/secret audit, 169 Vitest files / 1,011 tests plus 14
  repository-safety tests, the 58-page Production build, dependency audit,
  diff check, and 46 credential-free Playwright journeys with 14 explicit
  staging-only skips and zero failures. No Convex deploy, provider activation,
  or Production tenant-data import was performed for these commits. Elias's
  follow-up `3c43829` records a clean Convex Production deploy through the
  preceding merge `d2a45e2`; release the newer migration/referral tip only
  through the exact-target procedure below.

### Migration and front-desk transaction batch — 30 August 2026

- Member migration is file-first and accepts CSV or XLSX. Parsing and column
  inference happen in the browser; Convex receives canonical mapped CSV plus
  source filename/kind/header/mapping provenance. The original workbook body is
  not stored.
- `memberImport` records own preview rows, per-row outcomes, cursor progress,
  created-member references, and the seven-day undo deadline. Commit and undo
  are bounded and idempotent. Undo archives only members that still match their
  import-created version and have no subsequent operational or financial
  references; changed records are skipped and reported.
- `members.create_and_sell` is the atomic front-desk boundary for a new member
  and first membership. It enforces member-write and membership-sale
  permissions, plan/branch/payment rules, duplicate review, and a year-long
  idempotency record inside one Convex transaction. Any thrown validation or
  payment error rolls back the member, membership, charge, and receipt.
- Member migration now supports the bounded membership-state contract above.
  It still excludes fabricated historical sales/payments/receipts/cash shifts,
  multiple old terms, and posted financial history.
- Application commits are `f60a724`, `8726737`, `7f336c9`, and `822f328`.
  The local gate passed 166 Vitest files / 990 tests plus 14 repository-safety
  tests, both TypeScript checks, lint/secret audit, the 57-page build, 43
  credential-free Playwright passes / 14 explicit staging-only skips / 0
  failures, the Production dependency audit, and the diff check. Exact
  deployment and hosted verification evidence follows.
- Release commit `156f9b1` is aligned on local and GitHub `main`. GitHub
  Actions run `33311009377` passed all three jobs, including the credential-free
  browser gate. Vercel deployment `dpl_HXZ7Qym8nDaaSiVkQMFTRUCxjngq` is
  `READY` for the exact SHA; the canonical site returned HTTP 200.
- The exact-target guarded Convex dry run and deploy selected Production
  `descriptive-meerkat-589`, completed schema validation, deleted no indexes,
  and added `domainRecords.by_type_customer_profile`,
  `domainRecords.by_type_customer_user`,
  `domainRecords.by_type_export_expiry`, and `maintenanceState.by_key`.
  Read-only `domain:query` operation `health` returned `status: ok`.
- Convex repeated the existing Free-plan overage warning. No plan/PAYG change,
  provider activation, seed, import, restore, or Production product-data
  mutation was performed.

### Quality-of-life architecture batch — 30 August 2026

- New private persistence is owned by the authenticated user and organization:
  `userSavedViews`, `userOnboardingProgress`, `pushSubscriptions`,
  `recentWorkspaceItems`, and `pinnedWorkspaceItems`. Bulk jobs, duplicate
  cases/merge records, and export jobs use the existing bounded domain-record
  storage pattern. Every adapter path remains behind `GymOSApi`; mock and
  Convex implementations have parity coverage.
- New staff routes are `/members/duplicates`, `/getting-started`, `/exports`,
  and `/automations/[ruleId]`. New member routes are `/customer/finance`,
  `/customer/receipts/[receiptId]`, and `/customer/getting-started`; `/offline`
  is the intentionally non-sensitive offline fallback.
- Saved views and onboarding progress are tenant/user scoped. Bulk work,
  duplicate decisions, exports, workspace search, recents, and pinned actions
  are permission and branch scoped at the server boundary. Duplicate merge
  projections link history without changing completed payment, receipt,
  accounting, or audit facts; member-owned identities are blocked from
  automatic merge until supervised identity resolution. State-derived owner
  readiness cannot be completed with a tutorial-progress mutation.
- The service worker is served at `/sw.js`. Its allowlist contains the offline
  and brand shell only; all authenticated, customer, finance, receipt, QR,
  check-in, API, and Convex traffic is network-only. Push subscriptions store
  user consent/readiness only; no delivery provider was activated.
- Automation delivery remains fail-closed. The read-only monitor may expose
  existing rules and execution facts, but create/update/manual-run/retry paths
  require the server environment name `RIVET_AUTOMATIONS_LIVE` to equal
  `"true"`. Keep it absent until provider configuration, consent, and release
  approval are complete.
- Export content is generated from authorized projections, includes generation
  time, tenant timezone, branch scope, and applied filters, and is available
  inline for at most 24 hours. Sensitive export requests produce immutable
  audit evidence and do not place personal data in filenames or logs. CSV
  strings are neutralized against spreadsheet-formula execution and PT exports
  derive their member set from the actor's branch-scoped projection.
- Local evidence at review-branch tip `6296fea` passed both TypeScript checks,
  lint/secret audit, 161 Vitest files / 977 tests, 14 repository-safety tests,
  the 57-route Production build, 43 credential-free Playwright journeys with
  14 explicitly staging-only skips, the production dependency audit, and the
  diff check. No Convex/Vercel deploy, environment mutation, provider
  activation, or Production tenant-data write was performed.
- Release operators must still run the credentialed isolated-staging journeys
  and the existing exact-target deploy/runbook gates before release. Legal and
  commercial copy, full Arabic localization, and measured performance work are
  intentionally reserved for final pre-launch closure.

### Clean-tenant engagement and operations batch — 29 August 2026

- A new gym starts with an isolated, empty tenant. Existing records arrive
  through explicit onboarding workflows, beginning with the preview-first
  member CSV importer; no Production demo seed is part of tenant creation.
  Import accepts a selected file or pasted CSV, exposes a template, normalizes
  contacts, surfaces duplicates and errors before commit, and is independently
  capped by the server at 5 MB (UTF-8 bytes) and 10,000 rows.
- Phone identity and WhatsApp URLs share an international normalization
  contract. Organization calling code is configurable, Jordan `962` is the
  provisioning default, and explicit `+`/`00` country codes win. A WhatsApp
  handoff logs only that RIVET opened an external conversation and scheduled a
  follow-up; it is not provider delivery evidence.
- Branded offer links are bearer-token public resources with explicit expiry,
  rate limiting, idempotent accept/decline, and immutable response/timeline
  facts. Acceptance does not collect money or activate a membership.
- The Facilities tab is authenticated and branch-scoped. Zone QR codes are
  navigation shortcuts that prefill a task; they never grant public write
  authority. Waiver/document capture is not included without approved legal
  copy, retention policy, and pilot demand.
- Facility list/Today reads now select status and relationship indexes rather
  than broad organization scans. Regression volumes cover 600 facility tasks
  and 25,000 Today candidates; the dashboard returns a bounded ranked set only
  after truthful totals and deduplication are calculated.
- These changes are committed in `ea19e03` through `0db74af`, with release
  documentation at `63d97de`. A final fetch found no newer partner commit.
  Both TypeScript checks, lint/secret audit, 157 files / 958 Vitest tests, 14
  repository-safety tests, the 51-page build, 41 Playwright passes / 14
  explicit credential-gated skips, the clean Production dependency audit,
  Impeccable detector, and diff check passed.
- Exact Production Convex `descriptive-meerkat-589` passed the guarded dry run
  with no deleted indexes; the additive facility-status index and matching
  functions were deployed, and `health:check` returned `ok`. No tenant records
  were seeded or changed. GitHub Actions run `33260137190` passed all jobs and
  exact-SHA Vercel Production deployment
  `dpl_F2BWHM7DQWmVEaJA8HtwnbUUauQm` is `READY`; canonical public surfaces
  returned successfully.

### Platform closure and recovery artifact — 29 August 2026

- `main` and `origin/main` matched at `04b1f0f` after a fresh fetch with no new
  partner work before this release-record update. Read-only Production
  platform-owner acceptance passed for Overview, Applications, Gyms, Pricing
  & entitlements, Billing, and Support without page or console errors.
- The explicitly approved Hashem Test listing change was saved with an
  immutable audit reason. The hidden state persisted after reload, public
  discovery retained Elias Test but no longer returned Hashem Test, and the
  hidden tenant's direct URL returned not-found without QA-content leakage.
  No tenant history was archived or deleted.
- The obsolete Production deploy key `vercel-production` was revoked after its
  Vercel consumer had already been removed. `rivet_prod_cli` remains for the
  trusted operator flow, and the documented non-Production GitHub credential
  was not changed.
- The Free plan disables Convex's managed **Backup Now** control. No purchase
  or PAYG change was made. The supported CLI instead created an exact-target
  snapshot export of `descriptive-meerkat-589`, including file storage, at
  `/Users/hashemnusair/Documents/RIVET Production Backups/rivet-production-descriptive-meerkat-589-2026-08-29.zip`.
  The local artifact is mode `0600`, passed ZIP integrity verification, and has
  SHA-256 `bd11a9f179bb3674164a4cb9c5f598d92ce38b76edad75b674105c08dc20cbb4`.
  Keep it outside source control and treat it as sensitive Production data.

### Active-owner acceptance and public-profile repair — 29 August 2026

- A fresh fetch found no newer partner commit; `main` and `origin/main` match
  at `fb43a14`. The authenticated Production owner belongs to `elias test gym
  1`, the intended pilot/test tenant.
- Read-only owner acceptance passed for dashboard, Operations/inventory,
  checkout readiness, Finance and all management statements, finance controls,
  a completed receipt, Settings, Renewal recovery off, and direct denial from
  `/platform`. The browser console remained clean and no product record or
  setting was mutated. Credential-free responsive Playwright passed; the
  authenticated Chrome viewport could not be forced to mobile and must not be
  reported as signed-in mobile evidence.
- `fb43a14` prevents a valid public gym detail from rendering **Gym not found**
  while its first marketplace snapshot is still loading. The full local gate
  passed with 148 files / 914 tests, both typechecks, lint and secret audit, 51
  built routes, 39 Playwright passes / 14 isolated-staging skips, a clean
  production audit, and diff check. GitHub Actions run `33240389955` passed all
  jobs and Vercel Production deployment `dpl_Ep5eEmAYBdRrpyqH6Mf1hhvb29rj`
  is `READY`; the canonical Elias Test detail loaded without console errors.
- At this acceptance checkpoint, Hashem Test was still a public historical QA
  tenant. The later platform-closure action documented above hid its listing
  with audit evidence while preserving its transaction history.
- Convex Production is healthy but reports 1.65 GB August database I/O against
  a 1 GB Free-plan allowance. The later platform-closure action documented
  above created and verified a current exact-target export outside the
  repository. Capacity remains a launch gate; the missing-export gate is
  closed. Clerk is confirmed as a live Production instance; open sign-up and
  disabled MFA are documented policy decisions, not silently assumed release
  defaults.

### Production release closure — 29 August 2026

- `main` and `origin/main` matched at `d06021e` after a fresh fetch. Convex
  Production was explicitly selected as `descriptive-meerkat-589` with the
  local Development key suppressed. The guarded dry run and deploy completed
  schema validation, reported no deleted indexes, and deployed the current
  functions without a destructive migration.
- `health:check` returned `ok`. `renewalJobs.releaseAudit` returned zero rows in
  all four categories. `subscriptionReconciliation.preview` processed five
  organizations, found two eligible boundaries, projected zero invoice,
  past-due, or suspension actions, and reported `enabled: false`. Operational
  email and subscription reconciliation remain default-off.
- The Vercel project-level Build Command was corrected from the legacy raw
  Convex deploy hook to `pnpm build`. The Production `CONVEX_DEPLOY_KEY` was
  removed from Vercel after the authenticated operator path was proven. Fresh
  Production deployment `dpl_8thJP5sjVUgH9YZREpQjgerpUbfh` built exact head
  `d06021e` with 51 pages and no Convex deploy command; it is `READY`, canonical
  aliases resolve, and initial error/HTTP-500 scans were empty.
- Public landing, directory, and gym-detail reads completed without page or
  console errors. Two test gyms are publicly listed, and one exposes
  disposable-verification copy and test membership data. Exact-target content
  cleanup or unpublishing is required before launch. No tenant record was
  changed during this read-only verification. Closed on 17 September 2026:
  every test tenant was purged through the "Fresh start" procedure.

- The approved topology is Next.js App Router on Vercel, Clerk for identity,
  and Convex for tenant/branch-scoped data and business rules. `GymOSApi` is
  the page-facing boundary; `ConvexGymOSApi` is the Production implementation
  and `MockGymOSApi` is explicit preview/test infrastructure. The former
  FastAPI/PostgreSQL/Redis topology is not an implementation requirement.
- The repository-hardening sprint final application/code verification tip is
  `3c99fc7`; the final pushed history also includes this documentation
  reconciliation, after
  starting from `e1cac31127a94659ad95f1e0f5f45f536678fa6f`. The local gate
  passed with 148 Vitest files / 913 tests, 14 repository safety tests, both
  TypeScript checks, lint and secret-output audit, a 51-route build, 39 passed
  and 14 explicitly skipped credential-gated Playwright journeys, no known
  production audit vulnerabilities, and a clean generated-output worktree.
- Public catalog/marketplace subscriptions now have fresh-listener retry,
  bounded first-snapshot timeouts, last-good-snapshot retention, and approved
  fallback plans. CRM contact normalization/correction, owner validation,
  audit facts, event-backed progression projections, and permanent
  credential-free role-routing browser coverage are implemented and tested.
- CI runs the credential-free Playwright suite with the sanctioned mock preview
  mode, while 14 staging/Convex journeys remain skipped unless explicit
  isolated credentials are supplied. It also audits production dependencies,
  checks diffs, and asserts a clean worktree after build and browser tests.
- This sprint did not deploy Convex, change Production provider configuration,
  enable a provider or job, run credentialed staging, or mutate Production
  data. GitHub Actions run [33127740606](https://github.com/hashemnusair/Rivet/actions/runs/33127740606)
  passed for `3c99fc7`, and Vercel Production deployment
  [`dpl_28TJU394KFMmiE1bxddpZj2TVMc5`](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/dpl_28TJU394KFMmiE1bxddpZj2TVMc5)
  is `READY` for that exact tip; the canonical site returned HTTP 200.

### Membership revenue policy v2 and review exclusions — 1 September 2026

- Owner decision (docs/09, docs/18 §7): new membership sales/renewals post
  their full net price as immediate revenue (`membership-sale.v2`,
  1200 → 4100). Recognition schedules remain only for legacy v1-posted
  deferred terms. Audited review exclusions
  (`accounting.source.exclude`/`.reconsider`, additive
  `reviewExcludedAt`/`reviewExcludedByUserId` schema fields) let
  owners/managers clear never-postable facts from completeness warnings;
  `excluded` rows and not-yet-due monthly schedules stopped counting toward
  those warnings. Classes details popup and calendar chips now read booking
  counts from the dated occurrence and list who booked.

### Management Ledger forensic audit corrections — 31 August 2026

- The full statements-system audit lives in
  `docs/18_MANAGEMENT_STATEMENTS_FORENSIC_AUDIT.md` (accounting contract,
  source-to-statement matrix, findings, open policy decisions). Behavior
  changes shipped with it: void sources are dependency-gated on the posted
  original payment (otherwise `excluded`); the balance sheet reports
  `cumulativeEarnings` (legacy `currentEarnings` alias retained one release);
  cash flow uses `cashflow-classification.v2` (transfer exclusion,
  mixed-entry warning, documented cash definition); statements warn when a
  posted source's operational record drifts in amount/currency/branch; mock
  parity gaps closed (account 5900, freeze-history recognition, GM
  drill-downs). Convex functions changed with no schema change.

### Management Ledger accounting completeness — 26 August 2026 (working-tree update)

- A complete source refresh now persists its scope, candidate digest, and
  source projection fingerprints. Reports prove coverage only when the current
  authoritative candidates match that evidence. Posted/reversed legacy rows
  can be fingerprinted during refresh without rewriting financial facts.
- Membership sale/renewal posting remains deferred (1200 → 2200). Monthly
  recognition (2200 → 4100) is allowed only after the matching deferred source
  is posted in the same branch/currency. Exact service-day allocation excludes
  active/completed freezes, stops at cancellation, is capped by the posted
  deferred amount, rejects future months, and is bounded to 120 months.
- Depreciation requires a posted acquisition in the same branch/currency plus a
  valid installation/purchase date, positive cost, and 1–600 month life. The
  approved MVP convention is straight-line monthly with zero residual and
  exact final-unit rounding (5600 → 1550, non-cash). Retired/replaced assets
  stay unconfigured because no authoritative effective retirement date exists.
- Statement UI warnings are conditional and deduplicated into one panel. A
  missing/unposted fact remains visible; a proven and fully posted scope no
  longer repeats generic membership, depreciation, and coverage warnings.

### Management Ledger standalone reporting — 26 August 2026

- `/finance` is the canonical Management Ledger hub. It is deliberately
  separate from Payments, Shifts & cash, and general Reports: the hub presents
  exactly three focused links—**Income statement**, **Balance sheet**, and
  **Cash flow statement**—without payment or journal controls and without
  placeholder preview figures.
- The three links open dedicated, backend-backed pages:
  `/finance/income-statement`, `/finance/balance-sheet`, and
  `/finance/cash-flow`. Each page uses the shared statement shell and calls only
  its corresponding existing report projection (`income_statement`,
  `balance_sheet`, or `cashflow_statement`), including real posted-ledger
  amounts, warnings, loading, retry, and stale-data handling. The income page
  surfaces Net Income as part of its report.
- Date and branch scope is carried in `from`, `to`, and `branchId` URL
  parameters. Hub links preserve the current scope, and detail pages keep it
  synchronized with the visible filters. The hub and all statement pages are
  gated by the `reporting` workspace entitlement and
  `reports.financial.read`. The primary sidebar now has a standalone
  **Management ledger → Statements** section; the ledger is absent from the
  Finance section and from the payment FinanceNav.
- `/reports/statements` remains a compatibility redirect to `/finance`,
  preserving supported scope parameters for existing bookmarks. Advanced
  maintenance is intentionally separate at `/finance/controls`: journal
  entries, source queue refresh/posting, periods, reversals, and close/reopen
  actions remain under the `finance` module and existing mutation permissions.
- Reporting remains truthful about coverage. Projections read posted or
  reversed management-ledger entries only; incomplete source coverage and
  report warnings are shown, and a background refresh failure labels the last
  successful result as stale. The UI never estimates missing source facts.
  Validated membership recognition and equipment depreciation are supported;
  missing inputs remain explicitly unconfigured. Opening balances remain an
  operator responsibility, and cash-flow arithmetic may reconcile while source
  coverage is unproven. These are management reports and make no statutory or
  tax claim.
- Central invalidation covers both `finance` and `managementReports`, keeping
  controls and statement projections aligned after source posting, manual
  journals, reversals, and period changes.
- Final local validation passed: `pnpm --dir apps/web test` (**142 files / 867
  tests**), app and Convex TypeScript checks, production build, full lint and
  secret-output audit, and `git diff --check`. No Playwright run was performed;
  no browser visual verification or deployment success is claimed by this
  working-tree evidence.

## Current release posture

### Historical implementation status — 25 August 2026

The current working tree contains the implemented P0/P1 readiness slices:
explicit branch scope with read-only **All branches**, retail
finance/accounting lifecycle hardening, invitation and multi-org identity
security, public media and abuse controls, production fail-closed configuration
and security headers, provisioning retry preservation, real Clerk customer
signup, atomic inventory transfers, and truthful deferred handling for
Facilities/Automations. The primary Operations scope is Inventory, Checkout,
and Machines.

The final independent security review also fixed required upload-intent and
storage ownership checks, member-photo branch authorization, authorization
before purchase-order and PT idempotent replay responses, and strict Clerk
invitation/application/workspace metadata matching. External edge/IP/device
rate limiting and provider-backed/Production verification remain open.

Credential-free local validation passed: **136 Vitest files / 828 tests**,
**14 Node deployment-safety tests**, application and Convex TypeScript checks,
full lint and secret-output audit, the production Next build, and
`git diff --check`.

This evidence is local to the uncommitted working tree. No Playwright run was
performed, no commit/push was made, and no Convex or Vercel Production deploy
was performed. Live provider-backed invitation/signup checks and Production
smoke, rollback, capacity/headroom, and backup/recovery gates remain open.

- At that historical snapshot, `main` was
  `fe86322251f5429c4f27162a0c99229ae3506a23`. It contained the
  default-off platform-subscription reconciliation, aggregate impact preview,
  retail refund/void recovery, and the final paid-translation-provider removal.
  The earlier Production deployment at
  `ca7831a712888cbd282d4c0cba15a8c22e1a6bde` remains valid historical evidence
  for the subscription and retail release only; it predates this removal and
  must not be treated as verification of the current provider-free build.
- The provider-removal commit was not yet verified in Vercel Production at
  that snapshot. The
  normal Vercel build now validates the Convex/Clerk configuration and runs
  Next.js without a paid translation runtime, compiler, catalog publisher, or
  `RIVET_TRANSLATE_BUILD` switch. Native Arabic fields, IBM Plex Sans Arabic,
  and the manual RTL layout remain available.
- The guarded dry run and deploy targeted exact Convex Production
  `descriptive-meerkat-589` from backend release `e7f8121`. Schema validation
  passed, no indexes were deleted, and only retail-sale indexes were added.
  `subscriptionReconciliation.preview` returned 5 processed rows, 1 eligible
  boundary, and zero invoice, past-due, or suspension actions. The mutation
  returned `enabled: false` with zero writes, and `health:check` returned
  `status: ok`. Keep `RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED` absent until a
  separately approved enablement decision.
- At the time of this provider-removal pass, browser and staging journeys were
  local-only under the then-current CI policy. The 31-journey /
  14-credential-gated-skip result belongs to that prior release-closure
  evidence; the current CI/browser posture is recorded above and in Phase C.
  Authenticated staging and Production acceptance remain open.

- The application is a release candidate, not a blank scaffold. The current
  release also retains Elias's four-tier subscription/live-entitlement work,
  the Five Pillars release, and unavailable-owner login recovery.
- The guarded dry run and deploy targeted exact Convex Production deployment
  `descriptive-meerkat-589`. Schema validation completed, no indexes were
  deleted, and the current functions—including the default-off renewal gate
  and aggregate audit—were deployed through `pnpm convex:deploy`.
- Post-deploy `health:check` returned `status: ok`.
  `renewalJobs.releaseAudit` returned zero renewal deliveries, delivery events,
  member-timeline records, and staff call tasks; all groups and timestamps were
  empty, so no cleanup was required.
- The authenticated platform-admin session loaded the overview, applications,
  billing, subscriptions, and support surfaces without page or console errors.
  The affected owner identity was also verified in Production: its gym is
  suspended or cancelled, so RIVET now renders a truthful unavailable-workspace
  state and a working sign-out action without invoking member APIs. The full
  gym-owner workspace, drill-down, authorization, and responsive checks still
  require an authorized restoration of that test gym or another active owner.
- Convex warned that the projects are above the Free-plan limits. Capacity or
  billing must be resolved before pilot launch to avoid service interruption.
  Resolved: Elias reported on 14 September 2026 that Convex capacity is in
  order.
  Credential-complete staging also remains gated on the documented role
  storage states.
- Provider-removal local gates passed: both typechecks, zero-warning lint and
  secret-output audit, 128 test files / 725 tests, and the 47-route Production
  build. No Playwright journey was run for this pass.
- Live operational email, WhatsApp, SMS, supplier messaging, and other external providers remain disabled. No Production product data was seeded, imported, restored, deleted, or mutated for this release.
- Production must never be seeded with `seed:seedDemoTenant`.

### Operations branch comparison and equipment restoration — 25 August 2026 (working-tree update)

- Inventory balances are independent per branch. A concrete branch selection
  scopes available stock, low-stock alerts, checkout, purchase-order work,
  and stock adjustments to that branch. **All branches** is an explicit
  read-only comparison that totals stock while retaining branch-by-branch
  quantities and alert labels; it must never fall back to the first branch.
- Checkout uses the same branch context as Inventory. The in-page branch
  selector synchronizes with the global gym selector, valid `branchId` deep
  links update the shared context, and invalid or failed changes are visible
  to the operator. Inventory mutations and retail checkout require a concrete
  accessible branch, preventing accidental sales against an ambiguous
  all-branches view.
- The operator surface is a single same-page tab set: **Inventory**,
  **Checkout**, and **Machines**. Inventory remains the primary stock view;
  Checkout is the retail sale flow; Machines is the equipment repair and
  safety workflow restored to the main Operations workspace. Dialog-based
  create/edit/report actions remain centered and preserve the underlying tab.
- Machines/equipment rules are enforced in both Convex and MockGymOSApi:
  out-of-service issues move an active asset into maintenance; resolving an
  issue requires `safe_to_operate`; a machine returns to active only when no
  unsafe unresolved issue remains; retired/replaced assets cannot receive new
  issues; assignees must be in the visible branch; and work orders follow
  draft → approved → in-progress → completed, with cancellation available at
  the permitted stages. Recommendations use completed, non-reversed repair
  evidence and ignore cancelled work.
- Working-tree validation passed: full Vitest coverage (**136 files / 828
  tests**), app and Convex TypeScript checks, full ESLint and secret-output
  audit, the production Next build, 14 Node deployment-safety tests, and
  `git diff --check`. A mock-mode in-app browser visual pass (not Playwright)
  verified the All branches comparison, independent Sweifieh stock with
  global branch synchronization, Abdoun machine issue/work-order UI, the
  centered Add machine dialog, and no app console errors. Commit/push and
  Convex Production deployment remain pending the parent release review; this
  section makes no production success claim.

The 24 August simplification note below remains the product-policy baseline
for the reduced stock and checkout model; this follow-up restores the Machines
tab and makes branch scope explicit without reviving the removed tutorial or
delivery-time operator fields.

### Operations simplification and deletion policy — 24 August 2026

- The primary Operations surface is intentionally small: an Inventory tab for
  available stock, add-item, centered supplier/purchase-order dialogs, and a
  low-stock alert when available is at or below the configured threshold; and
  a same-page Checkout tab for retail sales.
  The tutorial and the old multi-panel command-center presentation are not part
  of this primary operator flow. Their historical records remain intact in the
  backend.
- The canonical product fields are SKU, name, unit, current availability for
  the selected branch, low-stock threshold, and selling price. Availability
  changes are audited stock adjustments. Refill targets, delivery/lead-time
  forecasting, and product default supplier cost are intentionally absent from
  the simplified operator workflow.
- A purchase order requires either a saved supplier or the explicit
  **Private / bought elsewhere** source. The unit cost on each order line is
  retained as the actual recorded purchase cost. There is no WhatsApp or
  supplier-provider integration in this release; gyms can keep that
  communication outside RIVET until they configure an approved provider.
- Checkout remains the atomic retail-sale workflow for members and guests. It
  records the sale, receipt, payment method, and stock movement together;
  supports Cash, CliQ, and Visa/card; clears external-reference requirements
  for Cash; and keeps mock refund/void stock restoration aligned with the live
  contract.
- Product master deletion is the exception to the general archive policy. It is
  an audited permanent master-row action with safety guards and historical
  tombstone/snapshot evidence, so a deleted SKU can be reused without orphaning
  movements, receipts, refunds/voids, purchase history, or audit facts. It must
  not be implemented as a UI-only removal or as deletion of immutable financial
  history.
- Gym, supplier, member, zone, equipment, and other records with dependent
  financial or operational history use clearly labelled archive/deactivate
  actions. Archived zone and equipment identifiers may be reused only when
  active-record uniqueness permits it; historical issue/work-order evidence is
  retained.
- Local validation passed with 738 Vitest tests, app and Convex TypeScript,
  full ESLint, the secret-output audit, safe Convex CLI tests, and the Next
  production build. No Playwright suite was run. GitHub static CI, credentialed
  Convex codegen, and Vercel Production passed for `3f6b787`.
- Convex Production `descriptive-meerkat-589` received the matching backend
  through the guarded dry-run/deploy flow. Schema validation passed, no indexes
  were deleted, the three product-tombstone indexes were added, and the
  read-only `health:check` returned `status: ok`. No seed/import/restore or
  tenant-data workflow was executed.

### Five Pillars Production closure progress — 23 August 2026

- Renewal recovery is explicitly opt-in through `notifications.renewalRecoveryEnabled`. Missing legacy values and explicit false behave as disabled; the scheduler creates no renewal delivery, event, member timeline, or staff call-task facts until an authorized settings user enables the journey.
- The guarded dry run and deploy both targeted Production
  `descriptive-meerkat-589`, passed schema validation, and reported no deleted
  indexes. The Development deployment `fleet-otter-621` was not changed.
- The aggregate-only `renewalJobs.releaseAudit` is deployed. Its Production
  result was zero across renewal deliveries, events, timelines, and call tasks,
  with empty groups and timestamps. The post-deploy health query returned
  `status: ok`.
- Chrome had authenticated Production RIVET and Convex sessions. Platform-admin
  routes passed a read-only smoke without console errors. A separate gym-owner
  session remains necessary because this identity redirects gym routes to the
  platform console.
- No staging role identities or connected-staging environment variables were available. No staging writes or cleanup actions were performed.
- `FRONTEND_HANDOFF.md` remains frozen. The `arabic-localisation` branch remains unmerged. Arabic and performance work are deferred to the final pass.

## Map 1 — Provider and deployment topology

```mermaid
flowchart LR
    GH["GitHub main"] --> CI["GitHub Actions"]
    GH --> V["Vercel production"]
    CI --> STATIC["Static checks + production build"]
    CI --> BROWSER["Credential-free mock Playwright"]
    CI --> CODEGEN["Convex codegen (credential-gated)"]
    V --> WEB["Next.js application"]
    WEB --> CLERK["Clerk production identity"]
    WEB --> CONVEX["Convex production data/functions"]
    CONVEX --> CLERKAPI["Clerk Management API<br/>organizations + invitations"]
    CONVEX --> RESEND["Resend<br/>application emails"]
```

The approved implementation is Next.js + Convex + Clerk + Vercel. The earlier FastAPI/PostgreSQL/Redis direction is superseded for this repository.

## Map 2 — One application, four front doors

```mermaid
flowchart TB
    subgraph Domains["Public domains"]
        WWW["www.rivetjo.com"]
        APP["app.rivetjo.com"]
        DASH["dashboard.rivetjo.com"]
        PLATFORM["platform.rivetjo.com"]
        ADMIN["admin.rivetjo.com"]
    end

    ADMIN -->|"308 redirect"| PLATFORM

    subgraph Routes["Route territories inside one Next.js application"]
        PUBLIC["Public website<br/>Product · pricing · gym application"]
        MEMBER["Member experience<br/>Discover · trials · My Gyms · entry pass"]
        GYM["Gym workspace<br/>CRM · members · finance · reception · reports"]
        OPS["RIVET platform console<br/>Applications · gyms · billing · support"]
    end

    WWW --> PUBLIC
    APP --> MEMBER
    DASH --> GYM
    PLATFORM --> OPS

    PUBLIC --> SHARED["Shared Next.js application on Vercel"]
    MEMBER --> SHARED
    GYM --> SHARED
    OPS --> SHARED

    SHARED --> CLERK["Clerk<br/>accounts and sessions"]
    SHARED --> CONVEX["Convex<br/>data, permissions and business rules"]
```

Domains provide clean entry points and canonical URLs. They are not authorization boundaries.

## Map 3 — One sign-in, four identity outcomes

```mermaid
flowchart TD
    LOGIN["Person signs in once through Clerk"] --> ENSURE["Convex users.ensureCurrent"]

    ENSURE --> CLAIM{"Existing invited record<br/>with matching email?"}
    CLAIM -->|"Yes"| LINK["Attach Clerk subject<br/>activate invited user"]
    CLAIM -->|"No"| USER["Create or update Convex user"]
    LINK --> IDENTITY["identity.current"]
    USER --> IDENTITY

    IDENTITY --> ADMIN{"platformAdmin?"}
    ADMIN -->|"Yes"| PLATFORM["Platform console<br/>highest-priority workspace"]
    ADMIN -->|"No"| STAFF{"Active gym organization<br/>membership?"}

    STAFF -->|"One gym"| GYM["Gym workspace<br/>assigned role and branches"]
    STAFF -->|"Multiple gyms"| SELECT["Select organization"] --> GYM
    STAFF -->|"None"| UNAVAILABLE{"Active gym membership<br/>blocked by tenant lifecycle?"}
    UNAVAILABLE -->|"Yes"| RECOVER["Workspace unavailable<br/>sign out or admin restores gym"]
    UNAVAILABLE -->|"No"| MEMBER["Member experience<br/>customer profile and My Gyms"]

    PLATFORM -. "cannot use member-only APIs" .-> BLOCKED["Forbidden"]
    GYM -. "cannot use member-only APIs" .-> BLOCKED
    RECOVER -. "cannot initialize member APIs" .-> BLOCKED
```

Production does not use persona switching. Convex identity state determines the workspace.

## Map 4 — Gym application to owner access

```mermaid
flowchart TD
    FORM["Gym owner submits application<br/>www.rivetjo.com/signup"] --> STORE["Convex stores durable<br/>gymApplications record"]

    STORE --> CONFIRM["Resend confirmation<br/>to applicant"]
    STORE --> NOTIFY["Resend notification<br/>to RIVET partners"]
    STORE --> QUEUE["Platform application queue"]

    QUEUE --> REVIEW["Platform administrator reviews"]
    REVIEW --> DECISION{"Decision"}

    DECISION -->|"Reject"| REJECT["Record rejection and reason"]
    REJECT --> REJECTMAIL["Send status email"]
    REJECTMAIL --> END["No tenant or access created"]

    DECISION -->|"Under review"| QUEUE
    DECISION -->|"Approve"| APPROVE["Record approval and audit event"]
    APPROVE --> APPROVEMAIL["Send approval email"]
    APPROVE --> PROVISION["Platform admin selects<br/>Provision gym workspace"]

    PROVISION --> CLERKORG["Create or reuse<br/>Clerk organization"]
    CLERKORG --> WORKSPACE["Create Convex organization<br/>first branch · plan · roles<br/>settings · owner membership"]
    WORKSPACE --> OWNERINVITE["Create Clerk organization invitation"]
    OWNERINVITE --> COMPLETE["Application provisioning completed"]

    COMPLETE --> ACCEPT["Owner accepts invitation"]
    ACCEPT --> SIGNIN["Owner signs in"]
    SIGNIN --> CLAIM["Convex claims invited email<br/>and resolves owner membership"]
    CLAIM --> DASH["Owner enters gym dashboard"]
```

Public application submission never creates tenant access. Only the protected platform workflow provisions a gym.

## Map 5 — Inviting additional gym staff

```mermaid
flowchart TD
    OWNER["Owner with users.manage"] --> FORM["Enter staff name, email,<br/>role and branch scope"]

    FORM --> CHECKS["Convex authorization checks"]
    CHECKS --> C1["Actor has users.manage"]
    CHECKS --> C2["Actor cannot grant permissions<br/>they do not possess"]
    CHECKS --> C3["Actor cannot grant branches<br/>outside their own scope"]

    C1 --> PREPARE["Create or reuse Convex user<br/>authSubject = invite:email"]
    C2 --> PREPARE
    C3 --> PREPARE

    PREPARE --> MEMBERSHIP["Create organization membership<br/>role · branch scope · active"]
    MEMBERSHIP --> REQUESTAUDIT["Audit: user.invite.requested"]
    REQUESTAUDIT --> CLERK["Convex action calls<br/>Clerk invitation API"]

    CLERK --> SENT{"Delivered?"}
    SENT -->|"No"| FAILED["Store provider error<br/>Audit: user.invite.failed"]
    SENT -->|"Yes"| SENTAUDIT["Store Clerk invitation ID<br/>Audit: user.invite.sent"]

    SENTAUDIT --> ACCEPT["Staff member accepts invitation"]
    ACCEPT --> LOGIN["First Clerk sign-in"]
    LOGIN --> MATCH["users.ensureCurrent matches email"]
    MATCH --> ACTIVATE["Replace invite:email with Clerk subject<br/>activate user"]
    ACTIVATE --> RESOLVE["identity.current loads<br/>gym role and branch scope"]
    RESOLVE --> WORKSPACE["Staff enters permitted workspace"]
```

Clerk authenticates the person. Convex organization membership, permissions, and branch scope authorize the person.

## Map 6 — Role and surface matrix

| Identity | Main territory | Default access |
| --- | --- | --- |
| Public visitor | `www.rivetjo.com` | Marketing, public plans, directory, gym application |
| Member/customer | `app.rivetjo.com` | Discover gyms, trials, My Gyms, membership view, entry pass |
| Receptionist | Gym workspace | Member lookup, check-in, collect, sell/renew, own cash shift |
| Salesperson | Gym workspace | CRM, leads, members, sales, collections, limited discounts |
| Manager | Gym workspace | Operations, finance, reconciliation, audit, automations, approvals |
| Owner | Gym workspace | All gym permissions, settings, users, roles, branches, reports |
| Trainer | Gym workspace | Read-only member context |
| Auditor | Gym workspace | Read members, CRM, finances, reconciliation, audit |
| Platform administrator | Platform console | Applications, tenants, plans, subscriptions, billing records, support |

## Map 7 — Member acquisition and revenue loop

```mermaid
flowchart LR
    subgraph Customer["Member-facing experience"]
        DISCOVER["Discover gym"]
        TRIAL["Request free trial"]
        PASS["Generate entry pass"]
    end

    subgraph CRM["Gym CRM"]
        LEAD["Gym-scoped lead"]
        CONFIRM["Confirm trial"]
        OUTCOME{"Trial outcome"}
        CONTACT["Contact attempts<br/>follow-up tasks"]
        OFFER["Offer"]
        CONVERT{"Convert lead"}
    end

    subgraph Operations["Gym operations"]
        MEMBER["Member profile"]
        SALE["Sell membership"]
        TERM["Immutable membership term"]
        CHARGE["Charge"]
        PAYMENT["Payment"]
        RECEIPT["Receipt"]
        CHECKIN["Check-in"]
        EXPIRING["Expiring queue"]
        RENEW["Renewal"]
        NEWTERM["New linked term"]
    end

    DISCOVER --> TRIAL
    TRIAL -->|"creates linked booking + lead"| LEAD
    LEAD --> CONFIRM --> OUTCOME
    OUTCOME -->|"completed"| CONTACT
    OUTCOME -->|"no-show"| RECOVER["High-priority recovery task"] --> CONTACT
    OUTCOME -->|"cancelled + reason"| LOST["Close lead + audit"]
    CONTACT --> OFFER --> CONVERT
    CONVERT -->|"updates customer booking"| BOOKING["Converted trial status"]

    CONVERT -->|"no duplicate"| MEMBER
    CONVERT -->|"phone/email match"| EXISTING["Open existing member"]

    MEMBER --> SALE
    SALE --> TERM
    SALE --> CHARGE
    CHARGE --> PAYMENT --> RECEIPT
    TERM --> CHECKIN
    MEMBER --> PASS --> CHECKIN

    TERM --> EXPIRING
    EXPIRING --> AUTOMATION["Automation evaluator"]
    AUTOMATION --> TASK["Task or sandbox message"]
    TASK --> RENEW --> NEWTERM
```

## Map 8 — One member timeline and separate audit stream

```mermaid
flowchart TB
    LEAD["Lead created or converted"] --> TIMELINE
    CONTACT["Calls, notes and follow-ups"] --> TIMELINE
    MEMBER["Member created or updated"] --> TIMELINE
    MEMBERSHIP["Sale · renewal · freeze<br/>extension · cancellation"] --> TIMELINE
    PAYMENT["Charge · payment · refund · void"] --> TIMELINE
    CHECKIN["Check-in · warning · override"] --> TIMELINE
    MESSAGE["Automation task or message"] --> TIMELINE

    TIMELINE["One chronological member timeline"]

    MEMBERSHIP --> AUDIT["Immutable audit stream"]
    PAYMENT --> AUDIT
    CHECKIN --> AUDIT
    ADMIN["Sensitive staff or settings action"] --> AUDIT
```

The timeline explains what happened to a member. The audit stream explains who performed sensitive actions, why, and with which before/after state.

## Map 9 — Login identity versus gym member record

```mermaid
flowchart TB
    CLERK["Clerk account"] --> USER["Convex User<br/>global login identity"]

    USER --> FLAG["platformAdmin flag"]
    USER --> ORGMEM["0..many OrganizationMemberships"]
    USER --> PROFILE["0..1 CustomerProfile"]

    ORGMEM --> ROLE["Role and branch scope"]
    ROLE --> ORG["Gym organization"]
    ORG --> BRANCH["Branches"]

    ORG --> MEMBER["Tenant-scoped Member record"]
    MEMBER --> MEMBERSHIP["Membership terms"]
    MEMBERSHIP --> PLAN["Membership plan"]

    PROFILE --> CM["CustomerMembership<br/>member-facing projection"]
    CM -. "represents access to" .-> MEMBER
    CM -. "represents" .-> MEMBERSHIP

    PROFILE --> BOOKING["Trial booking"]
    BOOKING --> LEAD["Lead inside selected gym"]
    LEAD --> MEMBER

    NOLOGIN["A gym Member may exist<br/>without a Clerk login"] -.-> MEMBER
```

`User` is an authentication identity. `Member` is a tenant-scoped gym record. They are intentionally not the same entity.

## Map 10 — Authorization path for protected gym operations

```mermaid
flowchart LR
    PAGE["Page or component"] --> API["GymOSApi boundary"]
    API --> FUNCTION["Convex query, mutation or action"]

    FUNCTION --> AUTH["Valid Clerk identity?"]
    AUTH --> ACTIVE["Active Convex user?"]
    ACTIVE --> ORG["Active organization membership?"]
    ORG --> PERMISSION["Required permission?"]
    PERMISSION --> BRANCH["Requested branch in scope?"]
    BRANCH --> TENANT["Record belongs to tenant?"]
    TENANT --> RULES["Business invariant checks"]
    RULES --> TX["Transactional write"]
    TX --> AUDIT["Timeline and/or audit event"]

    AUTH -. "No" .-> DENY["Stable error"]
    ACTIVE -. "No" .-> DENY
    ORG -. "No" .-> DENY
    PERMISSION -. "No" .-> DENY
    BRANCH -. "No" .-> DENY
    TENANT -. "No" .-> NOTFOUND["Non-disclosing NOT_FOUND"]
```

Frontend gates are usability. Convex checks are the authority.

## Map 11 — Personal-training commercial and scheduling lifecycle

```mermaid
flowchart LR
    PLAN["Membership term<br/>included sessions"] --> ENT["PT entitlement<br/>activation + expiry"]
    PACKAGE["12 / 20 / 30 package"] --> ORDER["Pending package order"]
    ORDER --> CHARGE["Authoritative charge"]
    CHARGE --> PARTIAL{"Fully paid?"}
    PARTIAL -->|"No"| WAIT["No credits granted"]
    PARTIAL -->|"Yes, atomic"| ENT

    TRAINER["Published trainer<br/>active staff + branches"] --> AVAIL["Weekly availability<br/>and time off"]
    AVAIL --> SLOT["60-minute gym-timezone slot"]
    ENT --> BOOK["Reserve one credit"]
    SLOT --> BOOK
    BOOK --> OUTCOME{"Outcome"}
    OUTCOME -->|"Timely member or gym cancel"| RELEASE["Release same credit"]
    OUTCOME -->|"Complete / no-show / late cancel"| CONSUME["Consume credit"]
    OUTCOME -->|"Atomic reschedule"| MOVE["Release and reserve<br/>without balance drift"]

    ENT --> LEDGER["Immutable PT credit ledger"]
    BOOK --> LEDGER
    RELEASE --> LEDGER
    CONSUME --> LEDGER
    MOVE --> LEDGER
    LEDGER --> TIMELINE["Member timeline + audit"]
```

PT always belongs to one gym tenant. An active, unfrozen membership must cover the booking date and branch. Package payment uses the existing charge/payment/receipt ledger; RIVET does not pretend to charge a card.

## Environment ownership map

| Variable or group | Local development | Vercel Preview | Vercel Production | Convex deployment | GitHub Actions |
| --- | --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_DATA_MODE` | `convex` or explicit `mock` | `mock` | `convex` | — | Workflow sets mode |
| `NEXT_PUBLIC_CONVEX_URL` | Development URL | Not needed for mock | Production URL | — | Staging URL secret |
| `NEXT_PUBLIC_CONVEX_SITE_URL` | Development site URL | Not needed for mock | Production site URL | — | — |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Development key | Dedicated development key if auth is used | Production key | — | Staging key secret |
| `CLERK_SECRET_KEY` | Development server key | Dedicated development key or absent | Production server key | Same-environment server key | Staging secret |
| `CLERK_FRONTEND_API_URL` | Optional in Next.js | Dedicated development issuer or absent | Production issuer | Required; must match Clerk environment | — |
| `ENTRY_PASS_SIGNING_SECRET` | — | — | — | Unique per deployment | — |
| `RIVET_PUBLIC_REQUEST_PEPPER` | Local/test value or explicit fallback | Preview value if public forms are exercised | Strong private value | Required; must match the protected runtime configuration | — |
| `RIVET_PUBLIC_REQUEST_ALLOW_FALLBACK` | `1` only for deterministic local/test work | Optional for mock-only preview | Must be unset or `0` | Must be unset in Production | — |
| `RIVET_SITE_URL` | — | — | — | Correct environment origin | — |
| `RESEND_API_KEY` | — | — | — | Production or sandbox key | — |
| `RESEND_FROM_EMAIL` | — | — | — | Verified sender | — |
| `RESEND_REPLY_TO_EMAIL` | — | — | — | Optional verified reply-to for gym-application mail only; defaults to `hello@rivetjo.com` | — |
| `RESEND_WEBHOOK_SECRET` | — | — | — | Resend signing secret | — |
| `RIVET_APPLICATION_RECIPIENTS` | — | — | — | Partner recipient list | — |
| `RIVET_OPERATIONAL_EMAIL_LIVE` | `false` | — | — | Retired. The mode must be set explicitly. The old flag alone leaves delivery off | — |
| `RIVET_EMAIL_MODE` | Absent (`off`) | `sandbox` if email is exercised | `allowlist` until go-live, then `live` | Authoritative email go-live flag: `off`, `sandbox`, `allowlist`, `live`; unrecognised values mean `off` | `sandbox` |
| `RIVET_EMAIL_SANDBOX_TO` | — | Catch-all inbox | — | Required in `sandbox` mode; every email is redirected here | Catch-all inbox |
| `RIVET_ALLOW_DEMO_SEED` | `1` to use the seeded demo gym | `1` if the seeded gym is used | **Never set** | Fail-closed switch for demo fixtures (`convex/demoSeedGuard.ts`): without it `seed:seedDemoTenant` refuses to run and a `seed:` fixture account cannot be claimed by an email match | `1` |
| `RIVET_EMAIL_ALLOWLIST` | — | — | Comma list of addresses or `@domain`s | In `allowlist` mode only the addresses and `@domain`s on this list are sent to. A gym's subscription does not bypass it: a real gym's owner, staff and members receive nothing until they are listed here or the mode is `live`; everyone else is suppressed with a reason | — |
| `RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES` | Empty | — | — | Explicit global message-kind allowlist | — |
| `RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED` | Absent / `0` | — | **`1` since 26 November 2026** (Elias's instruction) | Global platform-billing gate; default off, exact enable value is `1`. On (rules since 18 December 2026, `convex/subscriptionTerm.ts`): renewal invoices 24 days before a term ends, due 10 days before it (never less than 14 days to pay), reminders 7/3/1 days before the due date, the invoice past due at its due date, the gym past due only once its paid term has ended, suspension 21 days after the term end (or the due date, if later). Card renewals (auto-pay scheduled or active, or a failed card charge for this renewal) get no invoice, reminder or past due until 3 days after the renewal date; unpaid then, the gym is suspended and card auto-pay ends (`CARD_PAYMENT_LOCKOUT_DAYS`). Preview first with `convex run subscriptionReconciliation:preview --prod` (counts only) | — |
| `RIVET_CARD_PAYMENTS_ENABLED` | Absent | — | Absent until the owner turns card on (agreement 1.4 now states the card rules; counsel has not reviewed them, see docs/19) | Exact value `1` offers card payment (Polar) on the payment page; needs every `POLAR_*` value below. Off does not stop the webhook or the sync: renewals of existing card subscriptions still settle | — |
| `RIVET_CARD_PAYMENTS_PILOT_ORGANIZATIONS` | Absent | — | Absent, or the one test gym while card is piloted | Optional comma list of organization public ids (the id Polar receives as `external_customer_id`; spaces and empty entries ignored). Unset or empty: card is offered to every eligible gym once `RIVET_CARD_PAYMENTS_ENABLED=1`. With entries: only the listed gyms are offered card, may accept the card terms in the card panel, or start a card checkout; every other gym sees card exactly as if it were off (`polarModel.cardPaymentsOpenTo`). Never blocks money already in motion: the webhook, settling paid orders, the reconciliation of gyms with card auto-pay state, the customer portal and the subscription sync work for every gym. Does nothing while card is off | — |
| `POLAR_ACCESS_TOKEN` | — | — | — | Polar organization access token (server only); needed for checkout, the customer portal and keeping subscriptions in step. Scopes: `checkouts:write`, `customer_sessions:write`, `subscriptions:write`, `products:write` | — |
| `POLAR_WEBHOOK_SECRET` | — | — | — | Polar webhook signing secret for `POST /webhooks/polar`; absent → the route answers 503 | — |
| `POLAR_ENVIRONMENT` | — | — | `production` (default when absent) | `sandbox` or `production`; selects `sandbox-api.polar.sh` or `api.polar.sh` | — |
| `POLAR_PRODUCT_ID_MONTHLY`, `POLAR_PRODUCT_ID_ANNUAL` | — | — | — | Ids of the two generic recurring Polar products (monthly, yearly). RIVET sets each gym's price per checkout | — |
| `POLAR_PRODUCT_ID_ONE_TIME` | — | — | — | Id of the generic one-time Polar product: first invoices with a setup fee, website or promo, upgrades, and any invoice of a gym already on card. RIVET sets the price per checkout | — |
| `CONVEX_DEPLOYMENT` | Development selector | — | — | — | — |
| `CONVEX_DEPLOY_KEY` | Development operator key | Never | Avoid unless Vercel is the approved deploy operator | — | Staging key for codegen/smoke |
| `PLAYWRIGHT_CLERK_STORAGE_STATE` | External file path | — | Never | — | Local-only staging session JSON |
| `PLAYWRIGHT_CLERK_STORAGE_OWNER`, `PLAYWRIGHT_CLERK_STORAGE_MANAGER`, `PLAYWRIGHT_CLERK_STORAGE_SALESPERSON`, `PLAYWRIGHT_CLERK_STORAGE_RECEPTIONIST`, `PLAYWRIGHT_CLERK_STORAGE_TRAINER`, `PLAYWRIGHT_CLERK_STORAGE_MEMBER` | External file paths | — | Never | — | Local-only role-specific staging sessions |
| `PLAYWRIGHT_STAGING_STAFF_EMAIL_TEMPLATE` | Safe staging inbox template containing `{runId}` | — | Never | — | Local-only staff-invitation journey |
| `PLAYWRIGHT_STAGING_PT_TRAINER_NAME` | Published staging trainer display name | — | Never | — | Local-only PT journey |
| `PLAYWRIGHT_TARGET_CLASSIFICATION` and staging guards | `staging` only for isolated writes | — | Never | — | Local-only write journeys |

### Environment rules

1. Never copy Development Clerk users or credentials into Production.
2. Never place a production Convex deploy key in Preview.
3. `NEXT_PUBLIC_*` values are embedded in the browser bundle even when a provider labels them Sensitive.
4. Convex environment variables are deployment-specific.
5. A configured local deploy key takes precedence over `--prod`; the Convex CLI may warn that it is ignoring `--prod`. Use the Production dashboard or an isolated production-operator shell.
6. The Vercel application build and Convex function deployment are separate release operations.
7. Keep production secret values out of local project files whenever possible.
8. Live operational email requires the global kill switch and the tenant/global message-type allowlist. Configuring Resend alone must not activate delivery.
9. Staging write tests require an exact expected Convex URL, a non-Production host, a unique run ID, and the required role-specific Clerk storage states.

### Signup address and applicant-email release notes — 28 September 2026

- Gym application address capture is an additive, backend-first change. The public submit action requires a trimmed physical address of at least five characters, while `gymApplications.gymAddress` stays optional in the stored schema so historical rows without the field remain readable. The coordinated frontend, operator application detail, confirmation email and provisioning paths all carry the new value; deploy the Convex schema/functions before enabling a frontend that submits it. Legacy duplicate submissions are read-only with respect to the missing address.
- Subscription prices and tier limits remain the existing catalog. The public cards use existing entitlement and module data to explain how tiers differ. Billing continues to issue an invoice three days before the term boundary and keeps the fourteen-day payment term from invoice issuance; applicant-facing reminders must describe the due date on the invoice rather than imply payment is due three days after issuance.
- Signup spam placement still needs delivery evidence. The application now uses a RIVET reply path only for gym-application mail (`RESEND_REPLY_TO_EMAIL`, default `hello@rivetjo.com`), but code changes and published authentication records do not prove inbox placement. For a disposable test submission, retain the provider event and full delivered-message headers, then inspect alignment, bounces and complaints in [Resend's guidance for avoiding Gmail's spam folder](https://resend.com/docs/knowledge-base/how-do-i-avoid-gmails-spam-folder) and [Resend Deliverability Insights](https://resend.com/blog/deliverability-insights). Do not mark spam as resolved from DNS records alone.

## Release runbook

### Responsibility split

| Work | Product owner/operator | Codex or release agent |
| --- | --- | --- |
| View or compare secret values | Yes, inside provider dashboards | No |
| Confirm variable names and target environments | Yes | Can verify metadata afterward |
| Change Clerk, Convex, Vercel, Resend configuration | Only with explicit approval | Only after explicit approval and a resolved target |
| Public domain, deployment, bundle, and health checks | Optional | Yes, read-only |
| Trigger staging smoke | Approve the staging mutation | Yes |
| Production onboarding mutation | Supervise and approve | Guide or execute only with explicit approval |
| Hide/archive disposable production tenant | Approve exact target | Execute only with exact target and explicit approval |
| Code tests and documentation | Review | Yes |

### Secret-safe Convex command policy

- Use only `pnpm convex:deploy` for deploys and dry runs. Its wrapper rejects verbose/debug output, push-request dumps, command-line admin keys, hidden `CONVEX_VERBOSE`, and secret assignments in arguments.
- The pinned Convex CLI (1.48.0 since 14 December 2026, for GHSA-qw8j-4xj7-6f28) is patched. Upstream 1.42.3 and 1.43.0 serialized the full `startPushResponse`, with its `environmentVariables` value map, under verbose deploy output; from 1.48 upstream redacts it through `startPushResponseForLogging`, and the secret-output audit checks that this is still in place. The local patch (`patches/convex@1.48.0.patch`) still makes `convex env get` and `convex env list` print `[REDACTED]` instead of values. `ws` is overridden to 8.23 or later (GHSA-37g9-w4hg-h9qr) because convex 1.48 pins 8.21.0.
- Inspect deployment configuration only with `pnpm convex:env:names -- --prod`. Raw `convex env list` prints values by default, and `convex env get` prints a selected value; neither is permitted in recorded agent or CI sessions.
- Set secret values in provider dashboards or by piping them to `convex env set NAME` through stdin outside the agent transcript. Never put a secret in a command argument.
- The lint gate runs a repository audit for common environment dumps and secret-bearing diagnostic patterns.

### Phase A — Operator dashboard verification

> Historical procedure. The [launch checklist](#launch-checklist) supersedes the checkboxes and rollout instructions below. Operational mail went live on 10 November. Do not reset it to allowlist based on this record.

Complete this phase before asking an agent to run staging or production checks. Do not paste values into chat; report only `yes`, `no`, `missing`, or `mismatch`.

#### A1. Convex Production

- [x] Confirm the selected deployment is Production, not the linked development deployment.
- [x] Confirm its deployment URL is the one referenced by Vercel Production `NEXT_PUBLIC_CONVEX_URL`.
- [x] Confirm the current safety-gated schema/functions are deployed. Exact
  repository head `db43d7d` was deployed through the guarded operator path on
  11 September 2026 (additive indexes only; see `CURRENT_STATE.md`). Earlier
  guarded releases: `fdd6dac` on 31 August and `d06021e` on 29 August 2026.
- [ ] Confirm `CLERK_FRONTEND_API_URL` exists and points to the Clerk Production issuer.
- [ ] Confirm `CLERK_SECRET_KEY` exists and is a production key.
- [ ] Confirm `ENTRY_PASS_SIGNING_SECRET` exists and is unique to Production.
- [ ] Confirm `RIVET_PUBLIC_REQUEST_PEPPER` exists in Convex and Vercel Production, is at least 32 characters with mixed character classes, and is not the local fallback.
- [x] Confirm `RIVET_PUBLIC_REQUEST_ALLOW_FALLBACK` is unset or `0` in Production.
- [x] Confirm `RIVET_SITE_URL` is `https://www.rivetjo.com`.
- [ ] Confirm `RESEND_API_KEY` exists.
- [x] Confirm `RESEND_FROM_EMAIL` is a verified sender, normally `noreply@rivetjo.com`. Elias confirmed on 14 September 2026 that every operational email sends from `noreply@rivetjo.com`; Clerk keeps its own sender for sign-in and invitation emails.
- [ ] Confirm `RIVET_APPLICATION_RECIPIENTS` contains the intended RIVET operators.
- [ ] Confirm `RIVET_EMAIL_MODE` is `allowlist` (with `RIVET_EMAIL_ALLOWLIST` = RIVET staff and the pilot gym) until the email go-live checklist in docs/19 is complete, then `live`.
- [ ] No WhatsApp or SMS environment exists: automated messaging was retired (7 October 2026, confirmed 9 November 2026) and no code reads `RIVET_MESSAGING_*` or `TWILIO_*`. Remove any such value still set on a deployment.
- [ ] Confirm the 8 August 2026 production backup/export still exists or create a fresh backup before pilot mutations.
- [x] Do not run `seed:seedDemoTenant`.
- [x] Do not use raw verbose deploy diagnostics or value-bearing environment inspection; use the guarded commands above.

#### A2. Clerk Production

- [ ] Confirm the dashboard is the Production instance.
- [ ] Confirm the publishable and secret key classes are production/live.
- [ ] Confirm `clerk.rivetjo.com` and required DNS records are verified.
- [ ] Confirm email/password sign-in is enabled.
- [ ] Confirm the dedicated production test user exists and is usable.
- [ ] Confirm organization creation and organization invitations are enabled.
- [ ] Keep Google sign-in disabled unless the pilot explicitly requires it.

#### A3. Resend

- [ ] Confirm `rivetjo.com` is verified. Public DNS on 14 September 2026 showed the Resend DKIM selector and the `send.rivetjo.com` return-path records published, and DMARC at `p=none` (docs/19 asks for `p=quarantine` before `live`).
- [x] Confirm `noreply@rivetjo.com` is allowed as a sender. Elias confirmed on 14 September 2026.
- [ ] Confirm the API key used by Convex Production is active and appropriately scoped.
- [ ] Confirm the partner-recipient addresses are prepared to receive a disposable application.

#### A4. Vercel Production and Preview

- [x] Confirm project `rivet-web` has root directory `apps/web`.
- [x] Confirm the effective Production build runs `pnpm build`.
- [x] Align the project-level Build Command with `pnpm build` so the dashboard does not show the legacy Convex deploy command.
- [x] Confirm Production `NEXT_PUBLIC_DATA_MODE=convex`.
- [x] Confirm the Production Convex URL and site URL point to the selected Production deployment.
- [ ] Confirm Production Clerk variables are live/production values.
- [x] Confirm `NEXT_PUBLIC_SITE_URL=https://www.rivetjo.com`.
- [ ] Separate Preview Clerk values from Production: use a Development pair or remove them when Preview remains mock-only.
- [x] Use the authenticated, exact-target `pnpm convex:deploy` operator path. Vercel no longer deploys Convex, and its Production `CONVEX_DEPLOY_KEY` was removed after the replacement path passed a dry run, deploy, health check, and aggregate audits.

#### A5. GitHub

- [ ] Keep the optional `CONVEX_DEPLOY_KEY` tied to the isolated deployment used for generated-code verification; never use a Production key in GitHub Actions.
- [x] Confirm the latest ordinary `main` workflow is green.
- [ ] After release verification, protect `main` with pull requests and required static/codegen checks.

#### Operator completion report

Send the next agent only this value-free report:

```text
Convex Production
- Correct production deployment selected: yes/no
- Vercel public URL matches deployment: yes/no
- Current functions deployed: yes/no
- Clerk issuer present and matches Production: yes/no
- Clerk secret is Production: yes/no
- Entry-pass secret present: yes/no
- RIVET_SITE_URL correct: yes/no
- Resend key/from/recipients present: yes/no
- Backup/export ready: yes/no

Clerk Production
- Production instance and live key classes: yes/no
- Custom domain/DNS verified: yes/no
- Email/password test user works: yes/no
- Organizations/invitations enabled: yes/no

Resend
- Domain and sender verified: yes/no
- Production API key active: yes/no
- Disposable test recipients ready: yes/no

Vercel
- Root and effective pnpm build correct: yes/no
- Production mode/Convex/Clerk targets correct: yes/no
- Preview Clerk separated from Production: yes/no
- Convex deploy-key ownership decided: yes/no

No secret values are included in this report.
```

### Phase B — Agent read-only verification

After Phase A is reported complete, the release agent should:

1. Confirm the worktree is clean and `main` matches `origin/main`.
2. Confirm GitHub Actions status and required secret names without retrieving values.
3. Confirm the latest Vercel Production deployment is Ready and built the expected commit.
4. Inspect build logs to prove the effective command is `pnpm build`.
5. Check the canonical domains and redirects.
6. Confirm the live bundle uses a production Clerk publishable key and a Convex URL separate from local development.
7. Call the production Convex public health query.
8. Open public signup, member discovery, gym login, and platform login without submitting data.
9. Report mismatches before mutating staging or production.

### Phase C — Current-head CI verification

The `GymOS CI` workflow on current `main` runs the repository and browser gates
on pushes, pull requests, and manual dispatch:

1. Frozen dependency installation, web and Convex typechecks, lint, unit/component tests, and the production build.
2. Production dependency audit, `git diff --check`, and a clean-worktree
   assertion after the build.
3. The credential-free Playwright suite in sanctioned mock/preview mode, with
   the browser/system dependencies it needs installed in the job, followed by
   its own diff and clean-worktree assertions.
4. Credential-gated Convex code generation and generated-file verification when
   `CONVEX_DEPLOY_KEY` is configured; otherwise an explicit skip notice is
   reported.

No staging writes, Production credentials, or Clerk session secrets are used by
the credential-free browser job. The 14 staging/Convex journeys remain
explicitly skipped unless their local/isolated credentials and switches are
provided. If an isolated staging journey is needed, run the local commands in
`README.md` with disposable Development Clerk/Convex data and the required
cleanup.

### Phase D — Supervised production onboarding

This phase mutates Production and requires explicit operator approval for the disposable email addresses and cleanup target.

Evidence recorded 10 August 2026: steps 1–10, 12–14, 16–18, and subscription suspension completed for the exact disposable `Hashem Test` target. The balanced drawer closed at JOD 80.000 expected/counted with JOD 0.000 variance; daily reconciliation and `shift.close` audit passed. Steps 11 and 15, alternate payment/refund/variance paths, and deeper record-deactivation behavior remain separate release coverage. The listing is off and the tenant is suspended; do not restore it merely to finish unchecked scenarios without a new explicit Production approval.

1. Submit one disposable gym application from `/signup`.
2. Confirm applicant confirmation and partner notification emails.
3. Open `/platform/applications` with the production platform test user.
4. Move the application to review and confirm the immutable platform audit event.
5. Approve the application and confirm the applicant status email.
6. Provision the approved gym.
7. Confirm Clerk organization, Convex tenant, first branch, subscription, default roles/settings, public directory record, owner membership, and invitation.
8. Accept the owner invitation and sign in.
9. Confirm the owner reaches the correct organization and cannot see another tenant.
10. Configure one branch, payment methods, operating policy, and membership plan.
11. Invite one disposable staff user with a constrained role and branch scope.
12. Create or receive a lead, log contact, and convert it without duplicating an existing member.
13. Sell a membership with a partial or full payment and open the receipt.
14. Check the member in and confirm occupancy/timeline updates.
15. Exercise the renewal queue and one sandbox automation execution.
16. Close a cash shift and review any variance.
17. Verify the audit log for provisioning, access, membership, payment, check-in, and reconciliation actions.
18. Hide the disposable gym from public discovery.
19. Archive/deactivate disposable records using audited product actions. Do not delete financial or audit facts directly.

### Phase E — Repository governance and documentation

1. Protect `main` with pull requests, current branches, and required static/codegen checks.
2. Update verification counts and dates in the README, `CURRENT_STATE.md`, and completion plan.
3. Record the selected Production Convex deployment path and rollback owner.
4. Record the production onboarding outcome without secrets or unnecessary personal data.
5. Remove or hide public QA listings before pilot launch.

### Phase F — Product engineering trajectory

The authenticated ownership, member-only denial and cross-tenant identifier
matrices from the former Phase F are implemented and retained in the permanent
Convex suite. Continue the current product trajectory in this order:

1. **Completed:** the role-aware **Today** queue aggregates due CRM work,
   renewals, balances, access denials, approvals, cash variances and facility
   work through the existing dashboard query. Ranking, full counts and overdue
   summaries are computed before the 12-row display limit, and write actions
   remain permission-owned by the server.
2. **Completed:** provider-free WhatsApp handoffs use the organization's
   configurable default calling code (Jordan `962` at provisioning) while
   preserving explicit international numbers. They record a handoff attempt
   and follow-up, never fabricated delivery.
3. **Completed:** stable branded offer links provide expiry, attribution,
   explicit idempotent acceptance/decline, and timeline facts. Payment and
   membership activation remain policy-gated.
4. **Completed for the current working sets:** realistic-volume fixtures and
   indexes cover facility status, Today aggregation, and member/lead
   relationships without speculative caching.
5. **Completed for facility tasks:** signed-in zone QR shortcuts, quick task
   creation, active/history review, and one-tap status transitions. Keep
   waiver/document collection demand- and legal-policy-gated.
6. Next choose among provider-backed messaging, payment-backed offer checkout,
   or approved waiver/documents. Keep Arabic/translation and final measured
   performance work as the last pre-launch implementation pass.

### Ready-to-paste prompt for the next release agent

Use this only after completing the value-free Phase A report above:

```text
Read AGENTS.md, CURRENT_STATE.md, docs/09_DECISIONS_AND_OPEN_QUESTIONS.md,
docs/history/10_CONVEX_INTEGRATION_COMPLETION_PLAN.md, and
docs/12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md before acting.

We are in release verification, not feature development. The product owner has
completed Phase A of docs/12 and will provide the value-free yes/no report. Do
not request, print, copy, or commit secret values. Do not change provider
settings or mutate Production without explicit approval for the exact action.

First perform Phase B as read-only checks: git/GitHub state, latest Vercel
Production deployment and effective build command, domains/redirects, public
bundle Clerk/Convex classification, production Convex public health, and public
route loading. Report every mismatch and stop before mutations if environments
appear crossed.

If Phase B is clean, run the manual GitHub GymOS CI workflow on current main and
wait for the repository gates, credential-free Playwright job, and
credential-gated Convex codegen check to complete. Do not expect staging writes
or Production credentials from CI.

Then prepare the supervised Production onboarding checklist from Phase D. Do
not submit an application, provision a tenant, send invitations, or clean up
records until the product owner explicitly approves the disposable identities
and exact Production action. Never run seed:seedDemoTenant against Production.

After release verification, implement Phase F in a review branch using the
codex/ prefix. Preserve the GymOSApi boundary and approved frontend. Add
adversarial authenticated customer/trial ownership and cross-tenant tests,
run all quality gates, and update CURRENT_STATE.md with exact results.

At the end report: verified environments, GitHub/Vercel run links, staging and
Production outcomes, mutations performed, cleanup status, tests, remaining
risks, assumptions, and the first files the next agent should read.
```

### Stop conditions

Stop and ask the product owner before proceeding if:

- A Production key appears in Preview, GitHub staging, or local development.
- A Development Clerk issuer is trusted by Production Convex.
- The Vercel Production Convex URL and selected Production deploy key target different deployments.
- Resend would send to an unapproved real customer or partner address.
- The target gym, application, user, or member for cleanup is ambiguous.
- A proposed action would delete immutable financial or audit history.
- No current Convex backup/export exists before Production mutations.
- The operator cannot identify whether the selected dashboard is Development or Production.

### Files to read first

1. `AGENTS.md`
2. `CURRENT_STATE.md`
3. `docs/09_DECISIONS_AND_OPEN_QUESTIONS.md`
4. `docs/history/10_CONVEX_INTEGRATION_COMPLETION_PLAN.md`
5. `apps/web/.env.example`
6. `.github/workflows/ci.yml`
7. `apps/web/src/lib/api/GymOSApi.ts`
8. `apps/web/src/lib/api/ConvexGymOSApi.ts`
9. `apps/web/convex/security.ts`
10. `apps/web/convex/users.ts`
11. `apps/web/convex/invitations.ts`
12. `apps/web/convex/gymApplications.ts`
13. `apps/web/convex/platformProvisioningAction.ts`


## Two-plan pricing and add-on cutover — 21 October 2026

Read `docs/14_SUBSCRIPTION_PRICING.md` and the newest `CURRENT_STATE.md` checkpoint.
Deploy the Convex schema/functions with `pnpm convex:deploy` before the frontend
that submits Basic applications. Coordinate the cutover; old open forms submitting
Starter/Growth/Enterprise will be rejected and should reload to choose Basic/Pro.
Do not run a raw Convex deploy or print environment values.

Before release, review any custom Pro catalogue configuration through the operator
UI. The `2026-10-21` catalogue version intentionally ignores older Basic/Pro rows;
current audited editor saves stamp the new version. Retired plan records remain
usable by existing subscribers. No tenant rename, signed agreement rewrite or
historical invoice update is required. Do not use the old launch migration as an
add-on provisioning mechanism.

In isolated staging verify Basic signup → approval → pending first payment → first invoice at
JD 124 monthly or JD 633.600 annually; Pro first invoice is JD 349 monthly or
JD 2,418.600 annually. Confirm onboarding is charged once, renewals use the correct
recurring amount, Basic rejects branch 2 / staff seat 6 / simultaneous member 301,
and Pro admits capacity above its former limits. Confirm expired members/leads do
not consume seats, future/frozen terms do, and a too-large Pro gym cannot downgrade
to Basic. A tenant owner must not edit the platform catalogue or grant modules.
Check English/Arabic public pages, two signup choices, annual links, and the
first-three website offer. Operational-email allowances remain metered.

Paid Basic add-ons are managed per gym in Platform → Billing → Gyms → Change plan.
Verify activation/invoice lines, paid-time credits, first-payment lock, annual
renewals, optimistic revision conflicts and submitted-transfer protection. At
maximum quantities enforce 2 branches / 600 members / 11 accounts / 1,800 emails;
branch 3, account 12 and member 601 require Pro. Capacity removal must fail before
billing writes when usage is too high. Verify finance/reporting dependencies and
that a paid Pro upgrade clears Basic add-ons. The global editor cannot change
Basic's base capacity. No per-gym sale should change the global catalogue.
Existing release/acceptance items elsewhere in this runbook remain in force.


### Basic/Pro and add-on release evidence — 22 October 2026 (Amman)

Runtime `8babeeb9`, release source `22e5157b`, is pushed on main and deployed.
Guarded Convex production deploy succeeded against `descriptive-meerkat-589`,
with no index deletions; post-release health `ok` at `1792616418277`.
Full private backup `/private/tmp/rivet-before-basic-addons-2026-10-21.zip`
includes file storage, has mode 0600, passes ZIP integrity, and has SHA-256
`c06ec3f35d93208dc67bead0d0048feb03cc18c7c0af40dddc1acd479f3eadef`.
Vercel `dpl_28CBtqDQHg21rrzcXPuESB4KvnAD` is READY at release source; the
canonical www/platform/dashboard/app/admin aliases all resolve to it.
Wait for alias propagation after READY before public smoke checks.
Anonymous production reads verify Basic49/75, Pro199/150, correct capacities,
and three website places. Four live EN/AR desktop/phone pricing/signup checks
pass without submitting applications or payment transactions.
The [release CI run](https://github.com/hashemnusair/Rivet/actions/runs/39674533792)
passed all eleven jobs; the following main run found a midnight-dependent
checklist test, corrected with a fixed midday clock (test-only).
Read CURRENT_STATE.md and docs/14 for operation, billing and cap details.

## Dormant code

Code that stays in the repository on purpose but that no gym can reach. The owners decided on 19 December 2026 to keep it, not delete it. Each dormant module starts with a `DORMANT (19 Dec 2026)` comment. Do not delete it or wire it back in without the owners' decision.

| What | Where | Why kept | How it is switched off | Before it is switched on |
| --- | --- | --- | --- | --- |
| Automations (rule screens, rule evaluator, run now, retry) | `convex/automations.ts`; `src/features/automations/**`; `src/app/(app)/automations/**`; automation commands in `convex/domain.ts` (import line 98, pause checks lines 187 and 7837, `queue_message` channel check line 5062, delivery rows around lines 9427 to 9440); client API methods in `src/lib/api/ConvexGymOSApi.ts` (the `automations.*` calls) | Owners may bring back an email-only version later | Screens: `AUTOMATIONS_AVAILABLE = false` in `src/features/automations/availability.ts`; the two routes call `notFound()`, and navigation, search, palette and recents do not list it. Server: `RIVET_AUTOMATIONS_LIVE` is unset, so `automationsGloballyPaused()` is true; the 15-minute cron `automations.evaluate` (`convex/crons.ts` line 6) returns at once and the commands in `domain.ts` refuse | Owner decision. Set `RIVET_AUTOMATIONS_LIVE=true`, flip the constant, make `queue_message` use the email path (it currently creates `queued` rows that nobody sends), check Production for old `automationRule` rows, then retest the screens and the scheduler |
| WhatsApp/SMS messaging scaffolding (retired 7 Oct 2026) | `convex/messagingMode.ts`, `messagingQueue.ts`, `messagingTemplates.ts`, `messagingWorker.ts`; `messagingWorkerState` table and the whatsapp/sms channel unions in `convex/schema.ts` (`messageDelivery` and `renewalDeliveries`, around lines 1495 to 1510); `convex/domain.ts` lines 78, 5062, 9427, 9440, 13242, 13249 (channel checks and `RETIRED_CHANNEL_REASON`); `convex/renewalJobs.ts` lines 292, 387, 460; `convex/marketing.ts` `normalizeMarketingChannel` (line 46); legacy `whatsapp*` consent flags in `convex/renewalPolicy.ts` (lines 40 to 57) | Compatibility for stored rows and for jobs the scheduler may still hold; removing it needs `pnpm convex:codegen` and a data migration | `resolveMessagingMode` always returns `off`, `routeMessage` always drops, `messagingWorker` is a no-op, and renewal jobs cancel any delivery that is not `staff_task`. Nothing in the product sends WhatsApp or SMS. The manual WhatsApp handoff (staff open a chat link) is live and is not dormant | Owner decision plus a real provider, consent and quiet-hours rules. To remove instead: confirm no pending `messagingWorker` scheduled call, delete the modules and tests, run `pnpm convex:codegen`, then migrate the stored channel values |

AI features (Wazen, Ask RIVET, assist) are not listed here. The review results (`docs/launch-review/2026-12-19/MSG-results.md`, MSG-10) leave the launch availability as an owner decision, so they are not recorded as dormant yet. Add a row when the owners decide to launch with AI off.
