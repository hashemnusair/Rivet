# OPS results — 2026-12-19

Scope: every actionable item in [OPS.md](./OPS.md), including simplifications and "later" items. Owner decisions are deferred, not guessed. Nothing was committed, deployed, run against Production, or code-generated (`convex codegen` was not run). No shared handoff doc was edited.

Boundaries kept: OPS owns OPS-15 (renewal policy) and desk writes. FIN owns shift reads. SEC owns the approvals history.

## Summary

| ID | Status |
|----|--------|
| OPS-01 | Done (owner decision: the default Reception role adds and edits members). |
| OPS-02 | Done (PT refund key; optional extend key; plan change already guarded). |
| OPS-03 | Done. |
| OPS-04 | Done. |
| OPS-05 | Done. |
| OPS-06 | Implemented (owner decision, 19 December 2026: no, a trainer does not see what a member paid or owes). |
| OPS-07 | Deferred (documented pilot decision). |
| OPS-08 | Done (roster removed). |
| OPS-09 | Done. |
| OPS-10 | Done (narrowed). |
| OPS-11 | Done (owner decision, 19 Dec 2026): review is a gym setting, off by default. |
| OPS-12 | Done. |
| OPS-13 | Done for desk paths. Two items left that need a redesign. |
| OPS-14 | Done (shift part was already done by FIN). |
| OPS-15 | Done. Leftovers listed. Owner decision 19 Dec 2026: keep the leftover retired-channel code, marked dormant. |

## Per ID

### OPS-01 — Receptionist cannot register a new member
- **Changed:** the reception lookup no longer shows nothing when there is no match and the user cannot add members. It now says "Ask a manager to add this member." (AR: "يرجى طلب إضافة هذا العضو من المدير."). Files: `src/app/(app)/reception/page.tsx`, EN/AR `deskCompletion.reception.lookup.askManagerToAdd`.
- **Tests:** `reception.test.tsx` — a receptionist who cannot register people sees the manager message.
- **Owner decision (later):** yes. The default Reception role has `members.write`: add a member, edit contact details, add a photo. No money, archive, delete, merge, date or discount permission was added.
- **Existing gyms:** role rows are stored per gym. `PERMISSION_CATALOG_VERSION` is 3 and rows saved earlier get `members.write` for Reception when read, so no data migration. This includes a gym that had trimmed its Reception role before; a removal saved from now on stays. Versions are applied one by one, so a manager's version-2 omissions are not restored.
- **Also needed:** member CSV import writes past dates and opening balances, so it now also needs `payments.discount` or `memberships.override_dates` (server, mock, members page, import page, command palette). Sales, Manager and Owner keep it. The Combine button on duplicates shows only with `members.archive`.
- **Tests:** `domain.reception-members.test.ts` (4), mock test in `MockGymOSApi.follow-up-loop.test.ts`, reception page tests.

### OPS-02 — Repeat-safe money writes
- **Changed (`convex/domain.ts`):**
  - `pt.package.refund` requires a trimmed `idempotencyKey`. A missing key gives VALIDATION_ERROR. A replay with the same key and same input returns the order unchanged. The same key with different input is refused.
  - `memberships.extend` accepts an optional `idempotencyKey`, with the same replay rule.
  - `plan_change` already refuses a second immediate change (MEMBERSHIP_NOT_ACTIVE). Pinned by a test, no code change.
- **Client:** `RefundPtPackageInput.idempotencyKey` is required. The refund dialog (`member-tabs.tsx`) keeps one key per order, count, and reason. `ExtendDialog` keeps a key per signature. The mock API (`MockGymOSApi.ts`) mirrors replay for both.
- **Tests:** `domain.ops-launch-review.test.ts` (refund replay, extend replay, plan change twice). `MockGymOSApi.test.ts` (extend replay, refund replay). Existing refund tests updated to pass a key (`domain.payment-history`, `domain.pt-lifecycle`, `domain.personal-training`, `domain.hot-paths.bench`, `pt-refund.test.tsx`, `MockGymOSApi.system-messages.test.ts`).

### OPS-03 — PT cash refund ignores the drawer
- **Changed:** a PT refund of a cash-drawer method needs an open shift at the original payment's branch (NO_OPEN_SHIFT otherwise). The refund row carries `shiftId`.
- **Tests:** `domain.ops-launch-review.test.ts` — cash refund is stamped with the shift, and is refused with no open shift.

### OPS-04 — Freeze requests
- **Changed:**
  - A customer freeze request is refused when the membership is not active or expiring, or when the days exceed the plan's remaining allowance.
  - The request writes a member timeline row ("Freeze requested") and notifies owner and manager (`freeze_request`, href `/memberships`, deduped by request).
  - A denial writes a timeline row ("freeze_request_denied").
  - Approval of a request whose start date is already past starts the freeze today (`approvedStartDate`, stored on the decision). The fee is due the same day.
