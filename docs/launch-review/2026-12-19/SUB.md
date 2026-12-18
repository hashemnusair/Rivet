# Subscription billing after the first payment: pre-launch review

All paths are relative to `/Users/eliashreish/Rivet2/apps/web` unless they start with `/`.
Read-only review. Nothing was run; every finding below was confirmed by reading the code at the quoted lines.

## Verdict

The core design is sound and unusually well guarded: one settlement function (`settlePlatformInvoicePayment`), one cycle key per renewal, card orders keyed by order id, claims that block silent double-confirmation, server-side authorization on every billing call (`requireBillingActor` plus `canPay`), and capacity limits enforced on the server in `insertRecord`/`patchRecord`. I found no path that double-settles an invoice or applies a payment to the wrong invoice, and no cross-gym leak. I found no hard launch blocker for the manual (CliQ/bank) path. The real risks are about "who keeps access for free" and "who gets locked out wrongly", all of them in the gaps between the automatic job and a human operator: a voided renewal invoice means the gym is never billed again (SUB-01); a returned CliQ claim suspends the gym within the hour (SUB-02); a pending claim or card review withholds suspension with no time limit (SUB-03); an operator-granted term is not chased (SUB-04). Card has the sharper edges (SUB-05, SUB-06) but is off and piloted, so they must be fixed before card is opened beyond the one test gym, not before launch of the manual path. Fix SUB-01 to SUB-04, SUB-07, SUB-09 and SUB-12 before launch; they are all small. The two-currency design is the biggest source of extra code (SUB-13, SUB-14).

## Journeys traced

- **Manual renewal, happy path.** `crons.ts` hourly -> `subscriptionReconciliation.reconcile` -> `reconciliationDecision` / `reconcileOrganization` (invoice created 24 days ahead via `renewalInvoiceData`, due `max(issue+14d, boundary-10d)`, reminders 7/3/1 days before due, past_due at due date, gym past_due at `max(boundary, due)`, suspend at that + 21 days). Gym side: `src/features/billing/billing-checkout.tsx` -> `getBillingCheckout` -> `platformCommerce.checkoutView`/`checkoutInvoiceRow` -> `submitPayment` (claim). Operator side: `src/app/platform/billing/payment-confirmations.tsx` -> `platform.invoice.payment` (`domain.ts:10703`) -> `settlePlatformInvoicePayment` (`domain.ts:993`) -> org active, `currentPeriodEndsAt` moved, paid email with PDF (`platformInvoiceDocument.ts`). Or `rejectPayment` (`platformCommerce.ts:598`).
- **Suspension and reactivation.** `reconcileOrganization` (manual, `subscriptionReconciliation.ts:355-404`) and `enforceCardLockout` (`:426`) set `status: "suspended"`. Gym login: `security.ts` `billingOnlyOrganization` lets only the payment page open; `rivet-identity.tsx:326` routes to `/billing`. Payment -> `settlePlatformInvoicePayment` sets `status: "active"` and `isPublic: true` (`domain.ts:1085-1102`).
- **Upgrade.** Settings `subscription-section.tsx` -> `change-plan-dialog.tsx` -> `billing.plan_change.request` -> `requestPlanChange` / `planChangeOptions` / `outgoingTerm` (`platformCommerce.ts:688-836`) -> payment page -> claim or card -> `settlePlatformInvoicePayment` with `prepareUpgradeActivation` and `upgradeActivation` (`subscriptionTerm.ts:318`).
- **Operator plan/status change.** `platform.gym.update` (`domain.ts:10010-10420`) -> `termChange` -> `change:` invoice.
- **Card.** `polar.startCardCheckout` -> `checkoutContext` -> `cardPaymentView` / `cardCheckoutAvailability` (`polarModel.ts:423`) -> Polar -> `http.ts` `/webhooks/polar` -> `applyWebhookEvent` -> `applyOrder` / `applySubscription` -> settlement; failed-charge path -> `cardRenewalStage` -> `enforceCardLockout`; `syncCardSubscription`.
- **Capacity.** `planCapacity.ts` plus its call sites (`domain.ts:1576, 1597, 1606, 13343, 13350, 13407`, `invitations.ts:137`, `assertOrganizationFitsPlan` at `domain.ts:1070`).
- **Numbers shown three ways.** `invoice-lines.tsx` (screen), `platformInvoiceDocument.ts` (PDF and email), `subscriptionReconciliation.invoiceFacts` (email rows).

## Findings

Ordered by Kind, then impact. There are no "Launch blocker" items for the manual path.

