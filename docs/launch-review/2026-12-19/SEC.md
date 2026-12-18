# Security, tenant isolation, roles and operator console: pre-launch review

All paths are under /Users/eliashreish/Rivet2/apps/web unless stated. Line numbers are from the checkout on branch card-failed-wording (the working-tree changes there only touch card-payment wording and do not touch any file cited here).

## Verdict

The authorization core is solid and I found no cross-tenant leak, no missing authentication on a public Convex function, and no missing permission check on any operation I could trace. Every browser-callable function goes through `requireActor` / `requireMember` / `requirePlatformAdmin`, the gym is derived from the caller's membership (a client-supplied `organizationId` is only used to pick among memberships the caller already has), and record ids are always looked up through organization-scoped indexes. Demo/mock/seed/purge code is fail-closed in Production. Audit coverage of the AGENTS.md sensitive actions is complete for gym staff and for the operator console. What is NOT ready: (1) the two public forms (gym application, demo request) have no bot protection or global cap, can be used to send RIVET email to arbitrary addresses, and the application path lets someone guess promo codes without limit; (2) several queries read whole tables with `.collect()` and will hit Convex's per-query read limit as soon as the platform has a few thousand member rows or user accounts, which kills the operator console and the CRM lead list for every gym (user table scan) well before the gyms themselves look big; (3) the operator console has a one-way "Archive gym" with no restore, and platform operator accounts have no second factor; (4) the production database is still on a plan that, per the docs, has no managed backup. None of these is a data-leak blocker, but 1, 2 and 3 should be fixed before real gyms and a public sign-up are live. Nothing in this area needs the owner to wait for a lawyer.

## Journeys traced

- Staff request end to end (e.g. read a member, sell a membership). `src/lib/api/ConvexGymOSApi.ts` (`query`/`mutate` -> `api.domain.query` / `api.domain.mutate`) -> `convex/domain.ts:14217` dispatcher -> `queryData`/`mutationData` -> `requireActor` (`convex/security.ts:331`) -> per-case `requirePermission` -> `recordOf` (`domain.ts:1548`, org-scoped index plus branch-scope check) -> `insertAudit`. Failure path: wrong `organizationId` -> `findMembership` returns null -> FORBIDDEN (security.ts:340-352); suspended gym -> "This gym is not available" except billing and cancelled-owner export paths.
- Staff invitation and claim. `invitations.send` (action) -> internal `prepareInvitation` (`invitations.ts:67`, `users.manage`, cannot grant permissions the inviter lacks, branch scope checked) -> Clerk -> `users.claimInvitation` (`users.ts:404`) which re-verifies with Clerk's backend API and rate-limits by subject and by email -> `acceptInvitation` (internal, binds subject and email). `ensureCurrent` cannot promote an invited row (users.ts:101-108).
- Public application and demo request. `gymApplications.submit` (action, honeypot) -> internal `create` (rate limit, duplicate check, promo check, admin notification) -> email queue; `requestDemo`. Traced failure paths (see SEC-01, SEC-02).
- Platform operator path. `platform.snapshot`, `platform.gym.update` (suspend / reactivate / extend term / change plan, requires reason), `platform.gym.archive` (type-the-name confirm), invoice operations (`platformCommerce.ts`, `domain.ts:10690`), `platform.plan.update`, `platform.marketingMigration.apply`, support and agreements. Each calls `requirePlatformAdmin` first and writes `platformAuditEvents`.
- Member portal. `customer.*` operations -> `requireMember` (rejects platform admins and any person with an active staff membership) -> `customerPtContext` / `belongsToAuthenticatedCustomer` ownership check on the membership projection.
- Public offer link. `public.offer` / `public.offer.respond` (`domain.ts:335-362`, `9545`): 64-hex token (two UUIDs, ~244 bits), org lookup via the link row, per-token rate limit, no tenant data beyond what the recipient was sent.
- Uploads. `media.generateUploadUrl` -> client POST -> `media.finalizeUpload` -> `authorizeFinalize` (permission per owner type, upload intent bound to tenant/owner) -> `sanitizeImageBytes` (re-encodes, 5 MB cap, jpeg/png/webp only) -> `commit` with audit.
- Webhooks. `http.ts` Resend (svix) and Polar (Standard Webhooks, 5 min tolerance, 503 when unconfigured); Next route `/api/webhooks/clerk-email` (Clerk signature via `verifyWebhook`).
- Environment gating. `src/proxy.ts`, `src/lib/auth/demo-auth.ts`, `ConvexGymOSApi.dataMode()`, `next.config.mjs`, `src/lib/design-preview.ts`, `convex/demoSeedGuard.ts`.