- **Client:** new timeline types in `types.ts`, icon in `timeline-feed.tsx`, membership timeline filter in `member-tabs.tsx`, mock API parity.
- **Tests:** `freezeRequests.test.ts` (8/8): notification and timeline on request and denial, approved start moves to today, allowance and status refusal.

### OPS-05 — Scheduled freeze cannot be cancelled
- **Changed:** `memberships.unfreeze` on a freeze that has not started cancels it. The end date is restored, `frozenDaysUsed` is unchanged, the freeze is marked cancelled, the timeline shows "Scheduled freeze cancelled", and audit action `membership.freeze_cancel` is written. An already ended freeze gives a clear refusal.
- **Client:** member menu shows "Cancel scheduled freeze…" or "End freeze early…". `UnfreezeDialog` has a scheduled variant. EN/AR strings added, including the activity-log label.
- **Tests:** `freezeRequests.test.ts` (cancel, end-date restore, new freeze allowed after). `MockGymOSApi.test.ts`. `adjustment-dialogs.test.tsx` (scheduled and running).

### OPS-06 — Trainer sees money
- **Owner decision, 19 December 2026: no.** A trainer must not see what a member has paid or owes, and the server enforces it.
- **Rule:** money is visible only to a caller with `payments.collect` or `reports.financial.read` (the pattern the dashboard already uses). The default Trainer role has neither, so it loses money visibility. Owner, Manager, Sales and Reception keep what they have today. A gym with a saved custom role matrix follows whatever it granted; there is no migration.
- **Changed (`convex/domain.ts`):** for a caller without that permission, `members.get`, `members.list` and the member summaries return zero balance, no charges and zero lifetime spend. `memberships.list` and `memberships.get` return zero sale price and discount, no discount reason, approval or payment status, no charge, and adjustments without price-like fields. `members.timeline` leaves out payment, refund, void, PT refund, offer and imported-balance events. `receipts.get` is refused with FORBIDDEN. Identity, membership status and dates, check-ins, freezes, classes and PT stay as before.
- **Client:** the member overview drops the "Total paid" tile, the memberships tab drops the price, discount and payment columns, the members list drops the balance column (and its entry in the columns dialog), and the payment chip draws nothing when there is no payment state. `MockGymOSApi` behaves the same.
- **Dashboard and brief (same decision):** for a caller with no money access, `dashboard` and `dashboard.brief` return zero money, no revenue series or branch revenue, a zeroed leaderboard, no payment or offer events in recent activity, no unpaid or cash-difference queue rows or amounts, and a brief without the "Unpaid balances" section or cash-difference total (`withoutDashboardMoney`, `withoutQueueMoney`, `includeMoney` in `convex/operatingBrief.ts`); mirrored in `MockGymOSApi`. Test: `convex/domain.member-money-visibility.test.ts` (1 more) and a trainer dashboard component test.
- **Tests:** `convex/domain.member-money-visibility.test.ts` (3: trainer gets nothing from each read and is refused receipts; owner, manager and reception unchanged; a custom trainer role granted `payments.collect` sees money). `src/lib/mock/member-money-visibility.test.ts` (1). `src/features/members/member-money-visibility.test.tsx` (3, trainer view).

### OPS-07 — A 30-day plan gives 31 days
- **Not changed.** This is the documented pilot decision (CURRENT_STATE.md, 641–646). Needs an owner decision to change.

### OPS-08 — Class roster (simplification)
- **Changed:** removed the unused manual roster: `addClassAttendee`, `removeClassAttendee`, `setClassAttendance`, the `rosterMember` helper, the roster and attended-count fields in the class view, and the capacity-versus-roster check. Client types, mock API, workspace UI, and unused `classWorkspace` EN/AR keys were removed too.
- **Also (waitlist, from the unverified leads):** `promoteWaitlist` now skips waitlisted members who are not eligible for the class date. They keep their place in line.
- **Tests:** `classes.test.ts` updated. `classBookings.test.ts` — an ineligible waitlisted member is skipped.
- **Left alone:** the `roster` field is still in the schema, and new templates write `roster: []`. Old rows keep their roster data. No migration.

### OPS-09 — Free-text payment method
- **Changed:** `paymentRecord` now accepts only the built-in methods (`cash`, `card`, `bank_transfer`, `cliq`, `other`) or a method configured for the gym.
- **Tests:** `domain.ops-launch-review.test.ts` — method "xyz" is refused.

