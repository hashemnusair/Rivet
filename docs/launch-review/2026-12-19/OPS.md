# Daily gym operations (OPS): pre-launch review

All paths are under /Users/eliashreish/Rivet2/apps/web unless stated. Line numbers are from the checkout at review time (branch card-failed-wording; the diff there does not touch this area).

## Verdict

The money core of this area is in good shape. Membership sale/renewal, desk payments, payment refund and payment void are atomic, idempotent where it matters, audited, bounded by what was paid, and have a real "did my save go through?" recovery on the front desk (`features/membership-actions/desk-attempt.tsx`). Check-in is correct for expired, frozen, scheduled and depleted members and uses the gym's time zone. Class booking (dated occurrences) and PT booking are well guarded. I found no cross-gym leak and no way to take a payment twice through the normal desk flow.

It is not clean enough to open the door without a few fixes. The most visible: the default Reception role cannot register a walk-in member at all (dead end at the front desk), a PT package refund can be paid out twice on a retry and puts cash refunds in an already-closed shift, a mistaken future freeze can never be undone and permanently adds days, member freeze requests are invisible to staff and often cannot be approved, and trainers can read gym money data. Two owner questions also matter before the first invoice: a "30 day" plan really gives 31 days, and whether the receptionist may register members. None of the findings is a data-loss or cross-tenant blocker, so I list no "Launch blocker". The "Fix before launch" items are mostly S-sized.

## Journeys traced

- **Sell or renew a membership at the desk.** `features/membership-actions/sale-dialog.tsx` -> `desk-attempt.tsx` (stores an attempt key in sessionStorage, blocks a second submit when the first outcome is unknown, `getDeskOutcome` to check) -> `ConvexGymOSApi.createMembershipSale/renewMembership` -> `convex/domain.ts` `memberships.sale` / `memberships.renew` (11932-11945) -> `createMembershipMutation` (8548-8760): permission `memberships.sell`, plan/branch check, override gate (`memberships.override_dates` + reason), discount gate (`payments.discount` + reason, role discount limit), idempotency record, overlap check, membership + charge + timeline + audit rows, optional inline `paymentRecord`. Failure path: any throw (for example NO_OPEN_SHIFT for cash) rolls the whole sale back.
- **Collect a payment.** `payment-dialog.tsx` (key per draft + desk-attempt) -> `payments.create` (12881) -> `paymentRecord` (7853-7965): integer minor units, cannot exceed outstanding, partial allowed, cash needs an open shift, card/bank/CliQ need a reference, receipt number allocated, timeline, receipt email queued.
- **Refund and void.** `payments.refund` (12892) and `payments.void` (12964): refund capped at the unrefunded rest, idempotency key, cash refund needs an open shift, owner/manager notified, audit + timeline; void only same business day and, for cash, only while the original shift is open. Also traced `pt.package.refund` (11726) and `pt.package.cancel` (11654).
- **Freeze, unfreeze, extend, cancel, transfer, plan change.** `memberships.freeze/unfreeze/extend/cancel/transfer/plan_change` (11946-12166) and member-requested freezes (`customer.membership.freezeRequest` 9673, `memberships.freeze_request.decide` 11980, list at 7178, UI in `app/(app)/memberships/page.tsx`).
- **Check-in at reception.** `app/(app)/reception/page.tsx` -> `checkins.preview` / `checkins.create` / `checkins.override` (12824-12880) -> `evaluateCheckIn` (7728-7800) and `currentMembership` (2786). Decision order, duplicate-scan window, visit-pass decrement, entry-pass use.
- **Classes.** Staff page `app/(app)/classes/page.tsx` -> `convex/classes.ts` (`createBooking` 865, `cancelBooking` 926, waitlist promotion 848, finalize 1043, legacy template roster 480-520); member booking `customer.classes.book` (domain.ts 9669 -> classes.ts 943).
- **PT.** `pt.package.request` (11598), `pt.booking.create/cancel/reschedule/complete/no_show` (11780-11930), `ptJobs.ts` reminders, member requests `customer.pt.*` (9725+).
- **Members and the timeline.** `members.list/get/timeline` (7103-7172), `members.update/archive/restore/delete/note` (11141-11300), `toMemberDetail` (2985).
- **Retail checkout.** `features/checkout` -> `operations.retail.checkout` (`convex/operations.ts` 928-1095).
- **Member-facing pages.** `customer.ts`, `customerPtContext` (9452), `customerReceiptDetail` (4349): all resolve ownership from the signed-in user, not from the request.
- **Jobs.** `membershipJobs.ts` (7-day and 1-day reminders, tenant-local date, deduped), `renewalJobs.ts` (staff call task), `renewalPolicy.ts`, `ptJobs.ts`.

