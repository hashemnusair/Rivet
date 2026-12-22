# Subscription billing · remediation results

Source: [SUB.md](SUB.md). Scope: every actionable finding, including simplifications and later items. Where the review marks **Owner decision needed: yes**, the safe, policy-neutral part is built and the policy itself is exposed as a named constant set to **today's behaviour**, so nothing contractual or money-related changed. Explicit USD pricing and the 3-day card and 21-day manual enforcement windows are untouched.

Nothing was committed, pushed, deployed, or run against production. `pnpm convex:codegen` was **not** run: no new top-level `convex/*.ts` module was added (shared code went into `subscriptionTerm.ts`, `subscriptionAddOns.ts` and `platformInvoiceDocument.ts`), so `_generated/api.d.ts` is unaffected. Shared handoff docs were not edited.

## Summary

| ID | Outcome | Owner decision still open |
|---|---|---|
| SUB-01 | Implemented (alert, preview, audit, void warning) | Reissue or waive a voided renewal |
| SUB-02 | Implemented, owner accepted 3 days; the date is in the return email and payment page | None |
| SUB-03 | Implemented (age, hold marker, daily re-alert, card review list and Clear) | Ceiling `SUBMITTED_CLAIM_HOLD_MAX_DAYS` (review proposes 7), left unset |
| SUB-04 | Stale notice fixed, unpaid change invoices alerted | Pay first, or access first, for an operator-granted term |
| SUB-05 | (a) to (d) implemented | Founder read of the new Arabic |
| SUB-06 | Implemented (preflight, no throw, card block, operator alert) | None |
| SUB-07 | Implemented, owner decided 19 December 2026: credit the paid days | None |
| SUB-08 | Warning implemented | Whether forfeiture should be refused or credited back |
| SUB-09 | Implemented | None |
| SUB-10 | Implemented | None |
| SUB-11 | Implemented, owner decided 19 December 2026: a new term from the payment day, plus a JOD 50 reactivation fee | Counsel: agreement and Terms need a new version for the fee |
| SUB-12 | Implemented | None |
| SUB-13 | Implemented | None |
| SUB-14 | Deferred, USD pricing preserved | Yes |
| SUB-15 | Partial: one access-date function and shared helpers | Full single state machine is a larger refactor |
| SUB-16 | Implemented | None |
| SUB-17 | (a) implemented, (b)/(c) deferred | Add-on and legacy-plan retirement |
| SUB-18 | Anchor day implemented; fan-out is REL's | None |
| SUB-19 | Implemented | None |

## Per finding

### SUB-01 · voided renewal
- **Changes.** `subscriptionReconciliation.ts`: once a renewal cycle's invoice is `void` and the term has begun, the job notifies platform admins daily (`dedupeKey subscription-renewal-voided:<cycleKey>:<day>`) and writes one audit `subscription.renewal_void_unresolved` (phase `voided_cycle`). The read-only `preview` gains `voidedRenewalsToResolve`. `src/app/platform/billing/page.tsx`: the void dialog for a `subscription:` invoice now says the gym will not be billed again by itself (`platformFinance.billingPage.voidRenewalNote`, en and ar).
- **Tests.** `subscriptionReconciliation.test.ts` "never goes quiet when an operator voids a renewal": no alert before the term begins, alert plus preview count after, once per day, one audit, nothing re-billed.
- **Open.** Whether a voided renewal should instead be reissued or waived automatically.

### SUB-02 · returned claim after the grace
Owner accepted the review's proposal: 3 days.
- **Changes.** `RETURNED_CLAIM_GRACE_DAYS = 3`. `invoiceAccessEndsAt` / `accessEndsAt` are never earlier than 3 days after a returned claim, so the payment page, workspace notice and warning emails say the same day as the job. The `platform_payment_returned` email says "Send the new details before <date>" (only for the renewal the job can suspend for); the payment page's "could not match" alert says the same (en, ar). The operator's "can be suspended within the hour" warning was removed. The mock mirrors the hold.
- **Tests.** `subscriptionTerm.test.ts`, `reactivationFee.test.ts` (email date, suspension only after 3 days), `subscription-payment-review.test.ts` (Convex and mock).