### SUB-01 A voided renewal invoice leaves the gym active forever and never billed again
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/subscriptionReconciliation.ts:286` and `:77-122`; `convex/domain.ts:10727-10732` (void operation).
- What is wrong: The job finds the renewal invoice by cycle key and, when it is void, stops: `// A platform operator may void an automated cycle as a deliberate ledger exception. Preserve that decision and never recreate the same cycle.` / `if (String(invoice.status) === "void") return {...}`. The gym's `currentPeriodEndsAt` is not moved (only payment moves it), so the boundary stays in the past, the cycle key stays the same, and `shouldMarkGymPastDue` needs an unpaid status (`UNPAID_RENEWAL_STATUSES`), which void is not. The gym stays `active` with full access, no invoice, no reminder, no `billingNotice` (needs an unpaid invoice, `platformCommerce.ts:1117`), and nothing in the operator console flags it (the `preview` query only counts things to do).
- Who is affected: Any gym whose renewal invoice an operator voids, for example to "fix the amount and reissue" or by mistake. RIVET stops getting paid by that gym with no alarm. The void button is offered on any open/past_due invoice with no warning.
- Proposed change: (a) In the `platform.invoice.void` branch (`domain.ts:10727`), when `cycleKey` starts with `subscription:` and the gym's boundary is not yet advanced, require a typed choice: "reissue now" (insert a fresh invoice with the same boundary and a `cycleKey` suffix such as `:r2`, and make `reconciliationDecision` match on the prefix) or "waive this term" (an explicit `waived` status that also advances `currentPeriodEndsAt` and is audited). (b) Add to `reconciliationDecision` a state "boundary passed, cycle invoice void, nothing paid" that counts in `preview` and raises a `notifyPlatformAdmins` item daily. (c) Tests in `subscriptionReconciliation.test.ts`: voided cycle past boundary does not silently stay active.
- Owner decision needed: yes. "When an operator voids a renewal invoice, should the gym be billed again automatically, waived for that month, or left alone?"
- Size: M
- How to verify: Test: renewal invoice voided, `now` = boundary + 40 days -> expect either a new open invoice or a flagged review item, never silence. Staging: void a renewal and run `reconcile` at boundary + 22 days.
- Verification: Confirmed
- Verifier notes: subscriptionReconciliation.ts:286 returns early on a void cycle and reconciliationDecision (:77-135) treats void as settled, so a gym whose boundary passed stays active with no invoice or alert; the void branch at domain.ts:10727-10735 has no guard. The code comment calls it a deliberate ledger exception, so only the missing follow-up is a gap, not the void itself. Operator-only trigger, so launch risk is low.

### SUB-02 Returning a CliQ claim after the grace has passed suspends the gym within the hour, with no new time to fix it
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/subscriptionReconciliation.ts:360-380` (comment: "A returned claim is enforceable on the next run; submitting again never manufactures a new grace period"); `convex/platformCommerce.ts:598-642` (`rejectPayment`).
- What is wrong: While a claim is `submitted`, suspension is withheld. `rejectPayment` sets the claim to `rejected` and sends one email ("We could not match your RIVET payment... send the new details"). If `now >= renewalSuspensionAt`, the very next hourly run takes the `shouldSuspend` branch and suspends. The email does not say access stops soon, and the gym may have sent the claim on day 3 and be returned on day 25.
- Who is affected: A gym that did pay (wrong reference typed, wrong date) and whose claim waited in the operator queue past the grace date. They go from working to locked out within 60 minutes of the operator pressing "send back". The operator cannot know this will happen.
- Proposed change: In `rejectPayment` store `claim.rejectedAt` (already stored) and make the job honour a short protected window after it: in both `enforcementDue` (`:130`) and `reconcileOrganization` (`:355`) skip suspension until `rejectedAt + 3 days` (one named constant in `subscriptionTerm.ts`, e.g. `RETURNED_CLAIM_GRACE_DAYS`). Add one sentence with the new date to the `platform_payment_returned` email and to the payment page `rejected` alert. Same change for the card path (`:113-120`).
- Owner decision needed: yes. "How many days does a gym get to resend payment details after we send them back?" (proposed: 3).
- Size: S
- How to verify: Unit test in `subscriptionReconciliation.test.ts`: claim submitted, grace expired, claim rejected, run at +1h (not suspended), run at +3d1h (suspended).
- Verification: Confirmed
- Verifier notes: rejectPayment (platformCommerce.ts:598-640) only flips the claim to rejected; at subscriptionReconciliation.ts:360-380 a returned claim is no longer 'submitted', so the next hourly run suspends once grace has passed. The comment at :361 says no new grace is deliberate, so the policy is intended and the missing warning or window is the gap. Owner decision still needed.

### SUB-03 A pending claim (or a card "needs review" flag) withholds suspension forever, and the card flag is invisible
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/subscriptionReconciliation.ts:135-136`, `:360-380`, `:113-120`, `:460-478`; `convex/polar.ts:580` (`cardReview` is set); `src/lib/api/GymOSApi.ts:464` is the only front-end mention of `cardReview`; `convex/platformCommerce.ts:536-547` (a claim takes only a reference, a name and a date; nothing is checked against a bank).
- What is wrong: `shouldReview = enforcementDue && submittedPayment(invoice)` means: any `submitted` claim blocks suspension until a human acts, with no age limit. Any owner can type any reference and keep full access. The only nudge is one `notifyPlatformAdmins` item per cycle (`dedupeKey: subscription-payment-review:${cycleKey}`), so it is not repeated. The operator queue (`payment-confirmations.tsx`) sorts oldest first but shows no age or "access would have stopped on" marker. `cardReview` (set when a card amount does not match) also withholds suspension, is never shown anywhere in the UI (`grep cardReview src` finds only the type), and cannot be cleared except by marking the invoice paid.
- Who is affected: RIVET (revenue): a non-paying gym that submits a made-up reference keeps access for as long as the operator is slow or away. Also an operator who sees only a Notification titled "Card payment needs a look" and cannot tell which invoice.
- Proposed change: (a) In `payment-confirmations.tsx` show "waiting N days" and a red "suspension is on hold because of this" marker when `now >= enforcement date`. (b) Re-notify admins daily while a claim blocks enforcement (use `dedupeKey` with the date). (c) Put a hard ceiling: a claim blocks suspension at most 7 days after `claim.submittedAt`, after which the job suspends and tells the operator. (d) Show `cardReview` (order id, amount, reason) on the invoice row in `/platform/billing` and give it a "Clear" action with a reason.
- Owner decision needed: yes. "Longest time a claim may hold off suspension, in days?"
- Size: M
- How to verify: Test: claim submitted at day 0, no operator action, run at day 35 and day 45 -> expect a suspension (or a repeated alert) by the ceiling. Browser check of the operator panel marker.
- Verification: Confirmed
- Verifier notes: reconciliationDecision :135-136 and enforceCardLockout :460-478 withhold suspension for any submitted claim or cardReview with no age limit, and the admin notification is deduped once per cycle (:370, :469). cardReview appears in src only as a type (GymOSApi.ts:464), never rendered. The 7-day ceiling is a policy choice.