### OPS-10 — Duplicate override check-ins
- **Changed:** `checkins.override` returns "This override was already recorded moments ago. Duplicate ignored." (`duplicate: true`) when the same member and branch already has an override inside the duplicate window. It writes nothing in that case.
- **Narrowed on purpose:** only a previous override counts. A plain check-in with a warning followed by an override must still record (`domain.money-staff-matrix.test.ts`).
- **Tests:** `domain.ops-launch-review.test.ts` — duplicate ignored, notification count unchanged, a later override outside the window records.

### OPS-11 — Approval sign-off versus gate
- **Owner decision (Elias, 19 Dec 2026):** no manager sign-off is needed; most managers never log in. Add a setting: does a discount or refund need approval (yes or no), and who it goes to. It stays a review after the fact, not a gate.
- **Changed:**
  - New gym setting `approvalReview { required, reviewerRole }`, stored in the gym's settings record beside the other gym rules. A missing value means off and reviewer Owner, for new and existing gyms. Mutation `settings.approvalReview` needs `settings.manage`, rejects a role that cannot review (a reviewer must hold `audit.read`, `payments.discount` and `payments.refund`), and writes `settings.approval_review` with before and after.
  - Off (default): a discount over the role limit and a refund over the review threshold create no pending request and no notification. They are still audited (who, reason, amounts) and the refund is still on the member timeline. Per-role discount limits are unchanged (they only decide what gets flagged; they never blocked a sale).
  - On: as before, a pending request is created. The refund notification goes to the chosen role only (was owner and manager). On Today, the approval item shows to the chosen role and the owner.
  - Pending requests that exist when the switch is turned off stay in the list and can still be closed.
  - Settings, Payments, Discount limits: the switch, a "Who reviews them" picker (disabled while off) and the sentence about what off means. Same draft and save bar.
  - Wording on the activity log is now a review: "Waiting for review", "Reviewed", "Flagged", buttons "Mark as reviewed" and "Flag". The sale dialog warning only shows when the switch is on and now says the discount "will be flagged for review".
  - Mock parity in `MockGymOSApi` (`updateApprovalReview`, same off/on behaviour).
- **Not done:** no navigation entry is hidden. There is no separate approvals screen; reviews live in the activity log, which is still needed as the audit log. Price overrides never created a request and still do not.
- **Tests:** `convex/domain.approval-review.test.ts`, `src/lib/mock/approval-review.mock.test.ts`, `src/features/settings/approval-review-setting.test.tsx`. Changed to switch the setting on first: `domain.money-staff-matrix.test.ts` (discount review flow), `domain.membership-plan-change.test.ts` (large refund flagged), and `audit/page.test.tsx` (new button names).

### OPS-12 — Plan edits not audited with before and after
- **Changed:** `plans.update` audit now records `before` and `after` for price, currency, duration, freeze allowance, and status.
- **Tests:** `domain.ops-launch-review.test.ts` — plan audit.

### OPS-13 — Whole-gym scans on hot paths
- **Done:**
  - `paymentRecord` reads the given charge by id, otherwise the member's records in scope.
  - New `chargeRecordOfMembership` replaces whole-gym charge scans in `toMembership`, `toMembershipSummary`, `toMembershipDetail`, and the `memberships.cancel` future-charge lookup.
- **Later pass:** `members.list` sorted by name or member number with no plan or membership filter (the default) builds only the shown page. Reception lookup candidates read only those members. The sale and renewal overlap check reads only that member's memberships, including old rows without a member key.
- **Left (needs a redesign):** other `members.list` filters and sorts, `memberships.list` and renewal/retention lists (`toMembershipSummaries`), the duplicate and search reads of the whole member list, `toPlan` subscriber counts, and the hourly reminder job running every gym in one mutation (each gym already reads only terms that have not ended).
- **Tests:** payment-history, pt-lifecycle, and membership suites pass. Existing behaviour tests cover the changed reads. No new test for the read paths.

### OPS-14 — Money amount validation
- **Changed:** `priceOverride` must be a whole non-negative minor unit (VALIDATION_ERROR otherwise).
- **Already done by FIN:** `openingFloat` and `countedCash` are validated by `shiftCashInput`. Not duplicated.
- **Tests:** `domain.ops-launch-review.test.ts` — fractional and negative override refused.