## Findings

### OPS-01 The default Reception role cannot register a walk-in member
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/permissions.ts:56-64` (RECEPTIONIST list has no `members.write`); `convex/domain.ts:8476` (`createMemberMutation` needs `members.write`) and 11139 (`members.create_and_sell`); `src/app/(app)/reception/page.tsx:351,733` (Add member button only if `can("members.write")`); `convex/media.ts:179,223,250` (member photo upload needs `members.write`); `src/features/members/member-header.tsx:180`.
- What is wrong: `const RECEPTIONIST = ["members.read","memberships.sell","payments.collect","reconciliation.open_shift","reconciliation.close_shift","crm.read","pt.book_for_member"]`. A receptionist can sell and renew, but a new person who walks in is "Member not found" with no button to add them. They also cannot edit a phone number or take a member photo.
- Who is affected: every gym whose front desk is a receptionist (the stated ideal customer: "dedicated reception"). The first walk-in sale on day one stops at the desk and needs a manager.
- Proposed change: owner decision first. If reception may register people, add `members.write` to `RECEPTIONIST` (and run the same check in `domain.authorization.test.ts` / `domain.money-staff-matrix.test.ts`; existing gyms with a stored role definition keep their old list because of the catalogue version, so also tell owners to tick it in Settings > Roles or bump `PERMISSION_CATALOG_VERSION` with a compatibility add as done for other roles). If not, change the dead end on the reception page into an explicit message "Ask a manager to add this member" instead of showing nothing.
- Owner decision needed: yes. "Should the Reception role be allowed to register new members, edit member contact details and add photos?"
- Size: S
- How to verify: server test: receptionist `members.create_and_sell` succeeds (or fails with the intended message); UI: reception search for an unknown phone shows either the Add member button or the explanatory text.
- Verification: Confirmed
- Verifier notes: convex/permissions.ts:56-64 RECEPTIONIST has no members.write; domain.ts:8476 createMemberMutation and 11139 members.create_and_sell both need it; no test or doc pins reception as read-only for this. It is a product decision, not a bug, so the owner question stays. Size S is right.

### OPS-02 PT package refund has no idempotency key: a retry pays the refund twice
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:11726-11778` (`pt.package.refund`); `src/features/members/member-tabs.tsx:660`; `src/lib/api/ConvexGymOSApi.ts:738`.
- What is wrong: the handler never reads an `idempotencyKey` (compare `payments.refund` 12892 and `pt.package.cancel` 11654, which both do). The only guard is `sessions > available`. The client call is `api.refundPtPackage(order!.id, { sessions: count, reason })` with the button disabled only while pending. If the first request reached the server but the answer was lost (slow or dropped desk connection), the manager reads "failed", clicks again, and a second batch of sessions is revoked and a second round of money refund receipts is written, as long as unused sessions remain.
- Who is affected: owner/manager (`pt.refund`) refunding a PT package on a bad connection. Money leaves twice, each time with its own receipt.
- Proposed change: add a required `idempotencyKey` to `pt.package.refund` with the same `idempotencyRecords` replay pattern as `pt.package.cancel`; generate the key per dialog opening in `member-tabs.tsx` (`useMemo` on draft, as in `payment-dialog.tsx:148`). Same gap, lower impact, exists in `memberships.extend` (12074; a retry adds the days twice) and `memberships.plan_change` (11946).
- Owner decision needed: no
- Size: S
- How to verify: a convex test that calls `pt.package.refund` twice with the same key and asserts one refund set and one `refundedSessions` increment.
- Verification: Confirmed
- Verifier notes: pt.package.refund (domain.ts:11726-11778) never reads idempotencyKey; the per-payment key `pt-refund:<order>:<nextSessions>:<payment>` changes on a retry because nextSessions moves, and insertRecord does not dedupe, so a second call with unused sessions left pays again. payments.refund (12892-12900) does have the replay guard.

