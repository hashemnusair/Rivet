# FIN results: what was done per finding

Source: [FIN.md](./FIN.md). Date: 2026-12-19. All changes are **uncommitted** in the shared checkout.
Not done by design (per the brief): no commit, no deploy, no production action, no `pnpm convex:codegen`, no edits to `CURRENT_STATE.md`, `FRONTEND_HANDOFF.md` or `docs/12…`. FIN-12 belongs to SEC.

Arabic prerequisites: `docs/arabic/README.md`, `STANDARD.md`, `DECISIONS.md` read in full; `IMPLEMENTATION_PLAN.md` only partly read. `python3 docs/arabic/verify-lock.py` → PASS (revision 607, 247 agreements). Every new English string has an Arabic twin in the same change, using the standard terms (المبلغ المتبقي, رصيد الصندوق المتوقع, ترحيل إلى الدفاتر, التحصيلات, استرداد المبلغ).

All paths are under `apps/web/` unless stated.

## Summary

| ID | Status |
|---|---|
| FIN-01 | Done, tested |
| FIN-02 | Done, tested (server-returned `expectedCash` skipped) |
| FIN-03 | Done; covered by updated snapshot; owner decision open (frozen) |
| FIN-04 | Done (this month); covered by updated snapshot; owner decision open (month vs range) |
| FIN-05 | Done, unit and integration tested; Reports CSV merge not done (part of the FIN-14 decision) |
| FIN-06 | Done (field hidden); owner decision open (tax on receipts) |
| FIN-07 | Done, tested; owner decision open (manager timezone) |
| FIN-08 | Option (c) done, tested; owner decision open (auto-post vs beta) |
| FIN-09 | Done, tested |
| FIN-10 | Done for shift reads and daily reconciliation inputs; bench cases added |
| FIN-11 | Partly done: the bounded reads are fixed; redesign items listed below |
| FIN-12 | Skipped: SEC owns it |
| FIN-13 | Done |
| FIN-14 | Only the two small safe items; merge list needs owner approval |
| FIN-15 | Done: large downloads are collected in parts |

## FIN-01 Shift close with negative expected cash
- `convex/domain.ts`: new `shiftCashInput()` validates `openingFloat` / `countedCash` (integer, ≥ 0, gym currency; reuses `apiErrors.nonNegativeAmount`, so no new Arabic string). `shifts.open` / `shifts.close` use it. `shifts.close` stores `expectedCash` with `signedMoney`, so refunds larger than the drawer close with a pending variance.
- Tests (`convex/domain.cash-drawer.test.ts`): close with refunds above cash → `expectedCash −2000`, variance 2000 pending; fractions, negatives and a foreign currency rejected.
- Not changed: the shift dialogs already render a signed money value. I did not open a browser to check the look.

## FIN-02 Reception "Expected cash"
- New `src/features/finance/expected-cash.ts` (`expectedCashMinor`, `authoritativeExpectedCash`) is the one client copy. `shift-dialogs.tsx` re-exports it; `reception-dashboard.tsx` and `payments/shifts/page.tsx` now use it.
- Test: `src/features/finance/expected-cash.test.ts` (4).
- Skipped: returning `expectedCash` from `shifts.current` (the "better" option). It touches shared types and the mock; the three screens now agree through one helper.

## FIN-03 Active members per branch
- `convex/invariants.ts`: `countsAsActiveSubscriber(status)` = active | expiring | frozen (the Plans-page rule). `dashboardData` counts a member only when `member.status === "active"` and they hold a membership in those statuses. The mock imports the same helper.
- Test: `convex/__snapshots__/domain.dashboard-history.test.ts.snap` updated deliberately (branch `activeMembers` 7→6 and 4→3, the expired member is no longer counted). No separate named assertion was added.
- **Open decision:** is a frozen member "active" on the dashboard? Implemented as yes, to match Plans.

## FIN-04 Sales team table
- `dashboardData` leaderboard: `revenueCollected`, `newSales`, `renewals`, `leadsConverted`, `followUpsCompleted` now cover the tenant-local current month. Column header is now "Collected before refunds" (`dashboard.owner.collectedBeforeRefunds`, en + ar). The table was already titled "this month".
- Test: same snapshot. Sami Sales' `newSales` 8→0, `renewals` 1→0 and `followUpsCompleted` 1→0 because those sales were last month.
- **Open decision:** this month, or the dashboard's selected range? Implemented as this month.
- Note: `overdueFollowUps` was already filled from the queue.