### SUB-03 · pending claim or card flag holds suspension forever
- **Changes.** `enforcementHold` treats a submitted claim or `cardReview` as `review`, or `expired` past `SUBMITTED_CLAIM_HOLD_MAX_DAYS` (currently `undefined`: no ceiling, today's behaviour). The job re-notifies daily with days waiting (`holdSuspensionForReview`) and, on expiry, suspends and tells the operators. The operator queue shows "Days waiting" and a "Suspension on hold" badge once the access date has passed, and a new "Card payments to check" list with a **Clear review** action (`platform.invoice.card_review_clear`, needs a platform admin and a reason, audit `invoice.card_review_cleared`).
- **Tests.** `subscriptionTerm.test.ts` (ceiling, card review), `subscription-payment-review.test.ts` (daily notification, now 3 over 3 days), `polar.test.ts` clear operation (refused for the owner and without a reason), `payment-confirmations.test.tsx` (age, hold marker only after the access date, Clear dialog).
- **Open.** The ceiling value (review proposes 7).

### SUB-04 · operator-granted term active before payment
- **Changes.** Safe part only. `billingNotice` ignores an unpaid invoice for a term that ended before the date the gym has paid through, which removed the stale "overdue" warning on a paid-up gym; the dead `paidAhead` block went. The job alerts operators once per unpaid `change:` invoice whose due date passed (`subscription-change-unpaid:<id>`).
- **Tests.** `platformCommerce.test.ts` "never warns a paid-up gym…"; `subscriptionReconciliation.test.ts` "tells the operators once about a plan-change invoice…".
- **Open.** Whether the term should start on payment (option 1) or on grant (option 2).

### SUB-05 · card renewal lockout without a warning
- **Changes.** (a) `polar.ts` `applyOrder`: a renewal with no invoice row raises the cycle invoice first; an amount mismatch flags it `cardReview {reason: "amount_mismatch"}` and rejects, so the gym is held for review instead of locked out 3 days later. (b) New `reconcileCardOrders` internal action reads each live card subscription's recent paid orders from Polar and replays them through the same webhook path under `reconcile:<orderId>`; scheduled daily at 05:40 UTC in `crons.ts`. (d) Once the renewal is a day late, operators are told (`card-renewal-unpaid:<cycleKey>`).
- **Tests.** `polar.test.ts` "never settles a renewal at a price RIVET no longer charges…" (replaces the old "raises nothing" test; the invoice is now raised and flagged, the gym stays active).
- **Not verified.** `reconcileCardOrders` has no test and was never run against Polar: the order-list response shape (`GET /orders/?subscription_id=`) is taken from the SDK documentation, not observed. Try it in the Polar sandbox before relying on it.
- **(c) added.** `platform_card_renewal_reminder`: one email per term (dedupe on the cycle key), from 3 days before the charge (`CARD_RENEWAL_NOTICE_DAYS`), with the US dollar amount, "plus any tax", and the date. Only while auto-pay is `scheduled` or `active`. Sent by the hourly job, so it needs reconciliation enabled. Tests in `subscriptionReconciliation.test.ts` and `polar.test.ts`.

### SUB-06 · paid upgrade that cannot settle
- **Changes.** `domain.ts` exports a read-only `settlementBlocker` (replaced invoice with a claim, archived gym, upgrade that no longer prepares, plan capacity). `applyOrder` calls it before settling: a blocker sets `cardReview {reason: "settlement_failed"}`, notifies operators ("A card payment could not be applied"), and rejects without throwing so Polar is not told to retry for ever. `polarModel.ts` blocks starting a card checkout on a stale or expired upgrade quote (`quote_changed`).
- **Tests.** `polar.test.ts` "a paid upgrade that can no longer settle is flagged for review…".
- **Not verified.** Polar's retry and disable-after-failures policy (the review's lead); not checked.

