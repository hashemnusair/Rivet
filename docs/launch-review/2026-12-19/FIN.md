# Money, reports and settings (FIN): pre-launch review

All paths are under /Users/eliashreish/Rivet2/apps/web unless stated. Line numbers are from the checkout on branch card-failed-wording on 2026-12-19. Nothing was run; every finding is from reading code.

## Verdict

Not ready as it stands, but close. Authorization, branch scoping, tenant-local dates on the dashboard and the CSV safety basics are good, and I found no cross-tenant data leak. What must happen first: (1) fix the day-close dead end where a cash shift cannot be closed once refunds and supplier cash exceed cash taken (FIN-01); (2) fix the numbers that disagree across screens (FIN-02 to FIN-05: drawer cash, branch "active members", sales-team columns, "unpaid"); (3) remove or make real the "Sales tax" setting, and validate organization settings on the server (FIN-06, FIN-07); (4) decide what to do with Bookkeeping, which requires a person to add every payment to the books one row at a time from a 100-row window (FIN-08, Pro plan only); (5) fix the CSV apostrophe that corrupts refund amounts and phone numbers in Excel (FIN-09). The whole-history reads (FIN-10 to FIN-12) are not a first-weeks risk for a new gym but are the first things to break at 6 to 12 months, and none of those paths are in the existing benchmark.

## Journeys traced

- **Dashboard numbers** (owner/manager/sales/reception): `src/features/dashboard/owner-dashboard.tsx`, `sales-dashboard.tsx`, `reception-dashboard.tsx` -> `api.getDashboard` -> `convex/domain.ts` `dashboardData` (13766-14215) -> `src/lib/dashboard/collections.ts` `dashboardRevenueSummary`. Traced "collected today", "collected this month", "unpaid", "active members" and the sales table.
- **Cash shift open / collect / refund / supplier payment / close / approve variance**: `src/app/(app)/payments/shifts/page.tsx`, `src/features/finance/shift-dialogs.tsx`, `src/features/dashboard/reception-dashboard.tsx` -> `domain.ts` `shifts.open/close/review/current` (13007-13050, 7506), `shiftTotals` (7979), `dailyReconciliation` (7988), `payables.ts` supplier cash.
- **Reports overview and the operational report tabs**: `src/app/(app)/reports/page.tsx`, `src/features/reports/overview-totals.ts`, `operational-reports.tsx` -> `convex/analyticsReports.ts` (`analytics.*`), `src/lib/analytics/operational-reports.ts`.
- **Bookkeeping and statements**: `src/features/finance/management-ledger-workspace.tsx`, `src/features/reports/management-ledger-home.tsx` -> `convex/accounting.ts` (`refreshSourceQueue` 1667, `discoverSourceCandidates` 1457, `postAccountingSource`), `convex/managementReports.ts` (`contextFor` 195-250), `docs/18_MANAGEMENT_STATEMENTS_FORENSIC_AUDIT.md`.
- **Exports**: `src/app/(app)/exports/export-center.client.tsx` -> `domain.ts` `exports.request` (10886), `staffExportRows` (5789), `csvFromRows` (5753), `src/lib/exports/csv.ts`; plus the Reports-page CSV in `reports/page.tsx`.
- **Settings > Organization / Receipts / Payments / Operational rules**: `src/features/settings/settings-sections.tsx` -> `domain.ts` `settings.organization.update` (13212), `settings.paymentMethods` (13226), `settings.operationalPolicies` (13261), `settings.brand.update` (13182).
- **Activity log**: `src/app/(app)/audit/page.tsx` -> `auditPage` (3485).
- **Navigation**: `src/components/shell/nav-config.ts`, `convex/navigationCatalogue.ts`.

## Findings