## Findings

### SEC-01 Public forms can be used to mail arbitrary addresses and to flood the operator queue; no bot protection, no global cap
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/gymApplications.ts:236-246` (per-inbox limit only), `convex/gymApplications.ts:477-515` (`submit` queues an email to the applicant-supplied address), `convex/gymApplications.ts:108-139` (`requestDemo`, global cap `demo_total` 60 per hour), `convex/publicAbuse.ts:6-8` header comment (no IP available).
- What is wrong: The application is throttled "keyed on the inbox alone" (`maxRequests: 5, windowMs: 1h` per normalised email). There is no global cap, no CAPTCHA/Turnstile, and the only bot check is the hidden `website` honeypot. Each new application creates a RIVET-sent "we received your application" email to whatever address the caller typed (`recipientEmail: values.email`) plus a platform-admin notification, and a different `gymName` for the same email makes a new application each time (applicationKey is `email::slug(gymName)`). In the demo form the opposite problem exists: one global bucket (`demo_total`, 60/hour) means anyone can use the form 60 times with different emails and all real prospects are refused for the hour.
- Who is affected: RIVET's sender reputation and the shared Resend quota (the same sender sends staff invitations, invoices and sign-in codes); the operator's applications inbox and bell; a real gym owner trying to apply or book a demo during a spam run.
- Proposed change: add Cloudflare Turnstile (already an allowed origin in `security-headers.mjs`) to the application and demo forms and verify the token in the `submit` action and a new action wrapper for `requestDemo`; add a global hourly cap on `gym_application` (like `demo_total`) so a flood stops instead of growing the table and mail volume; do not send the applicant copy until the address has been used for something the applicant controls, or cap applicant emails per day globally.
- Owner decision needed: yes. Is it acceptable to add a CAPTCHA to the signup form (adds a step for real applicants)?
- Size: M
- How to verify: unit test calling `create` 30 times with distinct emails and asserting the cap trips; Preview run of both forms with Turnstile on; `gymApplications.email-queue.test.ts` still passes.
- Verification: Confirmed
- Verifier notes: gymApplications.ts:241-246 limits only per inbox (5/h); no global `gym_application` cap; honeypot only (:482-485); applicant mail goes to `values.email` (:493-503). Demo `demo_total` 60/h at :130 as stated. No CAPTCHA anywhere in the submit path.

### SEC-02 Promo codes can be guessed without limit through the application form (rate-limit rolls back on the error)
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/gymApplications.ts:241-246` (rate limit counter written), `:269-273` (`checkPromo` ... `domainError("VALIDATION_ERROR", "This promo code cannot be used.", { fieldErrors: { promoCode: [promo.reason ?? "not_found"] } })`), `convex/platformCommerce.ts:1322-1330` (the intended shared cap on `public.promo.check`).
- What is wrong: The promo check is rate limited (20/min, 200/hour, all visitors) when called through `public.promo.check`. But `internal.gymApplications.create` also calls `checkPromo` and throws on an invalid code. A Convex mutation that throws rolls back all its writes, including the `enforcePublicRateLimit` counter increment written a few lines earlier, so failed guesses are not counted at all, and each failed guess returns a `reason` (`not_found`, expired, inactive...) that tells the caller the code exists. A script can try codes at will through `gymApplications.submit` with no limit.
- Who is affected: RIVET revenue. Promo codes discount the plan or the setup fee (`PROMO_TARGETS`, percent or fixed amount); operator-chosen codes tend to be guessable words.
- Proposed change: in `create`, run the promo check first inside a path that does not throw (return the validation failure as a result and count it), or call the same `promo-check-*` guard before `checkPromo`; return one generic reason to anonymous callers instead of the specific one; keep the exact reason on the operator side only.
- Owner decision needed: no
- Size: S
- How to verify: test that 25 submissions with a wrong promo code from different emails end with RATE_LIMITED; test that an expired and a nonexistent code give the same error.
- Verification: Confirmed
- Verifier notes: gymApplications.ts:241 increments the guard, then :269-273 throws via domainError inside the same internal mutation, so the counter write rolls back; `submit` (:477-491) calls it with runMutation and gets no counted failure. The guess loop needs a new gym name or email per try to avoid the duplicate check, which is trivial. Proposed change is doable.

