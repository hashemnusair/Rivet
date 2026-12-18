# Gym onboarding (ONB): pre-launch review

## Verdict
The core pay-first chain is sound and carefully idempotent: application, review, provisioning, owner invitation, billing-only access while unpaid, payment claim, operator confirmation, "paid" email, agreement modal. Money and tenancy checks I traced are correct. It is NOT yet a path that works unattended for more than a handful of gyms, and there are five things to fix before real gyms arrive: (1) a gym is published to public member discovery with placeholder content the moment its first payment is confirmed, (2) the owner's workspace language is hard-coded to English so an Arabic applicant's first payment email and invoice arrive in English, (3) the operator is not emailed when a gym submits its first payment (in-app only) while the owner is told "within one working day", (4) an owner whose invitation email is lost or expired has no resend control anywhere (staff re-invite works; owner does not), and (5) every platform notification (including the public application form) scans the whole `users` table. The operator also has to do three hand steps per gym (approve, then "Provision workspace", then confirm payment), with no reminder if any step stalls. Nothing here is a data-loss or cross-tenant leak. Fix the "Fix before launch" items, decide the owner questions, and launch can proceed with the operator watching the console daily.

## Journeys traced
- **Apply**: `src/app/signup/page.tsx` -> `getApi().submitGymApplication` (`src/lib/api/ConvexGymOSApi.ts:600`) -> action `gymApplications.submit` -> internalMutation `create` (rate limit 5/hour per inbox, duplicate check by `email::slug(gymName)`, promo check, insert, `notifyPlatformAdmins`) -> two emails queued via `operationalEmail.enqueue` (applicant copy in the applicant's language, internal copy to `RIVET_APPLICATION_RECIPIENTS`). Failure paths: honeypot returns a fake success; email suppressed shows "could not send a confirmation email yet".
- **Review**: console `src/app/platform/applications/page.tsx` -> `gymApplications.review` -> `reviewRecord` (platform admin check, reason required to reject, Enterprise quote required, audit row) -> approved/rejected email. Approval does NOT create anything.
- **Provision**: console "Provision workspace" button -> `platformProvisioningAction.provision` -> `platformProvisioning.begin` (lease, 10 min lock) -> Clerk organization + `createWorkspace` (org status `pending_payment`, branch, roles, entitlements, settings, non-public marketplace row, first invoice via `createFirstInvoice`, owner user `invite:` placeholder + pending owner membership) -> Clerk org invitation (`role org:admin`, `notify:true`, redirect to `/login/accept-invitation`) -> `complete`. Retry and permanent-failure paths read; operator can reject a dead-end application.
- **Owner first sign-in**: Clerk email -> `src/app/login/accept-invitation/accept-invitation.client.tsx` (sign_in or sign_up ticket) -> `users.claimInvitation` (verifies the Clerk org invitation with the secret key, then `acceptInvitation`) -> `/login` -> `identity.current` returns `billingAccess` for an owner of a `pending_payment` gym -> `/billing`.
- **First payment**: `src/features/billing/billing-checkout.tsx` (CliQ / bank claim form, or card when enabled) -> `platformCommerce` `submitPlatformPayment` (audit, in-app notice to operators, support case) -> operator confirms in console (`domain.ts` ~1040-1180: org becomes `active`, term starts at confirmation, marketplace row `isPublic: true`, "paid" email with invoice PDF to owner). Return path: operator "reject" sends an email with the reason (`platformCommerce.ts` rejectPayment).
- **Agreement**: `(app)/layout.tsx:83` -> `SubscriptionAgreementGate` modal -> `legalAgreement.signAgreement` (owner only, idempotency key, hash, copies queued). Happens AFTER payment (already an open decision in docs/19 "Open [decide] items").
- **Getting started / invite staff**: `(app)/getting-started/page.tsx` -> `onboardingExperience` (`convex/domain.ts:5581`) owner checklist -> `invitations.send` (staff, `users.manage`, plan staff cap, Clerk `/v1/invitations`).

## Findings

### ONB-01 A paid gym is published to public discovery with placeholder content
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:1102` (`isPublic: true` on first payment confirmation); `convex/platformProvisioning.ts:415-430` (placeholder listing: tagline "A new RIVET partner gym.", description "{gym} is now managed with RIVET.", rating 0, `fromPriceMinor: 0`, amenities empty); visibility test `convex/domain.ts:3662` and `:6365` use `booleanValue(value.profilePublished, true)` (absent = published); but `:6817` treats absent as unpublished (`booleanValue(gym.profilePublished, false)`), and the owner checklist step "Publish the gym profile" (`:5632`) is considered done when `isPublic` is true.
- What is wrong: provisioning deliberately keeps the gym private until paid ("confirming its first payment publishes it"), but nothing sets `profilePublished`, and the member-discovery filter defaults a missing flag to published. So the moment the operator confirms the first payment, the gym appears to every member in `/customer/discover` with the stub text above, before the owner has even signed in or signed the agreement. The checklist then shows "Publish the gym profile" as already done.
- Who is affected: every new gym, on payment day. Members see an empty "A new RIVET partner gym." card with price 0 and can request trials for a gym whose desk is not set up. It also contradicts AGENTS.md principle 7 (do not build marketplaces in the MVP) in its effect.
- Proposed change: in `upsertMarketplace` set `profilePublished: false` on creation; in `domain.ts:1102` stop forcing `isPublic: true` (leave the listing private until the owner publishes through the profile editor, which already sets `profilePublished: true` and a version at `:10504`); make the two `profilePublished, true` defaults (`:3662`, `:6365`) default to `false`; make checklist step `owner_public_profile` use `profilePublished === true`. Add a unit test: confirm a first payment, assert `public.marketplace` does not include the gym until the profile is published.
- Owner decision needed: yes. "Should a newly paid gym be hidden from member discovery until its owner publishes the profile?" (recommended: yes).
- Size: S
- How to verify: new test above; in mock/preview, provision and pay a gym, open `/customer/discover` as a member, gym absent; publish profile, gym present.
- Verification: Confirmed
- Verifier notes: domain.ts:1102 sets isPublic: true on payment; platformProvisioning.ts upsertMarketplace (:410-432) writes the placeholder text and never sets profilePublished; domain.ts:3662 and :6365 default a missing profilePublished to true while :6817 defaults it to false. No doc found that makes this intended. Tests that assume absent means published will need updating.

### ONB-02 Arabic applicants get an English workspace and English billing emails
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/platformProvisioning.ts:501` (`defaultLanguage: "en"`), while the applicant's language is stored on the application (`convex/gymApplications.ts` insert, `language`); email language resolution `convex/domain.ts:887` (`recipientLanguage(undefined, recipient.organization)`) used for the "payment confirmed" email at `domain.ts:1157-1175`.
- What is wrong: the application, approval and rejection emails honour the applicant's language, but `createWorkspace` never copies `application.language` to the organization, so `organization.defaultLanguage` is always "en". The first paid email, its invoice PDF (`locale: notice.language`), and every later gym-level notice that resolves to the organization default go out in English to an owner who applied in Arabic.
- Who is affected: every Arabic-language applicant, at the exact moment of payment.
- Proposed change: in `createWorkspace` insert `defaultLanguage: application.language ?? "en"` (and `locale` accordingly if used). Check `convex/domain.ts` settings that read `defaultLanguage` for any other place that assumes "en". Add a case to the provisioning test: an Arabic application yields `defaultLanguage: "ar"`.
- Owner decision needed: no
- Size: S
- How to verify: provisioning unit test; confirm a first payment for an Arabic application in preview and read the queued email row's `language`.
- Verification: Confirmed
- Verifier notes: platformProvisioning.ts:501 hard-codes defaultLanguage: 'en' (and locale en-JO), gymApplications stores language (:29, :283), and the paid email resolves language from the organization only (domain.ts:1157, recipientLanguage(undefined, org)). Setting defaultLanguage to 'ar' also changes the workspace default, so confirm that is wanted.

### ONB-03 Operator is not emailed when a gym sends its first payment
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/platformCommerce.ts:558-566` (`notifyPlatformAdmins` kind `platform_payment_submitted`); `convex/notificationDelivery.ts:20-45` (`insertOnce` writes an `operationalNotifications` row only, no email); contrast `gymApplications.submit` which does email `RIVET_APPLICATION_RECIPIENTS`. Owner promise: `src/lib/i18n/messages/en/commerce.ts:18` "We check it and open your workspace, usually within one working day."
- What is wrong: the new-application alert is an email to an inbox, but the more time-critical event (a gym that has paid and is locked out of its workspace until RIVET looks) is an in-app notification only. If nobody opens the console, the gym waits with no visibility and RIVET has promised one working day. A support case is also opened (`openPaymentRequest`) but that is also console-only.
- Who is affected: each new gym's first payment; also renewals.
- Proposed change: when a payment claim is submitted, also enqueue an internal email to the same recipient list as applications (add `RIVET_PAYMENT_RECIPIENTS` or reuse `RIVET_APPLICATION_RECIPIENTS`), kind `platform_payment_submitted_internal`, dedupe on `payment-claim:${row.publicId}:${claim.submittedAt}`. Same for "provisioning failed requires manual correction" (`platformProvisioning.ts` `recordPermanentBeginConflict` and `fail`).
- Owner decision needed: no (confirm which inbox)
- Size: S
- How to verify: unit test that `submitPlatformPayment` enqueues one internal email; preview with email mode sandbox shows the queue row.
- Verification: Confirmed
- Verifier notes: platformCommerce.ts:558-566 only calls notifyPlatformAdmins, which inserts an operationalNotifications row (notificationDelivery.ts:20-45) with no email; I found no digest or email sender for these rows. The RIVET_APPLICATION_RECIPIENTS email exists only for applications.

### ONB-04 No way to resend or replace an owner invitation
- Kind: Fix before launch
- Confidence: Verified for the missing control; Likely for how often it happens
- Where: `convex/platformProvisioning.ts` `begin` (returns `status: "completed"` early for a completed application, ~line 227-235 of the file, so the Clerk call is skipped); no resend operation anywhere (`grep -ri resend` finds only agreement-copy resend); `src/lib/i18n/messages/en/auth.ts:292-293` ("Ask the person who invited you to send a new one"); `src/app/platform/applications/page.tsx` only offers "Retry provisioning" when provisioning failed, not when it completed.
- What is wrong: the owner invitation is the single door into the product and goes through Clerk's own email. If it lands in spam, goes to the wrong mailbox (typo in the application), is revoked, or the Clerk invite expires, the owner sees "Ask the person who invited you to send a new one", but RIVET's operator has no button for that. Staff have a workaround (the invite form allows re-inviting a pending person, `invitations.ts` `prepareInvitation`); the owner does not (the gym is `pending_payment`, so the owner cannot open Settings > Users, and the invitation was created by the platform, not an owner).
- Who is affected: any owner whose first email does not arrive, which is the most likely first-week support case, and it blocks the first payment.
- Proposed change: add a platform operation "Resend owner invitation" on a provisioned application/gym: revoke the old pending Clerk org invitation if any, create a new one using the existing `createOrFindClerkInvitation` logic, update `clerkInvitationId` on membership and application, audit event `gym.owner_invitation.resent`. Also let the operator correct the owner email before acceptance (changing `users.email` placeholder + membership), because a typo today means a dead gym. Show invitation status (pending / accepted / failed, sent at) on the application card.
- Owner decision needed: no
- Size: M
- How to verify: test on the provisioning action: completed application with pending invitation, call resend, assert old id revoked and new id stored; console test for the button.
- Verification: Confirmed
- Verifier notes: No owner re-invite operation exists in platformProvisioning.ts, platformProvisioningAction.ts or src/app/platform; begin returns completed early (platformProvisioning.ts:221-230). CURRENT_STATE.md:6325 records an owner invitation landing in Gmail spam, so the risk has been observed. The operator can resend from the Clerk dashboard as a workaround.

### ONB-05 Every platform notification (including the public application form) reads the whole users table
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/notificationDelivery.ts:43` (`(await ctx.db.query("users").collect()).filter(user => user.platformAdmin ...)`); same pattern at `convex/platformProvisioning.ts:202` and `convex/domain.ts:11044`, `:11108`; an index `by_platform_admin` already exists (`convex/schema.ts:1114`). Also `convex/domain.ts:6498` and `:6556` collect all `gymApplications` for the console list with no limit.
- What is wrong: `users` contains every staff member and every member who ever signed in, across all gyms. A Convex mutation may read at most about 16k documents. Each application, payment claim, support reply and provisioning failure calls this. Once the table is large, the public `gymApplications.create` mutation and `submitPlatformPayment` would start failing outright (not slow: failing), so new gyms cannot apply or pay.
- Who is affected: everyone, from the point the user table passes the limit. With many gyms this arrives well within the first year.
- Proposed change: replace each of the four `users.collect()` filters with `ctx.db.query("users").withIndex("by_platform_admin", q => q.eq("platformAdmin", true)).collect()` then filter deactivated. For the console application list, use the status index / a `take(200)` with newest first.
- Owner decision needed: no
- Size: S
- How to verify: add a test that seeds 20k plain users plus one admin and asserts `notifyPlatformAdmins` still works; or assert via the query plan that no `collect()` on `users` remains (`grep 'query("users").collect()' convex` outside `tenantPurge`/maintenance).
- Verification: Confirmed
- Verifier notes: users.collect() then filter at notificationDelivery.ts:43, platformProvisioning.ts:202, domain.ts:11044 and :11108; schema.ts:1114 has by_platform_admin. More full-table users reads exist at domain.ts:3205, :3275, :3286, :3326, :7629, :13362 (not listed by the reviewer). It is a future failure, not an immediate one.

### ONB-06 Agreement records whatever plan the browser sends
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/legalAgreement.ts:450-451` (`const plan = trimmed(subscription.plan)`, accepted if it is any of `AGREEMENT_PLANS`) and the fee is then taken from that plan (`publishedFee(ctx, plan, ...)` at ~line 468); the genuine plan is `organization.subscriptionPlan` (read at `:217` for the form).
- What is wrong: the form shows the plan read-only, but the server trusts the client value. A tampered or stale-cached request can sign a "Pro" agreement with the Pro fee for a Basic gym (or the reverse) and the record is a legal artifact, PDF'd and emailed to the founders. Only the owner can sign, so risk is low, but it is a legal record with an unchecked field.
- Who is affected: gyms signing after a plan change, or a tampered request; RIVET legal evidence.
- Proposed change: ignore `subscription.plan`; use `organizationRow.subscriptionPlan` (and reject with a "Reload the agreement" message when the client sent a different one, so a stale tab cannot sign the wrong plan). Also remove the dead fallback `?? "Growth"` at `legalAgreement.ts:217`, `:219` (Growth is a retired plan).
- Owner decision needed: no
- Size: S
- How to verify: unit test: sign with a mismatching plan, expect VALIDATION_ERROR; matching plan passes.
- Verification: Confirmed
- Verifier notes: legalAgreement.ts:450-451 takes plan from the client and :468 prices it via publishedFee with that plan; there is no comparison with organization.subscriptionPlan in the file. The 'Growth' fallbacks are at :217 and :219. Owner-only signing keeps the risk low, but the record is a legal artifact.

### ONB-07 Duplicate application silently discards the visitor's new choices; Arabic gym names collide
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/gymApplications.ts:172-180` (`slug()` strips every non a-z0-9 character, so an all-Arabic name becomes "gym"), `:247-261` (duplicate returns the existing row), `src/app/signup/page.tsx` result card shows only "We already have this application." (`publicCompletion.signup.duplicate`).
- What is wrong: (a) the duplicate key is `email::slug(gymName)`. A second application from the same email with a different plan, billing interval, promo code or website add-on returns the OLD row unchanged and the page says only "We already have this application." The applicant believes Pro-annual with a promo was received; the operator sees Basic-monthly without it, and the first invoice will be priced from the old row. (b) Because `slug()` drops Arabic letters, an owner applying for two Arabic-named gyms from one email collides on the key `email::gym` and the second is reported as a duplicate. (c) A rejected application can be re-submitted freely (intended) but an approved one cannot be amended.
- Who is affected: owners who change their mind after submitting, which is likely when plans/promo are visible on the same form; owners of two Arabic-named gyms.
- Proposed change: when a duplicate pending/under_review application has different plan, interval, promo or website choice, update those fields on the existing row (while `status` is pending/under_review only) and say "We updated your application"; when approved or provisioned, say what is on file ("Basic, monthly") and to contact RIVET. Make `slug()` keep Arabic letters (use `\p{L}\p{N}` with the `u` flag) or fall back to a hash of the name instead of the constant "gym". Provisioning's own `slugify` (`platformProvisioning.ts:54`) keeps the application id suffix so it is unaffected.
- Owner decision needed: no
- Size: S-M
- How to verify: tests in `convex/gymApplications` for (a) re-submit with new plan updates the row; (b) two Arabic names same email create two rows.
- Verification: Confirmed
- Verifier notes: gymApplications.ts:172-180 slug() strips non-ASCII so an Arabic name becomes 'gym', and :247-258 returns the existing non-rejected row unchanged, with the receipt (signup/page.tsx:338) showing only the duplicate line. Part (a) is the stronger point; part (b) is rare and could be After launch.

### ONB-08 Receipt page and approval email do not say what happens next
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/app/signup/page.tsx:339-345` (receipt: primary button is "Sign in", `common.action.signIn`, to `/login/gym`; text "You can sign in after we approve your gym and email you an invitation."); `src/lib/i18n/messages/en/communicationCompletion.ts:57,61` ("Our team will contact you soon to finish setup and provide your gym access."); `publicCompletion.signup.noImmediatePayment` ("You do not pay anything now. We will talk about the plan with you.").
- What is wrong: the applicant has no account, so the primary action on the receipt leads nowhere (the sign-in door answers "no gym team", `NoGymTeamEntry`). Neither the receipt nor the approval email says the real sequence: (1) approval, (2) an invitation email from the identity service, (3) the owner signs in and must pay the first invoice (setup fee + first term) before the workspace opens, (4) sign the agreement. The only mention of the first payment amount is on the plan cards. "You do not pay anything now" is true but leaves the owner surprised by the payment wall on first sign-in. The approval email also arrives when the operator clicks Approve, but the invitation only when the operator separately clicks Provision (see ONB-10), so the owner can wait with no explanation.
- Who is affected: every applicant (second-language readers per docs/22).
- Proposed change: replace the receipt's primary button with "Back to home" (keep sign-in as a text link for existing users). Rewrite `approvedMessage` (EN + AR) to: "Your gym is approved. In the next working day you will get an invitation email. Sign in from it, pay the first invoice (JOD x) and your workspace opens. You sign the agreement the first time you enter." Do this in short sentences per docs/22. Strings need the founder's Arabic read.
- Owner decision needed: no (wording); founder read for Arabic
- Size: S
- How to verify: signup page test asserts no sign-in primary button on the receipt; email render test.
- Verification: Confirmed
- Verifier notes: signup/page.tsx:338-341 makes sign-in the primary button and the approved email text (communicationCompletion.ts:61) says only 'contact you soon'. The receipt does carry an invitation note (:344), so the claim is slightly overstated. Wording only; Arabic needs the founder's read.

### ONB-09 A never-paying gym leaves everything behind and holds a free-website place
- Kind: Fix before launch (operator procedure at minimum), Simplification of code later
- Confidence: Verified
- Where: `convex/subscriptionReconciliation.ts` `reconciliationDecision` returns `undefined` unless status is `trial`, `active` or `past_due` (so `pending_payment` gyms are never reminded, expired or reviewed); `convex/platformCommerce.ts:190-201` `websitePlaceHolders` counts every non-void invoice with `websiteFree: true` regardless of status; `createFirstInvoice` marks the first-N website as free at provisioning time (`platformCommerce.ts:280`).
- What is wrong: an approved and provisioned gym that never signs in or never pays keeps a Clerk organization, a pending Clerk invitation, a `users` placeholder row, a branch, the open first invoice and (if it asked for the website) one of the 5 free website places forever. Nothing reminds the owner (the first invoice sends no "invoice issued" email; the only mail is Clerk's invitation, `createFirstInvoice` queues none) and nothing flags the stale gym to the operator. A rejected application only keeps the application row (PII: name, phone, address, email; there is no retention rule for `gymApplications`).
- Who is affected: operator workload and the launch offer: five tyre-kickers can consume all free places and the public counter (`websiteOfferView`) shows them as claimed.
- Proposed change: (a) send an owner reminder email at 3 and 7 days after provisioning while the first invoice is unpaid (reuse `platform_invoice_reminder` kind), plus an operator in-app flag "unpaid for N days" in the console gyms list; (b) count a free website place only once the first invoice is paid (change `websitePlaceHolders` to require `status === "paid"`, or release unpaid holds after N days); (c) add a retention rule or manual "purge application PII" for rejected applications (docs/19 legal list).
- Owner decision needed: yes. "How long should an unpaid first invoice wait before RIVET follows up or releases a free website place (suggest 14 days)?"
- Size: M
- How to verify: reconciliation test with a `pending_payment` gym at day 3/7 queues one reminder; place-count test where an unpaid holder is not counted.
- Verification: Confirmed
- Verifier notes: reconciliationDecision returns undefined unless status is trial/active/past_due (subscriptionReconciliation.ts:77), so pending_payment gyms get no reminders; websitePlaceHolders (platformCommerce.ts:190-201) counts any non-void invoice with websiteFree. I found no first-invoice email in createFirstInvoice. Needs the owner's number of days.

### ONB-10 Three manual operator steps per gym, with no single "approve and set up"
- Kind: Fix before launch (to remove the silent stall); Simplification
- Confidence: Verified
- Where: `convex/gymApplications.ts` `review` (approval only changes status and sends the "approved" email); `convex/platformProvisioningAction.ts` `provision` (separate, only callable from the console button, `src/app/platform/applications/page.tsx:276-300`, `:525`); payment confirmation another manual step (`domain.ts` confirm path). Note `approvedMessage` and the operator-facing explainer `platformConsole.applications.provisioningExplainer`.
- What is wrong: approving sends the applicant "approved" but creates nothing; the owner has no access until the operator also clicks "Provision workspace". If the operator approves, closes the tab and forgets, the applicant is approved on paper and locked out, with nobody notified. The operator queue flags `approved && provisioning !== completed` (`page.tsx:61`) but nothing emails or ages it. It is also two clicks for what the operator always does together (the "Approve" is conceptually "set this gym up").
- Who is affected: operator at every new gym; applicant waiting.
- Proposed change: after a successful `approved` review, schedule `internal.platformProvisioningAction.provision` through `ctx.scheduler.runAfter(0, ...)` (it needs an admin-bound identity; if it must stay admin-initiated, make the console button a single "Approve and set up" that calls review then provision, and show the result inline). Keep "Retry provisioning" for failures. Send the "approved" email only once provisioning completed, so the email and the invitation arrive together.
- Owner decision needed: yes. "Should approving an application also set up the gym and send the invitation at once?"
- Size: M
- How to verify: console test: approve produces one call to `provisionGym`; email queued after provisioning completes; approved-not-provisioned list stays empty.
- Verification: Partly right
- Verifier notes: Approve and Provision are separate by design (docs/05_DOMAIN_MODEL.md:42-44, docs/12 flow near :2200) and the approved email says 'our team will contact you' (communicationCompletion.ts:61). The silent stall is real: the console only flags approved-but-unprovisioned visually (applications/page.tsx:61) with no email or ageing. A smaller fix than merging the steps is an operator alert for approved applications unprovisioned after N hours.

### ONB-11 Dead and retired code in the onboarding path
- Kind: Simplification
- Confidence: Verified
- Where: `src/app/signup/page.tsx:217-231` and `signup.annualQuoteTab` / `customQuote*` strings (the form offers only Basic and Pro: `src/lib/public/pricing.ts:130-133` "Enterprise remains available to legacy applications"; the public args at `gymApplications.ts:27` only accept Basic or Pro); `ApplicationInput`/`ReviewResult` types still list Starter/Growth/Enterprise; `convex/launchCatalogue.ts` (one-time `migrateDefaults` for the 7 October catalogue, `LEGACY`, `OCTOBER_7` tables); `convex/platformProvisioning.ts:35-36` deprecated `OWNER_INVITATION_REDIRECT_PATH`; `legalAgreement.ts:217,219` "Growth" fallback; `convex/platformProvisioning.ts` `marketplaceGym` default fields (`rating`, `reviewCount`, `memberCount`, `accent`, `featured`) for a listing that is not shown until published.
- What is complicated: three layers of retired plan names (Starter, Growth, Enterprise-by-quote) still wired through the application, review and signing code although no new gym can pick them.
- Who is affected: the next developer; each plan question in review costs time.
- Proposed change: after confirming `launchCatalogue.migrateDefaults` was applied on Production (ask the owner; see Unverified leads), delete `launchCatalogue.ts`; delete the `quoteOnly` branch in the signup page and unused strings in `en` and `ar`; remove `OWNER_INVITATION_REDIRECT_PATH`; narrow types where no existing row needs the retired names. Keep Enterprise only on the review screen if existing applications use it.
- Owner decision needed: yes (is any Enterprise or legacy application still open?)
- Size: M
- How to verify: `pnpm typecheck`, `pnpm lint`, i18n parity check, existing signup tests.

### ONB-12 Owner checklist contains steps the owner cannot or need not do
- Kind: Simplification
- Confidence: Verified
- Where: `convex/domain.ts:5633` `owner_provider` "Review provider readiness" (optional; `complete` is `Boolean(RESEND_API_KEY && RESEND_FROM_EMAIL)`, a server environment variable; description "Understand which email and messaging features remain unavailable before activation"); `:5632` `owner_public_profile` (marketplace); `:5630-5631` `owner_members` and `owner_reception` are marked required.
- What is complicated: `owner_provider` can never be completed by the owner and references "activation" and "messaging", which the product no longer has (no WhatsApp, email live since 10 Nov). It is plain-language noise (docs/22) and a permanent unfinished item. The required list is seven items before the checklist reports done; "Add or import members" and "Prepare reception" are real first-week actions but mark a brand-new owner's setup as incomplete for a gym that has just paid.
- Proposed change: remove `owner_provider`; keep the rest or decide which are really required.
- Owner decision needed: yes (which steps are required)
- Size: S
- How to verify: checklist test and Arabic string parity.

### ONB-13 A gym can use the product before it signs the agreement (server does not enforce it)
- Kind: After launch
- Confidence: Verified
- Where: `src/app/(app)/layout.tsx:83` (blocking modal is client only, derived from `session.legal.agreementStatus === "required"`); `convex/legalAgreement.ts:114-117` computes the status; no mutation or query other than the legal ones checks it.
- What is wrong: docs say "signed at onboarding" and AGENTS principle 4 says hiding UI is not authorization. The modal cannot be closed in the app, but a signed-in owner can call any API directly; staff are never blocked even when the owner never signs. Also payment precedes signature (an already recorded open [decide] item in docs/19, so not reported again as a finding).
- Who is affected: RIVET legal position only; ordinary users cannot get past the modal.
- Proposed change: if the agreement is meant to be a gate, add the same check to `requireActor` for the owner role for non-legal, non-billing operations; otherwise reword the docs from "required" to "prompted". Decide together with the "sign before pay" question.
- Owner decision needed: yes
- Size: M
- How to verify: test that an owner with `agreementStatus: required` is refused a write.

## Unverified leads
- **ONB-U1 Staff invitation to an existing login.** `convex/invitations.ts` `send` posts to Clerk `POST /v1/invitations` with no `ignore_existing`. For an email that already has a Clerk account (a member of any RIVET gym, or staff at another gym) Clerk is expected to answer 422, the code stores `invitationError` "Clerk invitation failed with HTTP 422" and the manager sees "The staff invitation could not be delivered." Check on a Clerk dev instance: invite an email that already has a member account; if it fails, staff who also train as members (very likely in Jordan gyms) cannot be added, and the owner of a second gym cannot be a staff member of the first. Fix would be to look the user up and attach an organization-level invitation or create the membership after email verification.
- **ONB-U2 Clerk invitation email language and branding.** `notify: true` means the owner's first email is Clerk's own template. Check in the Clerk dashboard that it is branded RIVET, in a language the owner reads, and what its expiry is (`expires_in_days` is not set in `createOrFindClerkInvitation`). If it expires, ONB-04 is a certainty rather than a likelihood.
- **ONB-U3 `launchCatalogue.migrateDefaults` on Production.** If the Production `platformPlan` rows still hold the 7 October values (Pro price JOD 199 with a JOD 300 onboarding fee), `createWorkspace` ignores them for the fee (it checks `commercialTermsVersion`) but the signup page and the agreement fee might read stale rows. Confirm the dry run reports "current" for Basic and Pro.
- **ONB-U4 Clerk organization lookup by name.** `findExistingClerkOrganization` searches Clerk organizations by gym name (limit 100) before creating one, filtering on metadata. A very common name could hide the existing match beyond 100 results and create a duplicate Clerk organization on retry (no data impact, extra clutter). Low risk.
- **ONB-U5 "You are already invited" case when the owner signs in with a different login method.** I did not trace Google/Apple sign-in for an invited owner (the claim is by verified email and org invitation, so it should work).

## What looked solid
- Public application: honeypot, per-inbox throttle (Gmail dots and plus tags normalised), idempotency key with request hash, no account created, applicant and internal emails queued durably before any send, suppression shown honestly to the applicant.
- Review: platform-admin check on every step, reason required to reject, Enterprise quote required, immutable audit rows, rejected dead-end provisioning can be cleared.
- Provisioning: lease and correlation fencing, stable ids derived from the application id so retries never duplicate the Clerk organization, branch or invitation; metadata-bound reuse of Clerk objects; permanent versus retryable failures classified; operator shown the failure; completed provisioning is idempotent.
- Identity gating: an owner of a `pending_payment` or suspended gym is routed to `/billing` only (`convex/identity.ts`), other staff see "unavailable"; an `invited` placeholder never becomes a session; claiming an invitation verifies Clerk's side, not the browser's email.
- First invoice: priced server-side from the catalogue/promo at provisioning, not from client values; promo re-checked and flagged if no longer valid; onboarding fee billed once and carried over after a void.
- Payment claim: owner-only submit, one return path with reason by email, paid email includes the invoice PDF, term starts at confirmation (not at invoice date), card double-pay guards.
- Billing page: clear states for sent / returned / waiting, copy buttons, honest "details missing" fallback with RIVET's phone and email.
- Agreement signing: owner-only, idempotent, hash of the displayed text, server clock, copies to the signer and both founders.
- Staff invite: permission check (`users.manage`), cannot grant permissions the inviter lacks, plan staff cap, re-invite of a pending person allowed, already-active person refused.