### FIN-01 A cash shift cannot be closed when refunds plus supplier cash exceed the opening float plus cash taken
- Kind: Fix before launch
- Confidence: Verified (by reading; not run)
- Where: `convex/domain.ts:13022-13026` (`shifts.close`); `money()` at 1278-1281; refund path 12915-12932; `shifts.open` 13007-13014.
- What is wrong: `shifts.close` computes `expected = openingFloat + cashPayments - cashRefunds - supplierCashPayments + supplierCashReversals` and then stores `expectedCash: money(expected, ...)`. `money()` rejects negatives ("Money must be a non-negative integer amount."). A cash refund is recorded against whatever shift is open at the refund branch (12928 `findOpenShift`), not the shift that took the payment. So: yesterday a member pays 30 JOD cash; today the desk opens a shift with a 10 JOD float, refunds the 30 JOD in cash, no cash sales. Expected = 10 - 30 = -20, close throws VALIDATION_ERROR. The same happens when a supplier is paid more cash from the drawer than it holds. `shifts.open` and `shifts.close` also read `openingFloat` / `countedCash` with bare `amountOf(...)` (no integer or sign check), so a hand-built API call can store fractions or negatives.
- Who is affected: the front desk at day end; the shift stays open, the next shift cannot be opened (`SHIFT_ALREADY_OPEN`), the manager has no way to correct it.
- Proposed change: in `shifts.close` use `signedMoney(expected, ...)` for `expectedCash` (variance already uses it); confirm the UI (`shift-dialogs.tsx` close dialog, shifts page, reception strip) renders a negative expected value sensibly. In `shifts.open` / `shifts.close` validate `openingFloat` and `countedCash` with `money(amountOf(x), currency)` plus a currency check. Add a test to `convex/domain.cash-drawer.test.ts`: open with float 1_000, refund 3_000 cash against a closed shift's payment, close with counted 0 -> closes with a pending variance.
- Owner decision needed: no.
- Size: S
- How to verify: the new vitest case above; also `domain.money-staff-matrix.test.ts` still passes.
- Verification: Confirmed
- Verifier notes: shifts.close (domain.ts:13022-13026) builds expected from float + cash - refunds - supplier cash and passes it to money(), which rejects negatives (1278-1281, isValidMinorUnit in invariants.ts:24); refunds are stamped to the currently open shift, so the described scenario fails. No existing test in domain.cash-drawer.test.ts covers it. Proposed change is correct.

### FIN-02 Reception dashboard "Expected cash" ignores cash paid to suppliers
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/features/dashboard/reception-dashboard.tsx:74-81`; correct versions at `src/features/finance/shift-dialogs.tsx:129-135` (`authoritativeExpectedCash`) and `src/app/(app)/payments/shifts/page.tsx:204`; server formula `domain.ts:13022`.
- What is wrong: the dashboard computes `openingFloat + cashPayments - cashRefunds` only. The shifts page, close dialog, reception strip and the server all subtract `supplierCashPayments` and add `supplierCashReversals`. Four copies of one rule; one is wrong.
- Who is affected: a receptionist or manager who pays a supplier from the drawer (Growth plan and up) sees a higher "Expected cash" on the dashboard than on the close dialog, and may count to the wrong number.
- Proposed change: make `reception-dashboard.tsx` call `authoritativeExpectedCash(shift.data.shift, shift.data)`; make the shifts page line 204 use the same helper. Better: return `expectedCash` from `shifts.current` (server already has the formula) and delete the client copies.
- Owner decision needed: no.
- Size: S
- How to verify: extend `reception-dashboard` unit test (or add one) with a shift that has supplier cash and assert the dashboard equals the close dialog.
- Verification: Confirmed
- Verifier notes: reception-dashboard.tsx:73-80 omits supplierCashPayments and supplierCashReversals; shift-dialogs.tsx:129-135 and payments/shifts/page.tsx:204 include them. Note the shifts page copy is already correct, just a duplicate formula, so only the dashboard line is wrong.

### FIN-03 Dashboard "active members" per branch counts expired members
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:13886` (`activeMembers: branchMembers.filter((member) => member.status === "active").length`); displayed by `src/features/dashboard/charts.tsx:30` (`dashboard.chart.activeMembers`); the mock does it correctly at `src/lib/mock/MockGymOSApi.ts:5962-5966`; the plans page uses live memberships (`domain.ts:3043-3048`).
- What is wrong: `member.status` is a record state (`active | inactive | archived`) and nothing sets it to `inactive` automatically (no match in `convex/membershipJobs.ts` or `domain.ts` besides check-in decisions). So every non-archived member counts as "active" for ever, including people whose membership ended a year ago. The mock only counts members with a usable current membership, so the preview shows a different number from production.
- Who is affected: the owner reads "Branch A: 612 active members" in Collected by branch while the Plans page shows 340 active subscribers.
- Proposed change: count members whose current membership status (`statusOfMembership(...)`) is one of `active | expiring | frozen` (the same set `toPlan` uses at 3047), one rule in a shared helper used by dashboard, plans and the mock. Add the case to `convex/domain.dashboard-history.test.ts`.
- Owner decision needed: yes. Is a frozen member "active" for the dashboard? (Plans page counts frozen as active.)
- Size: S
- How to verify: new assertion: one member with an expired membership is not counted; snapshot in `convex/__snapshots__/domain.dashboard-history.test.ts.snap` updated deliberately.
- Verification: Confirmed
- Verifier notes: domain.ts:13886 filters branchMembers by member.status === "active"; no job or mutation sets a member to inactive on expiry (membershipJobs.ts:103 only reads it), while MockGymOSApi.ts:5962-5966 also requires a usable current membership. Line 13886 is the exact line.