### OPS-03 PT package cash refund is booked into a possibly closed shift
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:11745-11760`, in particular `shiftId: original.shiftId`; compare `payments.refund` 12910-12925.
- What is wrong: `payments.refund` refuses a cash refund unless a cash shift is open at the branch and stamps the refund with that open shift. The PT refund does neither: no open-shift check and it reuses the shift of the original payment. If that shift was closed last week, `shiftTotals` (`domain.ts` 7981) changes the totals of an already counted and closed shift, and the drawer that actually pays the cash out today shows nothing.
- Who is affected: a gym that refunds a PT package paid in cash. The drawer count and daily reconciliation disagree with reality and nobody can see why.
- Proposed change: in the loop, find the open shift (`findOpenShift`) and refuse with NO_OPEN_SHIFT when `methodAffectsCashDrawer(original.method)` and none is open (same wording as 12915); stamp the refund with the open shift.
- Owner decision needed: no
- Size: S
- How to verify: test: close the shift that took a cash PT payment, then refund PT sessions with no open shift -> NO_OPEN_SHIFT; with an open shift -> refund carries the new shift id and the closed shift's totals do not change.
- Verification: Confirmed
- Verifier notes: domain.ts:11755 stamps `shiftId: original.shiftId` and the block has no findOpenShift/NO_OPEN_SHIFT check, unlike payments.refund at 12915-12920 (the comment there states the reason). Line numbers in Where are right.

### OPS-04 Member freeze requests: invisible to staff, and approval often fails
- Kind: Fix before launch (only matters for gyms that switch member freeze requests on; default is off, `domain.ts:258`)
- Confidence: Verified
- Where: `convex/domain.ts:9673-9724` (request), 11980-12017 (decide), 7178 (list); `convex/domain.ts:12038` (nested freeze rejects a past start); `src/features/plans/plan-form-dialog.tsx:116` (new plans default `freezeAllowanceDays: 0`).
- What is wrong, three parts:
  1. A request only inserts a `freezeRequest` record. There is no `notifyOrganizationRoles`, no member timeline row and nothing in the dashboard Today queue; it shows only as a banner on `/memberships` for roles with `memberships.freeze` (not Reception). A member who asked for a freeze can wait for days unseen.
  2. Approval calls `mutationData("memberships.freeze", { startDate: value.startDate ... })`, which fails with "A freeze cannot begin before today." (`if (freezeStartDate < today)`) once the requested start date has passed. The manager cannot approve a request that is two days old and must deny it.
  3. The member-side request checks the days against policy only, not against the plan's `freezeAllowanceDays` (`FREEZE_ALLOWANCE_EXCEEDED` at approval). New plans default to 0 allowed days.
  Also the fee shown to the member (`expectedFeeMinor`) is recomputed at approval, so it can differ.
- Who is affected: members who ask for a freeze in the app and the manager who then cannot act on it.
- Proposed change: (1) on request, `notifyOrganizationRoles` (owner, manager) and write a member timeline row "Freeze requested"; also write one on deny. (2) In decide, start the freeze at `max(startDate, today)` (keep the days) or show the manager a clear "start date passed, set a new start date" field. (3) Refuse the request in `customer.membership.freezeRequest` when the plan allows fewer days than requested, and show "Your plan allows N freeze days".
- Owner decision needed: no
- Size: M
- How to verify: tests: request creates a notification and timeline row; approve with a start date in the past succeeds with a shifted start; request for more days than the plan allows is refused.
- Verification: Confirmed
- Verifier notes: All three parts hold: the request block (9673-9724) only inserts the freezeRequest row with no notifyOrganizationRoles or timeline; decide (11980-12017) passes the stored startDate to memberships.freeze, which throws at 12038 when startDate < today; the request never reads freezeAllowanceDays. The fee being recomputed at approval is intended (CURRENT_STATE.md:7710-7712), so drop that remark. Default is off, which is why this is not a blocker.

### OPS-05 A scheduled future freeze can never be cancelled
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:12019-12072` (freeze/unfreeze), 12074 (extend allows only positive days).
- What is wrong: freeze extends `endDate` immediately by the freeze length, even when the freeze starts next month (`const newEndDate = addDays(value.endDate, days)`). `memberships.unfreeze` only works for a freeze in progress: `if (start > today || end < today) domainError("Only a freeze currently in progress can be ended early.")`. A second freeze is blocked while one is scheduled (`"already has a scheduled or active freeze"`). `memberships.extend` rejects `days <= 0`. So a freeze entered for the wrong member, wrong month, or wrong length cannot be removed or shortened, and the extra days stay on the membership permanently.
- Who is affected: any desk mistake on the Freeze dialog (manager/owner). The only repair is database surgery.
- Proposed change: allow `memberships.unfreeze` for a freeze that has not started: set `unusedDays = plannedDays`, subtract them from `endDate`, mark the freeze `cancelled`, do not add to `frozenDaysUsed`; keep the audit event and timeline row. Update `adjustment-dialogs.tsx` (line ~500) to show Cancel scheduled freeze.
- Owner decision needed: no
- Size: S
- How to verify: test: freeze starting in 10 days, then unfreeze today -> end date back to the original, no frozen days used, another freeze allowed.
- Verification: Confirmed
- Verifier notes: memberships.unfreeze (domain.ts ~12060) rejects a freeze with start > today, memberships.freeze extends endDate immediately (newEndDate = addDays(endDate, days)), memberships.extend rejects days <= 0 (12079), and no cancel-scheduled-freeze path exists (grep). Only memberships.cancel clears activeFreeze.