## FIN-05 One meaning of "owed"
- `src/lib/analytics/operational-reports.ts`: `collectionsReport` counts only open, non-void, non-refunded charges due today or earlier as owed; later ones go to the new `notDueYetMinor`. `convex/analyticsReports.ts` and the mock pass `dueDate`, `status` and the tenant-local today.
- UI: new "Not due yet" tile and CSV row; "Unpaid now (due today or earlier)". The Reports Overview CSV section is titled "Overview, as of {date}" (it holds today and this-month rows). en + ar in `reportsWorkspace`.
- Tests: `src/lib/analytics/operational-reports.test.ts` ("collections: money owed"), Arabic render fixture updated.
- Round 3: `convex/domain.owed-consistency.test.ts` checks that Dashboard, Collections and the Unpaid download agree, for the gym and per branch. It found that Collections put a charge under the branch that sold it, not the member's home branch; fixed in `analyticsReports.ts` (period "charged" still follows the sale branch).
- Round 3: Collections and Controls now read payments by business date (like the Dashboard), not by entry time. The daily totals on Cash shifts showed "Discounts" as always 0; fixed. A refund no longer counts its sale's discount again in shift or daily totals (server and mock).
- **Not done:** the Reports CSV merge. The Reports file also holds a summary block that Downloads does not, so removing it is the owner's choice (FIN-14).
- Policy applied is the one FIN.md recommends (owed excludes not-yet-due). Confirm with the owner.

## FIN-06 "Sales tax" setting
- Field, state and validation removed from the Receipts section (`settings-sections.tsx`). Only prefix and footer are sent; a stored `taxRatePercent` is untouched. Section is now "Receipts" / "وصولات الدفع"; tax removed from search keywords, `convex/navigationCatalogue.ts`, the en/ar navigation catalogues and `src/lib/i18n/navigation-keywords.ts`.
- Tests: `settings-arabic.test.tsx` rewritten (no tax field, footer preserved, no `taxRatePercent` sent); `e2e/workflow-pass-6.spec.ts` labels updated (not run).
- **Open decision:** must receipts show tax at launch, and inclusive or on top?

## FIN-07 Settings validation
- `convex/domain.ts`: `validatedOrganizationPatch` (name ≤120, prefix 1–10, footer ≤1000, real IANA timezone, locale and default language en/ar, tax 0–30 finite) checks only values that change. `validatedPaymentMethods` allows known unique keys, label ≤40, boolean flags, and requires `cash` to stay listed. The audit `before` now holds every changed key.
- UI: confirm dialog on timezone change (`settingsCore.timezoneChangeTitle/Body/Confirm`, en + ar).
- Tests: new `convex/domain.settings-validation.test.ts` (4).
- **Open decisions:** may a manager change the timezone (per the verifier, only the owner can by default); whether `cash` may be switched off (left as is: it must stay listed, its enabled state is untouched).
- New English server messages have no `apiErrors` keys, so they show the generic validation text in Arabic. Add keys later if wanted.

## FIN-08 Bookkeeping reachability (option c)
- Server (`convex/accounting.ts`): `listSourcePostings` filters by status on `by_organization_status` and builds views only for the requested page. New `accounting.source.post_ready` / `finance.source.post_ready` (`postReadySources`): up to 50 ready sources per call, each posted with a source-derived idempotency key, closed months skipped, audit `accounting.source.post_ready`, returns `{posted, notPosted, skippedClosedPeriod, moreReady}`.
- Client: `postReadyAccountingSources` in types, `GymOSApi`, `ConvexGymOSApi` and the mock. `management-ledger-workspace.tsx` sends the status to the server, pages through 100 per page, shows real counts from server totals, and has an "Add all ready items ({count})" button that loops until nothing is left. Activity-log label `accountingSourcePostReady` added. en + ar in `ledgerWorkspace` and `activityLog`.
- Tests: `convex/accounting.test.ts` (22 pass), including 121 ready payments cleared in batches of ≤50, a repeat run posting nothing, branch forbidden, and a closed month skipped. No mock-level test for the new method.
- Kept: the test that refresh does not auto-post still passes.
- **Open decision:** auto-post by default (option b) or sell Bookkeeping as manual/beta (option a)?
- Not done: the refresh button still sends no date range (FIN-11).

## FIN-09 CSV prefix
- `src/lib/exports/csv.ts`: the apostrophe is skipped for plain signed numbers (`^[+-]?\d+([.,]\d+)?$`), which also covers `+962…` phones. `=`, `@` and anything with letters keep it.
- Tests: `csv.test.ts` (11), `convex/domain.exports.test.ts` (8).

## FIN-10 Shift reads
- `shiftTotals` reads payments through the `occurredAt` index from the shift's open date to today (falls back to the old read only on an invalid date) and reads discounts from the charges of those payments, not all charges.
- `convex/domain.hot-paths.bench.test.ts` has new cases `shifts.list`, `shifts.current`, `reconciliation.daily`. The bench is opt-in (`RIVET_DASHBOARD_BENCH`) and **was not run**.
- Known edges: a payment stamped to a shift but dated more than two days before it opened would be missed; `findOpenShift` and `shifts.current` still read all shift records (a few per day per branch); `shifts.close` was not added to the bench because it needs an open shift.

## FIN-11 Other whole-history reads: partly done
Fixed, with the same output:
- Activity log and `approvals.list`: already bounded in the tree. Audit download: paged (FIN-15).
- CRM funnel reads only lead-linked events. Renewal forecast reads only terms ending today or later (new index `by_organization_type_end`).
- Supplier reconciliation reads only received stock (new index `stockMovements.by_organization_type`). One product's stock history reads only that product.
- Recognition scan (used by refresh and every statement) no longer does one lookup per membership, and reads no memberships when no deferred sale exists.
- Downloads: only files up to 150 KB are stored on the job.
- Branch statements now say when whole-gym entries are left out.