### FIN-04 Owner Sales team table mixes "this month" money with all-time sale counts
- Kind: Fix before launch
- Confidence: Verified
- Where: `convex/domain.ts:13891` (`leaderboard`): `revenueCollected` is filtered to the current month, but `newSales: memberships.filter((m) => m.soldById === id && !m.previousMembershipId && !m.migration).length` and `renewals: ... Boolean(m.previousMembershipId)` have no date filter. Columns shown at `src/features/dashboard/owner-dashboard.tsx:157-170` ("Collected", "New members", "Renewals") with no period label. `leadsConverted` and `followUpsCompleted` are also all-time.
- What is wrong: after three months the "New members" column is a lifetime total next to a monthly "Collected" figure. Also `revenueCollected` is gross of refunds, while the header KPI beside it shows refunds and net.
- Who is affected: an owner using the table to judge or pay staff.
- Proposed change: filter memberships (by `createdAt` tenant-local month, using `businessDate`), conversions and completed follow-ups to the current month, like `revenueCollected`; subtract the salesperson's refunds or label the column "Collected (before refunds)"; add "This month" to the table title. Same fix feeds `sales-dashboard.tsx` "converted leads".
- Owner decision needed: yes. Should the table be this month, or the dashboard's selected range?
- Size: S
- How to verify: extend `domain.dashboard-history.test.ts`: a sale last month by user A must not count in this month's `newSales`.
- Verification: Confirmed
- Verifier notes: domain.ts:13891 filters revenueCollected to the current month but newSales, renewals, leadsConverted and followUpsCompleted use all-time arrays; owner-dashboard.tsx:150-170 shows them side by side. Also overdueFollowUps is hard-coded to 0 in that same object, which the table renders as a real column.

### FIN-05 "Money owed" has three definitions
- Kind: Fix before launch
- Confidence: Verified
- Where: Dashboard "Unpaid" and `/reports` Overview tile use `collectibleOutstandingValue` (`domain.ts:520`, only charges due today or earlier, void/refunded excluded). Reports > Collections "Outstanding now" is `convex/analyticsReports.ts:236-241` -> `src/lib/analytics/operational-reports.ts:452-454`, which sums every charge's `outstandingAmount` including charges not yet due (upcoming renewal charges). The "Unpaid member balances" download (`domain.ts:5878-5900`) also includes not-yet-due charges but flags them in a "Collectible now" column.
- What is wrong: same words ("still owed", "unpaid") give different totals on tabs of the same page. Related: the Reports CSV (`reports/page.tsx:150-163`) puts "Revenue today / this month" rows (always now, not the chosen range) at the top of a file named for another date range.
- Who is affected: an owner comparing Dashboard Unpaid with the Collections tab; a gym with scheduled renewal charges will see Collections higher.
- Proposed change: pick one: use `collectibleOutstandingValue` in `analytics.collections` (needs `today` and `dueDate`), and show "Not due yet" as a separate figure. In the Reports CSV label the "today/this month" rows "As of <date>" or drop them.
- Owner decision needed: yes. Should "owed" ever include charges that are not due yet? (Recommended: no, show them separately.)
- Size: S
- How to verify: a test with one due and one future-dated charge: Dashboard, Collections and Unpaid download agree.
- Verification: Confirmed
- Verifier notes: analyticsReports.ts:236-241 feeds every charge to collectionsReport, which sums Math.max(0, outstandingMinor) with no due-date or void/refunded filter (operational-reports.ts:452-454), while domain.ts:520-527 collectibleOutstandingValue excludes both. The docstring says 'deliberately separate from period activity', which is about the date range, not about due dates.