### OPS-06 Trainers can read gym money data (server does not gate it)
- Kind: Fix before launch
- Confidence: Likely (server behaviour verified; whether a trainer should see it is a product choice)
- Where: `convex/permissions.ts:65` (TRAINER = members.read + pt.*); `convex/domain.ts:7124` `members.get` -> `toMemberDetail` 3030-3038 (`lifetimeValue`, `outstanding`); 7192-7210 `memberships.list/get` (sale price, discount reasons, adjustment reasons); 7502 `receipts.get` (members.read only); 7148 `members.timeline` (payment, refund, void, discount titles with amounts).
- What is wrong: role description is "Read-only member directory for coaching context". The dashboard already hides money from roles without `reports.financial.read`, but these reads only ask for `members.read`. A trainer account can open any member and read lifetime spend, unpaid balance, payments with amounts, and any receipt. Hiding it in the UI is not authorization.
- Who is affected: the gym owner (staff pay privacy), every member's financial status.
- Proposed change: in `toMemberDetail`, `toMemberSummary(ies)`, `memberships.*`, `receipts.get`, and the money timeline types, return zero/omit money fields unless the actor has `payments.collect` or `reports.financial.read` (same pattern as the dashboard 14170-14180). Add a test per read for `trainer`.
- Owner decision needed: yes. "Should a trainer see what a member has paid and owes? Default proposal: no."
- Size: M
- How to verify: `domain.authorization.test.ts`-style test: trainer `members.get` returns no `lifetimeValue`/`outstanding` values and `receipts.get` is FORBIDDEN.
- Verification: Confirmed
- Verifier notes: members.get (domain.ts:7124) and receipts.get (7502) require only members.read, which TRAINER has; toMemberDetail stats include lifetimeValue and outstanding (~3033-3034). No test or decision in CURRENT_STATE.md grants trainers money visibility. Still an owner decision on what a trainer may see.

### OPS-07 A "30 day" plan gives 31 days
- Kind: Fix before launch (owner decision)
- Confidence: Verified
- Where: `convex/domain.ts:8629` (`const endDate = addDays(startDate, duration)`); same in `src/lib/mock/MockGymOSApi.ts:7603`, `src/lib/mock/seed.ts:316`, `src/app/(app)/members/new/quick-membership-step.tsx:221`, `src/features/membership-actions/sale-dialog.tsx:461,468`; status rule `convex/invariants.ts:19` (expired only when `today > endDate`); renewals start `endDate + 1` (`domain.ts:11940`).
- What is wrong: end date is inclusive and equals start + N. A plan sold for 30 days on 1 Jan runs to 31 Jan, 31 days of access, and the next term starts 1 Feb. The dialog already shows "31 calendar days including the first and last day" (`settingsDetails.datesInclusive`), so someone saw it, but the plan is still named 30 days and priced as a month. Every renewal gives away one extra day (about 3 percent of revenue time) and members see "Term 1 Jan -> 31 Jan" for a 30-day plan. Visit passes use the same rule.
- Who is affected: every gym, every sale. Not a crash, but wrong against the product label and hard to change once members have these dates.
- Proposed change: pick one rule and apply it in all six places: either `endDate = addDays(start, duration - 1)` (a 30-day plan covers 30 days inclusive) or keep as is and rename the plan field "Days after start". Change before any real membership exists; changing later needs a data decision for existing terms.
- Owner decision needed: yes. "Should a plan of N days cover N days in total (end = start + N - 1), or N plus the first day?"
- Size: S (code) / M (with tests and mock)
- How to verify: test: 30-day plan sold on 2026-01-01 ends 2026-01-30; renewal starts 2026-01-31; sale dialog text matches.
- Verification: Intended behaviour
- Verifier notes: CURRENT_STATE.md:641-646 records this as the 'Date decision for the pilot': the calculation adds the duration to the start date, both days count, a 30-day plan covers 31 dates, the sale summary shows the inclusive count, and the gym must verify the convention against its register before setting plans. The code at domain.ts:8629 is as described, but it is a documented open choice, not a defect; keep as an owner decision before the first real plan (Kind kept as the owner-decision item, not a code bug).