### OPS-15 — Renewal policy
- **Changed (`convex/renewalPolicy.ts`):** removed the unused SMS channel and `RenewalMessageChannel`. `consentForRenewalChannel` is replaced by `memberContactConsent(member)`, which returns `{status, source?, changedAt?, optedOut}`. The legacy stored `whatsapp*` flags are still honoured. The dedupe key channel is only `staff_task`. Callers updated: `followupAssist.ts`, `domain.ts`, `MockGymOSApi.ts`, `renewalPolicy.test.ts`.
- **Tests:** `renewalPolicy.test.ts` and the follow-up suites pass.
- **Leftovers:** the `channelOptedOut` field name is still read in `followupAssist.ts`, `follow-up-context.tsx`, `member-brief.ts`, `renewal-batch.ts`, and `types.ts`. `renewalDeliveries` still has the old schema fields. Retired-channel code belongs to MSG-09. Owner decision (19 Dec 2026): keep it; it is listed in docs/12 "Dormant code" (legacy `whatsapp*` flags in `renewalPolicy.ts` lines 40 to 57 are read-only compatibility). The manual WhatsApp handoff stays live.

## Unverified leads from OPS.md
- **Midnight edge in the sale dialog:** fixed. If the dialog was opened before midnight and not changed, the start date is recomputed at submit. Test in `sale-dialog.test.tsx`.
- **Freeze fee blocks entry:** read-only review, no change. The fee is due on the effective start date. A frozen member is blocked as frozen anyway. An unpaid fee afterwards follows the outstanding-balance policy, which is intended.
- **Freeze request on a non-active membership:** fixed (OPS-04).
- **Waitlist promotion eligibility:** fixed (OPS-08).
- **Marketplace and Discover pages:** checked, not a defect. Discover is a deliberate member tab and landing section, listing only gyms that published a profile (docs/09 says gym pages are public).
- **Hourly lifecycle job reads all memberships:** no longer true, it reads by end date from today. See OPS-13.
- **`members.list` builds every summary:** fixed for the default view (OPS-13).

## Review of the trainer money rule and approval review (later pass)
- Fixed: the possible duplicates list showed balances to a trainer (server and mock).
- Fixed: a trainer saw "Payment" and "Nothing" owed on the memberships page, a zero balance on the reception check-in card, and balance filters on the members page. These are now hidden.
- Fixed: with approval review on, any manager could decide a discount or refund. Now only the chosen role or the owner can (server, mock, activity log buttons, EN/AR error).
- Checked, no defect: with review off nothing new is left waiting; older pending requests can still be closed; receipts, timeline, PT orders and follow-up context are gated.
- Left as is (owner's call): a trainer still sees the "unpaid amount due" entry warning (no amount); a custom role with `pt.reports.read` sees PT package sales; a custom role with `memberships.freeze` sees freeze fees it approves.

## Tests run
All run with `CI=1 --testTimeout=120000` because the machine was heavily loaded.
- Broad Convex run: `convex/domain*`, `classes`, `classBookings`, `freezeRequests`, `customer*`, `planCapacity`, `ai.chat`, `renewalPolicy`, `followupAssist` — **56 files passed, 2 skipped; 377 tests passed, 2 skipped.**
- Client: `membership-actions`, `members`, reception, `MockGymOSApi` (+ system-messages), `components/shared`, i18n suites — pass, except the item below.
- eslint with zero warnings on the changed client files and new test files — clean.
- `python3 docs/arabic/verify-lock.py` — PASS.
- Whole-project `tsc --noEmit` finished late with no errors printed. Earlier, the OPS-08 agent had seen 17 errors in other agents' files; those were gone by this run.

## Notes and hazards
- `src/lib/i18n/activity-log.test.ts` still fails on action codes added by other agents: `gym.owner_email.corrected`, `gym.owner_invitation.failed`, `gym.owner_invitation.resent`, `operational_email.resend`. My `membership.freeze_cancel` label is in and passes.
- New server error text may need `docs/arabic/server-error-coverage.json` regenerated (`node scripts/inventory-arabic-errors.mjs`). Not done here.
- `convex/_generated/api.d.ts` was not regenerated by me. I added no new Convex module.
- Snapshot incident: one run under timeouts wrote a wrongly named snapshot into `convex/__snapshots__/domain.payment-history.test.ts.snap`. I restored that file from git. `domain.dashboard-history.test.ts.snap` is also modified. I did not touch it. It is probably FIN's. Check it before committing.
- Arabic: all new Arabic strings follow docs/arabic STANDARD (formal MSA, `يرجى` for routine instructions, approved freeze terms).

## Files to read first
- `apps/web/convex/domain.ts` (search `pt.package.refund`, `memberships.unfreeze`, `checkins.override`, `chargeRecordOfMembership`)
- `apps/web/convex/domain.ops-launch-review.test.ts`
- `apps/web/convex/freezeRequests.test.ts`
- `apps/web/convex/classes.ts`
- `apps/web/convex/renewalPolicy.ts`
- `apps/web/src/features/membership-actions/adjustment-dialogs.tsx`
- `apps/web/src/lib/mock/MockGymOSApi.ts`