### FIN-06 "Sales tax" setting has no effect
- Kind: Fix before launch
- Confidence: Verified
- Where: field at `src/features/settings/settings-sections.tsx:1042-1089`; copy "Enter 0 if receipts should not show a tax line." (`src/lib/i18n/messages/en/settingsCore.ts` text119); stored at `domain.ts:13214`; passed into receipt payloads (`domain.ts:3433, 3453, 4381, 4423`, `convex/operations.ts:909, 1092`) but no component or PDF reads `taxRatePercent` (grep over `src/app`, `src/components`, `src/features` finds it only in settings, types and mocks).
- Who is affected: a gym enters 16% expecting tax on receipts; receipts print none. In Jordan that is a compliance-looking promise the product does not keep.
- Proposed change: either render a tax line on member and retail receipts and PDFs (tax-inclusive vs exclusive is then an owner decision), or hide the field for launch and drop the sentence. Cheapest: hide the field and remove it from `settings.receipts` search keywords and `navigationCatalogue.ts` ("Receipts & tax" -> "Receipts").
- Owner decision needed: yes. Are receipts required to show tax at launch? If yes, tax-inclusive or added on top?
- Size: S to hide; M to implement.
- How to verify: no UI path accepts a tax rate that the receipt then ignores.
- Verification: Confirmed
- Verifier notes: taxRatePercent is only referenced in src/features/settings/settings-sections.tsx and src/lib/domain/types.ts under src (no receipt component or PDF reads it), and the hint 'Enter 0 if receipts should not show a tax line.' exists (settingsCore.ts:125). Hiding the field is the right cheap fix.

### FIN-07 Organization and payment-method settings are barely validated on the server
- Kind: After launch (was: Fix before launch; see verifier notes)
- Confidence: Verified
- Where: `convex/domain.ts:13212-13225` (`settings.organization.update`), `13226-13234` (`settings.paymentMethods`); schema `convex/schema.ts:239-245` (`timezone: v.string()`, `taxRatePercent: v.optional(v.number())`).
- What is wrong: the only server check is the phone calling code. Name, `timezone`, `locale`, `defaultLanguage`, `taxRatePercent` (UI limits 0-30, server none), `receiptPrefix`, `receiptFooter` are stored as sent. `todayIn` and the report helpers swallow a bad timezone and silently fall back to UTC (`domain.ts:1195-1206`, `managementReports.ts:79-91`), so one bad value makes every "today" and "this month" wrong with no error. `settings.paymentMethods` stores `input.paymentMethods ?? input` verbatim, so a malformed call can remove `cash` or set odd keys. The audit row's `before` omits `timezone`, `locale`, `receiptPrefix`, so a timezone change cannot be traced. Changing the timezone moves every dashboard, report and export day boundary retroactively and nothing warns the owner.
- Who is affected: owner/manager with `settings.manage` (a manager can change the timezone of the whole gym); wrong "today" totals for every user.
- Proposed change: validate with `Intl.DateTimeFormat` for timezone, allow-list `locale` and `defaultLanguage`, bound `taxRatePercent` 0-30, cap string lengths (`src/lib/domain/input-limits.ts` `TEXT_LIMITS` exists), require `cash` present and enabled in payment methods, put every changed key in `before`. Show a confirm step on timezone change ("Totals for past days will move"). Consider owner-only for timezone and currency-like fields.
- Owner decision needed: yes. Should a manager be allowed to change the timezone?
- Size: M
- How to verify: new cases in `convex/domain.text-bounds.test.ts` and `domain.update-allowlist.test.ts`: bad timezone, tax 500, empty payment methods all rejected; audit `before` contains every changed key.
- Verification: Partly right
- Verifier notes: The server gaps are real (domain.ts:13212-13234 stores timezone, locale, taxRatePercent and paymentMethods unchecked). But the MANAGER role excludes settings.manage (permissions.ts:53), so only the owner can call it by default, and the UI timezone control is a fixed three-city Select (settings-sections.tsx:103). So it needs a hand-built call or a custom role; the 'manager can change timezone' claim is wrong. Kind changed from Fix before launch to After launch; keep the timezone-change warning as the one cheap item.