### SEC-03 The user table is read in full by CRM lists, team lists and owner lookups (cliff for every gym)
- Kind: Fix before launch
- Confidence: Verified (code); the trigger size is Convex's per-query read limit (16,384 documents / 8 MiB), please confirm the current limit for the plan in use.
- Where: `convex/domain.ts:3205` (`toLeadSummaries`, runs on every lead list page), `:3275` (`userByPublicId`), `:3286` (`assertLeadOwner`), `:7629` (`users.list`), `:13362` (`users.update`, mutation).
- What is wrong: each does `ctx.db.query("users").collect()` and then `.find(...)` or a filter by membership. `users` holds every person who ever signed in: platform admins, all staff of all gyms, and every member-portal account of every gym (Clerk sign-up is open, per docs/12 "public sign-up is open"). A `by_public_id` index already exists on `users` (schema.ts:1115), so `userByPublicId`, `assertLeadOwner` and the `users.update` lookup do not need a scan; `toLeadSummaries` and `users.list` already load this gym's memberships and could fetch only those users with `ctx.db.get(membership.userId)`.
- Who is affected: once the table passes the read limit (member-portal accounts across all gyms, plus any bot sign-ups), the CRM lead list, assigning a lead owner, the staff list and changing a staff role fail with a Convex error for every gym at once. It also gets slower and costlier on every call long before that.
- Proposed change: replace the five scans with `withIndex("by_public_id")` for single lookups, and with `ctx.db.get(membership.userId)` over this organization's memberships for the list cases (memberships are already loaded in `toLeadSummaries` at the line below).
- Owner decision needed: no
- Size: S to M
- How to verify: a test that seeds 20,000 users in other gyms and runs `leads.list`, `users.list`, `users.update` and `leads.assign`; compare reads. Add the existing `domain.hot-paths.bench.test.ts` pattern.
- Verification: Confirmed
- Verifier notes: domain.ts:3205, 3275, 3286, 7629, 13362 all `ctx.db.query("users").collect()`. Correction: `publicUserId` falls back to `_id` for users without a `publicId` (domain.ts:3276), and `by_public_id` (schema.ts:1116) is optional-field, so an index lookup needs a fallback `ctx.db.get` by id for legacy rows.

### SEC-04 The operator console's main query reads every member, booking, invoice, support case and audit event on the platform
- Kind: Fix before launch (at the latest before the second or third real gym has imported its members)
- Confidence: Verified (code); trigger size as in SEC-03.
- Where: `convex/domain.ts:6515-6632` (`platform.snapshot`): `domainRecords by_entity_type "member"` (6565), `"trialBooking"` (6552), `"platformInvoice"`, `"supportCase"`, `gymApplications.collect()` (6556), `platformAuditEvents by_occurred .collect()` then `.sort().slice(0,100)` (6557-6560), plus `organizations`, `branches`, `organizationMemberships`, `organizationEntitlements` all `.collect()`. Used by `src/app/platform/page.tsx` and `src/components/platform/platform-shell.tsx` (the shell, so every operator page).
- What is wrong: the overview counts members per gym by loading every member document of every gym, and loads the whole platform audit history only to keep 100 rows (the table has an index; `.order("desc").take(100)` would do). Member documents are large (JSON `data`); the 8 MiB limit is reached before 16k rows. `public.marketplace` (`domain.ts:6356-6440`, no login needed) does the same per listed gym: it `collect()`s all `member` rows of each public gym just to count the active ones, and an anonymous visitor can run it repeatedly.
- Who is affected: the operator loses the console (invoices, suspend, applications, support) as soon as total members across gyms or the platform audit table grow past the limit; `public.marketplace` fails or becomes expensive for member discovery.
- Proposed change: keep a per-gym member counter on the organization (or an `organizationStats` row) updated where members are created/archived; take the audit page with `.order("desc").take(100)`; load only `status in (open, past_due, failed, submitted)` invoices and open support cases by index; cache the public marketplace counts in the listing row.
- Owner decision needed: no
- Size: M
- How to verify: bench test seeding 25 gyms x 1,000 members and calling `platform.snapshot` and `public.marketplace`; assert document reads stay under a few hundred.
- Verification: Confirmed
- Verifier notes: domain.ts:6551-6565 collect every trialBooking, platformInvoice, supportCase, gymApplications, all platformAuditEvents (sorted then sliced to 100) and every `member` row via by_entity_type. Convex limits are as quoted; confirm current plan limits by hand.