### SUB-07 · upgrade after renewal forfeits paid days
Owner decision, 19 December 2026: yes, credit the paid days.
- **Changes.** When the renewal was paid early (its term starts after today), the upgrade credit is the whole prepaid term plus the unused days of the term in use. `OutgoingTerm` carries an optional `previous` term; `outgoingTerm` (`platformCommerce.ts`) finds the paid invoice that ends where the prepaid one starts. `termChange` (quote and invoice lines, `creditDays` is the total) and `upgradeActivation` (settlement) both add it, from the same stored `creditBasis`, so the screen, invoice, PDF, email and activation agree. `prepareUpgradeActivation` refuses a quote whose term in use changed. The credit is still capped at the new price, with the excess forfeited as before (SUB-08 stays open). `quoteCreditStableUntil` keeps the quote valid until the term-in-use day count changes. The mock mirrors it.
- **Tests.** `subscriptionBilling.launch-review.test.ts`: early-paid upgrade credits both terms, ordinary mid-term upgrade unchanged, upgrade on the renewal day, capped credit never negative, quote equals applied credit, full path (quote, invoice, confirmation) and a changed term refused.

### SUB-08 · downgrade or switch to monthly discards credit
- **Changes.** `termChange` returns `forfeitedMinor` (worth minus credit applied). The operator change-plan dialog shows a "Credit lost" alert when it is above zero (`credit-forfeited`). Policy unchanged.
- **Tests.** `subscriptionTerm.test.ts` (forfeits, and does not when the credit fits), `subscription-billing.test.ts`, `gym-subscriptions.test.tsx` (annual Pro to monthly Basic shows the alert).

### SUB-09 · date zone
- **Changes.** The Settings term date uses the gym-time formatter (`f.date`); the UTC-only `formatBillingDate` and its dead siblings were removed.
- **Tests.** `subscription-billing.test.ts` date test with `Asia/Amman`.

### SUB-10 · automatic invoice email lacks PDF and payment details
- **Changes.** The issued and past-due emails attach the PDF (which carries the payment details) and use the same facts builder as the manual path (`platformInvoiceEmailFacts`). Reminders stay plain.
- **Tests.** `subscriptionReconciliation.test.ts` "attaches the invoice PDF to the issued email…".

### SUB-11 · several suspended terms, one payment
Owner decision, 19 December 2026: a gym that does not pay is suspended and pays a JOD 50 reactivation fee instead of missed time stacking up. Its paid term always starts on the day the payment is confirmed, whether or not the invoiced term had ended.
- **Changes.** `settlePlatformInvoicePayment` (`domain.ts`): for a renewal (not an upgrade) invoice paid by a gym whose status is `suspended`, the paid term runs from the settlement moment for one interval and the billing anchor day becomes that UTC day, and the paid invoice (PDF and email) shows those dates. The rule does not depend on whether the invoiced term had ended. Older unpaid renewal invoices (an earlier term start) are voided with an `invoice.void` audit event saying why; invoices with submitted payment details are left alone. The gym returns to active and the existing card sync path is scheduled. Works for the operator and card payers.
- **Reactivation fee (owner decision, 19 December 2026).** The job's suspension (manual rule and card lockout) adds one JOD 50 "Reactivation fee" line to the unpaid renewal invoice (`withReactivationFee`, audited `invoice.reactivation_fee.added`, once per invoice, never with a submitted claim, never for gyms already suspended). The page, PDF, emails, operator screens, claim check and card charge read the stored fee; an operator can waive it (`platform.invoice.reactivation_fee.waive`, audited). A claim sent for the old amount is refused at confirmation. Warnings say it before it happens. The mock mirrors it. Agreement 1.4 does not mention it (docs/19). A gym paying late but not suspended keeps the original renewal date. The payment page text for a suspended gym now says the new term starts the day the payment is confirmed (en and ar); the paid-invoice email shows the new term dates. The mock mirrors it.
- **Tests.** `subscriptionBilling.launch-review.test.ts`: suspended two terms then paid (new term, old invoice voided with audit, active, nothing invoiced for weeks, invoiced 24 days before the new renewal), paid late but not suspended unchanged, suspended with an unexpired term restarts on the payment day (paid invoice shows the new dates, older invoice voided, an older invoice with a submitted claim left alone), card-paid reactivation. `reactivationFee.test.ts`: fee once on suspension and not on re-run, not for an already suspended gym or a claimed invoice, payment of invoice plus fee starts the new term, old-amount claim refused, card charge includes the converted fee, waive (operator, gym user, paid, claim), PDF row and warning emails in both languages.