### FIN-08 Bookkeeping requires adding each payment to the books by hand, 100 rows at a time
- Kind: Fix before launch (only matters for Pro plan gyms; they pay the most)
- Confidence: Verified
- Where: UI `src/features/finance/management-ledger-workspace.tsx:557` (`listAccountingSourcePostings({ page: 1, pageSize: 100, sort: "-occurredAt" })`, status filter applied client-side at line 475 on those 100); hint text `src/lib/i18n/messages/en/ledgerWorkspace.ts:92` ("Nothing goes into the books until someone adds it."); no bulk action (no match for add-all/bulk in the workspace or locale file); the refresh button sends no date range (`management-ledger-workspace.tsx:639`). Module is Pro/Enterprise only (`convex/workspaceModules.ts:60-80`).
- What is wrong: every sale, payment, refund, void and stock movement is a separate row that a person must "Add to books". A 1,000-member gym produces thousands a month. Only the newest 100 rows are reachable; older "Ready to add" rows cannot be found, so Income statement, Balance sheet and Cash flow stay incomplete, with only a warning. Revenue on the income statement (accrual, whole sale price at sale) will also not match the Dashboard (cash collected), by design, but nothing on the statement explains the gap.
- Who is affected: Pro owners expecting statements to be right after their first month.
- Proposed change: (a) cheapest and safest for launch: ship the three statements but mark Bookkeeping "beta" and hide the controls for gyms below a volume or until auto-posting exists; (b) real fix: auto-post `payment`, `refund`, `void` and `membership_sale/renewal` when the source is ready (the policy and idempotency keys already exist, `accounting.ts:1847` `postAccountingSource`), via a scheduled internal mutation per organization in small batches; keep manual review only for "needs setup" rows; (c) minimum: server-side status filter and paging in the queue so any row is reachable, and an "Add all ready items" action that posts in batches of about 50.
- Owner decision needed: yes. Auto-post by default, or sell Bookkeeping as manual/beta at launch?
- Size: L for (b), M for (c)
- How to verify: a gym with 300 ready payments can reach zero pending without clicking each; income statement revenue equals posted sources.
- Verification: Confirmed
- Verifier notes: management-ledger-workspace.tsx:557 requests pageSize 100 and the status filter is client-side (line 475); there is no bulk post action, and convex/accounting.test.ts:222 pins 'refreshes ... without auto-posting' so manual posting is the current design while the reachability limit is a real gap. Option (a) beta label or (c) server filter plus add-all is the realistic launch fix; (b) is too large for launch.

### FIN-09 CSV safety prefix puts a visible apostrophe on negative amounts and phone numbers
- Kind: Fix before launch
- Confidence: Verified
- Where: `src/lib/exports/csv.ts:19, 25-27` (`FORMULA_PREFIX = /^\s*[=+\-@]/`, applied to every cell); payment amounts are formatted strings (`domain.ts:5867` `"Amount": formatMinorUnits(...)` gives "-12.500" for refunds); phones such as "+962791234567" are exported in the members and leads downloads.
- What is wrong: Excel opening a CSV shows the leading apostrophe literally and treats the cell as text. Refund amounts become `'-12.500` (cannot be summed), Jordanian numbers become `'+96279...`. BOM and quoting are correct, and Arabic text opens correctly in Excel (UTF-8 BOM).
- Who is affected: the owner/accountant who downloads Payments and sums the Amount column; anyone importing the phone list elsewhere.
- Proposed change: in `csvCell`, skip the prefix when the value is a number or matches `^[+-]?\d+([.,]\d+)?$` (also allow `+` followed by digits only for phones); keep the prefix for anything with letters or `=`/`@`. Update `src/lib/exports/csv.test.ts` and `convex/domain.exports.test.ts`.
- Owner decision needed: no.
- Size: S
- How to verify: unit test: `csvCell("-12.500")` and `csvCell("+962791234567")` have no apostrophe; `csvCell("=1+1")` still does.
- Verification: Confirmed
- Verifier notes: csv.ts:19 and 25-27 prefix any cell starting with = + - @, so refund amounts like -12.500 and +962 phone numbers get a visible apostrophe; csv.test.ts only pins the =2+2 case, so a numeric exemption is safe to add. Keep the prefix for anything non-numeric, since the prefix itself is a deliberate injection guard (CURRENT_STATE.md:6572).