### OPS-08 Classes page keeps a second, unchecked roster per weekly class
- Kind: Simplification (with one functional gap)
- Confidence: Verified
- Where: `app/(app)/classes/page.tsx:195-199, 610-650`; `convex/classes.ts:480-520` (`addClassAttendee`, `removeClassAttendee`, `setClassAttendance`); `convex/domain.ts:13528-13530`; `lib/api/ConvexGymOSApi.ts:936-938`.
- What is complicated or wrong: there are two ways to put a member in a class. The correct one is dated occurrences (`createBooking`: membership active on that date, plan/branch, audience rule, capacity, waitlist, member timeline, cancel cutoff). The older one is the weekly template's embedded `roster` array: `addClassAttendee` only checks `members.write`/`pt.book_for_member`, the member is not archived and `roster.length < capacity`; no membership check, no date, no timeline, no waitlist, and the member app never reads it. The class "details" dialog still offers it ("Who is booked" with add, remove and tick-present). Staff can add an expired member to a "booked" list that nothing else sees, and the real occurrence can be full at the same time. The member search box in that dialog is labelled with `t("palette.actions.newMember.title")` ("New member"), which is wrong for a search field.
- Who is affected: reception and managers (confusion about which list is real), members shown as booked who are not.
- Proposed change: remove the template roster UI block (page.tsx 618-650) and point "Open next dated class" as the only way; delete `classes.roster.*` / `classes.attendance.set` operations (domain.ts 13528-13530, classes.ts 480-520, ConvexGymOSApi 936-938, GymOSApi, mock) after checking no data depends on `roster` (the `bookedCount` read from the template, page.tsx 164, already uses occurrences). Fix the label meanwhile.
- Owner decision needed: no
- Size: M
- How to verify: grep shows no caller of `classes.roster.*`; classes page has one roster; tests in `classes.test.ts`/`classBookings.test.ts` still pass.

### OPS-09 Payment method is not checked against the allowed list
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:7903-7907`.
- What is wrong: `const method = stringValue(input.method, "cash")`; only methods that exist in settings and are disabled are refused. An unknown method string passes, is stored on the payment, appears in `totalCollected` of the daily reconciliation but in no `totalsByMethod` bucket (`methods = ["cash","card","bank_transfer","cliq","other"]`, `domain.ts` 7991) and does not count in `shiftTotals`. Needs a direct API call with `payments.collect`; the UI sends valid keys.
- Proposed change: validate `method` against the five keys (plus configured custom keys) with `assertOneOf`, as retail does (`operations.ts:933`).
- Owner decision needed: no
- Size: S
- How to verify: test: `payments.create` with method "xyz" -> VALIDATION_ERROR.

### OPS-10 Check-in override has no duplicate guard
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:12857-12880` (override) versus `evaluateCheckIn` 7728 (duplicate window only applies to `checkins.create`).
- What is wrong: `checkins.override` writes a check-in, a member visit and (for visit passes) decrements `remainingVisits`, with no duplicate-scan window. A double click or a retry after a lost response records two entries and burns two visits. The manager gets two override notifications. Override needs `checkins.override` and a reason, so it is rare.
- Proposed change: reuse the duplicate check from `evaluateCheckIn` for overrides, or accept an idempotency key.
- Owner decision needed: no
- Size: S
- How to verify: two overrides within the duplicate window -> second is ignored and visits drop by one.