### SUB-12 · settlement forces the gym public
- **Changes.** `settlePlatformInvoicePayment` restores listing visibility only if the gym was suspended, using the stored `publicBeforeSuspension` (suspension now writes it); a gym that was not suspended keeps its own `isPublic`. Legacy suspended listings with no stored value restore to public, as before. One indexed listing read replaces the scan.
- **Tests.** `polar.test.ts` "paying never makes a gym public that the owner hid…".

### SUB-13 · card plus a leftover transfer claim
- **Changes.** A card payment with a submitted claim marks it `superseded_by_card` (type added to the API and mock) so it leaves the confirm queue, and raises one task to give the transfer back (`polar-return-transfer:<invoice>`).
- **Tests.** `polar.test.ts` "a card payment on an invoice the gym also sent transfer details for…".

### SUB-14 · two price lists
Deferred, owner decision. Explicit USD prices untouched.

### SUB-15 · parallel enforcement state machines
Partial. Three copies of the renewal boundary became `renewalBoundaryOf`; `cardRenewalFor` and a single `accessEndsAt({organization, invoice, now})` now give the access date for the payment page, the notice and the job; suspension, review hold and voided-cycle alerts share helpers (`suspendForBilling`, `holdSuspensionForReview`, `alertVoidedCycle`). The manual and card paths are not merged into one state machine; that is a larger change worth its own pass.
- **Tests.** `subscriptionTerm.test.ts` "one access date"; the existing reconciliation and `platformCommerce` suites pass unchanged.

### SUB-16 · three places compute invoice lines
- **Changes.** `invoiceLineItems` in `subscriptionAddOns.ts` is the one rule; the screen (`invoice-lines.tsx`) and the PDF both use it. Dead client code removed.
- **Tests.** `subscriptionAddOns.test.ts` "invoice lines are one rule".

### SUB-17 · add-ons and legacy plans
(a) The capacity message now names the three real ways forward (upgrade, ask RIVET support, free capacity) in en and ar. (b) and (c), retiring add-ons and legacy plans, are owner decisions and need a production count of affected gyms; not queried.

### SUB-18 · month drift and per-gym fan-out
- **Changes.** `organizations.billingAnchorDay` (optional) is set on first payment and on operator plan changes; `termEnd` returns to the 31st after February. Existing gyms have none and behave as before. Fan-out per gym belongs to REL (`reconcileTick`).
- **Tests.** `subscriptionTerm.test.ts` "billing anchor day".

### SUB-19 · superseded quotes
- **Changes.** The gym's invoice list hides a void upgrade quote that was never paid (server and mock); an open one is labelled "Upgrade quote".

## Tests run

