# Security and operator console · remediation

These changes are in the working tree (nothing committed, deployed or run against Production, no `convex codegen`). The original findings are in [SEC.md](SEC.md). Paths below are under `apps/web` unless they start with `docs/`.

Several agents edit this checkout at the same time. Edits in shared files (`convex/domain.ts`, `convex/schema.ts`, `convex/gymApplications.ts`, `src/lib/mock/MockGymOSApi.ts`) were small exact-string changes. Check the diff of those files for other agents' work before committing.

| Finding | Outcome |
|---|---|
| SEC-01 | Implemented. Platform-wide caps are in. Turnstile bot check added on 19 December 2026 (owner said yes); off until the keys are set (see the runbook). |
| SEC-02 | Implemented. |
| SEC-03 | Implemented (includes FIN-12). |
| SEC-04 | Implemented for the main console snapshot. Some whole-table reads remain, listed below. |
| SEC-05 | Implemented (restore, archived list, safe lock-out). |
| SEC-06 | Owner decision. Optional second lock implemented. |
| SEC-07 | Implemented. |
| SEC-08 | Implemented. |
| SEC-09 | Owner decision only. |
| SEC-10 | Runbook written below. No console buttons from this pass. |
| SEC-11 | Partly implemented. Two items left on purpose. |

## SEC-01 Public forms: flood and mail abuse

**Changes**
- `convex/gymApplications.ts`: new platform-wide caps on stored applications, 30 per hour and 100 per day (`gym_application_total_hour`, `gym_application_total_day`). They are spent only when an application is really stored, so repeat or refused submissions do not use them up. A flood stops growing the table and the mail volume.
- The existing per-inbox cap (5 per hour) and the hidden `website` field are unchanged.
- The demo form keeps its global `demo_total` cap of 60 per hour. Only a CAPTCHA fixes the "someone fills the bucket" problem there (see below).