### OPS-11 Rejecting a discount or a large refund changes nothing
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:13474-13499` (`approvals.review`), `8603` (`approvalPending`), `12935`/`12937` (refund audit `approvalStatus: amount > reviewThreshold ? "pending" : "approved"`).
- What is wrong: a discount above the role limit and a refund above the review threshold are saved, charged and paid immediately; the audit row is "pending". "Rejected" only sets `discountApprovalStatus: "rejected"` on the membership (membership branch of `approvals.review`); the refund branch does nothing at all. The reviewer thinks they can stop the money; they cannot. It is an after-the-fact flag, not an approval.
- Proposed change: either reword the screen and notification to "Review" (flag for follow-up) or enforce: hold the discounted sale unpaid until approved. Product decision.
- Owner decision needed: yes. "Is approval a sign-off after the fact (current) or a gate before the money moves?"
- Size: S for wording / L for a real gate
- How to verify: wording change visible in approvals list; or a test that an over-limit discount cannot be collected before approval.

### OPS-12 Plan edits do not record the old and new price
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:11339-11360` (`plans.update`): `insertAudit(... summary: "Membership plan updated")` with no `before`/`after`.
- What is wrong: AGENTS.md lists price overrides as audited sensitive actions; changing a plan's base price is the broader version and cannot be reconstructed from the audit log. Only the owner can edit plans (`settings.manage`), which limits the risk.
- Proposed change: add `before`/`after` for `basePrice`, `durationDays`, `freezeAllowanceDays`, `status`.
- Owner decision needed: no
- Size: S
- How to verify: audit row for a price change shows both amounts.

### OPS-13 Desk payment path reads every charge in the gym
- Kind: After launch
- Confidence: Likely (code verified; the limit effect is from the benchmarks in CURRENT_STATE.md lines ~4245-4275)
- Where: `convex/domain.ts:7879` (`paymentRecord`: `chargeRecords(ctx, actor)` then `.find`), 3052/3069/3140 (`toMembership`, `toMembershipSummary`, `toMembershipDetail`), 12108 (cancel), `organizationRecords` 1369 (`.collect()`).
- What is wrong: each payment, sale and membership view collects all charge rows of the gym to find one. Convex stops a request near 32,000 documents or 16 MiB. A gym adds roughly one charge per member per renewal plus freeze fees and PT orders; at 1,000 to 2,000 members this reaches the limit in about a year, after which collecting a payment fails at the desk. `members.list` (7103) also builds summaries for every member before paging.
- Proposed change: read the charge by id when `chargeId` is given (`by_organization_type_public_id`) and the member's own charges by `by_organization_member_type` (as `outstandingForMember` already does); do the same for `toMembership*`.
- Owner decision needed: no
- Size: M
- How to verify: `RIVET_DASHBOARD_BENCH=1` style benchmark of `payments.create` and `memberships.sale` on a 2,000-member, 12-month fixture reads under 2,000 documents.