### SUB-04 An operator-granted paid term is active before payment, and its invoice is never chased
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:10227` (`startsNewPaidTerm = materialMembershipChange && nextStatus === "active"`), `:10316-10424` (invoice `cycleKey: \`change:${...}\``, `dueAt` = now + 14 days, status `open`); `convex/subscriptionReconciliation.ts:81-92` (only `subscription:` keys are looked at).
- What is wrong: Any operator change that counts as "material" (plan, interval, add-ons, quote, or a status change such as suspended -> active) sets `status: "active"` and `currentPeriodEndsAt = now + one term` immediately and issues an invoice the gym has not paid. That invoice has a `change:` key, so the job never marks it past_due, never reminds, never enforces. The gym gets a free term, then the next renewal invoice appears 24 days before term end; if unpaid it is enforced normally (21 days later), so the free time is one full term plus 21 days. Also, after the gym pays the renewal but not the `change:` invoice, `billingNotice` (`platformCommerce.ts:1117`, `nextUnpaidInvoice` sorts by due date) picks the older stale `change:` invoice on the last day of the new term and shows "overdue" to a paid-up gym, and `submitPayment` of it would pay a term that already ran.
- Who is affected: Support reactivating a suspended gym "to be nice" gets a free term by accident; or a gym upgrade done by phone is never collected. A paid-up gym gets a false warning.
- Proposed change: Either (1) let `reconciliationDecision` treat any unpaid invoice whose term the gym is currently using (any `subscription:` or `change:` key with `periodStart <= now`) the same way (past_due at due date, suspend at due + 21 days); or (2) do not grant the term until the invoice is paid, as the self-serve upgrade already does (`requestPlanChange` waits for payment). Option 2 is simpler to explain. Keep the "paid by credit alone" shortcut (`amountMinor === 0`). Also make `billingNotice` ignore unpaid invoices whose `periodEnd <= currentPeriodEndsAt` when a later term is already paid.
- Owner decision needed: yes. "When support changes a gym's plan or reactivates it by hand, does the gym get access first and pay in 14 days, or pay first?"
- Size: M
- How to verify: Test: suspend gym, reactivate via `platform.gym.update`, never pay; run reconcile at +14d and +35d -> expect past_due and suspension on the `change:` invoice. Test: pay renewal while `change:` open -> no notice.
- Verification: Confirmed
- Verifier notes: domain.ts:10227 starts a new paid term on any material change and :10411 issues a change:<org>:<ms> invoice; subscriptionReconciliation.ts only matches subscription: cycle keys, so nothing chases it. An operator can still mark it past due by hand, which softens but does not remove the gap. Option 2 is the cleaner fix.