Left, with the proper fix:
- Statements read all postings and journal entries: balances are cumulative. Fix: monthly balance snapshots.
- Statements and Bookkeeping refresh check every source one by one, and refresh reads all payments and memberships. Convex limits will be reached on a long history. Fix: project sources as they are written, or refresh in scheduled batches by month.
- Retention reads all memberships: cohorts need each member's first ever term. Fix: store the first start date on the member.
- Reports overview totals stop at 1,000 rows (a note is shown). Fix: a server totals query with the method and branch breakdowns.
- Download history reads every past job's metadata. Fix: a separate export jobs table with an index by requester.
- Stock history without a product filter counts all movements for its page total. Sale cost (`inventoryCostBasis`) reads all movements of that product and branch: fix with a running average on the balance.

## FIN-12
Skipped on purpose: SEC owns the `users` scans.

## FIN-13 Dead dashboard fields
- Removed `alerts`, `funnel`, `expiredUnactioned` from `dashboardData`, `DashboardData` (`src/lib/domain/types.ts`) and the mock; deleted `LeadFunnel` and the keys `dashboard.chart.funnelNote` and `deskCompletion.dashboard.charts.funnelAria` (en + ar).
- Tests updated: crm-integrity, permission-hardening, finance-lifecycle, dashboard-history (+ snapshot), `MockGymOSApi.test.ts`, `ConvexGymOSApi.test.ts`.
- Side effect: the AI chat summary (`src/lib/ai/chat/compact.ts`) read `value.alerts`; it now finds nothing there. No error.

## FIN-14 Small safe items only
- "Back to statements" on `/finance/controls` is now translated (`ledgerWorkspace.backToStatements`) and its arrow flips in RTL.
- "Activity log" uses the `History` icon so it no longer shares one with "Statements".
- **Open decision:** the merge and rename list (Reports vs Downloads CSV, Controls naming, hiding minor reports, merging settings pages) is not touched.

## FIN-15 CSV size caps
- `exports.request` reads one page. A small file is stored as before. Otherwise the job is marked `inParts` and the new query `exports.page` returns one bounded part at a time (150 members or leads, 500 other records); the screen joins them into one CSV. Kind, filters and language come from the audited job; permission, branch and 24-hour expiry are checked on every part. No row or size cap remains.
- Member and lead parts read only those people's records.
- A large job shows "Large file" instead of a row count (en + ar).
- Tests: `domain.exports.test.ts` (2,101 payments, an oversized Arabic member file, every dataset).
- Release note: deploy Convex (new query and indexes) before the frontend.
- Not measured against a real 3,000-member data set, and no browser check.

## Checks run
- Passed: cash-drawer (4), settings-validation (4), exports (8), `csv.test.ts` (11), `expected-cash.test.ts` (4), `accounting.test.ts` (22), analytics unit tests, `domain.dashboard-history.test.ts` (via a temporary copy with a longer timeout, then removed), crm-integrity, permission-hardening, finance-lifecycle, `settings-arabic.test.tsx` (12), `messages.test.ts`, dashboard feature tests, ConvexGymOSApi/Mock tests, reports, finance and shell groups.
- ESLint on the touched files: clean after removing two unused imports.
- `tsc --noEmit`: clean for my files at the last full run; the errors left were in other agents' files (`gymApplications.ts`, `health.ts`, `operationalEmail.ts`, `platformInvoiceDocument.ts`, `payment-confirmations.tsx`, `domain.users-scan.test.ts`, two lines in the mock). A last run after the final small edits was started and may still be going.
- Failures seen that are not from this work: `subscription-section.test.tsx` (blob URL), 4 `activity-log` codes other than mine (`gym.owner_*`, `operational_email.resend`).
- Not run: Playwright and e2e (not asked, heavy), the opt-in bench.
- Under load, `domain.dashboard-history.test.ts` exceeds its 30 s limit and rewrites its snapshot file. Run it with a longer timeout and check `git diff` on the `.snap` after.

## Notes for the next agent
- The dashboard-history snapshot is intentionally changed. Review it, don't regenerate blindly.
- No new `convex/*.ts` module was added, so no codegen was needed. `convex/_generated/api.d.ts` shows as modified by others.
- Files to read first: `convex/domain.ts` (`shiftCashInput`, `validatedOrganizationPatch`, `dashboardData`, `shiftTotals`), `convex/accounting.ts` (`postReadySources`), `src/features/finance/expected-cash.ts`, `src/features/finance/management-ledger-workspace.tsx`, `src/lib/analytics/operational-reports.ts`.

Round 3 (2026-12-22): vitest only, on the touched and related files (exports, owed consistency, payables, analytics, management reports, accounting, cash drawer, mock API, permission and termination-export tests), all passing. No tsc, ESLint or browser run.

Unverified leads checked: branch revenue label already says "last 30 days"; `sessionDurationMinutes` is a fixed 60 with no editable field, so no setting is ignored; mock Sales team "leads converted" was all-time and now matches the server's month.