### OPS-14 Money inputs without whole-number checks
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:8584` (`priceOverride`: only `amountOf`, no `isSafeInteger`; discount is checked at 8590), 13013 (`openingFloat`), 13021 (`countedCash`).
- What is wrong: a direct API call can set a price like 1.5 (a fraction of a minor unit), which the payment path then refuses forever (`isValidMinorUnit` needs an integer), or a negative opening float or counted cash. The UI sends integers.
- Proposed change: `isValidMinorUnit` on all three, error key `apiErrors.nonNegativeAmount`.
- Owner decision needed: no
- Size: S
- How to verify: tests with 1.5 and -5.

### OPS-15 Retired WhatsApp consent channel still wired into renewal policy
- Kind: Simplification
- Confidence: Likely
- Where: `convex/renewalPolicy.ts:1-3, 33-70` (`RenewalMessageChannel = "whatsapp" | "sms"`, `consentForRenewalChannel`, `renewalMessageSuppressionReason`); callers `convex/followupAssist.ts:461`, `convex/domain.ts:2167`, `src/lib/mock/MockGymOSApi.ts:1144`; `convex/renewalJobs.ts:387, 460` ("WhatsApp journey is retired").
- What is complicated: the decision is that no WhatsApp Business integration exists at all, yet the renewal consent code still computes per-channel WhatsApp/SMS consent and "suppression reasons" for a channel nothing sends on, and `members.contact` still creates a "WhatsApp handoff opened" timeline wording (11300). New readers will assume a sender exists.
- Proposed change: collapse to one "member contact consent" helper not named after WhatsApp; remove the `sms` option; keep staff-prepared message drafts only if they are still shown. Check `followupAssist.ts` first.
- Owner decision needed: no
- Size: M
- How to verify: grep for `"whatsapp"` in convex/ shows only the staff hand-off link, if kept; renewal and follow-up tests pass.

## Unverified leads

- **Midnight edge at the desk.** The sale dialog sends a `startDate`; the server's "standard" start is computed in the gym's today (`memberships.sale` 11933). A receptionist who opens the dialog at 23:58 and submits at 00:01 sends yesterday's date, which the server treats as a date override needing `memberships.override_dates` plus a reason (8575-8580) and will refuse a receptionist. Check whether `sale-dialog.tsx` recomputes the default start on submit.
- **Freeze fee on approval.** `memberships.freeze_request.decide` creates a fee charge due on the freeze start date (12009). Check that the member's outstanding/check-in "unpaid" warning and `entry.outstandingBalance = block` do not then block entry for a member who just got a freeze approved.
- **Waitlist promotion eligibility.** `promoteWaitlist` (classes.ts 848) moves the next person to booked without re-running `membershipEligibility`; a membership that expired or was frozen after the person joined the waitlist would still get the seat. Needs a test.
- **Customer freeze request on non-active membership.** `customer.membership.freezeRequest` (9673) does not check the membership status; a cancelled or expired membership can submit a request that can never be approved.
- **Public Discover/gym profile pages** (`app/customer/discover`, `app/customer/gyms`, `createCustomerTrial` 4559) look like the "marketplace" the AGENTS.md says to avoid in the MVP; they are gated by a publish step on each gym, but I did not check how prominent they are for a normal member login.
- **Hourly lifecycle job** (`membershipJobs.queueLifecycleReminders`) reads all memberships of every gym each hour (`by_organization_type ... collect()`); fine now, will need a window as gyms grow.
- **`domain.ts` `members.list`** pages after building summaries for every candidate; benchmarked at about 1,200 reads for 300 members, so at roughly 5,000 members it nears the limit.

## What looked solid

- Sale/renewal: atomic with its first payment, idempotency key stored and replayed with a request hash, overlap check, referral reward capped and deduped, renewal start = day after the old end date (or today if already expired), back-dated and price/discount changes need a separate permission, a reason and an audit event.
- Discount: must be a safe integer, cannot exceed the price, needs `payments.discount` + reason, audited with before/after and approval status.
- Payments: integer minor units, no overpayment, partial payments keep a correct balance, one idempotency key per draft, cash needs an open shift, reference required for card/bank/CliQ, future invoices cannot be paid early unless prepayment is on.
- Refund: capped to what is left, idempotent, cash needs an open shift, PT-linked payments must go through the PT refund path, audit + timeline + manager notification. Void: same business day only, cash only while its shift is open, not after a refund.
- Check-in: expired, cancelled, frozen, not-started, depleted, wrong-branch and inactive members are blocked; unpaid is warn/allow/block by policy; duplicate scans are ignored within a window; opening hours enforced; visiting members need an entry pass; all dates in the gym's time zone.
- Freeze: start cannot be in the past, allowance and minimum respected, end date extended by the frozen days, early end shortens it; extension has a maximum and needs `memberships.override_dates`.
- Classes (occurrence path): capacity, waitlist size, one active booking per member per occurrence, booking horizon, audience rule with reason, late-cancel cutoff, gym cancel does not penalise members, finalize makes no-shows once.
- PT bookings: slot must exist, member cannot double-book the same hour, credit reserved on booking and released or consumed on cancel/complete in a ledger, frozen or out-of-term sessions refused, idempotency keys on create and reschedule.
- Member timeline receives sale, renewal, plan change, payment, refund, void, freeze, unfreeze, extension, cancel, transfer, check-in, class and PT events; notes and contacts are recorded.
- Customer (member-facing) reads resolve the member from the signed-in user and the projection, not from request ids; receipts check ownership.
- Member delete: archived only, name confirmation, blocked by active membership, balance or future PT.
- Media upload permissions are per owner type; member photos private.
- Desk recovery (`desk-attempt.tsx`) is a good design: attempt key kept in sessionStorage, second submit blocked until the outcome is checked, "check if it saved" via `desk.outcome`.