### SUB-05 Card renewal: a paying gym can be suspended three days after renewal, with no warning, if the webhook is missed or the amount does not match
- Kind: Fix before launch (before card is opened beyond the pilot gym)
- Confidence: Verified for the mechanism; Likely for how often it happens
- Where: `convex/polar.ts:556-568` and `:565` (`return await reject("amount_mismatch")` when no invoice row exists yet), `:576-582` (`cardReview` only written when the invoice row already exists); `convex/subscriptionReconciliation.ts:108-121, 426-503`; `convex/polar.ts:925-981` (the sync action only pushes RIVET's state to Polar, it never reads orders back); `convex/http.ts:59-85`.
- What is wrong: RIVET learns of a card payment only from the `order.paid` webhook. During `hold` the job raises nothing, reminds nobody and sends no email. At renewal + 3 days (`cardLockoutAt`) the job creates the invoice and suspends. Three ways a paid card gym gets there: (1) the webhook is never delivered or Polar's endpoint is disabled; (2) the renewal order is rejected with `amount_mismatch` because RIVET's expected price (`recurringCardCharge`, uses the gym's current plan, add-ons and quote) changed after Polar's price was set (the sync changes price only `next_period`, `polar.ts:966`); because no invoice row existed, no `cardReview` is written, so `enforceCardLockout` sees no review and suspends (`:115`); (3) `subscription.past_due` events are mapped by `cardAutoPayFromSubscription`, but if the "failed" state is never set RIVET sends no failure email either. The only notice is an admin notification ("Card payment needs a look") that the operator must act on within 3 days.
- Who is affected: A gym that was charged (USD taken) and is locked out and told "your card payment did not go through".
- Proposed change: (a) In `applyOrder`, on `amount_mismatch` for a renewal with no invoice row, create the cycle invoice first (`ensureCardCycleInvoice`) and set `cardReview` on it, as the existing-row path does. (b) Add a daily `internalAction` that lists Polar orders for each live card subscription (GET) and replays unseen paid orders through `applyOrder`, so a missed webhook heals. (c) Send a "card renewal is due on <date>" reminder 3 days before the charge so the owner can see something is wrong early. (d) Alert the operator the moment a card gym reaches renewal date + 1 day unpaid, not at suspension.
- Owner decision needed: no for (a), (b), (d); yes for (c) wording.
- Size: L
- How to verify: Polar sandbox: renewal order with a price changed -> expect an invoice flagged `cardReview` and no suspension at +3 days. Drop a webhook delivery on purpose -> the daily check settles the invoice.
- Verification: Partly right
- Verifier notes: The mechanism is real: polar.ts:565 rejects amount_mismatch when no cycle invoice exists and writes no cardReview, so enforceCardLockout (subscriptionReconciliation.ts:108-121) suspends at +3 days. But reject() at polar.ts:535-538 calls alertOperators, so the operator is alerted on the mismatch, unlike the 'no warning' implied for case (2). Case (1), a missed webhook with no order read-back, stands. Kind unchanged (card is piloted).

### SUB-06 A card payment for an upgrade can be taken and then fail to settle, so Polar retries the webhook with the money already charged
- Kind: Fix before launch (before card is opened beyond the pilot gym)
- Confidence: Likely (the throw path is verified; the Polar retry/disable behaviour is not)
- Where: `convex/polar.ts:584-597` calls `settlePlatformInvoicePayment`; `convex/domain.ts:1047-1055` and `convex/platformCommerce.ts:700-719` (`prepareUpgradeActivation` throws `CONFLICT` "The subscription changed after this quote..." / "The paid funding changed..."); `convex/polarModel.ts:423-472` (`cardCheckoutAvailability` never looks at `quoteValidUntil`, unlike the manual `submitPayment`, `platformCommerce.ts:531-534`); `convex/http.ts:56-57` ("A thrown mutation answers 500 so Polar delivers the event again").
- What is wrong: The manual path blocks a stale upgrade quote before accepting payment details. The card path does not: it charges first, and only then `settlePlatformInvoicePayment` re-validates and may throw (an operator changed the plan, or paid funding changed between quote and card payment). The throw rolls back the whole mutation, including `recordEvent` and `alertOperators`, and the HTTP route answers 500. Polar retries; each retry fails the same way; nobody is alerted (the alert is inside the rolled-back mutation).
- Who is affected: A gym charged in USD that stays on the old plan with the upgrade invoice still "open" and a webhook stuck in retry.
- Proposed change: In `cardCheckoutAvailability`/`checkoutContext` refuse card for an upgrade whose quote is past `quoteValidUntil` or whose `creditBasis` no longer matches (call `prepareUpgradeActivation` in `checkoutContext`). In `applyOrder`, wrap the settlement in a try/catch that records the event as `rejected` with detail `settlement_failed`, writes `cardReview` on the invoice, and calls `alertOperators` in a separate transaction so it is not rolled back (e.g. return outcome `rejected` and schedule the alert).
- Owner decision needed: no
- Size: M
- How to verify: Test in `polar.test.ts`: upgrade invoice, operator changes plan, `order.paid` arrives -> outcome `rejected`, `cardReview` set, admin notified, HTTP 200.
- Verification: Confirmed
- Verifier notes: cardCheckoutAvailability (polarModel.ts:423-472) and checkoutContext (polar.ts:153-198) never check quoteValidUntil or run prepareUpgradeActivation, while applyOrder calls settlePlatformInvoicePayment (polar.ts:584), which runs prepareUpgradeActivation (domain.ts:1047-1055) and throws CONFLICT, rolling back alertOperators too. http.ts:56-57 confirms a thrown mutation answers 500 so Polar redelivers. Polar's actual retry behaviour was not checked.

### SUB-07 Upgrading after the renewal was already paid forfeits the paid days of the current term
- Kind: Fix before launch
- Confidence: Likely (traced by reading; no test run)
- Where: `convex/domain.ts:1083, 1091` (paying a renewal moves `currentPeriodEndsAt` straight to the new term's end); `convex/platformCommerce.ts:688-697` (`outgoingTerm` picks the invoice whose `periodEnd === currentPeriodEndsAt`, which is now the early-paid renewal); `convex/subscriptionTerm.ts:318-331` (`upgradeActivation`, `sourceStart = outgoing.periodStartsAt` = the future boundary, `unusedDuration = min(sourceDuration, end - now)` = the whole term).
- What is wrong: Invoices go out 24 days before the boundary and are due 10 days before it, so most manual gyms pay renewals 10 to 24 days early. If such a gym then upgrades, the "outgoing term" is the term it has not started: the credit is the full renewal price, the new term starts today for one interval, and the days between today and the old boundary (up to 24 days of the term it paid for earlier) are not credited anywhere. Compare: upgrading before paying the renewal credits the unused days of the current term.
- Who is affected: Basic -> Pro upgraders in the last 24 days of a term who already paid; they lose up to about 80% of one month's fee in service without being told.
- Proposed change: In `outgoingTerm`, when the funded invoice's `periodStart > now`, include the unexpired part of the previous term as well: credit = `price(previous term) * daysLeftInCurrent / termDays + full price of the prepaid term` (cap at the new subtotal as today). Quote the same number on screen and in the invoice (`creditDays` must then show the total). Add a test next to `subscriptionTerm.test.ts`.
- Owner decision needed: yes. "If a gym upgrades after paying next month early, do we credit the days it already paid for the current month?" (proposed: yes).
- Size: M
- How to verify: Unit test: term A paid, renewal B paid early (periodStart 10 days ahead), upgrade now -> credit equals value of A's remaining 10 days plus all of B (until the cap).
- Verification: Confirmed
- Verifier notes: outgoingTerm (platformCommerce.ts:688-697) picks the invoice with periodEnd == currentPeriodEndsAt, which is the early-paid renewal after domain.ts:1083-1091 advanced the boundary. upgradeActivation (subscriptionTerm.ts:318-331) then credits the whole prepaid term and never the unexpired days of the term in use. No test pins the early-paid case.

### SUB-08 Operator "downgrade" or switch to monthly silently throws away most of the credit
- Kind: Fix before launch (small warning) / Owner decision
- Confidence: Verified
- Where: `convex/subscriptionTerm.ts:296` (`creditMinor = Math.max(0, Math.min(subtotalMinor, worth))`), used by `domain.ts:10236-10260` and previewed in `src/app/platform/billing/change-gym-plan-dialog.tsx` via `lib/platform/subscription-billing.ts`.
- What is wrong: The credit is capped at the new term's price and the rest is dropped. Pro (JOD 199) with 20 days left -> Basic (JOD 49): worth about 132, credited 49, 83 is lost. An annual gym paid for 12 months moving to monthly after 5 months loses about 7 months. The dialog shows the credit but never shows what is forfeited. Self-serve upgrades cannot do this (only bigger plans, same interval), so only an operator can trigger it.
- Who is affected: A gym that downgrades or goes annual -> monthly through RIVET staff; the staff member has no on-screen warning.
- Proposed change: In `change-gym-plan-dialog.tsx` show "Credit lost: JOD x" when `worth > subtotal` (return `forfeitedMinor` from `termChange`). Decide policy: forfeit (current), or keep the unused value as a balance on the invoice trail, or disallow mid-term downgrades until the term ends.
- Owner decision needed: yes. "Mid-term downgrade or annual -> monthly: forfeit the leftover value, keep it as credit for the next invoice, or only change at renewal?"
- Size: S for the warning, M for credit carry-over
- How to verify: Unit test for `termChange` with `worth > subtotal`; dialog test shows the forfeited line.
- Verification: Confirmed
- Verifier notes: subscriptionTerm.ts:296 caps creditMinor at subtotalMinor so the excess worth is dropped, and the operator path is domain.ts:10236-10260. I did not open the dialog to confirm it hides the loss. Real, but a policy question, so Owner decision is right.

### SUB-09 Renewal dates are printed in UTC on English Settings and in Amman time everywhere else
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/lib/platform/subscription-billing.ts:99` (`formatBillingDate` uses `getUTCDate`), used at `src/features/settings/subscription-section.tsx:66` for `locale === "en"`; compare `convex/platformInvoiceDocument.ts:93-103` (Asia/Amman) and `f.date(term)` for Arabic (gym time zone).
- What is wrong: Term boundaries are instants at the time of day the first payment was confirmed (`addCalendarMonths` keeps hours). For a boundary between 21:00 and 23:59 UTC (00:00 to 02:59 Amman) the English Settings page shows the previous day; the PDF, the emails and the Arabic page show the next day. The gym sees two different renewal dates.
- Who is affected: English-language gyms whose payment was confirmed in the early hours Amman time (card payments at night are the likeliest).
- Proposed change: Replace `formatBillingDate(new Date(term))` with the shared date formatter that takes the gym time zone (`f.date(term)`), then delete `formatBillingDate` and `MONTHS` there; keep one date helper for invoices.
- Owner decision needed: no
- Size: S
- How to verify: Unit test: boundary `2026-09-27T22:00:00Z`, Asia/Amman -> "28 Sep 2026" on Settings, PDF and email.
- Verification: Partly right
- Verifier notes: formatBillingDate uses getUTC* (subscription-billing.ts:99) and is used at subscription-section.tsx:66 for English, so the UTC mismatch is real. Corrections: the English PDF and email use fixed Asia/Amman (platformInvoiceDocument.ts:93-104), not the gym time zone; and formatBillingDate must not be deleted because subscription-billing.ts:116 uses it and subscription-billing.test.ts:60 pins it. Give it a time zone parameter, or use f.date on Settings.

### SUB-10 The automatic renewal invoice email has no PDF and no payment details
- Kind: Fix before launch
- Confidence: Likely
- Where: `convex/subscriptionReconciliation.ts:216-241` (`queuePlatformEmail` passes `facts` only), vs `convex/domain.ts:10761` and `:1170` (operator-issued and paid emails attach `platformInvoiceAttachment` with `paymentDetails`); email text `src/lib/i18n/messages/en/communicationCompletion.ts:138-147` ("Pay it by CliQ or bank transfer before the due date below...").
- What is wrong: The main renewal flow (job-created invoices: issued, reminder, past due) sends rows and a link but no PDF and no CliQ alias or IBAN. The gym must sign in, find the payment page, then pay. The PDF (a Jordan business expects one to file) only exists in Settings. Operators sending a manual invoice get the attachment, so the two paths differ.
- Who is affected: Every manual gym, every month; accountants who pay from the email.
- Proposed change: In `queuePlatformEmail` build the attachment with `platformInvoiceAttachment(invoiceId, invoice, customer, { locale, timeZone, paymentDetails: (await commercialSettings(ctx)).paymentDetails })` for `platform_invoice_issued` and `platform_invoice_past_due` (not every reminder). Reuse the code at `domain.ts:10750-10762`.
- Owner decision needed: no
- Size: M
- How to verify: Test in `subscriptionReconciliation.test.ts` that the issued email queues one PDF attachment containing the CliQ alias.
- Verification: Confirmed
- Verifier notes: queuePlatformEmail (subscriptionReconciliation.ts:216-241) passes facts only and no attachments, while domain.ts:1170, :10441 and :10761 attach platformInvoiceAttachment. The email links to the payment page, which carries the payment details, so this is convenience; Kind is arguably After launch but kept as listed.

### SUB-11 Gym that was suspended for several terms pays one invoice and is still behind
- Kind: After launch
- Confidence: Likely
- Where: `convex/domain.ts:1083` (`nextBoundary = Math.max(periodEndTimestamp, organization.currentPeriodEndsAt ?? 0)`); `subscriptionReconciliation.ts:77` (suspended gyms are not processed, so no later invoices exist).
- What is wrong: Suspended gyms are skipped by the job, so the boundary stays at the old date. Paying that one invoice reactivates the gym with a term that ended months ago; the next hour the job creates the next invoice, due in 14 days. The gym gets reactivated, then owes catch-up months it did not use, one at a time.
- Proposed change: When settling a renewal paid by a gym whose `status` was `suspended` and whose new `periodEnd` is already past, restart the term from the payment date (as `firstTermStart` does) and record it.
- Owner decision needed: yes. "A gym suspended for 3 months pays: does the new term start today, or do they owe the missed months?"
- Size: S
- How to verify: Test: suspended gym with boundary 90 days old pays -> new boundary is in the future.

### SUB-12 Settling any payment forces the gym back into the public directory
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:1096-1111` (`isPublic: true` written on every settlement); `convex/platformGymDetail.ts:161`.
- What is wrong: An operator who hid a gym from discovery (a dispute, a gym that asked not to be listed) sees it public again after the next payment, because settlement overwrites `isPublic` unconditionally, not only when lifting a suspension (suspension sets `isPublic: false`, `subscriptionReconciliation.ts:485`).
- Proposed change: Restore `isPublic` only if the gym was suspended by billing (store `publicBeforeSuspension`), else leave it.
- Owner decision needed: no
- Size: S
- How to verify: Test: listing `isPublic: false` while active, renewal paid -> still `false`.

### SUB-13 Card paid with a leftover transfer claim stays in the operator's "to confirm" list and cannot be confirmed
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:1031` (a card settlement leaves `paymentClaim.status = "submitted"`); `convex/polar.ts:613-615` (alert only); `src/app/platform/billing/payment-confirmations.tsx:25` (filters on `claim.status === "submitted"` only, not the invoice status); `convex/domain.ts:10704` (confirm refuses a paid invoice).
- What is wrong: The row remains with a Confirm button that errors "Only an unpaid invoice can be marked paid", and the gym was charged twice (transfer + card), which needs a manual refund that has no screen.
- Proposed change: In `settlePlatformInvoicePayment` for `payer.kind === "card"` with a submitted claim, set the claim to `superseded_by_card`; filter the queue on unpaid invoices; show "refund the transfer" as a labelled task.
- Owner decision needed: no
- Size: S
- How to verify: Test: claim submitted, card order settles -> claim not `submitted`, queue empty, one operator task.

### SUB-14 Two price lists: the dollar card price is about 11% higher than the dinar price on Basic
- Kind: Simplification (owner decision)
- Confidence: Verified
- Where: `convex/planCatalogue.ts` (Basic 49,000 fils, Pro 199,000 fils); `convex/polarModel.ts:135-193` (USD 75 / 275, 2% fee, peg 709).
- What is wrong: The two lists are independent, not derived. At the peg, USD 75 + 2% = USD 76.50 = JOD 54.24 against JOD 49 by CliQ (+10.7%); Pro USD 280.50 = JOD 198.9 against JOD 199 (+0%). So "pay by card" costs a Basic gym about JOD 5 more a month, and the page text explains only the 2% fee. `cardChargeFor` also silently switches a plan line from the dollar list price to the peg whenever the JOD line differs from the catalogue (operator price override, annual rounding), see `polarModel.ts:238`.
- Proposed change / options (what each removes):
  1. Make USD the only card list derived from JOD at the peg (`filsToUsdCents(plan)`), delete `CARD_USD_MONTHLY_LIST_CENTS`, `usdListTermCents`, `listPriced`, and the `line.key === "base"` equality test; Basic card becomes USD 69.1 + 2%. Removes one price table and the "list vs peg" split in `cardChargeFor`.
  2. Change the JOD list to USD x 0.709 (JOD 53.175 -> round to JOD 53 and JOD 195): one price truth, but needs an owner price decision and a new `COMMERCIAL_TERMS_VERSION`.
  3. Keep both lists, but print the JOD equivalent next to the dollar price on the card panel so the gym sees the difference up front.
  4. Ask Polar if JOD can be the presentment currency; if yes, it removes the peg, the fee line split, `cardPayment` breakdown fields and the PDF `paidByCardBreakdown` branch.
- Owner decision needed: yes. "Should Basic by card cost about JOD 54 (today) or JOD 49 plus 2%?"
- Size: M
- How to verify: Test: card charge for Basic monthly equals the chosen figure; PDF/email/screen show the same total.

### SUB-15 Card and manual enforcement are two parallel state machines with three copies of the "access ends" date
- Kind: Simplification
- Confidence: Verified
- Where: `convex/subscriptionReconciliation.ts:355-404` vs `:426-503` (about 80 duplicated lines: listing patch, audit, owner email, claim-review branch); `convex/subscriptionTerm.ts:189-205` (`cardRenewalStage` with 4 stages gated on `cardTermsAgreed`); `convex/platformCommerce.ts:367-373` (`cardRenewalFor`), `:459-465` (`checkoutView` access date), `:1112-1142` (`billingNotice`), `subscriptionTerm.ts:133` (`invoiceAccessEndsAt`).
- What is complicated: Each question "when does this gym lose access?" is answered in four places, with two numbers (3 days after renewal for card; 21 days after the later of due and renewal for manual), a third behaviour for card gyms that never accepted the terms (manual), plus the reminder/past-due/hold differences.
- Proposed change: One function `accessEndsAt(organization, invoice, now)` in `subscriptionTerm.ts` returning `{ at, stage }`, used by the job, `checkoutView`, `billingNotice` and the mock. In the job, replace `enforceCardLockout` with the manual path parameterised by `suspendAfterDays` (3 for agreed card renewals, 21 otherwise) and `dueAt`; the extra `issuedBy`, `cardAutoPayEndedReason` and the card email stay as options. Removes about 100 lines and the dual test matrices.
- Owner decision needed: no (behaviour unchanged)
- Size: L
- How to verify: Existing `subscriptionReconciliation.test.ts`, `polar.test.ts` and `subscriptionTerm.test.ts` keep passing unchanged.

### SUB-16 The invoice's lines and totals are computed in three places; some client code is dead
- Kind: Simplification
- Confidence: Verified
- Where: `src/features/billing/invoice-lines.tsx:23-37`, `convex/platformInvoiceDocument.ts:124-201`, `convex/subscriptionReconciliation.ts:207-214` (`invoiceFacts`) and `convex/domain.ts:928-934` (`platformInvoiceFacts`, a second copy of the email facts); `src/lib/platform/subscription-billing.ts` (`subscriptionBillingLines` and `subscriptionBillingLineDescriptors` have no caller outside tests, and contain hard-coded English); `convex/platformCommerce.ts:1104-1108` (`paidAhead` can never be true, because paying a renewal sets `currentPeriodEndsAt` to that invoice's `periodEnd`).
- What is complicated: Same rule ("subscription line = subtotal - onboarding - website, itemised only if the stored lines add up") in the screen and the PDF with slightly different fallbacks (`subtotal` default `amount + credit + discount` in both, but the PDF also needs `websiteFree` typed boolean). Today they agree; a new line type would need three edits.
- Proposed change: Move `invoiceLines()` into a shared module under `convex/` (like `subscriptionTerm.ts`) and have the PDF, the screen and `invoiceFacts` read it; delete the two dead functions and the `paidAhead` block; merge `invoiceFacts` and `platformInvoiceFacts`.
- Owner decision needed: no
- Size: M
- How to verify: One test with a fixture invoice per kind (first with website and promo, renewal with add-ons, upgrade with credit) asserting the same line list from all three outputs.

### SUB-17 Add-ons and legacy plans add complexity for a small surface
- Kind: Simplification
- Confidence: Verified
- Where: `convex/subscriptionAddOns.ts` (six add-ons, Basic only, dependencies between them), `src/features/subscriptions/add-on-controls.tsx` (`AddOnControls` is operator-only; the gym only sees `AddOnSummary`), `convex/planCapacity.ts:36-53` (override keys per plan), `convex/planCatalogue.ts:35-40` (Starter, Growth, Enterprise still wired through `planOf`, `PLAN_NAMES`, `planRank`, `effectivePlan` overrides, `validQuotedPriceMinor`); capacity message `convex/planCapacity.ts:~85` says "Upgrade the plan or free capacity", never mentioning add-ons.
- What is complicated: A Basic gym that hits 300 members is told to upgrade (JOD 49 -> 199) although an add-on (+100 members for JOD 10) exists but can only be added by phoning RIVET.
- Proposed change: Either (a) tell the gym in the capacity error "Ask RIVET to add more room" with the contact (cheap), or (b) give the owner a self-serve add-on purchase using the upgrade-quote path, or (c) drop add-ons until demanded. Separately, list which existing gyms are on Starter/Growth/Enterprise; if none, remove those plan names from the live paths.
- Owner decision needed: yes. "Do we keep add-ons at launch, and if so who buys them?"
- Size: S for (a); L for (b); M for (c)
- How to verify: Capacity error text test; count of non-Basic/Pro organizations in Production (read-only query).

### SUB-18 Month arithmetic drifts down the calendar and the job reads every gym every hour
- Kind: After launch
- Confidence: Verified
- Where: `convex/subscriptionTerm.ts:22-29` and `:32-34` (`termEnd(boundary)` chains from the previous boundary); `subscriptionReconciliation.ts:520` (`ctx.db.query("organizations").collect()` plus all invoice rows per gym in one mutation); `convex/domain.ts:1059` (settlement scans every `marketplaceGym` row to find one).
- What is wrong: A term that starts on the 31st ends on 28 Feb, and every later term then ends on the 28th for ever. Fine in practice (the gym gets at most 3 days less a year) but surprising. The hourly job is one mutation over all gyms; at a few hundred gyms it is fine, at thousands it will approach Convex's per-mutation read limits.
- Proposed change: Store the anchor day on the organization and compute `addCalendarMonths(anchor, n)`; later, fan the job out per organization (`ctx.scheduler.runAfter`) and index the listing lookup by `targetOrganizationId`.
- Owner decision needed: no
- Size: S (anchor), M (fan out)
- How to verify: Test: anchor 31 Jan -> Feb 28, Mar 31, Apr 30.

### SUB-19 Superseded upgrade quotes pile up in the gym's invoice list
- Kind: After launch
- Confidence: Verified
- Where: `convex/platformCommerce.ts:790` (each refresh voids the previous quote and inserts a new invoice), `convex/domain.ts:6309-6320` (`billing.invoices.list` filters only `draft`), `src/features/settings/subscription-section.tsx:270-313` (void rows and quotes show with a PDF button).
- What is wrong: A gym that opens the upgrade dialog several times collects "Void" invoices that look like billing documents, and an unpaid quote looks like an invoice.
- Proposed change: Hide void invoices that were never issued (no `paidAt`, `planChange` set) from the gym list; label quotes "Upgrade quote".
- Owner decision needed: no
- Size: S
- How to verify: Test: three quote refreshes -> gym list shows one row.

## Unverified leads

- **Tax.** Settings says "{fee}, plus any tax" (`settingsDetails.ts:327`) but no manual invoice adds a tax line; the PDF prints tax only when `BRAND_LEGAL.taxNote` is set (`platformInvoicePdf.ts:161`). Check with the accountant whether Jordan sales tax or an e-invoice number is required on RIVET invoices from day one.
- **Polar webhook retries.** I could not check whether Polar disables an endpoint after repeated 500s (relevant to SUB-06). Check Polar's current webhook delivery documentation, or test in the sandbox.
- **`cardTrialDays` and whole-day trials.** `polarModel.ts:276-290` says Polar's whole-day trial lands within 12 hours of the renewal instant, and `cardLockoutAt` allows up to one day. If Polar charges up to a day after the boundary and the renewal webhook arrives late, the 3-day window leaves little margin. Check in the sandbox with a real trial.
- **Trial status.** `reconciliationDecision` still handles `status: "trial"` with `trialEndsAt` as a boundary. I could not confirm that any gym is created in trial now (first payment gates the workspace). If not, the trial branches in `subscriptionBoundary`, `cardBoundary` and `renewalBoundary` (three copies) can go.
- **Support case when a suspended gym pays.** `openPaymentRequest` skips status `suspended` (`platformCommerce.ts:998`), so a suspended gym's claim creates no support case; the operator sees only the notification. I did not find a path telling the gym "we received it" other than the payment-page state.
- **Staff other than the owner on a suspended gym** see "only the owner can pay" (`ownerOnly`), which is correct, but I did not check that the owner's invitation is always active (an owner who left or was deactivated leaves a locked gym with nobody able to pay).

## What looked solid

- Authorization: every billing read and write starts with `requireBillingActor`; payment writes need `owner` or `settings.manage` (`canPay`); correction requests owner-only; platform actions use `requirePlatformAdmin` and require a reason. A cross-gym `organizationId` is validated against the caller's membership in `requireActor`.
- Single settlement: `settlePlatformInvoicePayment` is the only code that marks a platform invoice paid; callers check status first (`domain.ts:10704`, `polar.ts:571-574`, `invoice_already_paid`), Convex mutations serialize, and card orders are idempotent by webhook id (`paymentProviderEvents` index) and by order id (`orderAlreadyApplied`).
- Card amount check: `orderAmountMatches` compares currency, discount and net amount to the expected total; a mismatch never settles.
- No wrong-invoice payment: card checkout is bound to the invoice and `cycleKey` in Polar metadata and verified in `applyOrder` (`unknown_invoice`, `cycle_mismatch`); a card cannot pay a different invoice than the page shows (`checkoutContext`).
- Webhook signature verification (`webhookSignature.ts`, five-minute tolerance), 503 when the secret is absent, no secret printed.
- Race of claim vs hourly job: a submitted claim withholds suspension (`submittedPayment`), voiding or replacing an invoice with a claim is refused (`domain.ts:10730`, `:1050`, `platformCommerce.ts:785`), and a quote change while a claim waits is refused.
- Quote integrity on the manual path: `submitPayment` re-derives the upgrade option and rejects a changed amount or expired quote.
- Time boundaries: "last day" notice uses the gym's calendar day (`localDay`), claim `paidOn` cannot be in the future in the gym's time zone, reminders pick only the nearest passed mark, and the late-invoice due date rule (`manualRenewalDueAt`) never gives under 14 days.
- Capacity limits are enforced on the server for branches, staff (including invitations) and members (peak concurrent terms, including future and restored members), and `assertOrganizationFitsPlan` guards upgrades and operator plan changes.
- Gym access while suspended: only the billing page and invoices are reachable (`billingOnlyOrganization`), archived gyms are excluded, and the page always shows the invoice, payment details and claim form for owners.
- PDF, screen and email agree for the invoice kinds I traced (first with website/promo, renewal with add-ons, upgrade with credit, card-paid with breakdown): same fields, `-` credit row, same total, Amman dates in English PDFs.
- Annual price is `round(12 x monthly x 0.95)` in one function (`termPriceMinor`) used by invoices, quotes and card USD list price.