### FIN-10 Front-desk shift reads scan every payment and charge ever recorded
- Kind: After launch (do first; desk hot path)
- Confidence: Verified
- Where: `convex/domain.ts:7506-7512` (`shifts.current`) -> `shiftTotals` 7979-7986 (`paymentRecords` = all payments, then `chargeRecords` = all charges, to total discounts); `findOpenShift` 7839 reads all shifts; `shifts.current` is called from `reception/page.tsx:107`, `reception-dashboard.tsx:43`, `memberships/page.tsx:57`, `payments/shifts/page.tsx:83`, `shift-dialogs.tsx:159`. `shifts.close` calls the same.
- What is wrong: cost grows with total payment history, not with the shift. The 180-day benchmark (`convex/domain.hot-paths.bench.test.ts`, 19 operations, listed at lines 61-79) does not include `shifts.current`, `reconciliation.daily`, any `reports.*`, `analytics.*`, `accounting.*`, `operations.payables.*` or `exports.*`. Convex stops a transaction at 32,000 documents / 16 MiB (the bench's own note); a busy gym with ~1,000 payments a month gets there in roughly its second year, and this read runs on every desk screen.
- Proposed change: look payments up by shift (add `by_organization_shift` style index or use `recordsOccurredBetween(openedAt..now)` like the dashboard), compute discounts from charges linked by the shift's payments only, add `shifts.current`, `shifts.close`, `reconciliation.daily` to the bench cases.
- Owner decision needed: no.
- Size: M
- How to verify: the bench shows constant documents read as history grows.

### FIN-11 Other whole-history reads in my area
- Kind: After launch
- Confidence: Verified (reads); thresholds are estimates
- Where and what:
  - Activity log: `domain.ts:3485-3535` (`auditPage`) collects every audit event, maps all with a `db.get` per row for the branch id, then paginates; `approvals.list` (7622) and the audit download (5902) do the same.
  - Reports > CRM funnel: `analyticsReports.ts:256` reads `allRecords(ctx, actor, "timeline")`, the biggest table, to find activities of the period's leads (the dashboard already has `leadLinkedTimeline` for this).
  - Reports > Retention and Renewals: `analyticsReports.ts` `memberBranchIndex` + every membership.
  - Bookkeeping refresh: `accounting.ts:1457-1520` `discoverSourceCandidates` scans all payments, all memberships (twice), all purchase orders and stock movements in one mutation, then reads/writes per candidate (`1667-1727`); the button sends no date range. Statements: `managementReports.ts:205-211` collects all source postings and all journal entries on every report and then runs one line query per entry in range (`effectiveEntries`, 170-175); Convex allows 4,096 index ranges per transaction.
  - Supplier bills: `payables.ts:322-332` reads every purchase order and stock movement (one per retail sale) on each list.
  - Downloads: `domain.ts:10895` and `6897` read every previous `exportJob` including stored CSV bodies (up to 750 KB each, kept 24 h) on each request and list.
  - Reports overview totals come from at most 10 pages x 100 rows (`overview-totals.ts:4`); beyond 1,000 payments in the range the Collected tile silently understates (a note is shown, the tile is not marked).
- Proposed change: add a bounded date range and `take`/index reads to each; page audit server-side (filter by index on `occurredAt`/category first, map only the page); give `refreshSourceQueue` a default window (e.g. current and previous month) and run older ranges in batches; compute Overview totals on the server.
- Owner decision needed: no.
- Size: L (spread over several passes)
- How to verify: extend the bench to these operations after 12 months of seeded history; all stay under the Convex limits.

### FIN-12 Platform-wide `users` table scans on gym screens
- Kind: After launch
- Confidence: Verified
- Where: `convex/domain.ts:3205` (`toLeadSummaries`), `3275` (`userByPublicId`), `3286`, `3326` (`toTaskSummaries`), `7629` (`users.list`, Settings > Users), `13362` (`users.update`). All do `ctx.db.query("users").collect()` and then filter in memory. (The leads/tasks sites belong to the CRM reviewer; Settings > Users is mine.)
- What is wrong: the `users` table holds every account of every gym on the platform (staff and any member-portal accounts) and is read in full each time a gym opens its lead list, task list or user list. Cost and the 32,000-document ceiling grow with platform size, not with the gym. It does not leak other gyms' data (membership is checked per user), but it is the one read in my area that scales with other tenants.
- Proposed change: use `by_public_id` (exists, `schema.ts:1116`) or load only users from `organizationMemberships.by_organization` via `ctx.db.get(userId)`. Same for `users.update`.
- Owner decision needed: no.
- Size: S
- How to verify: `domain.user-access.test.ts` and lead/task list tests still pass; read counts independent of the number of other tenants.

### FIN-13 Dashboard computes things no screen shows
- Kind: Simplification
- Confidence: Verified
- Where: `convex/domain.ts` `dashboardData`: `alerts` (13894-13903, includes an `approvalDecisions` full read), `funnel` (13888), `kpis.expiredUnactioned` (13883); client `src/features/dashboard/charts.tsx:41-73` `LeadFunnel` is never imported (`grep LeadFunnel` finds only its own file); nothing renders `data.alerts` or `expiredUnactioned` (pending approvals are shown through `todayQueue` kinds `approval` and `cash_variance`). `alerts` also only looks at the 12 newest audit events, so an older pending approval would vanish from it anyway.
- Proposed change: delete `alerts`, `funnel`, `expiredUnactioned` from `dashboardData`, the `DashboardData` type, the mock and snapshot; delete `LeadFunnel` and its translation keys (`dashboard.chart.funnelNote`, `deskCompletion.dashboard.charts.funnelAria`). Keep `progressFactsByLead` only for `activeLeads` and `leadsConverted`.
- Owner decision needed: no.
- Size: S
- How to verify: `pnpm typecheck`, dashboard tests and snapshot updated; the dashboard bench reads fewer documents.

### FIN-14 Overlapping reports, exports and names (what I would cut or merge for launch)
- Kind: Simplification
- Confidence: Verified
- Where and what:
  - Two payment CSVs: Reports > Overview "Download" (`reports/page.tsx:130-190`, 13 columns, no row cap, no refund reason, includes a KPI block) and Downloads > Payments (`domain.ts:5855-5875`, 15 columns, 2,000-row cap, refund and void reasons). Keep Downloads; make the Reports button link to it with the range prefilled.
  - Overview's bottom table "Payments and refunds" repeats `/payments`; keep the tiles and the two breakdowns, replace the table with a link.
  - "Controls" is three things: Reports > Controls (refunds/voids/discounts trend), Activity log (`/audit`), and `/finance/controls` ("Financial controls" in the palette, "Bookkeeping" on the page, "Management ledger" in the sidebar section, "Statements" as the sidebar item). Rename: one word for the ledger area ("Accounts"), and call Reports > Controls "Refunds and discounts".
  - Reports > Renewals forecast, Reports > Retention and the Memberships/Follow-ups queues overlap; Reports > Collections repeats Dashboard "Unpaid" and the Payments ledger. For launch I would keep Overview, Peak hours, Collections and Controls and hide Classes, Retention, Renewals and CRM funnel behind a single "More reports" until a gym asks (they cost the most to compute and have not been benchmarked, see FIN-11).
  - Settings: merge "Payments" + "Receipts & tax" (two tiny pages about money at the desk) and "Notifications" + "Operational email" (two pages about what gets sent). Eighteen sections is a lot for non-technical staff.
  - Small: `src/app/(app)/finance/controls/page.tsx:13-14` has hard-coded English "Back to statements"; "Statements" and "Activity log" share the `ScrollText` icon (`nav-config.ts`).
- Owner decision needed: yes. Approve the merge list.
- Size: M
- How to verify: sidebar, command palette entries in `navigationCatalogue.ts` and `docs/22_PLAIN_LANGUAGE_GUIDE.md` wording agree; no dead route.

### FIN-15 Download size caps will refuse real gyms
- Kind: After launch
- Confidence: Verified
- Where: `domain.ts:5753-5772` (`csvFromRows`: first 2,000 rows only, and the whole file must be 750,000 bytes or less because the CSV is stored in one document); failure copy at 10911 ("Narrow the date, branch, or search filters").
- What is wrong: a Pro gym (up to 1,000 members) with Arabic names and long notes can exceed 750 KB for the member directory with no filter that helps (filters are date/branch/search); a Payments ledger over 2,000 rows needs date slicing by hand. The failure is clear and safe, but the owner then has no way to get the file.
- Proposed change: chunk the CSV into several stored parts, or build it in a scheduled action into file storage, or raise the cap with the 1 MiB document limit in mind; for members offer "Download by branch/created month".
- Owner decision needed: no.
- Size: M
- How to verify: export 3,000 payments and 1,000 Arabic members successfully.

## Unverified leads

- `convex/operations.ts` (2,005 lines), `src/features/operations/*`, `src/features/branch-ops/*`: only read for date handling and permissions; I did not trace stock, purchase order, equipment or maintenance journeys end to end. Check that stock-movement writes on every retail sale are cheap and that `operations.*` lists do not read all history (FIN-11 shows the payables list does).
- `src/features/settings/operational-settings-sections.tsx`: the entry, membership, freeze, referral, retention and class-booking fields all have a reader in `domain.ts`/`classes.ts` (I grepped each), but I did not confirm each reader changes behaviour (e.g. `personalTraining.sessionDurationMinutes` is set at 231 and 2481, but I found no reader that uses it to size a PT booking).
- Settings > Roles & permissions editing, Users invite flow and Agreement section are not in this pass beyond the `users.list` scan.
- Mock vs Convex parity for dashboard numbers: FIN-03 is a known divergence; the leaderboard, `branchRevenue.collected` window (dashboard range, 30 days, not the month) and `outstandingTotal` in `MockGymOSApi.ts` should be diffed against `dashboardData` after the fixes.
- `branchRevenue.collected` (`domain.ts:13886`) uses the 30-day range gross of refunds, shown under "Collected by branch" beside the calendar-month KPI; the panel label does not say "last 30 days" in the code I read. Check the translation text for `dashboard.owner.collectedByBranch`.
- Branch-scoped manager statements exclude organization-level (unattributed) journal entries by design (`managementReports.ts:129-141`), so their totals will not equal the owner's; confirm that this is explained on screen.
- The accounting recognition candidate scan (`accounting.ts:1480-1520`) is legacy-only (deferred policy v1) but still reads all memberships and does a source lookup per membership on every refresh.

## What looked solid

- Dashboard dates: `dashboardData` anchors today, month, previous month, check-ins and new members to the gym's timezone through `businessDate`/`todayIn`; exports use `instantFallsInTenantDateRange`; the audit filter does too; checklists use `localToday`. The accounting ledger posts with tenant-local `postingDate` (`accounting.ts:236`).
- Refunds, voids and discounts: the dashboard, reports overview, collections report, shift totals, daily reconciliation and exports all exclude voided payments and treat `payment` + `retail_sale` as collections and `refund` separately; the Owner dashboard shows gross, refunds and net together. Voids patch status instead of adding a "void" row, so no double count.
- Authorization: dashboard money is zeroed for roles without `reports.financial.read` (`domain.ts:14014-14028`); every export checks a kind-specific permission and branch access (`requireExportPermission`, `exports.request`); export history is filtered to the requester; payables use `requireOperations`; shift variance approval blocks self-approval except the owner; brand changes are owner-only with logo ownership checks; zones validate code, name and capacity.
- Branch filters: dashboard tasks fall back to the member's/lead's branch (comment at 13823), `inScope`/`lineInScope` stop selected-branch actors from reading org-level journal entries, analytics `resolveBranchScope` rejects unlisted branches.
- CSV: UTF-8 BOM, CRLF, correct quoting, Arabic locale labels and dates, formula injection guard (apart from FIN-09), 24-hour body expiry with an hourly purge cron.
- Operational policies are validated on the server (`validatedOperationalPolicies`, `domain.ts:2362-2483`) and each setting has a reader.
- The management-ledger invariants (balanced entries, idempotency keys, reversal links, closed periods) match docs/18 and are well covered by tests; the plan gate limits the whole area to Pro and Enterprise.