**CAPTCHA (owner said yes, 19 December 2026)**
Cloudflare Turnstile on the signup form and the demo form. Inert until `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (Vercel) and `TURNSTILE_SECRET_KEY` (Convex) are set; the steps are in `docs/12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md`.
- `convex/publicChallenge.ts` (new): verifies the token with Cloudflare's siteverify (token and secret only, 5 second timeout, fails closed). `gymApplications.submit` is already an action and verifies inline. `requestDemo` stays a mutation: the browser first calls the `publicChallenge.verify` action, which leaves a 5 minute one-use marker (hash of the token), and the mutation spends it. When the secret is set the mutation refuses any call without a marker.
- Client: `src/components/public/turnstile-challenge.tsx` loads the script only when the signup page mounts or when the demo form is first touched. Submitting without a token shows a short message.
- Tests: `convex/publicChallenge.test.ts`, `src/app/signup/page.challenge.test.tsx`.

**Tests**: `convex/publicChallenge.test.ts` (new), `convex/publicForms.security.test.ts` (new), `convex/gymApplications.email-queue.test.ts` (updated: three guard scopes now), `convex/notificationDelivery.test.ts` (narrows the new result).

**Open decision**: none. The owners still need to create the Turnstile keys.

## SEC-02 Promo codes can be guessed

**Changes**
- A refused promo code is now a returned result, not a thrown error. A throw rolled back the rate-limit counter, so wrong guesses were never counted. `convex/gymApplications.ts` `create` returns `{ promoRejected: true }` and `submit` turns that into the visitor's error.
- `convex/publicAbuse.ts` `enforcePromoCheckBudget`: one shared budget (20 per minute, 200 per hour, all visitors) used by both the "Apply" check (`public.promo.check` in `convex/platformCommerce.ts`) and the application form.
- Every refusal (unknown, paused, expired, used up, wrong plan) gives the same answer, `not_found`. The operator console still shows the exact state.
- Copy: `promoErrors.not_found` is now "This code cannot be used." / "لا يمكن استخدام هذا الرمز." (`src/lib/i18n/messages/{en,ar}/commerce.ts`). The mock API and `src/app/signup/page.test.tsx` match.

**Tests**: `convex/publicForms.security.test.ts` (wrong codes end in a rate limit; expired and nonexistent codes give the same answer), `convex/platformCommerce.test.ts` (updated), `src/app/signup/page.test.tsx`.

**Open decision**: none. The Arabic line is new wording and needs the usual founder review.

## SEC-03 and FIN-12 The users table is read in full

**Changes** (`convex/domain.ts`): new helpers `findUserByPublicId`, `usersOfMemberships` and `activeMemberCountOf`. They replace every whole-table users read in CRM lead summaries, `userByPublicId`, `assertLeadOwner`, task summaries, `users.list` and `users.update`. A gym now reads only its own memberships and the users they point at. A legacy user without a `publicId` is still found by document id. A user of another gym still returns NOT_FOUND.
ONB-05's reads (`notificationDelivery.ts`, `platformProspects.ts`, the application list) were already moved to the admin index by the onboarding agent.

**Tests**: `convex/domain.users-scan.test.ts` (new: 25 unrelated users, a legacy user, cross-gym refusal, and a guard that fails if any non-test convex file except `tenantPurge.ts` and `seed.ts` reads the whole users table again), plus the existing user-access and CRM tests.

**Open decision**: none.

## SEC-04 Operator console reads everything

**Changes**
- `convex/schema.ts`: `organizations` gains optional `statusBeforeArchive`, `activeMemberCount`, `activeMemberCountAt`. `auditEvents` gains indexes `by_organization_public_id` and `by_organization_approval`.
- `convex/qolMaintenance.ts` `recountMemberCounts` and `recountMemberPage`: an hourly job that counts each gym's active members page by page and stores the number on the organization. `convex/crons.ts` runs it every hour.
- `convex/domain.ts` `platform.snapshot`: members are no longer read. The console and `public.marketplace` show the stored count. Applications are the newest `PLATFORM_APPLICATION_LIST_LIMIT` rows. Audit events are the newest 100, and the console's own "view" records are left out. `convex/platformOverview.ts` accepts the counts.

**Still whole-table (not changed, listed so nobody assumes otherwise)**
- `platform.gym.detail` reads one gym's full members, payments and memberships (the page returns those lists).
- The snapshot still collects invoices, support cases, trial bookings, organizations, branches and memberships across the platform.
- `convex/planCapacity.ts` and the audit export still read whole history. These belong to FIN-11 and FIN-15.

**Rollout note**: until the first hourly recount runs after deploy, the count falls back to a bounded live count (up to 500). To fill the counts straight away, the owner can run `qolMaintenance:recountMemberCounts` once with `convex run`. The deploy itself is not part of this change.

**Tests**: `convex/platform.console-reads.test.ts` (new: multi-page recount, cron fan-out, stored total in the snapshot and in `public.marketplace`, newest-100 audit), `convex/domain.platform-subscriptions.test.ts`, `convex/platformOverview.test.ts`.

**Open decision**: none.

## SEC-05 Archive cannot be undone

**Changes**
- `convex/domain.ts` `platform.gym.archive` now remembers the status the gym had (`statusBeforeArchive`) and whether it was public.
- New `platform.gym.restore` (platform administrator, reason required). It fails with CONFLICT if the gym is not archived, puts the previous status back, lists the gym again only if it was public and is active or on trial, clears the archive fields and writes the audit event `gym.restore`. A gym archived before this change comes back as `suspended`, so an operator must reactivate it on purpose.
- The owner lock-out that archiving causes is lifted by the restore.
- Console: `src/app/platform/gyms/[gymId]/gym-admin-detail.tsx` shows a restore panel for an archived gym with a reason box, and the archive button now says "Archive gym (locks it out)". `src/app/platform/gyms/page.tsx` has an "Archived gyms" section so an archived gym can be found and opened. The client API (`GymOSApi`, `ConvexGymOSApi`, `MockGymOSApi`) has `restorePlatformGym`.
- Activity labels `gym.restore` added in both languages (`activityLog.ts`).

**Tests**: `convex/platform.operator-console.test.ts` (restore round trip including owner lock-out and unlock, legacy archive, not-archived conflict), `convex/platform.authorization.test.ts` (new operations are denied to non-operators).

**Open decision**: none. New English and Arabic copy needs the founder review the Arabic standard asks for.

## SEC-06 Operator accounts have no second factor

**Changes**: `convex/security.ts` `operatorEmailAllowed` and `requirePlatformAdmin`. If the Convex environment value `RIVET_OPERATOR_EMAILS` (comma-separated emails) is set, an operator must be on the list as well as having the `platformAdmin` flag. Unset or empty means no restriction, so nothing changes until the owner sets it. The onboarding agent's operator notifications use the same helper.

**Tests**: `convex/platform.operator-console.test.ts` (allow-list cases).

**Open decision (owner)**: turn on required second factor in Clerk for Hashem's and Elias's operator logins before launch, and record who holds operator access in docs/12. This cannot be checked or changed from the repo. Setting `RIVET_OPERATOR_EMAILS` is optional extra protection, set from the Convex dashboard, not a command.

## SEC-07 Operator audit not shown, reads not audited

**Changes**
- New page `/platform/audit` ("Activity log" / "سجل التغييرات", `src/app/platform/audit/`), added to the platform navigation. It lists operator actions newest first with a search box and a "Show older activity" button. Search matches person, gym, action and reason.
- Backend: query `platform.audit.list` scans up to 1000 recent rows per page and returns up to 50 matches plus a cursor (`nextBefore`). The cursor includes rows with the same millisecond, so the page removes repeats by id.
- Opening a gym's page now records `gym.view_record`, once per operator and gym every 10 minutes (`platform.gym.view_record`). These records do not appear on the gym's own timeline or in the overview snapshot.
- Client API: `listPlatformAudit`, `recordPlatformGymView` in the interface, the Convex adapter and the mock.

**Tests**: `convex/platform.operator-console.test.ts` (paging, search, filter, dedupe, kept out of the gym timeline), `convex/platform.authorization.test.ts`, `src/lib/i18n/activity-log.test.ts` (labels).

**Known limits**: search covers the most recent 1000 rows per request, and the page says so and offers "Show older activity". The action filter exists in the API but the page has only the search box.

**Open decision**: none.

## SEC-08 Gym audit and approvals read the whole history

**Changes** (`convex/domain.ts`): `auditPage` picks the narrowest index (entity, category, or time range with a margin for the gym's time zone), reads at most 5000 rows and builds the display only for the returned page. When the cap is hit the result has `scanLimited: true`. `approvals.list` uses the new `by_organization_approval` index. `approvals.review` finds the approval through `by_organization_public_id`.

**Tests**: `convex/audit.scale.test.ts` (new), `convex/audit.test.ts`, `convex/domain.finance-lifecycle.test.ts`, `convex/domain.follow-up-loop.test.ts`.

**Open decision**: none. The screen does not yet show the `scanLimited` hint.

## SEC-09 Database plan and backups

No code change. This is the owner's decision: is the Convex plan upgraded, are scheduled backups on, and who restores from a backup. Take a manual `convex export` just before the first real gym goes live and before each schema change. Overlaps REL-01.

## SEC-10 Operator tasks that need a developer (runbook)

The runbook lives here and not in docs/12, because shared handoff documents were out of scope. Move it into docs/12 when that file is next updated. Follow the secret-safe rules in AGENTS.md for every command: use `pnpm convex:deploy` for deploys, never print environment values, never pass `--verbose`.

| Task | How | Who | Audit step |
|---|---|---|---|
| Delete a gym on request | Use the purge functions in `convex/tenantPurge.ts` from the CLI. The destructive step is run by the owner, not by an agent. First archive the gym in the console and take a `convex export`. | Developer with the owner present | Archive reason in the activity log, plus the saved export. |
| Correct a wrong owner email | The console now has resend and correct for a pending owner invitation (ONB-04, owned by the onboarding agent). The internal repair is `accessMaintenance.repairApprovedOwnerMembership`. | Operator; developer only if the console cannot do it | Audit event on the application. |
| Give or remove operator access | `seed.grantPlatformAdmin` and its remove counterpart, internal, via `convex run`. Then set the person's second factor in Clerk, and update `RIVET_OPERATOR_EMAILS` if used. | Developer with the owner's approval | Note who and when in the owner handoff. |
| Export one gym's data when it cannot sign in | A gym owner can export from the app. Otherwise take a deployment `convex export` and filter by that organization offline. | Developer | Record who received the file. |

No new console buttons were added for these. The owner-email button belongs to the onboarding pass. Dry-run each step on a staging deployment before relying on it.

## SEC-11 Retired and dead surface

**Done**
- `demo.reset` removed from `convex/domain.ts`. `ConvexGymOSApi.resetDemo` now throws a configuration error saying demo reset is available only in explicit mock mode. The mock and its provider guard are unchanged.
- `archivePlatformGym` is no longer optional in `GymOSApi`. The cast and the "not available" string were removed from `gym-admin-detail.tsx` and from `platformFinance.ts` (both languages).

**Left on purpose**
- The two 15-minute backfill crons (`backfillCustomerMembershipIdentity`, `backfillMemberVisits`) are still in `convex/crons.ts`. Each stops doing work once its `maintenanceState` row says `completed`, so the cost after that is one small read. Removing them is safe only after those rows are confirmed completed on Production, which cannot be seen from here. After that, delete the two lines.
- Arabic room removal is scheduled for after the Arabic lock is final. The `marketplaceGym` rename is skipped, as the finding said, until those records are touched for another reason.

**Open decision**: confirm the two backfills have finished on Production.

## Unverified leads

No code change in this pass. Checks for the owner or an ops person:
- Storage ids and member photo URLs are capability-style. Decide if that is acceptable.
- Clerk dashboard: bot protection and sign-up restrictions on.
- Vercel: Preview deployment protection on, and no Production Convex URL in the Preview scope.
- Someone reads Convex logs or a log drain is added before paying gyms depend on it.
- `requireMember` refuses people with an active staff membership. Product decision.
- `bulk.run` looks up the idempotency key before checking permission (`convex/domain.ts`, same gym only). Not changed here.
- CSP `unsafe-inline` waits on nonce rendering.

## Tests run

Run from `apps/web`, one file at a time because the machine was under load (`npx vitest run <file> --testTimeout=90000`). All of these passed on the final run:

- Convex: `publicForms.security` (5), `platformCommerce` (23), `gymApplications.email-queue` (19), `notificationDelivery` (3), `domain.users-scan` (5), `platform.console-reads` (4), `platform.operator-console` (10), `audit.scale` (4), `platform.authorization` (3), `audit` (3), `domain.platform-subscriptions` (22), `platformOverview` (5), `launch.application-notifications` (20).
- Frontend: all of `src/lib/i18n` (110, including the activity-log label check), `src/app/signup/page.test.tsx` (6), `MockGymOSApi.test.ts` (193), `ConvexGymOSApi.test.ts` (35), new `src/app/platform/audit/platform-audit.test.tsx` (2).
- ESLint is clean on the files this pass touched.
- `npx tsc --noEmit` shows no error in files from this pass. Eight errors remain in other agents' work: `convex/health.ts` (2), `convex/operationalEmail.ts` (1), `src/app/platform/billing/payment-confirmations.tsx` (3), and `src/lib/mock/MockGymOSApi.ts` (the onboarding agent's owner-invitation audit call is missing the required `reason`). Two other failures seen earlier belong to other areas: a decision-value assertion in `convex/domain.money-staff-matrix.test.ts` (check-in override, operations pass).
- Not run: the full suite, browser (Playwright) suites, and anything against a deployed Convex or Clerk. `pnpm convex:typecheck` and codegen were not run; no new `convex/*.ts` module was added, so `_generated/api.d.ts` needs no change from this pass.

## Files to read first
`convex/domain.ts` (search `platform.gym.restore`, `platform.audit.list`, `findUserByPublicId`, `auditPage`), `convex/gymApplications.ts`, `convex/publicAbuse.ts`, `convex/qolMaintenance.ts`, `convex/security.ts`, `src/app/platform/audit/platform-audit.client.tsx`, `src/app/platform/gyms/[gymId]/gym-admin-detail.tsx`.