### SEC-05 "Archive gym" cannot be undone from the console, and it also locks the owner out of their billing page and data export
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:9946-10008` (archive sets organization `status: "suspended"` and `archivedAt`); `:10040-10046` and `:10010` (`platform.gym.update` refuses any change on an archived gym: "Archived gyms cannot be changed through the subscription controls"); `convex/security.ts:309-311` (`billingOnlyOrganization` requires `archivedAt === undefined`) and `:327-329` (`requireExportActor` refuses archived); `convex/identity.ts:121-134` (archived gym is routed nowhere). No restore operation exists (grep for `archivedAt: undefined` finds nothing). UI: `src/app/platform/gyms/[gymId]/gym-admin-detail.tsx:99-101`.
- What is wrong: archiving is one confirmation (type the gym name, give a reason) and nothing in the console reverses it. A wrongly archived paying gym cannot sign in, cannot reach the payment page and cannot export its data; only a developer editing the database can restore it.
- Who is affected: a paying gym after an operator mistake or a dispute that is later settled.
- Proposed change: add `platform.gym.restore` (platform admin, reason required, clears `archivedAt`/`archiveReason`/`isArchived`, sets status back to the pre-archive status that the archive stores, audits both sides), and show it on an archived gym's detail page. Also label the button and dialog "Archive (locks the gym out)" in plain English per docs/22.
- Owner decision needed: no
- Size: S to M
- How to verify: extend `platform.authorization.test.ts` / `domain.platform-subscriptions.test.ts`: archive then restore, assert the owner can open billing again and audit rows exist.
- Verification: Partly right
- Verifier notes: domain.ts:9946-10008 archive sets status suspended plus archivedAt; domain.ts:9969-9970 and security.ts:309-311, 327-329 lock out billing and export; no restore operation exists. Correction: archive does NOT store the pre-archive status (it only writes `status: "suspended"`, reason, archivedByUserId), so the proposed restore cannot 'set status back to the pre-archive status'; it must either store `statusBeforeArchive` at archive time or take the target status as input. Size S to M stands.

### SEC-06 Platform operator accounts have no second factor and one flag grants every power
- Kind: Fix before launch (owner decision)
- Confidence: Likely. Code side verified (`security.ts:418-422`, a single `users.platformAdmin` boolean); Clerk setting not readable from the repo, docs/12 (line ~1757) and CURRENT_STATE.md (8068-8071) say MFA is not enabled and call it an open policy decision.
- Where: `convex/security.ts:418`, `convex/seed.ts:369` (`grantPlatformAdmin`), `src/proxy.ts` (same Clerk instance and cookies for gym, member and platform hosts).
- What is wrong: whoever controls an operator's Clerk login (phishing, password reuse; sign-in is password or email code) can mark invoices paid, suspend or archive any gym, read every gym's member names and staff emails, and apply platform-wide changes. There is no step-up, no allow-list of operator emails in Convex, and the operator console only shows who is an admin, not when they last signed in.
- Proposed change: turn on required MFA in Clerk for the operator accounts (Clerk can enforce it per user or organization), and add an `RIVET_OPERATOR_EMAILS` check next to `platformAdmin` if the Clerk setting cannot be made mandatory. Record in docs/12 who holds operator access.
- Owner decision needed: yes. Will Hashem and Elias accept enforced MFA on their own operator logins before launch?
- Size: S (Clerk setting) or M (code allow-list)
- How to verify: sign in as an operator on Production-class Clerk and confirm a second factor is demanded; unit test for the allow-list if added.
- Verification: Confirmed
- Verifier notes: security.ts:418-422 is a single `user.platformAdmin` boolean. docs/12:1757-1758 and CURRENT_STATE.md:8070-8071 record MFA as not enabled, an open decision. The Clerk setting itself must be checked by hand in the dashboard (Likely).

### SEC-07 The platform audit log is written but not shown, and operator reads of gym data are not audited
- Kind: After launch
- Confidence: Verified for the reads; the audit writes are verified (every platform mutation inserts `platformAuditEvents`).
- Where: `convex/domain.ts:6634-6760` (`platform.gym.detail` returns member names, staff emails, owner phone, invoices to the operator with no record that it happened); `:6557-6560` (only the last 100 events are returned to the snapshot).
- What is wrong: AGENTS.md requires audit for sensitive actions; reading another business's member list is not in that list, but a gym will ask "who at RIVET looked at my members". Today there is no answer.
- Proposed change: add a mutation `platform.gym.view_record` that the detail page calls once per open (rate-limited, writes a `platformAuditEvents` row "viewed gym record"), and show a searchable full operator audit page (the data exists).
- Owner decision needed: no
- Size: M
- How to verify: test that opening a gym detail as operator creates one audit row.

### SEC-08 Audit, approvals list and approval decision read the gym's whole audit history
- Kind: After launch (within the first months of a busy gym)
- Confidence: Verified
- Where: `convex/domain.ts:3488` (`auditPage`, used by `audit.list`), `:5902` (audit export), `:7622` (`approvals.list`), `:13477` (`approvals.review`: `.collect().then(rows => rows.find(...))` inside a mutation).
- What is wrong: each loads every `auditEvents` row of the gym and filters in memory. Every sale, payment, shift and override adds a row. The review mutation fails for a manager once the history is too large, which blocks approving a discount or a cash variance.
- Proposed change: add `.index("by_organization_public_id", ["organizationId","publicId"])` on `auditEvents` and use it in `approvals.review`; paginate `audit.list` and `approvals.list` with `.paginate()` or an indexed `approvalStatus` filter.
- Owner decision needed: no
- Size: M
- How to verify: bench test with 20,000 audit rows per gym; `approvals.review` still passes.

### SEC-09 Plan and backups for the production database
- Kind: Fix before launch (owner decision, not a code change)
- Confidence: Likely (docs only; I cannot see the dashboard)
- Where: docs/12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md lines ~1723-1757; CURRENT_STATE.md 8015-8070 (Free plan, "Backup Now" disabled, 1.65 GB I/O against a 1 GB allowance on 29 August, backup is a manual local zip).
- What is wrong: unless this changed after August, real gyms will run on a plan without managed backups and with usage above the plan allowance. A bad deploy or a mistaken purge has no managed restore point; the last recorded export is dated 17 September / 7 October.
- Proposed change: decide on the paid Convex plan before launch and switch on automatic backups; take a manual export immediately before the first gym goes live and again before every schema change.
- Owner decision needed: yes. Is the Convex plan upgraded, and who owns restoring from a backup?
- Size: S (decision plus setting)
- How to verify: dashboard shows a scheduled backup; one restore into a scratch deployment succeeds.
- Verification: Confirmed
- Verifier notes: Docs only: docs/12:1723-1757 and CURRENT_STATE.md:8015-8070 say Free plan, Backup Now disabled, operator declined a purchase, 1.65 GB vs 1 GB I/O; docs/13:1383 still lists the plan-limit warning open while docs/13:1328 ticks it, so the repo is itself inconsistent (see REL-07). The owner must check the Convex plan, scheduled backups and the newest export by hand; repo shows no evidence of an upgrade.

### SEC-10 Operator tasks that still need a developer
- Kind: After launch
- Confidence: Verified
- Where: `convex/tenantPurge.ts:266-545` (all `internalMutation` / `internalAction`; only reachable from the CLI), `convex/accessMaintenance.ts:87` (`repairApprovedOwnerMembership`, internal), `convex/seed.ts:369-383` (grant platform admin / role, internal).
- What is wrong: the console covers suspend, reactivate, cancel, extend a term (`currentPeriodEndsAt`), change plan, invoices (create, issue, past-due, payment, reject, void), support, agreements and applications. It does not cover: deleting a gym on request (purge is CLI only and the agent policy forbids running the destructive step), correcting an owner email typed wrongly in the application (the repair is internal), granting or removing platform operator access, or exporting one gym's data for it (a gym owner can export, an operator cannot, and a full-deployment `convex export` is the only way for a gym that cannot sign in). None of these is a blocker for the first weeks, but each will be a developer task on the day it happens.
- Proposed change: write a short "operator runbook" section in docs/12 naming the exact command, the person and the audit step for each of these four; add console buttons only for owner-email correction (the one most likely to happen in week one, because the application form has no email confirmation).
- Owner decision needed: no
- Size: S (runbook) / M (owner-email correction button)
- How to verify: dry-run each runbook step on a staging deployment.

### SEC-11 Retired and dead operator surface still wired in
- Kind: Simplification
- Confidence: Verified
- Where: `convex/domain.ts:13563-13565` (`demo.reset` no-op that requires `settings.manage` and returns undefined, called from `ConvexGymOSApi.resetDemo`, `src/lib/api/ConvexGymOSApi.ts:967`); `src/app/platform/gyms/[gymId]/gym-admin-detail.tsx:35,99-101` (`archivePlatformGym` cast as if optional and a translated "archiving is not available in this deployment yet" error, although the Convex and mock APIs both implement it); `convex/crons.ts:15-16` (two backfill crons every 15 minutes: `backfillCustomerMembershipIdentity`, `backfillMemberVisits`); `convex/arabicReview*.ts` and `src/app/platform/arabic-room` (a founders-only review tool living in the production console, with its own tables, rate limits and presence rows); `convex/domain.ts:3552` marketplace naming (`marketplaceGym`, `public.marketplace`) although AGENTS.md says marketplaces are future.
- What is complicated: each is permanent code that has to be read and kept correct. The cron backfills run every 15 minutes forever against all gyms.
- Proposed change: delete `demo.reset` and the client method; make `archivePlatformGym` non-optional in `GymOSApi.ts:1377` and remove the cast and the unavailable string; stop the two backfill crons once they report done (or run them once with `convex run` and remove them); schedule removal of the Arabic room after the Arabic lock is final; rename `marketplaceGym` records to "gym directory" only when touching them for another reason (do not migrate for the name alone).
- Owner decision needed: no
- Size: S each
- How to verify: `pnpm typecheck && pnpm convex:typecheck && pnpm test`; `security.surface.test.ts` stays green.

## Unverified leads

- **Convex storage ids are trusted from the browser.** `media.finalizeUpload` (`media.ts:317`) and `ai.chat.file.register` (`aiChatOps.ts` near 365) accept a `_storage` id from the client and, on failure, call `ctx.storage.delete(storageId)`; `finalizeUpload` also deletes the original after re-encoding. The upload intent only binds the id the first time it is seen (`media.ts:131-132`). If a gym user ever learned another gym's `_storage` id, they could copy and delete that file. I found no place where a storage id is shown to another gym (public views expose only the `url`), so this is a defence-in-depth gap, not an exploit. Check: whether Convex storage URLs reveal the `_storage` document id (they contain a different uuid on current Convex versions) and, if not, leave it.
- **Member photos are private only by URL secrecy.** `media.commit` returns `ctx.storage.getUrl(storageId)` for `member_photo`; a copied URL keeps working until the object is deleted. Check whether member photo URLs are served through the member detail query only to `members.read` staff (looks so at `domain.ts:3011`) and whether you accept capability URLs for them.
- **Open sign-up creates a `users` row for anyone** (`users.ensureCurrent`). With Clerk bot protection on, this is fine; if it is off, SEC-03 is reached faster. Check Clerk dashboard: bot protection and sign-up restrictions.
- **`requireMember` refuses anyone with an active staff membership** (`security.ts:285-295`: "Sign in through the gym staff page"). A trainer or owner who also trains at their own gym or another RIVET gym cannot use the member portal with the same login. Product decision; check whether support has been told.
- **Idempotency lookup before permission check in `bulk.run`** (`domain.ts:9109-9121`): an actor without bulk permission who guesses another staff member's idempotency key in the same gym gets that job's projection back. Same gym only, no PII beyond counts; check whether the projection includes record ids.
- **Preview deployments.** `demoAuthBypassAllowed` (`src/lib/auth/demo-auth.ts`) intentionally allows no-login mock mode when `VERCEL_ENV=preview`. That is only safe if Preview URLs are not public or contain no real data. Check Vercel deployment protection for Preview and that no Production Convex URL is set in the Preview scope.
- **Content-Security-Policy keeps `script-src 'unsafe-inline'`** (`src/lib/security/security-headers.mjs`), documented as waiting for nonce rendering. Not a launch issue by itself; it lowers the value of the CSP against injected markup.
- **No external error alerting.** Server errors go to `console.error("[rivet.server.error]", ...)` (`convex/telemetry.ts`) and the only monitor is the UptimeRobot check on `/api/health`. Confirm someone reads Convex logs or add a log drain before paying gyms depend on it.

## What looked solid

- Public function surface: `convex/security.surface.test.ts` scans every exported query, mutation and action for an authentication call and keeps an explicit reason list for the 12 intentionally public ones; I confirmed each reason by reading the code. Only `domain.query` and `domain.mutate` are generic; every case in both switch statements is behind `requireActor` (`domain.ts:6886-6889`, `10885`), and the `if (operation === ...)` blocks before them use `requirePlatformAdmin`, `requireMember`, `requireBillingActor` or `requireAuthenticated`, except `health`, `public.offer`, `public.offer.respond`, `public.marketplace`, `public.catalog` and `public.promo.check`, which are intentionally public and read-only or rate limited.
- Tenant derivation: `requireActor` takes the gym from the caller's membership; `args.organizationId` only selects among the caller's own active, accepted memberships; a foreign or stale branch id is rejected (security.ts:384-404); `recordOf` re-checks branch scope for "selected" staff (domain.ts:1556).
- Privilege escalation: `users.update` and `invitations.prepareInvitation` refuse granting permissions the actor lacks, owner changes by non-owners, "all branches" by a branch-limited actor, and demoting the last owner (`domain.ts:13363-13412`). `roles.update` is audited (`role.permissions_change`). Platform admins cannot sign into the member portal; staff cannot be provisioned a member profile.
- Platform power is not reachable by gym users: every `platform.*` operation begins with `requirePlatformAdmin`, which checks the server-side `users.platformAdmin` boolean; the Convex identity cannot set it (`ensureUserRecord` always inserts `platformAdmin: false`, `invitations.ts:115`, `platformProvisioning.ts:578`); only the internal `seed.grantPlatformAdmin` sets it.
- Dev/demo/seed/purge code: `seed.seedDemoTenant` and the `seed:` email claim are internal and guarded by `demoSeedAllowed()`, which fails closed unless `RIVET_ALLOW_DEMO_SEED=1` (never set on Production per docs/12:2451); `demo.reset` is a no-op on Convex; `DEMO_AUTH_BYPASS` is false in any production build or Vercel Production (`demo-auth.ts`), `dataMode()` throws if mock is requested in production, `next.config.mjs` swaps the mock API for a stub in production bundles, `/dev/design-system` returns 404 unless an explicit Preview flag is set (`design-preview.ts`); all `tenantPurge`, `accessMaintenance`, `qolMaintenance` functions are internal.
- Money and sensitive-action audit: `payment.collect/refund/void`, `membership.price_override/discount/date_override/freeze/unfreeze/cancel`, `role.permissions_change`, `checkin.override`, `member.merge/archive/delete`, `data.export`, `shift.*` and `user.access_*` all write `auditEvents`; every platform mutation writes `platformAuditEvents` with a required reason (promo, plan, gym, invoice, agreement, migration, notes).
- Uploads: permission per owner type, per-tenant draft quota (25), upload intent binds correlation id to tenant and owner, server re-encodes the bytes (`mediaSanitizer`), 5 MB cap, content type allow-list, alt text required for public media, audit event, daily cleanup cron; unreferenced original is deleted on every failure path.
- Webhooks: Resend and Polar verify HMAC with a five-minute window before any parsing, answer 503 when unconfigured, and are idempotent by webhook id; the Clerk email relay verifies Clerk's signature, never logs the email body or the code, and only retries failures that can be fixed.
- Headers and cookies: CSP (self, Clerk, Convex, Cloudflare challenge only), `frame-ancestors 'none'`, `nosniff`, `X-Frame-Options: DENY`, strict Referrer-Policy, Permissions-Policy, HSTS in production, `poweredByHeader: false`; the only cookies RIVET writes itself are language and a short arrival marker; Clerk owns the session cookie.
- Logs: server errors are logged with operation, correlation id, error name and code only (`telemetry.ts`); Polar failures log status and a masked path only.
- CSV exports prefix formula characters (`src/lib/exports/csv.ts:21`); exports are permission-checked per kind, audited, and the files are purged by an hourly cron.
- Public offer links, invitation claims (provider-verified, rate limited by subject and email), entry passes (signing secret required) and the public request pepper (fails closed in Production if weak) were all read and are sound.