| Command | Result |
|---|---|
| `python3 docs/arabic/verify-lock.py` | Pass, revision 607 |
| `npx tsc --noEmit -p .` (apps/web) | No errors in files this work touched. Four errors remain in other agents' in-flight files: `convex/health.ts` (2), `convex/operationalEmail.ts` (1), `src/lib/mock/MockGymOSApi.ts` line 4196 (`gym_application` audit entity type) |
| `npx vitest run` on 18 convex billing and platform files (including `polar`, `platformCommerce`, `subscriptionReconciliation`, `subscriptionTerm`, `subscription-payment-review`, `upgrade-invoice-evidence`) | 159 passed |
| `npx vitest run convex/subscriptionAddOns.test.ts convex/platformCommerce.test.ts` | 8 and 23 passed |
| `npx vitest run src/lib/mock src/lib/i18n src/lib/platform src/app/platform/billing src/features/billing src/features/settings/subscription-section.test.tsx` | 467 passed |
| `npx eslint` on the changed files | Clean |

Use `--testTimeout=90000` when the machine is busy. A first run of `subscription-section.test.tsx` failed twice under load and passed on a quiet machine. No Playwright or dev server was started.

## Assumptions and cautions

- New Arabic copy follows `docs/arabic/STANDARD.md`: `RIVET` in Latin, Latin digits. Polar is not named in Arabic (the allowlist has no Polar entry), so the Arabic card-review text says "the card payment provider". The new Arabic strings need the founder read.
- Policy constants sit in `subscriptionTerm.ts`: `RETURNED_CLAIM_GRACE_DAYS = 3` (owner decision), `SUBMITTED_CLAIM_HOLD_MAX_DAYS = undefined` (today's value; changing it needs a policy sign-off).
- A voided or flagged state is only detectable going forward; no existing production data was inspected.

## Unverified leads

- **Tax line on manual invoices.** Not a code defect to fix here: whether tax applies is an accountant's question. No tax line is added unless `BRAND_LEGAL.taxNote` is set.
- **Polar webhook retry and disable behaviour.** Still unchecked (no web access in this pass). The code no longer depends on it: a settlement that cannot apply does not throw, and `reconcileCardOrders` replays missed orders.
- **`cardTrialDays` landing after the boundary.** Not a defect: `cardLockoutAt` counts the 3 days from Polar's period end when it is up to a day late.
- **Gyms in `trial`.** Not dead code: the operator can still set `trial` (`platform.gym.update`), so the branches stay.
- **No support case when a suspended gym pays.** Not a defect: the claim is in the operator queue with a notification, the gym sees "We are checking your payment", and a correction request does open a case for a suspended gym.
- **Owner who left a locked gym.** Not a defect: the last active owner cannot be removed or demoted (`domain.ts`, "A gym needs at least one owner").

## Second review of the billing code

- Fixed: an older unpaid plan-change invoice hid the workspace warning about the unpaid renewal (`billingNotice`, mock too).
- Fixed: paying after suspension voided an older renewal that held a card charge waiting for review.
- Fixed: the "fee waived after a card payment" operator alert had no Arabic.
- Not changed, for the owner: a suspended gym with an older unpaid `change:` invoice is offered that one first; paying it reopens the gym and the next hourly run suspends it again for the unpaid renewal (tied to SUB-04). Paying a non-renewal invoice leaves the fee on the renewal (the operator can waive it). A renewal voided by a restart can leave its old returned-payment support case "waiting".

## Read first

`convex/subscriptionTerm.ts` (policy constants, `enforcementHold`, `accessEndsAt`), `convex/subscriptionReconciliation.ts` (`alertVoidedCycle`, `holdSuspensionForReview`, `suspendForBilling`), `convex/polar.ts` (`applyOrder`, `reconcileCardOrders`), `convex/domain.ts` (`settlePlatformInvoicePayment`, `settlementBlocker`), `convex/platformCommerce.ts` (`billingNotice`, `clearCardReview`), `src/app/platform/billing/payment-confirmations.tsx`.

## Before release

Deploy the Convex backend before the frontend (`pnpm convex:deploy`; the new `billingAnchorDay` field and the `card_review_clear` operation must exist first). Then, in the Polar sandbox, exercise `reconcileCardOrders` with a missed webhook.
