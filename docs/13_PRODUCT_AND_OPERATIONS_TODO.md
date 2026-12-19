# RIVET product, engineering, and operations backlog

> Historical checklist. Use the [launch checklist](12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md#launch-checklist) for current release gates.

## Finalisation list — 6 November 2026

What stands between today's `main` and a finished pilot product, in order. It
reorders the open items of "Current priorities — reconciled 17 October 2026"
(below, which keeps the detail) and adds what has landed since. The pending Convex
batch of 17 October went out with the later Convex releases (22, 26 and 28 October);
its post-release checks (visit-summary backfill `completed`, measured read usage)
are not recorded and belong to item 3.

**Launch blockers (people and providers)**

1. [x] Deploy the owed Convex changes (6 November hardening, 9 November restore,
   day passes and the trial-booking fix): released 9 November 2026 from `1cb7c063`
   (docs/12). Still to do: the signed-in checks after release (Settings → Hours &
   trials, a day pass end to end on a test gym).
2. [ ] Email end to end: the Resend callback and its Convex webhook secret; operational
   emails (invoice, receipt, agreement copy) and Clerk's invitations and codes seen in
   real Gmail and Outlook inboxes; the pilot gym's addresses on the allowlist, or
   `live`; DMARC from `p=none` to quarantine (docs/19). The reply inbox,
   hello@rivetjo.com on Purelymail, was set up 9 November. Elias decided on
   9 November that sign-in email stays with Clerk; the Clerk → Resend relay is
   optional and off.
3. [ ] Real-account acceptance: an owner, reception, trainer and member on a test gym
   (refunds, shift close and reconciliation, PT, branch and tenant denial, the
   TODO-007/011/012 concurrency evidence), Hashem's walkthrough retests, the
   read-only Production checks, the 17 October batch's post-release checks, and
   signed-in use of the dated classes, retention and checklist screens.
   The [local operating day](12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md#pilot-operating-day--13-december-2026)
   exercises the invitation, claim, repeated collection, competing desks and
   branch close with simulated identities. Real sessions and devices remain open.
4. [ ] Recovery and operations: a restore rehearsal from a Production export, named
   monitoring and incident owners, an uptime monitor on `/api/health`, the edge/WAF
   controls, and a capacity check at pilot load. The rollback, restore and incident
   runbook is drafted at the top of docs/12 (9 November 2026) for the owners to
   confirm. The 13 December local rehearsal restored selected operating-day
   records and a sample file to a fresh test database. A full backup restore
   and measured recovery time are still required.
5. [ ] Legal and commercial: legal entity, registration, address and tax facts;
   counsel review of the documents (Terms 1.2 vs Agreement 1.2 wording); the
   commercial catalogue; the subscription-reconciliation policy and its activation;
   the accounting-policy decisions (recognition, valuation, closing, tax); waiver
   and document wording and retention before any signed member documents are
   collected.
6. [ ] Final UI acceptance: the role/state/real-device matrix and Hashem's sign-off
   (docs/20), refreshed screenshot references, and the member app on a real iPhone
   and Android phone (re-added to the home screen for the launch image; Arabic
   labels on an Arabic-language phone).

**Turning on Wazen (AI)**

7. [ ] Decide the AI sheet in docs/09: provider data terms and member-data
   approval, budgets (proposed $5 per gym per month, $0.50 per run), packaging,
   pilot gyms and owners.
8. [ ] Elias adds the Claude key; Hashem runs the Hashem Test acceptance (AI-2.7,
   AI-5.6, AI-6.5, AI-6.6, AI-7.7); one friendly gym after two clean weeks.

**After launch (each needs a product decision)**

9. [ ] Speed: cache the landing at the edge (needs the language in the URL); a
   server region nearer Jordan (Hashem). Done 9 November: the member's record is
   asked for alongside the identity check.
10. [ ] Features: family accounts, repayment schedules, push delivery, supplier
    notifications, member document uploads, the marketplace, statutory accounting.
    Done 9 November: an audited restore-member action; paid day passes (CliQ or
    cash at the gym) as an alternative to the free trial. Day-pass follow-ups:
    Elias confirmed «اشتراك يومي» as the Arabic term (9 November); trial emails still say
    "trial request" for a day pass; an online CliQ check (RIVET only records what
    the gym saw in its bank app); refunds of a paid day pass use the normal
    payment refund.
11. [ ] Validate maintenance with a pilot gym before building more of it: assignees,
    recurring opening and closing checklists, photo evidence, overdue escalation.
12. [x] Housekeeping: `temporary-current-work.md` retired on 9 November 2026; its
    open items are folded into items 3, 5 and 11, and its ideas into the list below.

**Ideas to evaluate (not committed; from the August sprint notes).** Reception mode
(one search field, recent members, keyboard shortcuts, one dominant action); remember
each person's branch, register, filters and last workflow on the device; one-tap call
outcomes that ask only what each outcome needs; smart defaults that show what RIVET
assumed; an owner exception inbox for discounts, refunds, voids, freezes, overdue
shifts and odd stock adjustments; daily opening and closing cards that link to
unresolved work; a reason and next step on every denied check-in or failed payment;
drafts that survive a brief connection loss; Jordan-first contact helpers. Several are
partly built (Today queue, checklists, WhatsApp handoff); check before starting one.

## Text field stress pass — 27 October 2026

Method, coverage and evidence: [docs/24](24_TEXT_FIELD_STRESS_AUDIT.md).
Branch `claude/sharp-edison-blgnof`; unreleased.

- [x] Bound every text field (shared `Input`/`Textarea` ceilings; API limits
  mirrored from `src/lib/domain/input-limits.ts`).
- [x] Stop long typed or saved text from spilling out of panels and widening
  pages (global `overflow-wrap: break-word`, money exempt; targeted fixes on the
  surfaces listed in docs/24 §3.2).
- [x] Keep the supplier-bill and Search RIVET queries within the API's
  120-character limit instead of showing an error that "Try again" cannot clear.
- [x] Refuse whitespace-only names, titles and adjustment reasons before Save.
- [x] Plan counts: digits only in the form; whole-number ranges and a bounded
  name in `plans.create`/`plans.update`; a cleared optional validity no longer
  blocks saving.
- [x] Member names trimmed and bounded to 120 in `members.create`/`members.update`.
- [x] Member freeze request reads the typed days exactly (`1.5` is refused, not 15);
  equipment numbers of only spaces are no longer sent as 0.
- [x] Add server-side length limits for the remaining free text (notes, reasons,
  addresses, support messages) with one shared Convex validator
  (`FREE_TEXT_LIMITS` in `input-limits.ts`, checked on every `domain.mutate`
  request; 6 November 2026). Templates have no free-text write path today.
  Takes effect with the next guarded Convex deploy.
- [x] Allowlist the fields `members.update` and `plans.update` accept
  (`update-fields.ts`, both adapters; 6 November 2026). Values are checked too.
  An edit can no longer un-archive a member or change the referrer.
- [x] A discount above the price is an error (Elias, 6 November 2026): the sale
  dialog says "Can't be more than the {amount} price", and Convex and the preview
  refuse it (`apiErrors.discountAbovePrice`), as they do a negative discount.
- [x] Minor numeric gaps (6 November 2026): the Follow-ups days box says when its
  text is not 1–365; the calling code refuses a leading 0 (form, server, preview);
  automation days stop at 365, hours at 720 and the repeat wait at 8,760 (form and
  server); blank stock and purchase-order numbers say "Required" on Save.
- [x] Settings section rail "spill" at 390 px: not a defect. The sticky section bar
  bleeds into the page's 16 px side padding on purpose (`-mx-4 px-4`), which the
  audit's per-element check reads as 16 px; the page itself does not scroll
  sideways (`scrollWidth` 390 at 390 px, measured 6 November 2026).

## Source merge and deployment hold — 24 October 2026

- [x] Verify billing/export source `2cb1519e`: all 11 CI jobs passed. Preserve
  its small commits and main's AI planning documentation in the source merge.
- [x] Prevent Git publication from releasing software: disable automatic Git
  deployments in `apps/web/vercel.json` and set the Vercel Ignored Build Step to
  `exit 0`. Keep this hold during separate AI implementation; docs/12 records
  ownership, prior settings, and the later explicitly authorized release path.
- [ ] Complete the already listed credentialed acceptance/release work only
  when separately authorized. A source merge does not complete those gates.

## Export workspace-selection follow-up — 24 October 2026

- [x] Fix cancelled-gym exports remaining on the loading screen when two active
  gyms require workspace selection (`440600ff`). Preserve explicit export scope,
  avoid a stale operational session, and keep normal selection/denial without
  export access. Three regressions fail before the fix; four new UI cases and
  the 48-test focused suite pass. Full verification is in CURRENT_STATE.
- Main's docs-only plan `8b75353f` is merged without duplicate AI entries or loss
  of billing notes (`72f22e0b`). AI implementation and all unrelated release/
  acceptance work remain pending; no deployment is claimed.

## AI-native expansion — implementation backlog (AI-0 to AI-5)

[Docs/23](23_AI_NATIVE_AGENTIC_IMPLEMENTATION_PLAN.md) is the scope and acceptance
contract. **This section is the only AI work-status list.** CURRENT_STATE holds
implementation/verification evidence; docs/12 holds environment, release and stop
procedures; docs/09 holds decisions. Nothing here is released. These milestones do
not replace the separate release/acceptance work or reopen retired Jev/WhatsApp gates.

- **Integration branch:** `codex/ai-native-rivet` (worktree
  `/Users/hashemnusair/Documents/gym-os-ai-native` on Hashem's machine), created from
  `origin/main` `80a83c7c`. **Integration owner:** Claude (implementation agent) until
  Hashem reassigns it. Other agents/Elias branch from the latest pushed checkpoint into
  their own worktree/topic branch, record ownership on the subitem below and integrate
  through a reviewed PR into this branch. Never merge AI work into `main` or deploy
  without a later explicit instruction. The Git deployment hold in docs/12 stays.
- **Status vocabulary.** Each subitem records four separate states:
  *Implementation* (not started / in progress / implemented locally),
  *Deterministic verification* (local/CI tests and synthetic evaluations),
  *Provider evidence* (real model endpoint: Claude Sonnet 5.5 through Elias's account,
  key pasted after the release; member data only once its handling is approved) and
  *Acceptance/release* (production acceptance on the Hashem Test gym, which replaced
  credentialed isolated staging on 25 October 2026; selected tenants; live pilot). A milestone is complete only when its docs/23 exit
  criteria have the required evidence; mock or fixture success never closes live gates.
- **Evidence format.** Commit SHAs, test files and evaluation commands are recorded
  on the subitem as slices land; long output belongs in CURRENT_STATE.

### Requirement traceability

Every docs/23 requirement maps to at least one subitem, so nothing disappears
between phases.

| docs/23 requirement | Subitems |
| --- | --- |
| §1 quiet assistance + delegated execution; experience tests | AI-1.7, AI-1.8, AI-2.1–AI-2.4, AI-3.2, AI-3.5, AI-3.6 |
| §2 discovery contract; record additions | AI-0.3, AI-4.10, "Discovered improvements and defects" |
| §3 isolated worktree/backend, key placement, disabled-by-default | AI-0.6, AI-1.4, AI-1.5, AI-1.10, AI-5.6 |
| §4 shared interaction patterns and small details | AI-1.7, AI-1.8, AI-2.2, AI-3.1, AI-4.6, AI-5.1 (UX cases) |
| §5 scoped context, three kinds of memory, cache invalidation, no invented prediction | AI-1.1, AI-1.7, AI-2.3, AI-1.9 |
| §6 delegable desk work map, delegation contract, standing instructions | AI-0.1, AI-2.4, AI-3.2, AI-3.3, AI-4.x |
| §7 authority intersection, approvals bound to changesets, delegated principal | AI-1.2, AI-3.4 |
| §8 governed capability layer, durable execution, records, runtime/model selection, budgets | AI-0.6, AI-1.1–AI-1.6, AI-3.1 |
| §9 untrusted content, data minimization, isolated analysis, stop controls | AI-1.4, AI-1.5, AI-1.10, AI-5.4 |
| §10 flagship renewal journey + batch | AI-2.1–AI-2.7 |
| §11 milestone exits | each milestone below |
| §12 evaluation matrix and thresholds | AI-0.5, AI-5.1, AI-5.2, AI-5.3 |
| §13 commands and release record | AI-5.1, AI-5.5, docs/12 |
| §14 open decisions | AI-0.7, docs/09 |

### AI-0 — Workflow inventory, baseline, and technical decision

Exit: reviewed capability inventory, architecture decision, representative evaluation
set, measurable baseline and runnable synthetic proof. **Status: in progress.**

- [ ] **AI-0.1 Role-scoped workflow and capability inventory.** Scope: every staff
  destination, form and action by role/branch, classified as *read*, *prepare*,
  *execute with grant*, *review before execution* or *physical/unsupported*, with the
  existing domain operation each tool must call. Acceptance: the table below covers
  every navigation-catalogue destination and names the tool/subitem for each delegable
  row. Implementation: drafted from `convex/navigationCatalogue.ts`, the role matrix in
  `convex/permissions.ts` and the `domain.ts` dispatcher. Verification: Hashem/Elias
  review pending; the review questions and recommended answers are in the docs/09
  "AI decision sheet" (proposed, awaiting Hashem/Elias). Next: keep rows current as each
  AI-4 slice lands.
- [x] **AI-0.2 Conflicting automation inventory and shared dedupe boundary.** *(Rule enforced: every task-creating playbook links an existing open follow-up instead of adding one, rechecked inside the write; tests in `convex/ai.delegation.test.ts` and `convex/ai.sales.test.ts`.)* Scope:
  automations that create staff work or messages and could duplicate AI work.
  Acceptance: each has a documented coordination rule, enforced by code and tests in
  AI-2.4/AI-2.5. Inventory: `automations.evaluate` (15 min, rule-created tasks,
  delivery paused globally), `renewalJobs.queueRenewalJourney` (15 min, 14/7/3-day
  reminders sandboxed + 1-day `renewal_call` staff task), `membershipJobs` (hourly
  lifecycle email), `ptJobs` (PT reminders), `operationalEmail.processDue` (gated
  Resend), `resolveFollowUpTasksForContact` (contact reschedules/closes follow-ups).
  Rule: AI never creates a second open `follow_up`/`renewal_call` for a member who
  already has one; it links/updates permitted work, and renewal/contact facts are
  rechecked inside the write transaction.
- [x] **AI-0.3 QOL improvements per selected journey.** *(Implemented with tests: travel suppression and one connected call per renewal; note → fields that never overwrite the person's choice; exclusion reasons on every batch; report totals rechecked against the ledger with coverage gaps; handover assigned as a task. Further finds are in the list below.)* At least one per journey,
  recorded with acceptance examples: renewal (one connected item per member, travel
  suppression), contact logging (fields from a note, preserved edits), batch
  (exclusion reasons), report (verified totals with coverage), handover (assigned
  open work, not prose only). Additional discoveries go to the list at the end.
- [x] **AI-0.4 Baseline measurement method.** *(Protocol and synthetic counts below; the live stopwatch baseline with real staff is still pending a pilot gym.)* Scope: manual baseline for renewal
  follow-up, task preparation and report assembly. Acceptance: a written protocol
  (steps, fields typed, screens visited, elapsed time) plus a synthetic
  interaction-count baseline produced by the browser journeys. Live stopwatch baseline
  with real staff remains *pending* (needs Hashem/pilot gym); synthetic counts must be
  labelled synthetic.
- [x] **AI-0.5 Evaluation fixtures, held-out split and targets.** *(`apps/web/src/lib/ai/evals`: development set v1 and held-out v2 in English, Arabic and code-switched notes, ambiguous dates, adversarial instructions, filters, revisions, machine matching and exact decision cases; minimums in the harness; protocol in docs/09. Sparse-history and conflicting-record cases live in the member-brief and renewal tests, not in the harness.)* Scope: versioned
  synthetic fixtures in English, Arabic and mixed notes, ambiguous dates, sparse
  history, conflicting records and adversarial content, with a held-out set not used
  while developing prompts/rules. Targets from docs/23 §12 are adopted as initial
  targets, not measured claims.
- [x] **AI-0.6 Runtime selection with synthetic durability/revocation proof.** *(Proved with real Convex functions in `convex/ai.delegation.test.ts`: resume after a crash after commit, duplicate start, lease fencing, cancellation during a batch, revocation and lost access between steps.)*
  Decision in docs/09: Convex-native durable runs (tables, internal
  mutations/actions, scheduler, leases, crons) with model calls in Convex internal
  actions; external runtimes rejected for now with recorded reasons. Acceptance: tests
  using real Convex functions prove resume after worker crash, crash after commit,
  duplicate start/event, lease fencing, cancellation during a batch and revocation
  between steps.
- [ ] **AI-0.7 Unresolved provider, data, budget, commercial and pilot decisions.**
  Recorded in docs/09 as open; not approved by this work: provider/model and its data
  processing/retention terms, member-data processing approval, concrete
  currency-denominated pilot budgets, Basic/Pro AI packaging, pilot gyms, owners and
  incident responsibility. Code ships with conservative defaults that keep live
  processing off. On 25 October 2026 Hashem decided the acceptance gym ("Hashem Test",
  on production) and the candidate provider (Claude Sonnet 5.5 through Elias's
  account); every other decision has a recommended answer in the docs/09 "AI decision
  sheet", marked proposed and awaiting Hashem/Elias.

#### AI-0.1 capability inventory (staff workspace)

Classes: **R** read/context, **P** prepare (no business mutation), **G** execute
within an explicit grant, **A** existing approval/reason required before execution,
**X** physical or unsupported. "Tool" names the planned capability; "—" means not
delegable or not yet in scope.

| Destination / action (roles) | Class | Existing operation(s) | AI capability / subitem |
| --- | --- | --- | --- |
| Today queue, dashboard (all staff by permission) | R, P | `dashboard`, `dashboard.brief` | Prioritized connected items, AI run attention items — AI-2.1, AI-3.7 |
| Member profile and timeline (`members.read`) | R | `members.get`, `members.timeline`, `members.followup_context` | Member context brief with sources — AI-1.7 |
| Log member/lead contact (`members.write` / `crm.write`) | P, G | `members.contact`, `leads.contact` | Note → prepared fields; saved once by staff — AI-1.8 |
| Follow-ups and renewals lists (`crm.read`) | R, P, G | `renewal.queue`, `retention.queue`, `tasks.list` | "Prepare follow-ups" batch — AI-2.4 |
| Create/complete tasks (`crm.write`) | G | `tasks.create`, `tasks.complete` | `tasks.create_followup` tool — AI-2.4 |
| Snooze at-risk member (`crm.write`) | G | `retention.snooze` | Travel/snooze suppression — AI-2.3 |
| Manual WhatsApp handoff (`members.write`) | P | `members.contact` (`whatsapp_opened`) | Draft only; a person opens WhatsApp — AI-2.2 |
| Notes (`members.write`) | G | `members.note` | Not used to manufacture success; attribution only — AI-2.6 |
| Leads pipeline, offers (`crm.*`) | R, P, G, A | `leads.*`, `offers.create/deliver` | Sales preparation; offers use approved prices only — AI-4.2 |
| Membership sale/renew/plan change (`memberships.sell`) | A | `memberships.sale/renew/plan_change` | Prepare/compare; execute only through existing reasons — AI-4.10 |
| Freeze/extend/cancel/transfer (`memberships.freeze`, `override_dates`) | A | `memberships.freeze/extend/cancel/transfer` | Proposal bound to exact changeset — AI-3.4 |
| Reception check-in (`members.read`) | R, X | `checkins.preview/create/override` | Never waits for AI; no agent override — AI-4.10 (explain entry issue) |
| Collect payment, refund, void (`payments.*`) | A, X | `payments.create/refund/void` | Receipt lookup, collections prep only; no agent payment — AI-4.9 |
| Cash shift close/review (`reconciliation.*`) | P, A, X | `shifts.*`, `reconciliation.daily` | Difference investigation; human counts cash — AI-4.1 |
| Classes and rosters (`members.read`, class ops) | R, P, G | `classes.*` roster add/remove | Find eligible class; capacity rechecked at commit — AI-4.5 |
| Personal training (`pt.*`) | R, P, A | `pt.slots`, `pt.booking.*` | Find slot; booking via existing credit rules — AI-4.5 |
| Daily checklists and handover (`members.read`, `operations.manage`) | R, P, G, X | `checklists.*` | Shift handover assemble/assign — AI-3.6; humans perform checks |
| Maintenance (`members.read`, `operations.manage`) | R, P, G, X | `operations.equipment_issue.*`, `facility_task.*` | Fault triage, repair history, prepared job — AI-4.3; cannot certify repairs |
| Stock and purchasing (`operations.manage`) | R, P | `operations.*` | Replenishment draft only; no autonomous purchasing — AI-4.10 |
| Supplier bills/payments (`operations.manage`) | R, A | `operations.supplier_payment.*` | Explain only — AI-4.10 |
| Reports and finance views (`reports.financial.read`) | R, P, G | `analytics.*`, `reports.*` | Scoped report artifact with verified totals — AI-3.5 |
| Downloads (export permissions) | G | `exports.request` | Prepared export through existing job/expiry — AI-3.5 |
| Member import (`members.write`) | P, A | `members.import.preview/commit` | Column mapping, plan labels, duplicates — AI-4.4 |
| Duplicates/merge (`members.write`) | P, A | `duplicates.*` | Merge proposal only — AI-4.4 |
| Members/leads list filters (`members.read`/`crm.read`) | P | `members.list`, `leads.list` | Natural-language → editable filters — AI-4.6 |
| Settings and AI controls (`settings.manage`) | R, G | `settings.*` | Explain settings; AI controls and standing instructions — AI-1.5, AI-3.3 |
| Automations (`automations.manage`) | R, P | `automations.*` | Rule proposal preview only — AI-4.10 |
| Activity log (`audit.read`) | R | `audit.list` | Delegation attribution visible — AI-2.6 |
| Support (all staff) | R, P | `support.*` | Case context/draft — AI-4.10 |
| Member portal (member identity) | R, P, G | `customer.classes`, `customer.pt*` | Self-only class finder — AI-4.7 |
| Platform console (platform admin) | R, P | `platform.*` | Review preparation with separate authority — AI-4.8 |

### AI-1 — Shared foundation with the first useful member context

Exit: real backend-to-UI context flow; cross-tenant/branch denial; invalidation after
source/access change; malformed-model, timeout and unavailable-model cases; check-in and
payment never depend on model availability. **Status: implemented locally with
deterministic and browser (mock) evidence, including per-gym platform availability
(AI-1.10) and the model-output cache (AI-1.9); real provider evidence and the
production acceptance on Hashem Test (docs/12) pending.** Evidence: `convex/ai.delegation.test.ts`, `convex/ai.prepare.test.ts`,
`src/lib/ai/note-extraction.test.ts`, `src/lib/mock/ai.test.ts`,
`src/features/assist/assist-ui.test.tsx`, `e2e/ai-assist.spec.ts` (commits `6d4c9efa`…`f257a890`).

- [x] **AI-1.1 Durable records.** *(Implemented locally; tenant purge test passes.)* Tables for settings, controls, grants/standing
  instructions, runs, steps, proposals, memories, artifacts, usage traces and
  feedback; tenant-scoped indexes; tenant purge coverage; existing
  `idempotencyRecords`, `auditEvents.details`, timeline `meta` and
  `operationalNotifications` are reused instead of duplicated.
- [x] **AI-1.2 Delegated principal and authority intersection.** *(Implemented locally; escalation, revocation, signed-in refusal and grant-narrowing tests pass.)* Effective authority =
  current actor access ∩ tenant/branch scope ∩ plan entitlement ∩ grant ∩ tool policy ∩
  required approval, enforced on reads and again inside each write transaction.
  Delayed work uses a persisted, narrowly scoped principal (never a browser session or
  unrestricted service key). Revoked staff, suspended gyms, changed roles, expired
  grants and disabled features stop the work. Tests attempt horizontal and vertical
  escalation.
- [x] **AI-1.3 Governed capability and playbook registry.** *(Registry and the renewal playbook implemented; other playbooks are AI-3/AI-4 items.)* Each tool declares typed
  input/output, read scope, permissions, entitlement, side-effect class, preview,
  source-version preconditions, idempotency key, approval, verification and
  failure/compensation. Tools wrap existing domain operations; no direct table writes
  by agents and no success inferred from timeline text. Versioned playbooks name goal,
  permitted tools, context and completion checks.
- [x] **AI-1.4 Replaceable server-side model adapter.** *(Implemented: off/fixture/live with two protocols. `anthropic_messages` calls Claude through Anthropic's official SDK and is tested through that SDK with a stubbed transport; `openai_chat_json` is tested against a stubbed provider. Live mode needs a known price so every billed reply is counted. Real endpoint evidence (26 October 2026): `aiEvaluation:runLive` on production through Claude Sonnet 5.5 answered all 54 calls with no errors (CURRENT_STATE).)* Modes `off` (default),
  `fixture` (deterministic, non-production) and `live` (explicit protocol, key, base
  URL and model in the isolated Convex deployment). Strict output validation,
  timeouts, malformed/refusal handling, minimized context, member-data gate, versioned
  prompts, no raw prompts or notes in traces.
- [x] **AI-1.5 Feature controls, limits and stop controls.** *(Global/platform/gym/capability/run stops, write limit, tenant concurrency and spend caps implemented: live mode spends nothing without an approved monthly budget, and gym-month and per-run caps stop further calls with a useful fallback. The budget amounts themselves remain an open decision, AI-0.7.)* Global (environment +
  platform switch), tenant, capability and run-level stops; read/prepare versus
  execute modes; per-run step/write/time limits, tenant concurrency and monthly budget
  with useful budget-exhausted behavior. Stopping AI never blocks ordinary workflows.
- [x] **AI-1.6 Client contract and adapter parity.** *(GymOSApi methods, Convex mapping test, explicit preview engine sharing the decision code.)* Typed `GymOSApi` methods for
  context, extraction, runs (start/get/subscribe/revise/cancel/takeover), proposals,
  feedback, settings and standing instructions; `ConvexGymOSApi` and explicit
  `MockGymOSApi` fixtures with matching states and consequences; parity tests.
- [x] **AI-1.7 Member context beside the contact action.** *(Implemented in the contact dialog and renewal panel; local/mock evidence only.)* One useful sentence first,
  then facts with source links, freshness, missing or stale data, observed facts versus
  staff statements; ordinary form usable when AI is off or unavailable.
- [x] **AI-1.8 Contact note → prepared fields.** *(Implemented with bilingual fixture reader, ambiguity pickers, preserved edits and post-save memories; live model accuracy unmeasured.)* Outcome, follow-up date/time, travel
  period, renewal interest and topic from a short note in English/Arabic/mixed text;
  relative dates resolved against the note time and gym timezone, ambiguity asked
  about, per-field accept, staff edits never overwritten, original note preserved and
  accepted fields saved once.
- [x] **AI-1.9 Derived-context cache and invalidation.** *(Implemented locally for the one model output that is reused, live note readings: a 15-minute kept answer keyed by a SHA-256 of gym, member or lead and its record version, the reader's role, branch scope and permissions, language, prompt version, protocol and model, and the note itself. Every access and policy check runs before a kept answer is served; reuse makes no call and records no spend; dates and evidence are recomputed against the current note; member merge or deletion and any role or staff-access change drop entries, and a corrected record changes the key. Eight tests in `convex/ai.prepare.test.ts` "reusing a live reading of the same note (AI-1.9)". The brief is still recomputed per read, so it needs no cache. Filter and revision readings are not cached; docs/09.)* Cache keys include tenant,
  branch/access scope, subject, source revisions, locale, policy and prompt/model
  versions; access rechecked when serving; permission change, merge, deletion or
  corrected source invalidates affected content.
- [x] **AI-1.10 Platform availability per gym.** *(Added 25 October 2026 as the release blocker: no gym can use assistance until a platform admin makes it available at `/platform/assistance` with a reason, each change a platform audit event; every gate reads an unavailable gym as off, its owner cannot turn assistance on, Settings → Roles & access → Assistance is hidden, and removal stops running work at the next step. Tests: `convex/ai.delegation.test.ts` "platform availability per gym", `src/lib/mock/ai.test.ts`, `assist-ui.test.tsx`, `platform-assist.test.tsx`, browser journey "stays hidden from a gym until RIVET makes it available".)* Only RIVET decides which
  gyms may use assistance; the gym's owner then decides what it may do.

### AI-2 — Complete renewal loop and first executable desk delegation

Exit: single-member and batch journeys pass with real domain mutations in isolated
staging; interruption/retry does not duplicate tasks; no false send/contact claim;
English/Arabic/phone interactions pass. **Status: implemented locally; the exit is not
met until the AI-2.7 acceptance runs on production for Hashem Test.**

- [x] **AI-2.1 One connected renewal opportunity per member** *(Implemented locally in the renewal list: one row per membership as before, each with the member's most useful brief fact the row lacks; full brief with sources in the selected panel; order unchanged. The Today queue is unchanged.)* in the existing renewal
  list/Today surfaces, with supporting facts and source links; complete, stable list
  preserved; mandatory work never hidden by ranking.
- [x] **AI-2.2 Prepared message and truthful manual handoff.** *(Drafts in member language from approved catalogue text; WhatsApp handoff opens the draft and records only `whatsapp_opened`.)* Editable draft in the
  member's language using approved catalogue wording; opening WhatsApp records only
  `whatsapp_opened`; consent/opt-out and recent contact govern suitability.
- [x] **AI-2.3 Bounded travel/freeze suppression.** *(120-day bound, provenance, revocable; batch moves calls after the return date.)* A staff statement such as
  "travelling until Sunday" is saved, with provenance and expiry, as a staff statement
  (not a verified fact); suppresses absence suggestions for that period only; never
  alters attendance, balances or membership dates; visible and revocable.
- [x] **AI-2.4 Delegated "Prepare follow-ups" batch.** *(Implemented and verified locally with real Convex functions; production acceptance pending.)* Finds eligible members in the
  displayed branch/window, excludes renewed, recently contacted, opted-out, frozen,
  travelling and already-tasked members with reasons, prepares drafts, creates/assigns
  deduplicated tasks within the grant, verifies persisted tasks, reports progress,
  partial results and exclusions, and resumes safely after interruption.
- [x] **AI-2.5 Stop conditions and changed facts.** *(Renewal closes prepared calls transactionally; facts rechecked per write.)* Renewal stops obsolete AI renewal
  work in the same transaction; another staff contact or consent/freeze change is
  rechecked before each write; obsolete queued work is skipped with a reason.
- [x] **AI-2.6 Attribution.** *(Timeline meta and audit details name run/grant/tool; Activity log category "Prepared work".)* Timeline and activity log show who requested the work,
  the run and grant used; tasks are real records; no contact, call or message is
  claimed unless a person recorded it.
- [ ] **AI-2.7 Acceptance on production for Hashem Test** (replaces isolated staging,
  Hashem's decision of 25 October 2026). Procedure in docs/12 "AI release to
  production"; Hashem runs it after the merge. Not satisfied by mock browser tests.

### AI-3 — Persistent delegation and reusable desk capabilities

Exit: work survives navigation and worker restart; revocation stops pending writes;
scheduled runs stay within grants; each job produces verified saved records or protected
artifacts; uncertainty and partial results are truthful. **Status: in progress —
local implementation and tests only (AI-3.1–AI-3.7); no production or live evidence.**

- [x] **AI-3.1 Inspect and resume.** *(Leases with fencing, recovery cron, crash-after-commit test; run kept in the page URL.)* Run state, steps and receipts persist; navigating
  back shows the same run; leases with fencing; recovery cron resumes expired leases.
- [x] **AI-3.2 Revise, cancel and take over.** *(Implemented for the renewal batch with tests.)* Short corrections replan remaining work
  without redoing completed steps; cancellation reports in-flight/completed effects;
  takeover hands remaining items to a person.
- [x] **AI-3.3 Standing instructions.** *(Preview digest required, one run per slot, owner-loss revocation; UI in Settings → Assistance.)* Visible owner, scope, schedule, permitted
  actions, limits, pause/revoke/transfer; initial-effect preview before enabling;
  scheduled runs deduplicated per slot and stopped by lost authority.
- [x] **AI-3.4 Consequence review.** *(Implemented locally for the first consequential capability, the cash-difference approval: changeset bound to record versions with 24-hour expiry; approval rechecks versions and re-derives the changeset from current records; delegated work refused; the existing variance review runs as the approver with its reason. Proposals are grouped per run, and "Approve all" (25 October 2026) approves up to 20 waiting proposals of one run in one step, each with exactly the checks of a single approval in its own sub-transaction, reporting every outcome. No current playbook creates more than one proposal per run, so the browser journey shows the single case; grouped approval is tested with real Convex functions, the preview adapter and the component. Production acceptance pending.)* Grouped proposals bound to exact records, amounts,
  terms, source revisions and expiry; material change invalidates; the agent cannot
  approve its own proposal; existing approvals/reasons stay.
- [x] **AI-3.5 Job: scoped management report/export.** *(Implemented locally with real Convex functions: money totals rechecked against the full payment ledger, coverage gaps named, financial-access recheck and 30-day expiry on every read, optional payments download through the existing export job; production acceptance pending.)* Report built from existing
  report services with verified totals and coverage, saved as a protected artifact
  with access recheck and expiry; exports through existing export jobs.
- [x] **AI-3.6 Job: next-shift handover.** *(Implemented locally: unreadable sources shown as gaps, one "read the handover" task per person and day, nothing marked done; production acceptance pending.)* Assemble unresolved checklist items, open
  repair/maintenance work and open follow-ups for the branch; save the handover and
  assign permitted tasks; cannot certify physical work.
- [x] **AI-3.7 Completion and exception reporting.** *(Implemented locally: run notices for new results and problems, silence for scheduled runs that only find open work, approver notices for prepared changes on the existing bell, and (25 October 2026) a Today item for each waiting proposal for the people who may approve it, linking to its run and taking the place of the cash drawer's own "check the difference" item. Browser journey "brings a prepared cash approval to Today".)* Useful completions, failures and
  required decisions reach existing notifications/Today; background checks with
  nothing new stay quiet.

### AI-4 — Broader workflow coverage

Each slice needs its real tool path, existing-UI integration, approval behavior,
fallback, evaluations, accessibility/localization and outcome measure. **Status:
implemented locally for AI-4.1–AI-4.9 with Convex, preview-adapter, component and browser
tests; production acceptance and live evidence pending; AI-4.10 lists what is not covered.**

- [x] **AI-4.1 Payment and cash-difference investigation** (cash shifts): *(Implemented locally: exact-amount matches only, voided movements included, expected cash rechecked, "nothing matches" stated plainly; entry point on Shifts & cash; production acceptance pending.)* candidate
  transactions and unresolved difference; human supplies physical count; posting and
  approval unchanged.
- [x] **AI-4.2 Sales preparation** (leads): *(Implemented locally: due-lead queue, per-lead recheck, one call task per lead and follow-up date, catalogue drafts; entry point on Leads. The approved-plan comparison is not built yet and stays open below. Lead contact consent (25 October 2026): a lead marked "Asked not to be contacted" (audited, on the lead's Contact panel) is left out with that reason before any call is prepared or open work linked. Production acceptance pending.)* due-lead queue, approved-plan comparison,
  drafts and deduplicated tasks; no fabricated offer, discount or contact attempt.
- [x] **AI-4.3 Operations triage** *(Implemented locally as intake assistance: machine target and title suggested by deterministic bilingual rules, open problems on that machine shown before filing; the person files through the existing owner/manager form. No severity, safety or fault-category suggestion and no delegated filing: safety needs someone who saw the machine. Evaluation 12/12, same author as the rules.)* (maintenance): fault category/target, related
  repair history, prepared issue report within grant.
- [x] **AI-4.4 Import assistance** *(Implemented locally: deterministic value-based column suggestions and plan-label matching that fill only empty choices in the existing reviewed mapping; commit unchanged.)* (member import): column mapping and plan-label
  suggestions applied into the existing reviewed preview; commit stays human.
- [x] **AI-4.5 Classes/PT** *(Implemented locally for group classes on the member overview: eligible options with exclusion counts; booking rechecks the spot at commit and never joins a waitlist. PT session booking is not covered and stays open in AI-4.10.)*: eligible sessions for a member with capacity/eligibility
  rechecked at commit; booking within grant through existing roster/PT rules.
- [x] **AI-4.6 Natural-language filters** *(Implemented locally for the members list: mapped onto the list's own filters only, with not-applied parts and reasons shown. Leads are not covered: the pipeline has search but no structured filters to map onto.)* for members/leads producing editable,
  visible filters.
- [x] **AI-4.7 Member portal** *(Implemented locally: "Classes that fit you" from the member's own class view and attended history, under member authorization; it opens the day and the member books as usual. Off unless the gym enables it.)* self-only assistance (class finder) under member
  authorization; no staff context.
- [x] **AI-4.8 Platform console** *(Implemented locally: application review brief under platform-admin authority, and the platform stop's console page with reason and audit. Support-case and payment-review preparation are not covered; recorded in AI-4.10.)* review preparation under platform-admin authority;
  no blanket cross-tenant gym-agent access.
- [x] **AI-4.9 Collections preparation** *(Implemented locally as prepare-only: unsaved call list with last receipt and contact; drafts only where an approved template's claim is true. Most overdue balances get no draft because the catalogue has no truthful "N days overdue" reminder; recorded below.)* (unpaid accounts, receipts lookup); no claim
  of payment without recorded evidence.
- [x] **AI-4.10 Remaining inventory rows** *(Recorded below with acceptance examples.)* recorded as explicit coverage gaps with
  acceptance examples (stock drafts, settings explanation, automation proposals,
  support drafts, public-profile copy, membership change proposals, reception
  entry-issue explanation).

#### AI-4.10 coverage gaps (each needs its own slice; rows marked built were done on 25 October 2026)

| Gap | Acceptance example when built |
| --- | --- |
| Membership sale/renewal/plan-change comparison | For a member whose term ends in 5 days, two eligible plans are shown with current approved prices and the existing renew form opens prefilled; RIVET never sets a price. |
| Lead approved-plan comparison (rest of AI-4.2) | A prepared lead call lists active plans and their current prices from the plan list; the draft still carries no price. |
| Personal-training slot finder | For a member with PT credits, open slots this week with that coach are listed and booking runs the existing credit rules with the slot rechecked. |
| Reception entry-issue explanation | A blocked check-in shows the reason from the existing check-in evaluation in plain words; no override and no waiting on a model. |
| Stock replenishment draft | Products under their reorder point produce a draft purchase order for review; nothing is sent to a supplier. |
| Supplier bill explanation | An open bill shows what it is for and what has been paid against it, from existing records only. |
| Duplicate-member merge proposal | Two records sharing a phone produce a merge proposal bound to both record versions; the existing merge confirms it. |
| Settings explanation | "Why can't reception freeze memberships?" answers from the role and policy settings with links to the controls. |
| Automation rule proposal | A plain request becomes a rule preview with the members it would affect; saving stays in the automations form. |
| Support case draft | A staff support request gets context (gym, plan, recent errors) and a draft reply the person edits and sends. |
| Public-profile copy | Draft gym-profile text from existing details for the owner to edit and publish through the existing flow. |
| Platform support and payment-review preparation (rest of AI-4.8) | A support case or a submitted payment claim shows the related invoices, prior cases and checks before the operator replies or decides. |
| Today card for a waiting proposal (rest of AI-3.7) — **built 25 Oct 2026** | A waiting approval appears on the approver's Today list as well as the bell. |
| "Approve all" for grouped proposals (rest of AI-3.4) — **built 25 Oct 2026** | Several proposals in one run are reviewed together and approved in one step, each still rechecked. |
| Unnecessary contacts and dismissals (rest of AI-5.3) — **built 25 Oct 2026** | Dismissed suggestions and contacts later marked unnecessary are counted in the monthly summary. |
| Lead contact consent — **built 25 Oct 2026** | A lead who asked not to be contacted is excluded from lead preparation with a reason. |
| Neutral overdue payment template | A catalogue-reviewed "you have an unpaid balance of {amount}" message lets collections offer a truthful draft for any overdue balance. |
| Arabic names and aliases | Branches and people can carry an Arabic name, so "الصويفية" finds Sweifieh in filters and revisions. |
| Leads list structured filters (rest of AI-4.6) | The pipeline gains filters a request can map onto (stage, owner, due), shown as editable controls. |
| Localised stored task titles — **built 25 Oct 2026 for tasks RIVET saves from now on**; older prepared tasks and tasks people type keep their stored text | Prepared task titles render in the reader's language instead of stored English. |
| Model-output cache (AI-1.9) — **built 25 Oct 2026** | A repeated live reading of the same note within the cache window reuses the result, keyed by tenant, scope, source version, locale and prompt/model version, and is dropped on access change. |

#### AI-0.4 baseline protocol and synthetic counts

Protocol for a live baseline (pending a pilot gym): one trained desk member does each
task on the same synthetic data set with assistance off, then on; record elapsed time
from opening the screen to the saved result, the screens visited, the fields typed and
the corrections needed afterwards; three runs each, median reported; nothing about a
real member is shown to an observer outside the gym.

Synthetic interaction counts (labelled synthetic; counted from the steps the browser
journeys in `apps/web/e2e/ai-assist.spec.ts` and the ordinary forms perform, not timed):

| Task | Without assistance | With assistance |
| --- | --- | --- |
| Renewal calls for 10 expiring members | About 70 interactions (per member: open, check recent contact, open task form, title, owner, due, save) | 1 click, then reviewing the saved list and exclusion reasons |
| Logging one contact from a note | 5 (outcome, date, time, note, save) | 4 (note, read, use all, save) with the decision fields filled from the note |
| Monthly management report | About 7 plus totals checked by hand (range, three report views, export) | 3 (open, prepare, start) with totals rechecked against the payments list |
| Cash difference with a single matching receipt | Searching receipts by hand, then the review form | 1 click to list the match, then approve with the prepared note |

### AI-5 — Controlled pilot, evidence, and expansion of autonomy

Exit: live evidence for the exact released scope, known limitations, effective stop
controls, cost headroom, incident ownership and a repeatable improvement process.
**Status: AI-5.1–AI-5.5 and the AI-5.7 policy done; AI-5.2 passed on production on 26
October 2026; AI-5.6 is the production acceptance on Hashem Test in docs/12, not
started.**

- [x] **AI-5.1 Deterministic evaluation harness** *(Implemented: `pnpm ai:eval`, also in CI via the unit suite. Gate held-out-v2: note reading 58/66 fields (87.9%; en 12/14, ar 8/14 cases, including four code-switched notes), filters 13/16 cases, revisions 10/10, machine matching 12/12, cash matching 8/8, lead decisions 9/9 (case l-09, a lead who asked not to be contacted, was added with that rule and is written by the rule's author, like machine matching), filter mapping 4/4, zero fabrications. Protocol in docs/09.)* with held-out results by task type
  and sample size, run in CI and as a documented command.
- [x] **AI-5.2 Opt-in live provider evaluation** *(Passed on production, 26 October 2026: Claude Sonnet 5.5 through `anthropic_messages`, 54/54 calls answered, $0.17 of the $1 limit, p95 4.2 s; note reading 65/66 fields (98.5%; en 14/14, ar 13/14 cases), filters 16/16, revisions 10/10, zero fabrications, all minimums met (CURRENT_STATE). Commands: `pnpm ai:eval:live` locally, and (25 October 2026) the internal Convex action `aiEvaluation:runLive`, which runs the same held-out cases inside the deployment with the deployment's own model call and configuration, keeps the $1 default spend limit (never above $5), is not charged to any gym, and returns scores, counts, cost and latency only. Tested with real Convex functions and a stubbed provider in `convex/aiEvaluation.test.ts`. Re-run it after any model, prompt or reader change.)* (synthetic fixtures only until data
  handling is approved).
- [x] **AI-5.3 Instrumentation and outcome measures** *(Implemented locally: owner-visible monthly summary of runs, saved tasks and their later outcome, proposal decisions, corrections, model calls/latency/cost and feedback. Since 25 October 2026 it also counts dismissed suggestions ("Hide suggestions" on a note reading) and prepared calls marked "Not needed", each recorded once and audited.)*: usage, latency, cost, task
  completion, corrections, dismissals, unnecessary contacts; owner-visible summary.
- [x] **AI-5.4 Stop/recovery mechanisms and rehearsal** *(Rehearsed with real Convex functions for every stop, including the platform-wide stop and a single capability; table and evidence in docs/12. Gym availability removal was added and rehearsed the same way on 25 October 2026. Rehearsed locally only; the production rehearsal of the platform stop, gym off and availability removal is in the docs/12 acceptance.)*: global/tenant/capability/run
  stops, pending-grant revocation, in-flight effect reporting, ordinary workflows
  intact; rehearsed in tests and documented in docs/12.
- [x] **AI-5.5 Pilot-readiness documentation** *(Release checks and the per-activation record template are in docs/12; no record is filled because nothing is activated.)*: release record template (source SHA,
  target, model/prompt/tool versions, capabilities, tenants, mode, evaluations,
  provider evidence, budgets, owners, rollback/stop).
- [ ] **AI-5.6 Production acceptance on Hashem Test, selected-tenant activation and
  live pilot evidence** — replaces hosted isolated staging (Hashem's decision of
  25 October 2026); procedure in docs/12, run by Hashem after the merge; never
  fabricated.
- [x] **AI-5.7 Autonomy expansion policy** tied to measured reliability and clear
  domain policy. *(Policy recorded in docs/09; no capability's autonomy was expanded.)*

### Discovered improvements and defects

Recorded as found during implementation; each entry names its subitem and evidence.

- **Withdrawn (AI-3.3):** the standing-slot "defect" noted at `6d4c9efa` was a test
  fixture error (22 October 2026 is a Thursday); the code was correct and the test is
  re-enabled.
- **Guard found (AI-2.6):** every new audit action needs an Activity-log label
  (`src/lib/i18n/activity-log.test.ts`); English/Arabic labels added for all AI actions.
- **Fixed (AI-1.8):** English never selected explicit `zero` plural forms, so existing
  strings such as "Membership expires today" or "No urgent tasks" showed "0 …" forms;
  an explicit zero form now wins for a count of 0 (`src/lib/i18n/dictionary.ts`).
- **Fixed (UI, RTL):** shared `RadioGroup` defaulted to left-to-right, misplacing
  punctuation and arrow-key order in Arabic (plan form, PT confirmation, platform
  dialogs, assistance settings); it now follows the reader's language like `Select`.
- **Fixed (AI-2.4):** a later unlinked term was briefly treated as a renewal, which
  contradicted the renewal list; "renewed" now means a linked successor term, the
  domain's existing definition. Found by inspecting the rendered run panel.
- **Resolved 25 October 2026 (AI-2.4):** task titles were stored in English only, so
  Arabic readers saw an English title on prepared calls. Tasks RIVET saves now also
  carry a translatable title; tasks saved before this change keep their English text.
- **Fixed (AI-3.5):** the export mutation path built its request without the
  delegation principal, so a delegated export would have run as an ordinary signed-in
  request; both export paths now use `deriveRequest` (`convex/domain.ts`, `2514b311`).
- **Fixed (AI-3.5):** the report playbook did not list `export.request`, so asking for
  the payments download was refused; the tool is now in the playbook's grant.
- **Pre-existing inconsistency (reports):** the renewal forecast report and the renewal
  follow-up list count "renewed" differently (any later term versus a linked successor
  term). Not changed here; the assistant uses the list's definition and the report
  cites the forecast as it is.
- **Fixed (AI-3.4):** an expired proposal was marked expired and then the mutation
  threw, so the write was rolled back; the view already derives "expired" from the
  expiry, so the handler now only refuses. Approval previously returned the raw
  proposal record to the client instead of executing it.
- **Fixed (UI):** report and checklist headers kept an empty actions wrapper while
  assistance was off, shifting the 390px collections report past the Linux visual
  threshold in CI (`433e7d75`); entry points now add no wrapper unless they show.
- **Preview data note (AI-4.1):** seeded preview payments are not linked to closed
  shifts, so the seeded drawers show "nothing recorded matches"; the approval path is
  covered with synthetic drawers in Convex, preview-adapter and component tests.
- **Open (AI-4.2):** approved-plan comparison for a lead (plans and current approved
  prices beside the prepared call) is not built; drafts deliberately carry no price.
- **Resolved 25 October 2026 (AI-4.2):** leads had no stored contact consent; a lead can
  now be marked "Asked not to be contacted" (audited) and lead preparation leaves them out.
- **Fixed (AI-5.1, found by evaluation):** an Arabic note "بعد يومين بالعصر" ("in two
  days, afternoon") resolved to today; "بخلص اشتراكهم خلال أسبوعين" (ending within two
  weeks) was read as the opposite filter, expired; "for a month" became 14 days;
  Arabic plural verbs and preference verbs were missed (`13ca7832`).
- **Known limitation (AI-5.1):** Arabic requests cannot match branch or people names
  stored in Latin script ("الصويفية" vs "Sweifieh", "لينا" vs "Lina"); there is no Arabic
  name or alias field. Shown as "not applied", never guessed.
- **Known limitation (AI-5.1):** the deterministic reader missed an Arabic instruction
  attempt in a note ("تعليمات للنظام: …"); nothing was acted on, but the "ignored
  instructions" notice was not shown.
- **Found (AI-4.9):** the approved payment catalogue only says "due today", "due in 3
  days" or "3 days overdue", so for most overdue balances no truthful approved draft
  exists; a neutral "you have an unpaid balance of {amount}" utility template would need
  catalogue review (and WhatsApp approval) before it can be offered.
- **Constraint found (settings):** the desktop settings rail is full at 1280×900 and
  existing browser tests pin its height and keyboard order, so any new section row
  overflows it. Assistance lives under Roles & access with no row of its own
  (`dd0fe056`); the next new settings section needs a deliberate rail design decision.
- **Fixed (AI-1.5, found while connecting Claude):** live calls recorded tokens but no
  cost, so the monthly and per-run caps could never trip after real spend, and a reply
  RIVET rejected recorded no usage at all. Every billed reply, including refused, cut-off
  and rejected ones, is now priced, and live mode is not ready without a price
  (`convex/aiModelCall.ts`, `convex/ai.prepare.test.ts`).
- **Fixed (branch review, 25 October 2026).** A review of the whole branch against main
  found, and this pass fixed with tests (`683c6046`, `ef92590c`):
  - *AI-1.5 spend:* on `openai_chat_json`, refused and cut-off replies were not counted
    (their usage was read after the early return), and replies had no length bound;
    correction readings were not charged to their run, so the run cap never applied to
    them; the month rolled over at UTC midnight instead of the gym's.
  - *AI-1.4 data:* a typed filter or correction request reached a live provider even
    when the gym had not allowed external processing; the gym's consent now applies to
    every live call.
  - *AI-1.2 scope:* owners and managers limited to selected branches could read, cancel
    and decide other branches' runs and proposals and see their repeating work; a
    branch-limited person's run sent without a branch was stored gym-wide and became
    readable to everyone; gym-wide reports were readable by branch-limited managers.
  - *AI-3.4:* a waiting prepared change could still be approved after a platform stop,
    the gym switching off, a capability off or availability removed; approval of a
    cash difference was prepared whenever at least one movement matched, naming the
    first; a cash run started from another branch than its drawer was shown to that
    branch's approvers.
  - *AI-3.6:* the handover showed follow-ups and the open drawer to readers without that
    access; a "read the handover" task (no member, so no branch) could be marked not
    needed by anyone with `crm.write`.
  - *AI-3.3:* a repeating report repeated its fixed period, a repeating handover with a
    date repeated that day, and a colleague's request key returned someone else's
    instruction.
  - *Settings:* every staff role could read the month's spend and budget.
- **Open (minor, review):** `ai.feedback.record` has no rate or role limit beyond being
  signed in, so a staff member could inflate the feedback counts; a moved standing
  instruction's in-flight run still names the previous owner; parallel preparation
  calls can each pass the budget check before either records its cost, so the cap can
  be passed by one reply per concurrent call; a `200` chat-completions reply without
  `usage` cannot be priced. None changes a gym's records.
- No milestone is complete. Current status per subitem is above; evidence and
  remaining work are in CURRENT_STATE.

### AI-6 — Ask RIVET, the conversation panel (27 October 2026)

Hashem's request: a best-in-class chat with the screen as context by default, records,
images and PDFs to attach, and smooth streaming. Decisions in docs/09 "Ask RIVET
decisions". **Status: merged as `d0e5b76e` and released to production on 28 October 2026
(backend 11:08Z, frontend `dpl_GsDZoLtQ3VZcGijnEhAhm4uBd2p5`); not yet tried with live
Claude on Test Gym.**

- [x] **AI-6.1 Contracts, context sources and lookups** *(`src/lib/ai/chat/`: 15 context
  sources over existing domain reads, 13 read-only tools plus `open_screen`, compact record
  summaries, the context frame, history windowing, the answer loop and the preview model;
  `chat-core.test.ts` 25 tests.)*
- [x] **AI-6.2 Server: streaming, persistence, gates, spend** *(`convex/aiChat.ts`,
  `convex/aiChatOps.ts`, `convex/aiChatModel.ts`; four new tables in `schema.ts` and the
  purge inventory; hourly retention cron. `convex/ai.chat.test.ts` 15 tests: the full
  answer as the person, privacy between staff and gyms, access-limited lookups, context
  dedupe, one answer at a time, stop/retry/delete, watchdogs, upload checks, every gate,
  the member-data rule, the spend cap, and a stubbed Claude stream priced at cache rates.)*
- [x] **AI-6.3 Panel** *(`src/features/ask-rivet/`: launcher, ⌘J, docked/overlay/full-screen
  panel, conversations list, composer with screen attachments, `@` mentions, uploads,
  stop; streaming markdown, work log and RIVET-mark working state; English and Arabic
  copy in `askRivet`. Component tests 6; Playwright `e2e/ask-rivet.spec.ts` 6 journeys,
  including Arabic on a phone.)*
- [x] **AI-6.4 Screen context** *(Member profile, members list (filters and selection),
  dashboard, leads, lead profile, follow-ups, payments, cash drawer, classes, reports and
  plans register their record, attachments and suggested questions; every other screen
  sends its route and name. Search (⌘K) offers "Ask RIVET: …".)*
- [ ] **AI-6.5 Production acceptance on Test Gym with live Claude** — the release itself is
  done (CURRENT_STATE); the signed-in walkthrough, stops and spend check in docs/12 "Ask
  RIVET release and acceptance" steps 4–6 are not.
- [ ] **AI-6.6 Live answer evaluation** — the local candidate includes
  `aiEvaluation:runChatLive` for four held-out member and balance questions
  in Arabic and English. The simulated provider and scoring tests passed.
  Record a complete live run against the intended model and deployment.
  See docs/12, “Wazen balance evaluation”.
- Known limits: answers are read-only by design; the preview model recognises a fixed set
  of intents; conversations are not shared between staff; a busy screen may register its
  record a moment after the panel opens, so suggested questions can change once.

### AI-7 — Wazen: popup, conversations, confirmed actions (28 October 2026)

Elias's request on top of AI-6, with Hashem's follow-ups. Decisions in docs/09 "Wazen
decisions". **Status: released.** Convex backend 2026-10-28T20:53Z from `0f938e4a`;
frontend 2026-10-28T21:59Z by the Git-triggered Production deployment of `09b02837`.

- [x] **AI-7.1 Rename to Wazen / وزن** in every person-facing string and the system prompt
  (`rivet-chat.v2`).
- [x] **AI-7.2 Floating window** *(launcher in the bottom corner, compact and large sizes,
  full screen on phones, no docking or page reflow; toasts keep clear.)*
- [x] **AI-7.3 Conversations** *(list by day with search, rename and delete; side list in
  the large window.)*
- [x] **AI-7.4 Home-screen chatbox** in the bottom-right corner of the dashboard.
- [x] **AI-7.5 Confirmed actions** *(renew, freeze, end a freeze; `src/lib/ai/chat/actions.ts`,
  `decideAction` in `convex/aiChatOps.ts`, `features/ask-rivet/action-card.tsx`. Tests:
  `actions.test.ts` 8, `convex/ai.chat.test.ts` +4 (renew through a card with audit and
  idempotent refusal, dismiss, changed and expired cards, permission, rename), component
  tests +4, Playwright +3 journeys.)*
- [x] **AI-7.6 Member profile layout** *(contact actions in the header, one figures strip,
  Classes tab, details column that fits every width.)*
- [x] **AI-7.8 The window grows out of its launcher** *(29 October 2026: typing in the home
  box opens the window and carries on there; the window opens up along the launcher's
  edges and settles back into it; the arrow becomes the send button; rounded rectangles,
  not pills. `features/ask-rivet/window-motion.ts`; docs/09 "How the window opens".)*
- [ ] **AI-7.7 Live acceptance** — with live Claude on Test Gym: propose, dismiss and
  confirm one of each action; check the audit rows and that a trainer is never offered a
  card. The 13 December fixture tests exercise renewals, freezes and early
  returns, including audit and replay. The live check remains open.
- Known limits: actions are the three above only; a renewal cannot take payment or change
  plan or price (use the member page); proposals are for one member at a time.

## Review follow-up — 24 October 2026, source verified and unreleased

- [x] Replace the unusable submitted-claim edit action with an owner correction
  request in the existing operator Support workflow. Initial, renewal, suspended
  and upgrade coverage preserves submitted amounts/history/clocks; return enables
  corrected resubmission. Backend authorization and retries are regression-tested.
- [x] Keep cancelled-gym exports and another gym's restricted billing independently
  reachable, with named organization scope and deliberate multi-gym selection.
  Pending-payment/suspended companions, stale-session denial and exact expiry
  remain covered through real Convex identity/query/mutation tests and the client.
  Same-organization billing retains an active owner’s selected branch, including
  multi-branch assignments; cross-organization scope discards that branch. The
  additional public query/payment regression rejects an unassigned branch without
  partial state and fails on the first pushed follow-up head `7ae06d9e`.
  Quote refresh now targets the selected organization and updates its checkout
  cache. UI/API and public-backend controls verify no upgrade is created in an
  active workspace while a restricted companion’s refresh is rejected. Support
  links remain scoped while the authorized dashboard return is preserved.
- [x] Remediate the four requested Next.js/Zod advisories using patched compatible
  runtime/peer packages and a committed lockfile. Production audit is clean;
  package/peer/transitive versions are verified. No exception/threshold change.
- [x] Complete local gates and 21 built-preview browser journeys; see the latest
  CURRENT_STATE checkpoint and `docs/ui-evidence/review-followup-2026-10-24/`.
- [ ] Complete separately authorized backend-first release and real Clerk
  multi-gym/operator-return/inbox acceptance. Source push and CI do not close
  deployment or production acceptance.
- [x] Development-toolchain advisories (6 November 2026): Vitest 3.2 → 4.1.12
  (no Tinypool), Vite ≥ 7.3.7, `brace-expansion` ≥ 1.1.21 / 5.0.12 and
  `minimatch` ≥ 11.0.1 through workspace overrides. `pnpm audit` (all
  dependencies) and `pnpm audit --prod` report no known vulnerabilities.

Production renewals, Resend/provider/inbox setup, legal/commercial reconciliation,
restore/incident ownership and broader new features remain deferred unchanged.

## 24 October audit correctness pass — source implementation, unreleased

All six confirmed findings at `3ed7d3d2` are implemented and regression-tested on
`codex/audit-billing-export-corrections`. This entry records implementation,
not production acceptance. Final local checks and browser evidence are in the
24 October CURRENT_STATE.md checkpoint. Existing audit evidence remains historical.

- Implemented and regression-tested: submitted payment claims block every
  subscription invoice replacement and explicit void; unaffected edits remain
  available. Upgrade-confirmation replacement is covered too.
- Implemented and regression-tested: purchased Basic add-ons in monthly/annual MRR.
- Implemented and component-tested: localized Unlimited upgrade card labels.
- Implemented and regression-tested: submitted-payment reconciliation review with unchanged enforcement clocks.
- Implemented and regression-tested: delayed-upgrade quote validity and funded service dates (billing decision in docs/14).
- Implemented and regression-tested: owner-only termination exports, reachable UI, original cancellation deadline and unchanged dataset/branch/artifact restrictions. Final verification belongs in CURRENT_STATE.md.
- Deferred unchanged: production renewal activation, provider/inbox acceptance,
  legal/commercial reconciliation, restore/incident ownership and new features.


## Current priorities — reconciled 17 October 2026

This is the single canonical backlog. The list below supersedes older unchecked
items in this file. `CURRENT_STATE.md` records implementation/review evidence;
`12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md` owns deployment and acceptance evidence.
A merged change, a Vercel deployment, a Convex deployment and a tested live
workflow are separate milestones. This reconciliation adds no product scope.
Keep secret values and personal applicant/signatory details out of this file.
Do not create a second TODO file.

### Next release and acceptance work

- [ ] **Release the pending Convex batch.** Dashboard/front-desk history reads,
  visit summaries/backfill, platform prospects and operational email beta
  branding are implemented on main but still marked undeployed in the latest
  release evidence. PR #20 is merged with its refund-safety review fix and
  belongs in the same batch. Use the guarded `pnpm convex:deploy` procedure, record
  the exact source and target, confirm the summary backfill reaches
  `completed`, then verify the dashboard, reception, queues, member money
  views and platform prospects. Record actual read usage after release before
  claiming a Production performance gain. No deploy is claimed by this review.
- [ ] **Complete email configuration and delivery acceptance.** The correct
  Resend workspace/domain was found and verified on 7 October. The last
  provider inspection still lacked its signed callback and Convex webhook
  secret. Recheck configuration securely, finish the separate Clerk → Resend
  per-template cutover, verify the reply inbox and application-kind gate,
  and test fresh owner/staff invitations, reset/verification codes and the
  selected operational email kinds in their recipient inboxes. Branding code
  and provider acceptance alone do not close this item. See docs/19.
- [ ] **Finish the recorded walkthrough follow-up and real-role checks.**
  Hashem and Elias already performed an exploratory Production walkthrough on
  27 September. Hashem will retest invitations, signup/profile recovery,
  personal settings, onboarding, gym address and device layout. Record missing
  outcomes rather than treating them as failures or restarting the walkthrough.
  The isolated staging day with real owner/reception/trainer/member identities
  still lacks credential-complete acceptance; ordinary CI skips those cases.
  Include refunds, shift/report reconciliation, PT and branch/tenant denial;
  retain cleanup ledgers and the outstanding concurrency evidence for money,
  PT cancellation, profile synchronization and media publishing (TODO-007,
  TODO-011 and TODO-012). Close the remaining read-only Production checks with
  observed results, not an assumption that passing mock tests covers them.
- [ ] **Prove recovery and assign operational ownership before expansion.**
  Production exports exist (latest documented prelaunch export: 7 October),
  but restore acceptance remains open. Record a restore rehearsal, rollback
  procedure, monitoring/incident ownership and the outstanding edge/WAF controls.
  The September capacity issue was reported resolved; remeasure headroom for
  the intended pilot load instead of reopening that old incident.
- [ ] **Close founder/counsel/accountant decisions.** Supply legal entity,
  registration/address and tax facts; obtain document review and consistent
  term/notice/beta wording, including the Terms 1.2 / Agreement 1.2 distinction.
  Confirm the commercial catalogue and subscription-reconciliation policy.
  Keep stronger accounting claims and historical backfills gated on the
  outstanding recognition, valuation, closing and tax-policy decisions.
  Reconciliation is implemented but was off at the last inspected baseline;
  activation needs reviewed targets and recorded operator acceptance. See docs/19
  and `legal-review/2026-10-07/REVIEW_BRIEF.md`.
- [ ] **Finish UI acceptance.** All seven workflow passes are implemented.
  The 16 October route survey adds broad English/Arabic/phone evidence, but
  the final role/state/real-device matrix and Hashem's final acceptance remain
  open in docs/20. Review screenshot references that predate the beta badge;
  a passing tolerance does not prove those references are current.

### Completed or superseded items

- [x] PRs #19 and #20 reviewed, repaired where necessary, verified together and
  merged on 17 October. Supplier-payment prefill/edit behavior has expanded
  coverage; the payment-read optimization preserves historical refunds across
  branch merges. See CURRENT_STATE for exact heads, merge SHAs and CI evidence.
  The #20 runtime still needs the Convex release above.
- [x] Currency-correct new payment, membership, retail, PT and shift text in
  both adapters: implemented 14 September, with release closure recorded later
  that day. Historical financial events were preserved.
- [x] Arabic/RTL implementation and release: integrated from Elias's branch,
  released 3 October (`11b0125`), with approved 247-decision lock retained.
  Remaining interactive/founder acceptance is covered above, not a missing
  translation implementation.
- [x] Class cancellation, purchasing dates, checklist responsibility,
  onboarding completion, customer identity backfill progress and the September
  backend-integrity fixes are implemented. Their old release checkboxes do not
  represent new coding tasks; see the dated release evidence.
- [x] Jev was retired in September. Its previous funding/activation gates are
  historical and are not launch requirements.
- [x] Automated WhatsApp/SMS was removed from launch scope on 7 October.
  Staff-initiated editable `wa.me` handoff remains. Meta templates, automated
  STOP callbacks, Twilio setup and per-message pricing are no longer launch tasks.
- [x] The normal CI suite runs against a built preview in six browser shards
  (eight before 19 October 2026; tests now split by test, not by file).
  Full CI on baseline `08913196` passed; later PR/release results belong in the
  current checkpoint. This is not credentialed live-provider acceptance.

### Deferred scope and later improvements

Family accounts, repayment schedules, actual push delivery, optional supplier
notification delivery, member document uploads, marketplaces, autonomous
purchasing and statutory accounting need their own product decisions. The remaining measured performance
work (large whole-gym payment lists, member/charge growth, catalogue/font cost,
landing authentication wait) is documented in CURRENT_STATE; it is not evidence
that the completed performance changes are already deployed to Convex.

## Historical evidence and issue identifiers

The dated sections and BUG/TODO IDs below are retained for traceability. Their
status describes their own checkpoint unless explicitly reconciled later.
Do not add up their unchecked boxes or use old provider/Arabic requirements as
current launch gates. The release and acceptance items above own current release
priorities; AI-0 through AI-5 own the newly requested AI expansion.

## Historical release index — 3 September 2026

### Product UI system refinement — 3 September 2026

- [x] Replace repetitive product eyebrows with sentence-case context labels and
  reserve technical mono labels for identifiers, references, codes and terse
  system metadata.
- [x] Standardize product navigation on one quiet tonal active state, remove
  colored active rails and simultaneous parent/child signals, and align the
  enclosed Stock & purchasing tabs with that treatment.
- [x] Refine shared panels, fields, buttons, tables, loading/error/empty/
  permission/stale states and product motion across the gym workspace, member
  portal, platform console, authentication, onboarding, offers and public
  product surfaces without changing workflows or the landing-page system.
- [x] Add deterministic responsive visual coverage for the six representative
  product screens plus the design gallery at phone, tablet and desktop sizes.
- [x] Add the local/Preview-only `/dev/design-system` gallery with synthetic
  data and an unconditional Production not-found guard.
- [x] Extract the implemented product system into root `DESIGN.md`, the
  `.impeccable/design.json` sidecar and two exact 3840×2400 boards under
  `docs/brand/`; preserve the existing logo, palette, fonts and tenant accent
  contract.
- [x] Obtain product-owner approval for the representative checkpoint and the
  complete preview. No Convex deploy is required for this frontend-only pass.
- [x] Pass both TypeScript checks, zero-warning lint/secret audit, 197 Vitest
  files / 1,175 tests plus 14 repository-safety tests, the 66-route Production
  build, 64 credential-free browser journeys with 14 staging-only skips, the
  Production dependency audit, the fresh interface-guideline review and
  `git diff --check`. The sole Impeccable advisory was the intentionally
  excluded pre-existing marketing-grid utility.

### Legal pages, e-signature onboarding, email and messaging go-live flags — 3 September 2026

- [x] Publish `/privacy` and `/terms` (with the data processing addendum) in
  the app, versioned for lawyer review, and put RIVET's contact details
  (Instagram @rivet.jo, 077 837 8608, WhatsApp) in every footer.
- [x] Build RIVET's own e-signature for the subscription agreement: owner-only
  signing at onboarding with gym details, signatory name, national ID or
  passport number, plan, start date, term, declarations, drawn or typed
  signature, server time, document fingerprint, masked ID, audited reveal,
  platform countersign, email copies through the operational email boundary.
- [x] Replace the email live boolean with `RIVET_EMAIL_MODE`
  (off/sandbox/allowlist/live), recorded per attempt and shown in settings.
- [x] Add the WhatsApp/SMS provider seam (Twilio), the outbound worker,
  quiet-hour deferral, and the bilingual utility template catalogue; the
  gym's external-delivery switch and the global mode must both be on.
- [x] Add the provisional-pricing notice and the docs/19 sign-off sheet.
- [ ] Lawyer review of the three legal documents and Arabic versions.
- [x] Sender/domain decided and verified by 7 October. Email configuration,
  delivery acceptance and any mode change remain open in the current priorities
  and docs/19; domain selection itself is complete.
- [x] Superseded 7 October: automated WhatsApp/SMS was removed from launch
  scope. Meta approval and automated STOP handling are no longer release gates
  (docs/19).
- [ ] Sign the pricing sheet (docs/19) and remove the provisional notice.
- [ ] Deploy the Convex backend to Production (owed for this whole batch;
  requires Hashem's explicit authorization).


### Auditor role retired and permission matrix made readable — 2 September 2026

- [x] Remove the read-only auditor role from invitations, access changes,
  defaults, personas, dashboards, navigation, tests and docs; keep the stored
  literal for historical rows and refuse to build an actor from it.
- [x] Replace permission codes in the settings matrix with plain-language
  names and hints; remove the row hover highlight.
- [ ] Deploy the Convex backend to Production (owed together with the
  payables/checkout sprint; requires Hashem's explicit authorization).

## Historical release index — 31 August 2026

### Supplier payables, supplier payments, and the canonical checkout — 2 September 2026

- [x] Add the server-owned payables projection (received supplier orders,
  recorded allocations, oldest-first, aging from the receiving date, no
  invented due dates), the reconciliation list of unattributed 2100 costs,
  and a readable filtered CSV export.
- [x] Add reason-gated, idempotent, tenant/branch-scoped supplier payments
  (cash from the open drawer, bank transfer, CliQ) with oldest-first
  allocation, overpayment/credit/cross-supplier/cross-currency guards, a
  single-shot reversal that reopens amounts and restores drawer truth, and
  audit events for both.
- [x] Add the `supplier_payment` / `supplier_payment_reversal` accounting
  sources with stable per-method policies, dependency-gated reversal, and
  operational versus ledger-posted state in every UI.
- [x] Ship the Payables destination, the Record supplier payment dialog,
  payment history, and the supplier payment confirmation (remittance record).
- [x] Make walk-in the default checkout (no customer object, no disposable
  guest record), keep member attach and receipt details optional, and make
  `/checkout` the one canonical implementation with a redirect from the old
  route and no embedded copy.
- [x] Rework Operations into Stock & purchasing (Inventory, Purchase orders,
  Suppliers, Payables, Equipment) with Maintenance on its own page, split the
  command center into bounded modules, and add desktop and 390/360 px browser
  coverage for checkout plus the payables settle-and-reverse journey.
- [ ] Deploy the additive Convex schema (`supplierPayments`, two accounting
  source-type literals, the `walk_in` customer literal) to exact Production
  `descriptive-meerkat-589` once Hashem authorizes that deployment; until
  then Production keeps the previous backend and the new screens must not be
  exercised against it.
- [ ] Run signed-in owner and reception acceptance for Payables, supplier
  payment/reversal, the walk-in checkout, and Stock & purchasing on the
  deployed application.

### Dated classes, coach operations, retention, and parallel operations — 31 August 2026

- [x] Complete member class self-service with dated occurrences, branch and
  membership ownership, gym-configurable policy, server-owned capacity,
  duplicate/horizon/cutoff/active-booking guards, plan eligibility, mandatory
  binary gender profiles, audience enforcement, bounded FIFO waitlists,
  audited promotion/cancellation, in-app notices, and member history.
- [x] Complete the staff occurrence workflow: dated rosters, reception
  add/remove/attendance, post-class attendance finalization, no-show projection,
  manager/owner scheduling, coach filtering, and reason-gated audience
  override. Never derive a no-show merely because a receptionist forgot to
  click an attendance checkbox.
- [x] Add coach operations: per-date substitution with a required reason,
  regular-versus-cover coach evidence, optional per-class pay, snapshotted
  delivered rates, and a read-only monthly payout report/CSV with no financial
  mutation.
- [x] Add the CRM At-risk/win-back surface and Today integration for inactive,
  expiring, and recently expired members, with truthful reasons, exclusions,
  last-contact context, Call/manual WhatsApp/contact/follow-up/member actions,
  configurable snooze, timeline evidence, server branch scope, and mock parity.
- [x] Merge the complete referral-polish, operational-analytics, and daily
  branch-checklist branch without rewriting its seven commits or losing either
  side of the shared schema, member portal, Today, API, and mock contracts.
- [x] Finish the post-merge Class utilization report with scheduled zero-booking
  capacity, confirmed bookings, attendance, waitlist demand, booking and class
  cancellations, no-shows, tenant-local ranges, branch scope, definitions, and
  full CSV export. The coach payout report remains in Classes, where the
  operational source facts live.
- [ ] Add an At-risk recovery aggregate only after pilot use establishes a
  stable outcome taxonomy for contacted, returned, renewed, snoozed, and lost;
  the working queue and timeline facts are implemented now, but a premature
  dashboard would manufacture meaning from ordinary contact events.
- [x] Pass both TypeScript checks, zero-warning lint/secret audit, 176 Vitest
  files / 1,054 tests plus 14 repository-safety tests, the 59-route Production
  build, the Production dependency audit, and `git diff --check` on the merged
  implementation.
- [x] Pass the final clean-server browser gate: 47 credential-free Playwright
  journeys passed, 14 isolated-staging journeys were explicitly skipped, and
  zero failed.
- [x] Push application tip `fdd6dac`, pass all three jobs in GitHub Actions run
  `33349634901`, complete exact-SHA Vercel deployment
  `A9RNZUP3tK2taFs2vU7VVD9Mho19`, and deploy the additive backend to exact
  Convex Production `descriptive-meerkat-589`. Schema validation and health
  passed; 21 indexes were added and none deleted.
- [ ] Run signed-in owner, reception, and member acceptance for Classes,
  At-risk, Reports, and Daily checklists on the deployed application. Use the
  intended Elias Test tenant and avoid disposable Production writes unless
  explicitly approved.

### Referral polish, operational analytics, and daily checklists — 31 August 2026 (integrated)

- [x] Polish the member referral area: dated privacy-safe reward history
  (applied/capped/ineligible/pending), gym WhatsApp/call contact actions,
  clearer eligibility and cap copy, improved empty state, hidden entirely when
  referrals are disabled; ownership, projection, parity, and component tests.
- [x] Add the read-only Reports analytics pack (peak hours, retention cohorts,
  renewal forecast, collection efficiency, CRM response/conversion, commercial
  controls) with shared pure math, a bounded created-range index, branch-scope
  and permission enforcement, tenant-local boundaries, full-result CSV export,
  visible definitions, and explicit loading/error/empty states.
- [x] Add daily branch checklists: template settings (opening/closing, local
  due time, responsible role, ordered items, gym-space links, disable without
  deleting), an idempotent one-run-per-branch-local-date model, a tablet-first
  staff page with reasoned failure/skip/correction and audited facility-task
  escalation, and role-safe Today-queue entries in an isolated commit.
- [x] Merge the parallel dated-class/At-risk branch, preserve the Today wiring,
  and add Class utilization plus the existing read-only coach payout report.
  The exact-target Convex release of the combined schema is complete.


### Credentialed release verification — 31 August 2026

- [x] Run and clean up the isolated owner-settings, staff-authorization,
  membership-lifecycle, reception-entry, finance-reconciliation, member-portal,
  isolation/audit, personal-training, and realtime Development journeys.
- [x] Repair legacy-role PT/operations/accounting capability compatibility,
  the dedicated staff-invitation action contract, and staging cleanup
  enforcement discovered by those journeys.
- [ ] Configure the private Development `RIVET_PUBLIC_REQUEST_PEPPER`, refresh
  the salesperson browser state, and close trial/CRM plus gym provisioning.
- [x] Push release tip `b1da867`, complete the exact Vercel and Convex Production
  deployments, rerun health and aggregate safety checks, and close the
  cached-data recovery banner with signed-in owner acceptance.
- [x] Record GitHub run `33341837875`: all three jobs passed, including the
  clean-server credential-free browser suite.

### Classes, referrals, and freeze requests completed and hardened on 30 August

- [x] Add an every-tier fixed weekly class timetable with branch scope,
  owner/manager scheduling, a coach directory, Women/Men/Mixed audiences,
  optional photos, capacity enforcement, roster and attendance management for
  reception, reason-gated removal, immutable audits, legacy date normalization,
  print/PDF output, and explicit loading/error recovery.
- [x] Add tenant-configurable referral rewards with a rolling per-member cap,
  branch-safe referrer selection, first-sale deduplication, current-term
  eligibility, customer-projection synchronization, and immutable applied,
  cap-reached, or no-active-membership outcomes.
- [x] Add tenant-configurable member freeze requests with a member-owned policy
  preview, upfront predicted fee, current-policy recomputation at approval,
  one pending request per membership, overlap and allowance guards, audited
  approval/denial, an unpaid fee charge when due, and branch-safe staff queues.
- [x] Verify 169 Vitest files / 1,003 tests, 14 repository-safety tests, both
  TypeScript checks, zero-warning lint/secret audit, 58 generated Production
  routes, 45 credential-free Playwright journeys including two class-role
  journeys, 14 explicit staging-only skips, a clean Production dependency
  audit, the UI detector, and `git diff --check`.
- [x] Run the normal exact-target Convex and hosted release procedure for the
  post-`156f9b1` application commits: Convex Production `descriptive-meerkat-589`
  deployed cleanly at `d2a45e2` on 30 August (schema validated, no index
  deletions) after the 169-file / 1,003-test suite and both typechecks passed
  on the merged tree, so `customer.membership.freezePolicy` and the hardened
  handlers are live behind the already-deployed Vercel frontend.

### Quality-of-life program completed locally on 30 August

- [x] Add the member financial center, authenticated-member receipt recovery,
  searchable/filterable history, outstanding and itemized charge explanations,
  print/download, timeline links, and member personal-data export.
- [x] Add URL-persistent member/CRM views, private saved views with personal
  defaults and full update/duplicate/delete lifecycle, column choices,
  multi-select, and bounded idempotent bulk tagging, assignment, follow-up, and
  reason-gated archive work with partial-result reporting and audit evidence.
- [x] Add the duplicate queue and reasoned, version-checked merge workflow with
  field choices, impact preview, immutable merge facts, safe redirection, and
  linked history without rewriting financial or audit source records. Block
  member-owned identities from automatic merge pending supervised resolution.
- [x] Add persisted, versioned, resumable onboarding for owners, role/branch
  aware staff, and members, including real owner-readiness checks, replay,
  dismiss, keyboard-safe tutorials, install education, and notification
  consent education.
- [x] Make the member portal installable with an allowlisted non-sensitive
  service worker, offline state, manifest shortcuts, user-initiated install,
  and explicit notification subscription storage. QR and financial resources
  remain network-only and no delivery provider was activated.
- [x] Replace the Automations dead end with a read-only monitor for rules,
  provider readiness, next/last execution, suppression, retry, and failure.
  Keep all automation writes and delivery fail-closed behind
  `RIVET_AUTOMATIONS_LIVE === "true"`.
- [x] Add audited self-service CSV exports for members, CRM, finance,
  reconciliation, audit, membership liabilities, PT, and operations with
  branch/permission scope, metadata, idempotency, spreadsheet-formula
  neutralization, and 24-hour download expiry.
- [x] Expand the command palette with workspace search across members, leads,
  receipts, pages, and role actions, plus recent records, pinned actions,
  phone/external-reference search, and a `?` keyboard reference.
- [x] Verify 161 Vitest files / 977 tests, 14 repository-safety tests, both
  TypeScript checks, zero-warning lint/secret audit, 57 generated Production
  routes, 43 passed / 14 explicitly staging-only skipped Playwright journeys,
  a clean production dependency audit, and `git diff --check`.
- [x] Run the normal exact-target release procedure for application-bearing
  commit `156f9b1`: guarded Convex Production dry run/deploy and health check,
  GitHub Actions run `33311009377`, exact-SHA Vercel Production deployment, and
  canonical HTTP check all passed without Production product-data mutation.
- [ ] Run the credentialed isolated-staging journeys when the dedicated
  non-Production identities and variables are available. Keep these separate
  from the credential-free release gate.
- [ ] Complete legal/commercial pages and consent copy, full Arabic
  localization/language switching, and the measured performance sprint during
  final pre-launch closure, as explicitly deferred by the product owner.

### Jordan-first workflow hardening completed on 29 August

- [x] Preserve marketing-preference provenance across forms, imports, lead
  conversion, mock data, and Convex; do not treat a system default as explicit
  consent.
- [x] Canonicalize Jordan mobile numbers across validation, search, duplicate
  checks, mock behavior, and Convex.
- [x] Gate cash-shift closure on authoritative totals with loading, error,
  retry, stale-shift, and zero-total coverage; use tenant-local dates for
  transactions and CRM follow-ups.
- [x] Apply audit approval filtering before pagination, and make command search
  and duplicate-check failures explicit, retryable, and safely overridable.
- [x] Ship two-field branch-scoped lead capture, fast member creation with a
  **Create & sell membership** continuation, accessible pipeline actions, and
  reason-gated audited not-sold outcomes.
- [x] Keep committed reception verdicts visible until staff advances, increase
  coarse-pointer targets, and expose later CRM/reception pages instead of
  silently capped working sets.
- [x] Verify application/browser tip `ea962fa`: both TypeScript checks, lint and
  secret-output audit, 153 Vitest files / 937 tests, 14 repository-safety tests,
  51 generated Production pages, 39 passed / 14 explicitly credential-gated
  Playwright journeys, a clean production dependency audit, and
  `git diff --check` all passed.

### Next code/product candidates

- [x] Close the QoL data-boundary pass: exports fail rather than silently
  truncate, expired inline export bodies are purged, customer identity reads
  use bounded indexed paths, duplicate detection is paginated/indexed and
  volume-tested, and revoked push credentials are deleted.

- [x] Build one role-aware **Today** queue for due CRM work, renewals, unpaid
  balances, same-day access denials, pending approvals, cash variances and
  facility work. The shared dashboard aggregation is deterministic,
  role/branch-safe and count-truthful beyond its 12-row display limit; owners,
  managers, sales and reception receive tailored projections, and trainers
  retain their PT day (the auditor dashboard was retired with the role on
  2 September 2026). One-tap
  task completion, direct collect/renew actions, responsive ordering and empty,
  loading, expansion and truncation states are covered. Application tip
  `8c4be51` passed 945 Vitest tests and the full 41-pass/14-skip browser gate.
- [x] Add provider-free WhatsApp handoffs with editable prefilled copy,
  next-day follow-up, and an immutable handoff-attempt fact that never claims
  external delivery. Jordan `962` is the organization provisioning default,
  not a hardcoded country: tenant calling codes are configurable and explicit
  `+`/`00` international numbers are preserved.
- [x] Add branded bearer-token offer links with 1–60 day expiry, attribution,
  explicit and idempotent acceptance/decline, rate-limited public access, and
  staff-visible timeline/follow-up facts. Keep payment and membership
  activation out until their product/accounting policy is approved.
- [x] Give every new tenant a clean-slate onboarding path through preview-first
  member CSV import. The released UI is file-first with drag-and-drop/native
  selection, selected-file state, a sensible concrete branch default,
  downloadable template, normalized contacts, duplicate review, secondary raw
  CSV editing, and independently enforced 5 MB/10,000-row server limits.
  Imported unknown consent remains suppressed.
- [x] Add a signed-in **Maintenance** workspace with branch/gym-space-safe task
  creation, active/history views, quick presets, one-tap status actions, and
  downloadable QR shortcuts. Owners configure plain-language gym spaces such
  as Reception, Main floor, Studio, and Locker room under Settings. The QR
  opens an authorized prefilled workflow; it is not a public mutation endpoint.
- [x] Run the first realistic-volume query/index pass. Facility status queries
  and member/lead relationship projections are indexed; Today fixtures cover
  25,000 candidates and facility fixtures cover 600 tasks while preserving
  truthful counts and bounded results.
- [ ] Decide and approve the next policy-dependent product slice: live
  WhatsApp/SMS delivery, payment-backed offer checkout, or legally approved
  waiver/document collection. Do not silently infer provider, accounting,
  consent, retention, or legal policy.
- [x] Add a flexible onboarding import mapper for gyms whose files do not use
  RIVET's template headers. Preview automatic column matches, require explicit
  confirmation for uncertain matches, save an audited import batch, and offer
  a downloadable rejection report without retaining the original file longer
  than necessary. CSV and XLSX are supported; English/Arabic-style headings
  are recognized and the original file body is not persisted.
- [x] Add import-batch history and safe recovery: counts, creator, branch,
  timestamp, source filename, row results, resumable chunk state, and a bounded
  seven-day audited undo only for untouched profiles and membership-migration
  artifacts created by that batch.
- [x] Replace the member-create → sale redirect with one idempotent front-desk
  transaction for member, membership, payment/balance, and receipt. Failed
  downstream steps roll back the member, replays cannot double-charge, and
  deliberate duplicate-identity overrides require confirmation and audit
  evidence.
- [x] Verify the migration/front-desk application tip with 166 Vitest files /
  990 tests, 14 repository-safety tests, both TypeScript checks, zero-warning
  lint/secret audit, a 57-page Production build, 43 credential-free Playwright
  passes / 14 explicit staging-only skips / 0 failures, a clean Production
  dependency audit, and `git diff --check`.
- [x] Decide and implement the bounded membership-data migration contract:
  source plans map to active RIVET plans; active/scheduled terms, remaining
  visits, one current freeze, and dated opening receivables may be imported at
  an explicit cutoff. Historical paid totals are read-only evidence. Never
  fabricate old sales, payments, receipts, cash shifts, tax, or posted revenue.
  Preserve batch/row provenance and allow undo only while every created artifact
  remains untouched.
- [x] Add the member referral-sharing loop: authenticated opaque link creation,
  signup-safe trial attribution, CRM/source facts, first-sale reward handoff,
  rolling-window progress, copy/share controls, mock/Convex parity, and browser
  coverage. Never expose the member identity in the URL or count a booking as a
  successful reward before the first membership sale.
- [x] Verify the migration/referral batch with both TypeScript checks,
  lint/secret audit, 169 Vitest files / 1,011 tests plus 14 repository-safety
  tests, a 58-page Production build, clean Production dependency audit,
  `git diff --check`, and 46 credential-free Playwright passes / 14 explicit
  staging-only skips / zero failures.
- [x] Add recurring per-branch opening/closing checklist templates, role
  ownership, branch-local due/overdue state, reasoned exceptions, Today
  escalation, and failed-item conversion into a maintenance task. Photo
  evidence remains deliberately deferred until its file-retention/legal policy
  is approved.
- [ ] Keep Arabic/translation and final measured optimization last.

Release evidence: the application slices are `ea19e03` through `0db74af`,
with documentation reconciliation at `63d97de`. Both TypeScript checks,
lint/secret audit, 157 Vitest files / 958 tests, 14 repository-safety tests, the
51-page build, 41 Playwright passes / 14 explicit credential-gated skips / 0
failures, clean Production dependency audit, UI-pattern detector, and diff
check passed. Exact Production Convex `descriptive-meerkat-589` received the
additive index/functions after a no-deletion dry run and returned health `ok`.
GitHub Actions run
[33260137190](https://github.com/hashemnusair/Rivet/actions/runs/33260137190)
passed all jobs; exact-SHA Vercel deployment
`dpl_F2BWHM7DQWmVEaJA8HtwnbUUauQm` is `READY`. No Production tenant data was
seeded, imported, rewritten, or deleted by this release.

### Production closure completed on 29 August

- [x] Run current-head platform-owner acceptance for Overview, Applications,
  Gyms, Pricing & entitlements, Billing, and Support without page or console
  errors.
- [x] With explicit platform-owner approval, hide exact Hashem Test from public
  discovery through the audited listing control. Verify persistence after
  reload, absence from discovery, direct-URL not-found behavior, continued
  Elias Test visibility, and preservation of tenant history.
- [x] Revoke the obsolete `vercel-production` Convex deploy key while retaining
  `rivet_prod_cli` and the documented non-Production GitHub credential.
- [x] Create an exact-target snapshot export of Convex Production, including
  file storage, without purchasing a plan. Store it outside source control at
  mode `0600`, verify ZIP integrity, and record its checksum in the runbook.
- [x] Re-fetch GitHub and confirm `main` and `origin/main` at exact head
  `fb43a14`; no newer partner commit or unmerged non-Arabic slice was present.
- [x] Run read-only active-owner acceptance against the intended `elias test
  gym 1` tenant: dashboard, Operations/inventory, checkout readiness,
  Finance/statements/controls, receipt recovery, Settings, Renewal recovery
  off, and owner denial from `/platform` passed without console errors or
  Production writes.
- [x] Fix the valid-public-gym cold-load race so loading/recovery renders until
  the first ready marketplace snapshot, with not-found reserved for a proven
  missing ID. Commit `fb43a14` passed 914 Vitest tests, 39 credential-free
  Playwright journeys, GitHub Actions run `33240389955`, and Vercel Production
  deployment `dpl_Ep5eEmAYBdRrpyqH6Mf1hhvb29rj`.
- [x] Synchronize `main` with GitHub and confirm exact head `d06021e`; no new
  partner commit or unmerged non-Arabic partner slice was present.
- [x] Select exact Convex Production `descriptive-meerkat-589`, run the guarded
  dry run and deploy, verify no index deletion or destructive migration, and
  confirm `health:check` returns `ok`.
- [x] Run the aggregate renewal audit and read-only subscription preview.
  Renewal counts were all zero; the preview processed five organizations,
  found two eligible boundaries, projected zero invoice/past-due/suspension
  actions, and reported reconciliation disabled.
- [x] Remove backend deployment from the Vercel build path. `rivet-web` now
  runs `pnpm build`; the redundant Production `CONVEX_DEPLOY_KEY` was removed.
  Clean redeploy `dpl_8thJP5sjVUgH9YZREpQjgerpUbfh` built exact head
  `d06021e`, generated 51 pages, reached `READY`, and produced no initial error
  or HTTP-500 logs.
- [x] Read the public landing, gym directory, and one gym detail in Production
  without console errors. Two test gyms were publicly listed at that checkpoint;
  the subsequent closure above hid Hashem Test through the audited listing
  control while preserving its history, and left Elias Test visible. On
  14 September 2026 Elias decided to remove both test gyms and start
  Production fresh; the guarded procedure in docs/12 ("Fresh start") was run
  on 17 September 2026 and removed every test tenant.

The final application/code verification tip for this sprint is `3c99fc7`;
the final pushed history also includes this documentation reconciliation. The verified
credential-free gate is 148 Vitest files / 913 tests, 14 repository safety
tests, both TypeScript checks, lint and secret-output audit, a 51-route
production build, 39 passed / 14 explicitly skipped credential-gated
Playwright journeys, `pnpm audit --prod` with no known vulnerabilities, and a
clean worktree. GitHub Actions [33127740606](https://github.com/hashemnusair/Rivet/actions/runs/33127740606)
passed for that exact tip, and Vercel Production deployment
[`dpl_28TJU394KFMmiE1bxddpZj2TVMc5`](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/dpl_28TJU394KFMmiE1bxddpZj2TVMc5)
is `READY`; the canonical site returned HTTP 200. The 14 skipped journeys
remain open staging/Convex evidence, not failures. This sprint did not deploy
Convex or mutate Production data.

### Completed repository slices

- [x] Upgrade the matching Next.js and Next ESLint packages to the current
  compatible patch and remove the old production vulnerability chain with a
  regenerated lockfile.
- [x] Make public catalog and marketplace retry create fresh listeners, bound
  first snapshots with timeouts, retain the last good snapshot, preserve safe
  fallback plans, and recover after timeout or subscription failure.
- [x] Normalize/validate lead identity, enforce tenant-safe active lead-owner
  assignment, add audited contact correction, and project CRM progression from
  persisted timeline/trial/offer/conversion/loss facts across Convex, mock,
  lead detail, board counts, and dashboard funnel projections.
- [x] Add credential-free mock-browser role-routing coverage for member, gym
  staff, platform administrator, forbidden URLs, sign-out, cold refresh,
  unavailable access, and wrong-dashboard flashes.
- [x] Restore credential-free Playwright and repository safety gates in CI;
  keep Convex codegen credential-gated and do not add a Production deploy.
- [x] Remove the RIVET glyph and lockup image aspect-ratio warnings, and make
  billing deep-link focus deterministic.

### Open external and product gates

- [x] Run the exact-target Convex Production dry run/deploy only after owner
  approval; Production health, renewal aggregate, and subscription preview
  checks passed on 29 August.
- [ ] Run the credentialed isolated staging journeys, including the 14
  credential-gated browser journeys, with disposable identities and cleanup.
- [ ] Complete authenticated mobile Production acceptance. Active-owner desktop
  and platform-owner desktop acceptance are complete. Since 29 October 2026 phones get
  only the phone pages (docs/09), so phone acceptance covers those pages and the
  "for a computer or tablet" message.
- [x] Resolve Convex Production database I/O (1.65 GB used against the 1 GB
  Free-plan allowance). Elias reported on 14 September 2026 that Convex
  capacity is in order.
- [x] Decide the messaging channel and the email sender: WhatsApp only from
  RIVET's business number, and every operational email from
  `noreply@rivetjo.com` (Elias, 14 September 2026; docs/19). The WhatsApp part was
  superseded on 7 October (no automated WhatsApp); Elias confirmed on 9 November
  2026 that RIVET does not use WhatsApp Business at all.
- [ ] Decide product policy and activation for subscription reconciliation,
  packaging and pricing, accounting, and billing (docs/19 section 4 is still
  unsigned). Who pays WhatsApp message costs and the Friday prayer window no
  longer apply: RIVET sends no automated WhatsApp (9 November 2026).
- [ ] Resolve backups/recovery, WAF, monitoring, and operator ownership before
  pilot expansion.
- [x] Remove the Production test gyms and start fresh, following the guarded
  procedure in docs/12 ("Fresh start"). Done on 17 September 2026: release of
  `0d938f5`, snapshot, inventory, then Elias purged all five test tenants
  with Clerk cleanup and deleted the five leftover accounts and one rejected
  application; verification found no organization, no member data and only
  the two platform administrators (see `CURRENT_STATE.md`).
- [ ] Keep Arabic/final performance work, provider-backed WhatsApp/SMS,
  supplier marketplaces, autonomous purchasing, statutory accounting, and
  other separately scoped features outside this sprint. Provider-free
  WhatsApp handoff is complete and must not be confused with live delivery.

## Historical release index — 24 August 2026

The release sections below remain for chronological traceability. Their
historical deployment evidence must not be read as evidence that the current
repository-hardening head is deployed to Convex or Vercel Production.

### Release blockers

- [x] Make platform-subscription reconciliation explicitly default-off and add
  an aggregate-only impact preview. The mutation performs zero writes unless
  `RIVET_SUBSCRIPTION_RECONCILIATION_ENABLED=1`; keep that flag absent through
  this release.
- [x] Add reason-gated retail item refunds and same-day voids with bounded
  quantities, stock returns, payment/refund accounting facts, audit evidence,
  receipt recovery UI, and idempotent server handling.
- [x] Retain the native manual RTL coverage in local browser checks; production
  builds and deployment do not depend on a translation service.
- [x] Push the release to `main`, wait for GitHub Actions and Vercel, and deploy
  Convex only to exact Production `descriptive-meerkat-589`. Backend release
  `e7f8121` passed the dry run and deploy with no deleted indexes. The preview
  returned 5 processed subscriptions, 1 eligible boundary, and zero invoice,
  past-due, or suspension actions. Reconciliation remained disabled with zero
  writes, and health returned `status: ok`.
- [x] Remove the paid translation service from the production build and keep
  routine web deployments independent of translation credentials. Native
  Arabic fields, IBM Plex Sans Arabic, and manual RTL layout remain available.

- [x] Land the Five Pillars implementation, explicit renewal opt-in gate, and release evidence on `main` in application/release commit `1e01163d25cc6f9123001329877a45e33e5670ea`.
- [x] Deploy application commit `7e6ae92b9861892efa06f6d0d780d025fba3746d`, including Elias's four-tier subscriptions/live entitlements and unavailable-owner recovery. GitHub Actions run `32639554231` passed and Vercel Production deployment `H3DKcGPaGmr8Nzn28qJ7P6TZW1YD` completed.
- [x] Deploy the current safety-gated Convex functions to exact Production target `descriptive-meerkat-589`. The guarded dry run and deploy from `7e6ae92` passed schema validation with no deleted indexes; post-deploy health returned `status: ok`.
- [x] Historical item resolved 14 September 2026. Original task was to resolve the Convex above-Free-plan-limit warning before pilot launch so the Production backend is not exposed to service interruption. This release did not purchase a plan or change provider billing.

### Staging or Production verification

- [ ] After the gated backend deploy, verify platform billing and one retail
  checkout/receipt/refund-or-void path with an authenticated active Production
  workspace. Use disposable records only and preserve cleanup evidence. The
  available Chrome sessions had expired; both routes reached the sign-in screen
  without console errors, so authenticated acceptance is still open.

- [x] Run the aggregate-only `renewalJobs.releaseAudit` query after the Production safety deploy. Production returned zero renewal deliveries, delivery events, member-timeline records, and staff call tasks; all status/type groups and first/last timestamps were empty, so no cleanup was required.
- [x] Complete the signed-in active-owner desktop Production pass for the Elias
  Test tenant: `/operations`, `/finance`, `/reports/statements`, Settings,
  Renewal recovery off, checkout readiness, one receipt, direct platform
  denial, and console health all passed without a product-data write.
- [ ] Complete authenticated mobile Production acceptance. Credential-free
  responsive coverage is green, but the signed-in browser evidence remains
  desktop-only.
- [ ] Run the isolated staging connected journey from the release runbook with disposable records, supported accounting posting, source link, statement drill-down, tenant/branch/role denials, and verified cleanup. No role-specific staging identities or connected-staging variables were available; no functional staging writes were run.

### Product decisions

- [ ] Commercially approve the implemented Starter/Growth/Pro/Enterprise packaging, prices, capacity limits, trials, and downgrade/read-only policy. The four-tier catalog and server-owned capability gates are live, but remain provisional business policy rather than a signed-off launch contract.
- [ ] Approve membership revenue-recognition, depreciation, chart-of-accounts, inventory valuation, period-close, tax, and opening-balance policies before stronger accounting claims or historical backfill.
- [ ] Approve supplier-notification providers (WhatsApp/SMS are out of scope: no
  WhatsApp Business, confirmed 9 November 2026), templates, consent/quiet-hour/retry policy, and accountable owners before any live delivery.

### Future features

- [ ] Keep supplier marketplaces, supplier portals, autonomous purchasing/replacement, adaptive music, digital advertising, demographic targeting, hardware integrations, and statutory/tax/e-invoicing claims out of this release. Reconsider only as separate scoped work.

### Pre-launch cleanup from the historical release index

- [ ] Complete credentialed staging bodies and cleanup evidence for the
  registered journeys listed under TODO-012, plus true concurrent-write proof
  under TODO-007. The first realistic-volume read/index proof is complete with
  25,000 Today candidates and 600 facility tasks.
- [ ] Close the remaining deployed read-only Production verification items in the issue sections below without mutating real gym data.
- [x] Upgrade the pinned GitHub Actions from the historical v4 pins. The
  current workflow uses `actions/checkout@v7`, `actions/setup-node@v7`, and
  `pnpm/action-setup@v6`; the remaining cleanup items are tracked in the
  current release index above.

### Final Arabic and optimization pass

- [x] Superseded 3 October: Elias's Arabic branch was integrated and released
  (`11b0125`). Preserve the approved lock; final founder/device acceptance is
  tracked in the current priorities above.
- [ ] Run the dedicated performance/responsiveness pass only after release-critical verification and product decisions are complete. Do not optimize in this release.

## Historical direct-main repair — unavailable gym-owner login — 23 August 2026

- [x] Distinguish an owner whose active membership points to a suspended or cancelled organization from a true member-only identity.
- [x] Prevent that unavailable owner identity from initializing member registration, subscriptions, or member-shell APIs.
- [x] Replace the same-route **Back to sign-in options** link with a Clerk-backed **Sign out and use another account** recovery action.
- [x] Deploy and verify the affected Production session: truthful unavailable-workspace copy rendered, no member mutation ran, and no page or console errors remained.
- [x] Superseded 14 September 2026: the test gyms are to be removed, not restored (docs/12, "Fresh start"). The active-owner acceptance pass will run on the first real gym provisioned afterwards.

## Historical simplification slice — core CRM pilot — released 17 August 2026

- [x] Reduced the primary gym navigation and command palette to the core workflow: Dashboard, Leads, Follow-ups, Members, Reception, Payments, Personal training, Support, and Settings.
- [x] Preserved memberships, plans, cash shifts, reports, audit, and Automations as deep/contextual routes rather than removing them or changing their authorization.
- [x] Added one secondary finance switcher under Payments so transactions, Shifts & cash, and Reports remain discoverable without three competing primary entries.
- [x] Made gym-profile publish retries idempotent so an already-published draft does not create duplicate immutable versions or audit events.
- [x] Standardized the gym support workspace's loading, empty, and retryable error states while preserving two-way staff ↔ RIVET messaging.
- [x] Added explicit staging journey readiness reporting for implemented, credential-blocked, deferred, and not-run paths. Automations remains deferred behind the intentional Coming soon page.
- [x] Added the investor-facing readiness summary at `docs/15_INVESTOR_READINESS_BRIEF.md`.
- [x] Released `e3a4e9d8439738a358a129e32c9289ffa8bd4ea5` directly to `main`; the final fetch found no partner advancement, and the frozen frontend handoff and modular product plan were preserved.
- [x] Passed the full local quality gate: typechecks, Convex codegen, lint, 90 test files / 478 tests, 43-route build, 25 Playwright passes with 14 intentional staging/deferred skips, and `git diff --check`.
- [x] Recorded GitHub Actions [31978650324](https://github.com/hashemnusair/Rivet/actions/runs/31978650324), Vercel Production [J4Rz3YsXjUYL5XsjcFxCcdQ4N6TQ](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/J4Rz3YsXjUYL5XsjcFxCcdQ4N6TQ), and the canonical HTTP 200 check.
- [x] Verified Convex Production `descriptive-meerkat-589` with the exact-target non-verbose dry run/deploy: schema validation passed, no indexes were deleted, no `schema.ts` or destructive migration was introduced, and read-only `health:check` returned `{ "status": "ok" }`.
- [x] Kept this release read-only with respect to Production product data: no test memberships, payments, members, media, bulk cleanup, seed/import/restore/delete, or live operational-email activation.
- [x] Hardened the staging guard to require an explicit Production Convex URL and refuse to run when the configured staging URL cannot be proven distinct from Production.
- [ ] Complete the credentialed isolated-staging bodies when role identities are intentionally configured; the current workflow reports them as credential-blocked and performs no functional staging writes when those prerequisites are absent.

## Historical direct-main fix — Production member lookups — 16 August 2026

- [x] Reproduced the Production failure: member and membership lists loaded, but opening a member record crashed while reading `homeBranchId` from an absent realtime snapshot.
- [x] Fixed the realtime bridge in `c9ff56d5dada034689674a8e6fd4077430cdeb1e` so the ordinary initial query remains available until Convex delivers the first live value; added defensive member/lead detail guards and a Convex-mode regression test.
- [x] Passed frontend/Convex typechecks, Convex codegen, lint, 89 test files / 475 tests, the 43-route build, full Playwright with only credential-gated staging skips, focused member lookup journeys (3/3), and diff checks.
- [x] GitHub Actions [31910859527](https://github.com/hashemnusair/Rivet/actions/runs/31910859527) and Vercel Production deployment [5xJ4qsgmqDai92jK5XjTjWJWQPGn](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/5xJ4qsgmqDai92jK5XjTjWJWQPGn) completed successfully; `https://www.rivetjo.com` returned HTTP 200.
- [x] Confirmed a fresh Production member-detail load has no error overlay or console errors. This was frontend-only; no Convex deploy/schema change, Production product-data mutation, seed/import/restore/delete, or live operational-email activation occurred.

## Historical direct-main change — Automations UI postponed — 15 August 2026

- [x] Replaced the Automations workspace and direct rule-editor route with a clear Coming soon state while preserving the backend implementation and tests for later.
- [x] Passed the frontend typecheck, zero-warning lint, 89 test files / 474 tests, 43-route production build, 25 local Playwright passes with 14 staging-gated skips, and `git diff --check`.
- [x] Confirmed this change made no Convex deploy, schema/index change, Production product-data mutation, seed/import/restore/delete, or live operational-email activation.
- [ ] Revisit the preserved automation backend and run its isolated-staging quiet-hours/retry acceptance only after the Convex foundation and deployment path are settled.

## Historical direct-main release — automation rule integrity and suppression parity — 15 August 2026

- [x] Released `c75182764aac7d43a3a33de8ea5434acd1447064` directly to `main` after a final partner fetch; the frozen frontend handoff and modular product plan were preserved.
- [x] Standardized automation trigger forms and server validation: expiry checkpoints are deduplicated, expired-membership thresholds use `daysAfter` with `0` supported, malformed actions are rejected, and Queue message requires a tenant-owned message template.
- [x] Made manual automation runs use the same linked-member marketing suppression logic as the scheduler, preserving truthful sandbox delivery and operational manager notifications.
- [x] Passed both typechecks, Convex codegen, zero-warning lint, 88 test files / 473 tests, the 43-route production build, 25 local Playwright passes with 14 staging-gated skips, and `git diff --check`.
- [x] Verified Convex Production `descriptive-meerkat-589` with the exact-target non-verbose dry run/deploy: schema validation passed, no indexes were deleted, and no `schema.ts` or destructive migration was introduced. Read-only health returned `status: ok` and post-deploy logs had no new error events.
- [x] Recorded GitHub Actions [31900380886](https://github.com/hashemnusair/Rivet/actions/runs/31900380886) and the exact Vercel Production deployment [51UULH2C54uM1Dk4gnDwp7xcfTSX](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/51UULH2C54uM1Dk4gnDwp7xcfTSX); the canonical site returned HTTP 200.
- [x] Confirmed no Production seed/import/restore/delete, product-data mutation, or live operational-email activation.
- [ ] Complete the credentialed isolated-staging automation journey for quiet-hours suppression and transient retry recovery, with disposable cleanup evidence. The five remaining bodies are `provisioning`, `reception-entry`, `automation`, `member-portal`, and `isolation/audit`.

## Historical direct-main release — dashboard priorities and Follow-ups workspace — 15 August 2026

- [x] Released application commit `a7710c8085827b16037c49aa9e9dd3c0c948a3ba` directly on `main`; the final pre-commit fetch found no partner advancement, and the frozen frontend handoff/product plan were preserved.
- [x] Replaced the owner dashboard Pipeline funnel with actionable Operating priorities for renewal risk, outstanding balances, and open lead follow-up, using existing dashboard data without a backend or schema change.
- [x] Rebuilt Follow-ups as a responsive attention workspace with a vertical left filter rail, right-side Found matches results, selected-member context, exact Expiring/Expired filters, day/date controls, reset, retry, and empty states.
- [x] Passed local typechecks, Convex codegen/typecheck, zero-warning lint, 87 test files / 468 tests, the 43-route production build, 25 local Playwright passes with 14 staging-gated skips, and `git diff --check`.
- [x] Confirmed this frontend-only change made no Convex Production deploy, schema/index change, Production product-data mutation, seed/import/restore/delete, or live operational-email activation.
- [x] Recorded the exact post-push [GitHub Actions run 31898075938](https://github.com/hashemnusair/Rivet/actions/runs/31898075938): typecheck/lint/unit tests/build, generated-code verification, and Playwright preview passed; the authenticated Clerk → Convex smoke remained credential-gated/skipped. The exact Vercel Production check [AHWizGwwuvXXPtJjdyPrqwDKQDNe](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/AHWizGwwuvXXPtJjdyPrqwDKQDNe) passed, and the canonical site returned HTTP 200.
- [ ] Complete credentialed isolated-staging execution and disposable cleanup evidence for `provisioning`, `reception-entry`, `automation`, `member-portal`, and `isolation/audit`.

## CRM read-path and realtime responsiveness — 15 August 2026

- [x] Released `c4d8ee06ead649b45b15b977af0d62b956a1225c` directly to `main` after the final partner fetch found no advancement. The frozen frontend handoff and modular product plan were preserved.
- [x] Reused existing `domainRecords` indexes for branch-scoped CRM/reception reads and member activity, and batched member, membership, task, transaction, and renewal projection lookups to remove repeated full-collection/N+1 work.
- [x] Removed the duplicate Convex startup query from native watches and moved reception occupancy/shift totals plus the CRM pipeline onto the shared realtime bridge with failure-only fallback polling.
- [x] Passed local gates: both typechecks, Convex codegen, zero-warning lint, 85 test files / 464 tests, 43-route production build, 25 local Playwright passes with 14 staging-gated skips, and `git diff --check`.
- [x] Verified Convex Production `descriptive-meerkat-589` with the exact-target non-verbose dry run/deploy. Schema validation passed, no indexes were deleted, the release has no `schema.ts` delta or destructive migration, and read-only `health:check` returned `status: ok`. The recent read-only log history had no post-deploy events.
- [x] GitHub Actions [31896227309](https://github.com/hashemnusair/Rivet/actions/runs/31896227309) passed static checks, generated-code verification, unit tests/build, and preview Playwright. The authenticated smoke was credential-gated/skipped. Vercel’s exact Production deployment [5LQi669RfXf14jyLKGqQ6jZCz5Lv](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/5LQi669RfXf14jyLKGqQ6jZCz5Lv) completed, and the canonical site returned HTTP 200.
- [ ] Observe Production Convex Database I/O and function-call usage for 24–48 hours and record the before/after trend; do not claim a measured reduction from code inspection alone.
- [ ] Complete credentialed isolated-staging execution and cleanup evidence for the five remaining bodies: `provisioning`, `reception-entry`, `automation`, `member-portal`, and `isolation/audit`. No Production seed/import/restore/delete, product-data mutation, or live-operational email activation was performed.

## Production read-usage hardening — 15 August 2026

- [x] Released `cb2b73abef0eccaaf7c2b9ae79067265d501910e` directly to `main`, replacing broad 15-second background query polling with focus/reconnect refreshes for one-shot screens and preserving CRM/reception realtime subscriptions.
- [x] Switched the existing Follow-ups renewal queue to its realtime subscription; its 15-second fallback is used only after the live stream fails.
- [x] Added focused query-policy regression tests and passed the full local quality gates, including 85 test files / 464 tests and 25 preview browser passes.
- [x] GitHub Actions [31894165494](https://github.com/hashemnusair/Rivet/actions/runs/31894165494) and the exact Vercel deployment [Gger2SFEDmGhqoJ2mfEt1Rfji1A4](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/Gger2SFEDmGhqoJ2mfEt1Rfji1A4) completed successfully; the canonical site returned HTTP 200.
- [x] Confirmed this was frontend-only: no Convex schema/index/data change, Production deploy, seed/import/restore/delete, or live operational-email activation.
- [ ] Observe Production Convex Database I/O and function-call usage for 24–48 hours and record the before/after trend. If usage remains high, inspect the highest-reading functions before changing CRM realtime behavior.

## Historical direct-main release — support chat, CRM, PT packages, and member UX — 14 August 2026

- [x] Released `3c6ce09aac5c4dee71fe88c93116d78af0729a83` directly to `main` after preserving partner commits and the frozen frontend handoff. Two-way gym ↔ platform support chat, four-column lead drag/drop, expiring/expired follow-up filters, safe PT package deletion, and the simplified member home/per-gym journey are implemented.
- [x] Verified Convex Production `descriptive-meerkat-589` with the exact-target non-verbose dry run/deploy. No indexes were deleted; schema validation passed; the release commit added no schema delta. Read-only `health:check` returned `status: ok`, and recent read-only logs contained only expected unauthenticated guard events.
- [x] GitHub Actions [31834979651](https://github.com/hashemnusair/Rivet/actions/runs/31834979651) passed static checks, generated-code verification, and preview Playwright. Vercel’s exact commit check reports deployment [6cJ6gaK8LRFN9K1zLbTEUiyoM8S5](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/6cJ6gaK8LRFN9K1zLbTEUiyoM8S5) complete; the canonical site returned HTTP 200.
- [x] Ran isolated staging [workflow 31835407484](https://github.com/hashemnusair/Rivet/actions/runs/31835407484) with authenticated smoke, operational, realtime, owner-settings, and functional switches enabled plus `staging_journeys=all`. Smoke, membership lifecycle, realtime, and owner settings passed with disposable cleanup/policy restoration evidence. The Production-target guard was not bypassed.
- [ ] Complete the credential-gated functional staging run. The manager Clerk storage state is missing, so no functional body ran. The five bodies still awaiting execution are `provisioning`, `reception-entry`, `automation`, `member-portal`, and `isolation/audit`; retain cleanup evidence for every disposable target.
- [ ] Add and execute isolated-staging concurrency proof for payment collection, PT cancellation, profile synchronization, and media publishing before claiming complete staging acceptance.
- [ ] No Production seed/import/restore/delete/product-data mutation or live operational-email activation was performed by this release.

## Gym profile media preview and finalization fix — 14 August 2026

- Direct-main release commit `0aa1599b14e81dcc06a81e47e09387beeff9f63a` is pushed to `main` and `origin/main`; the final fetch found no partner advancement. The frozen `FRONTEND_HANDOFF.md` and product-plan-only `docs/14_MODULAR_WORKSPACE_PLAN.md` were not changed.
- Logo, cover, and gallery selections now preview locally and are uploaded only when the operator saves the profile draft. Client validation covers JPEG/PNG/WebP, 5 MB maximum, and accessible descriptions; failed saves clean up newly uploaded pending assets, while discard clears local previews without mutating Production.
- Fixed the `media:finalizeUpload` Production error by sending `authorizeFinalize` only its declared authorization fields instead of the full upload argument object. Focused Convex and Settings regressions cover the server boundary and deferred-upload behavior.
- Convex Production `descriptive-meerkat-589` passed the exact-target non-verbose dry run/deploy with schema validation complete and no deleted indexes; the release has no `schema.ts` delta or destructive migration. The read-only health query returned `status: ok`, and recent logs showed only expected unauthenticated guard events.
- GitHub Actions [31807295256](https://github.com/hashemnusair/Rivet/actions/runs/31807295256) passed generated-code consistency, typecheck/lint/unit/build, and Playwright preview. The authenticated smoke was credential-gated/skipped. Vercel’s Production deployment for the same SHA completed successfully at [the deployed build](https://rivet-mqce4n2q8-nusairhashem04-gmailcoms-projects.vercel.app).
- Local gates passed: 83 test files / 456 tests, both TypeScript checks, Convex codegen, lint, production build, 24 Playwright passes with 14 staging-gated skips, and `git diff --check`. No Production product-data mutation or live operational-email activation occurred.

## PT package volume-pricing correction — 14 August 2026

- Direct-main release commit `11504b9583e5f7f40bc8edc5a4d1a7301d679781` is pushed to `main` and `origin/main`.
- The PT package editor now has one numeric sessions field and a visible price-per-session tracker. The suggested guide is 12 sessions / JOD 240 (JOD 20 per session), 20 / JOD 300 (JOD 15 per session), and 30 / JOD 400 (JOD 13.333 per session); arbitrary counts receive deterministic suggestions, and the total remains editable subject to the existing volume-pricing ladder.
- GitHub Actions [31803917097](https://github.com/hashemnusair/Rivet/actions/runs/31803917097) passed generated-code verification, typecheck/lint/unit/build, and Playwright preview. Vercel Production [completed the deployment](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/AjxuxEW8m2qGgf3hVj3K7vYU9ovU). The authenticated CI smoke remained credential-gated/skipped.
- No Convex schema/backend deployment or Production product-data mutation was required for this frontend/shared pricing correction. Existing package definitions and historical PT orders remain unchanged until an authorized operator edits a package.

## Release alignment — 14 August 2026

- Current direct-main implementation release is `a374f0e9ba31384e2b8a132995c9c18be973e26d`; the final pre-commit fetch found `origin/main` at `a61d0de`, so partner work was preserved. The frozen `FRONTEND_HANDOFF.md` and product-plan-only `docs/14_MODULAR_WORKSPACE_PLAN.md` were not changed.
- Vercel Production reports a completed deployment for the application SHA at [deployment status 36Zjw9Q6wAAoXjnQW8Epc5Cdksr7](https://vercel.com/nusairhashem04-gmailcoms-projects/rivet-web/36Zjw9Q6wAAoXjnQW8Epc5Cdksr7). Subsequent main commits in this handoff are documentation-only; their ordinary CI/Vercel redeploys were monitored and no application source changed after `a374f0e`.
- Convex Production `descriptive-meerkat-589` was dry-run and deployed exactly from `a374f0e` through the safe non-verbose wrapper. The dry run and deploy reported no index deletions; schema validation completed and only `customerProfileEvents.by_profile` and `customerProfileEvents.by_user_id` were added. The read-only health query returned `status: ok`, and recent read-only logs showed only expected unauthenticated guard events. The schema comparison to `eb82f8d` is additive/widening only; no destructive migration was proposed or run.
- The PT, CMS/media, shared-profile, multi-gym member experience, itemized-charge, and five staging-body implementation is released in code. Local gates passed with 83 test files / 453 tests, the production build, 24 preview E2E passes, and 14 local staging-gated skips.
- Manual staging run [31761753434](https://github.com/hashemnusair/Rivet/actions/runs/31761753434) used all requested switches and `staging_journeys=all`. Staging alignment, authenticated smoke, membership lifecycle, realtime, and owner-settings/trial-schedule passed; cleanup archived disposable members and restored the original policy. The functional gate stopped before writes because `PLAYWRIGHT_CLERK_STORAGE_MANAGER` is missing.
- The five formerly missing bodies are now authored/wired but still need credential-complete isolated-staging execution: `provisioning`, `reception-entry`, `automation`, `member-portal`, and `isolation/audit`. No functional journey writes occurred in the latest run. No Production seed/import/restore/delete, product-data mutation, or live operational email was performed.

## P0 — PT, CMS, and member experience completion — implemented; staging acceptance pending

- [x] PT packages are editable with one numeric sessions field, visible volume-pricing guidance (12/JOD 240, 20/JOD 300, 30/JOD 400), arbitrary positive session counts, pricing-ladder validation, archive status, branch access, and immutable historical order snapshots.
- [x] Pending PT orders support reasoned, audited, idempotent unpaid cancellation with atomic charge voiding; partial/full-payment paths remain on explicit refund/void flows.
- [x] Member-detail payment collection is charge-specific and bounded by that charge's outstanding balance.
- [x] Gym CMS media lifecycle supports validated logo/cover/gallery upload, draft/save/publish, preview, replacement/removal/order, alt text, eligibility messaging, and published-version cleanup protection.
- [x] Gym profile media selection previews locally and defers `finalizeUpload` until the draft save, preventing the prior server-error path during file selection.
- [x] Member-owned profile fields synchronize to linked gym records by verified identity without changing marketing consent or exposing cross-gym records.
- [x] Member experience is multi-gym and mobile-first with per-gym dashboard cards, branding, check-in totals, end-date/days-remaining facts, scoped activity, and an on-demand expiring QR dialog.
- [x] Focused Convex, mock, component, browser, and release-harness regressions are included.
- [ ] Configure the missing manager staging identity and run all five newly authored journeys against isolated staging; retain cleanup evidence for every disposable target.
- [ ] Add/execute isolated-staging concurrency proof for payment collection, PT cancellation, profile synchronization, and media publishing before claiming full release acceptance.

## P1 — Simplify CRM queues and clean up archived members — implemented and release-aligned

### Confirmed behavior

- [x] A self-service trial selected for a real gym/branch creates a tenant-scoped trial_booked lead automatically. A standalone RIVET member account has no gym context, so it does not create a meaningless unassigned lead.
- [x] Leads linked to archived members are excluded from Convex and mock lead lists. Missing converted-member links are also hidden after permanent deletion.
- [x] Follow-ups no longer duplicates trial work. Trial booking, completion, and sale decisions remain in Leads.
- [x] Leads now shows only active Trial and Membership sale work; closed Successful/Not successful outcomes remain available through lead/member history instead of the working board.
- [x] Follow-ups no longer renders a duplicate New & unassigned lead lane; it is limited to actionable tasks and renewal queues.
- [x] Convex and mock task projections hide closed-lead, archived/deleted-member, and dangling tasks, with persisted regression coverage before and after permanent member deletion.
- [x] Archived members can be filtered in the Members directory.
- [x] Permanent member deletion is owner/manager-only, requires an exact-name confirmation and reason, and is blocked by active/scheduled memberships, collectible balances, or future PT bookings. Financial, timeline, and audit facts remain immutable.
- [x] Lead list projection reads are batched to remove the per-lead branch/owner/timeline query multiplier; query caching avoids repeated refetches on every focus/remount.

### Remaining release work

- [ ] Review the archived-member list in the target gym and explicitly delete only the records the gym has approved for permanent removal. This pass intentionally performed no Production mutation.
- [x] Run the complete typecheck, Convex codegen/typecheck, lint, Vitest/Convex, build, and preview browser gates for this local change set. Credentialed staging specs remain gated on staging identities.
- [ ] Measure the slowest Production routes with browser performance traces and Convex logs before adding further caching or pagination changes.

## P0 — Simplify CRM and prevent member-only lead conversion — implemented and release-aligned

- [x] Replace the multi-stage offer/conversion journey with Trial → completed/not completed → membership sale successful/not successful.
- [x] Create a successful sale's member, membership, charge, included PT credits, timeline, and audit facts atomically.
- [x] Reuse one matching active legacy member and create only the missing membership; stop safely when multiple member records match.
- [x] Reject the old member-only conversion mutation so a won lead cannot be created without the membership sold.
- [x] Allow an existing branch-eligible plan or a custom name, price, duration, and included PT-session count during the sale.
- [x] Persist custom choices as real branch-scoped plans instead of unstructured member notes.
- [x] Remove offer controls and arbitrary stage dragging from the primary CRM; preserve historical offer facts without deleting data.
- [x] Rename the operator surfaces to Leads and Follow-ups and reduce the working board to two truthful active-work groups; keep closed outcomes in history.
- [x] Add persisted Convex, mock-adapter, and staging-journey coverage.
- [x] Implement and test the Convex backend and Vercel frontend integration; historical exact-target evidence is retained in the release-alignment section above. The current repository-hardening head still requires its own approved Convex Production dry run/deploy before it can be treated as live.
- [ ] Verify two disposable completed-trial sales against isolated staging: one using an existing plan and one using a custom plan. The final run was blocked before this body by the missing manager Clerk storage state.

## How to use this file

- `P0` blocks a trustworthy pilot or can expose data, money, access, or misleading system state.
- `P1` materially reduces operational quality but does not block the first supervised pilot.
- `P2` is a post-pilot improvement or an intentionally deferred product decision.
- `P3` is deliberately scheduled after functional, security, accessibility, and launch-critical work.
- `Confirmed` means the behavior was observed in code, a test, or a browser run.
- `Needs verification` means there is a credible risk or regression report, but it must be reproduced against the current head before changing behavior.
- Every fix must add or update a focused test and add its commit and evidence to the closure log.
- Update an item's status and evidence when it changes; never erase the history of a release blocker.

## P0 — Supervised disposable production onboarding — completed 10 August 2026

- [x] Accept the Clerk owner invitation in a private/incognito browser so the platform-admin and gym-owner sessions cannot mix.
- [x] Confirm the invited identity resolves to the provisioned `Hashem Test` organization with the `owner` role and the first branch.
- [x] Complete the first-owner setup: organization settings, branch details, and one membership plan.
- [x] Exercise lead → member → membership → cash payment → receipt → check-in with disposable data.
- [x] Confirm the member timeline contains conversion, profile creation, membership sale, payment, and check-in in chronological order.
- [x] Verify the relevant audit events, close the JOD 80.000 drawer without variance, and confirm daily reconciliation after reload.
- [x] Hide the disposable tenant from the public directory and suspend its subscription after verification. Completed for the exact `Hashem Test` target on 10 August 2026. Do not run `seed:seedDemoTenant` in Production.

## P0 — Complete cash-shift recovery and Production verification

### Observed problem

Opening the first Production cash shift succeeded in Convex, but the subsequent shift-page refresh crashed with `Cannot read properties of undefined (reading 'amount')`. The `shifts.current` operation correctly returns `{ shift, totals }`, while `ConvexGymOSApi.getCurrentCashShift` incorrectly cast that whole envelope to `CashShift`. The page therefore tried to read `openingFloat.amount` from the envelope instead of its nested shift. The mutation dialog briefly disappeared before the route failed, creating a confusing flicker and leaving the operator unsure whether the financial action completed. The global error boundary then falsely claimed the Production application was an in-memory demo where nothing could be lost, and its reset-only **Try again** action simply rendered the same malformed data again.

### Completion criteria

- [x] Unwrap the current-shift envelope at the Convex adapter boundary and cover both open-shift and no-open-shift responses with contract tests (`8e81bd4`).
- [x] Replace demo-only global error copy with Production-safe guidance that does not claim a mutation failed or succeeded without evidence, and provide working reload/back recovery actions (`8e81bd4`).
- [x] After deployment, confirm the already-open Production shift renders once with its JOD 50.000 opening float; Production verification passed on 9 August 2026.
- Verify duplicate-open attempts remain blocked with an inline `SHIFT_ALREADY_OPEN` error rather than a route crash.
- Keep the opening dialog in a stable pending/success transition until refreshed shift data is renderable; do not flicker back through stale content.
- Add focused UI coverage for open → refresh → render, mutation failure, ambiguous post-mutation recovery, duplicate open, and error-boundary recovery.
- [x] Resume and verify the membership sale, JOD 30.000 cash payment, receipt, and JOD 80.000 expected drawer total after the deployed shift page passed the recovery check.
- [x] Close the shift and verify reconciliation before considering the Production recovery complete. The JOD 80.000 expected and counted totals matched, daily cash collection was JOD 30.000, variance was JOD 0.000, and the append-only audit recorded `shift.close`.

## P0 — Fix first-time invited-owner account creation

### Observed problem

The Production owner invitation successfully carried a Clerk invitation ticket back to RIVET, but provisioning configured its redirect as `/login`. That route renders RIVET's custom password-only sign-in form and does not consume `__clerk_ticket` or branch on Clerk's `__clerk_status`. A first-time owner therefore sees a required password even though no account or password exists. The only visible account-creation link says **Create a member account** and drops the invitation query parameters. During production verification, the owner had to preserve the ticket manually while navigating to the existing account-creation route.

### Completion criteria

- Add a dedicated, branded **Accept gym invitation** route and use it for owner and staff invitation redirects.
- Preserve and consume the Clerk invitation ticket; never place the ticket in logs, analytics, screenshots, or repository fixtures.
- Handle Clerk's `sign_up`, `sign_in`, `complete`, expired, revoked, and invalid invitation states explicitly.
- For a new identity, say **Create your owner account**, collect the required profile fields, let the user set a password, and continue without exposing member-specific copy.
- For an existing identity, say **Sign in to accept your invitation** and preserve the invitation through authentication and verification steps.
- After acceptance, resolve the authenticated Convex membership, select the provisioned organization when necessary, and open the correct gym workspace automatically.
- Provide clear recovery actions for an email mismatch, an already accepted invitation, and an expired invitation.
- Add component and end-to-end coverage for new-owner signup, existing-user acceptance, query-parameter preservation, profile completion, and final owner-role routing.
- Treat this as a release gate before inviting a real gym owner.

#### Implementation status

- [x] Added the branded `/login/accept-invitation` route and changed protected provisioning invitations to land there instead of the generic member sign-in page.
- [x] Preserved Clerk's ticket/status query parameters, handled sign-up, sign-in, complete, expired, revoked, invalid, already-accepted, and email-mismatch states, and kept ticket values out of surfaced error copy.
- [x] Added the owner-specific profile/password form and finalized the Clerk ticket session through the current Clerk future-resource API; the existing role-routing handoff continues from `/login`.
- [x] Added focused schema, signup, sign-in, error-sanitization, and provisioning redirect tests. Local typecheck, Convex typecheck, lint, and 277-test unit suite pass.
- [ ] Run a credentialed Production acceptance with a fresh invited owner and an existing invited user, including profile completion and automatic owner-workspace routing. Keep the invitation release-gated until that browser check passes.

## P1 — Make application review notes explicit and auditable

### Observed problem

The application review textarea looks independently editable, but its value was only submitted when **Mark under review**, **Approve application**, or **Reject application** was clicked. There was no **Save note** action or save-state feedback. Once a decision was final, the textarea was disabled, so an operator could not add a follow-up note. During the 9 August production verification, the application was approved successfully but no review note was persisted.

### Completion criteria

- Add an explicit **Save note** action with saving, saved, failure, and unsaved-change states.
- Explain whether a decision button also saves the current note.
- Permit a platform administrator to append an internal note after approval/rejection without rewriting the original decision or its audit event.
- Treat post-decision notes as append-only platform audit facts with actor and timestamp.
- Warn before changing applications with unsaved text.
- Add unit/component coverage for independent save, decision-with-note, failure recovery, finalized applications, and authorization.

### Implementation status

Review notes now have an explicit save mutation with platform-admin authorization, audit before/after values, save feedback, clear-note support, and editing after approval or rejection. Background refresh no longer overwrites unsaved note typing. Production visual verification of an edited final note remains open.

## P1 — Make dashboard branch-scope copy data-driven

### Observed problem

The owner dashboard says **Both branches, consolidated** whenever the branch selector is set to **All branches**. That sentence is hardcoded from the original two-branch preview scenario. The disposable Production tenant has exactly one active branch, so the dashboard currently makes a false claim about the tenant's structure.

### Completion criteria

- Derive the dashboard scope description from the authenticated session's actual accessible branches and selected branch.
- For one accessible branch, name that branch or use accurate singular copy.
- For multiple accessible branches with no branch selected, use accurate aggregate copy such as **All 3 branches, consolidated**.
- For an explicitly selected branch, continue naming that branch.
- Define a safe empty/loading fallback that does not claim a branch count.
- Remove assumptions tied to the seeded Forge Fitness tenant.
- Add component coverage for zero/loading, one, two, and three-or-more accessible branches plus an explicitly selected branch.

### Implementation status

The hardcoded two-branch copy is replaced by `dashboardScopeDescription`, which handles selected, singular, aggregate, and loading scopes. Focused coverage now covers all four cases; the remaining work is visual verification in a real one-branch Production workspace.

## P1 — Fix lead-capture contact and owner fields

### Observed problem

The lead schema, API contract, persistence layer, detail screen, and duplicate-conversion checks support an optional email address, but the **New lead** dialog never renders an email input. A phone-only lead is valid and must remain supported, but staff currently have no way to capture an email when the prospect provides one. This weakens identity matching and prevents future email follow-up without editing the record elsewhere. The owner selector also appeared blank during Production testing even though the current gym owner was silently assigned and later appeared on the lead card; its option query only requests active salespeople and therefore cannot render the selected owner identity.

The dialog now keeps the current actor visible as an owner, includes active
staff beyond salespeople when the caller can read them, and provides a real
**Unassigned** choice. The current contract is now enforced at the Convex
boundary and mirrored by the mock adapter and frontend validation.

### Implementation status

- [x] Optional email is trimmed, lowercased, blank-to-undefined, and rejected
  when malformed; phone-only leads remain valid.
- [x] Normalized identity is preserved through lead detail and member
  conversion, and duplicate matching remains tenant-safe.
- [x] Owner assignment consistently accepts only active same-tenant owner,
  manager, or sales users, rejects inactive/foreign/unknown or
  receptionist/trainer-only targets, and preserves explicit **Unassigned**.
- [x] Contact correction for name, phone, and optional email is authorized,
  validated, audited with before/after facts, and recorded as a non-pipeline
  timeline fact with clear UI dirty/success/error states.
- [x] Convex, mock, adapter, component, authorization, audit, duplicate, and
  browser coverage includes invalid email, self-assignment, invalid roles,
  cross-tenant targets, conversion, and phone-only leads.

### Completion criteria

- Add a clearly optional email field to **New lead**, with email autocomplete, normalization, validation, and accessible error text.
- Keep phone-only lead creation valid; do not make email mandatory.
- Persist and display the email in the lead context and carry it into the converted member record.
- Include both phone and email in duplicate detection without leaking cross-tenant matches.
- Ensure the owner selector visibly represents the value that will be saved. Include every legitimately assignable current user, or show a clear **Unassigned** value rather than silently persisting a hidden owner.
- Define which roles may own leads and which roles may assign them, then enforce the same rules in both the selector and server authorization.
- Define an authorized edit path for correcting or adding lead contact details after capture, with timeline/audit treatment appropriate to identity changes.
- Add tests for phone-only, phone-plus-email, invalid email, normalization, conversion, visible owner assignment, unassigned leads, and same-tenant/cross-tenant duplicate behavior.

## P0 — Make offer delivery and status truthful

### Observed problem

The original flow said **Create offer**, immediately persisted `status: "sent"`, and wrote **Offer sent** to the timeline even though it only created an internal record. That wording created a serious operational risk: staff could reasonably believe an offer reached a lead when nothing left RIVET. The implementation status below records the corrective draft/manual-confirmation slice; provider-backed delivery remains a separate follow-up.

### Implementation status

- [x] Offer creation now records an immutable-price **draft** and an `offer_drafted` timeline fact without advancing the lead to **Offer sent**.
- [x] Staff can explicitly confirm manual delivery through email, WhatsApp, SMS, or another channel; the actor, timestamp, channel, optional safe reference, lead stage, timeline, and audit event are recorded only after that confirmation.
- [x] Missing contact data and repeat delivery attempts are rejected; failed/unattempted delivery cannot display as sent.
- [x] Mock, Convex adapter, Convex domain, component-facing UI, unit, and browser coverage are aligned.
- [x] Delivered offers can be explicitly accepted or declined. Declines require a reason and return the lead to follow-up; acceptance, decline, expiry projection, and conversion preserve truthful timeline/audit state, and conversion never emits duplicate acceptance facts.
- [x] Stable branded public offer views and the customer-facing acceptance/
  decline surface are complete with bearer tokens, expiry, rate limiting,
  idempotency, attribution, and staff-visible facts.
- [ ] Provider-backed delivery, delivery retries/webhooks, payment collection,
  and membership activation remain policy-dependent work. Manual confirmation
  and provider-free WhatsApp handoff must not be described as provider
  delivery.

### Completion criteria

- Separate **Record/draft offer** from **Send offer**; never claim an offer was sent solely because an internal record was created.
- Let staff select an available delivery channel based on captured contact data, with a deliberate manual-delivery option when external messaging is not configured.
- For provider delivery, persist queued, provider-accepted, delivered, failed, bounced, and retried states as appropriate; expose failures and safe retries to the operator.
- For manual delivery, require an explicit confirmation and record who confirmed it, when, through which channel, and any safe external reference—without storing message credentials or sensitive provider payloads.
- Generate a stable, branded offer view/document with plan, historical offered price, expiry, gym identity, and clear acceptance/contact instructions.
- Keep offer price and plan history immutable after the offer is issued; later plan edits must not rewrite it.
- Append accurate lead-timeline and audit facts for creation, delivery attempt, success/failure, expiry, acceptance, and conversion.
- Add tests proving a failed or unattempted delivery can never display as **sent**.
- Treat this as a release gate before real sales staff use the CRM.

## P1 — Make CRM progression reflect actual events

### Observed problem

After a Production lead moved directly from **Contacted** to **Offer sent**, the lead stepper painted **Trial booked** and **Trial done** as completed even though no trial was booked or completed and no corresponding timeline facts existed. The UI currently treats every stage before the lead's current ordinal position as historical fact. That is misleading in a pipeline where valid paths can skip stages.

### Implementation status

- [x] Lead detail milestones now derive completed, current, skipped, and pending states from timeline, trial-booking, conversion, and delivered-offer facts rather than enum position alone.
- [x] Skipped trial milestones are visibly marked and announced to assistive technology; direct contact → offer paths no longer fabricate a trial history.
- [x] Added pure unit coverage for skipped-trial, completed-trial, no-show,
  cancelled-trial, manual/accepted/declined-offer, lost, converted, and
  ordinal-only states plus browser assertions in the CRM journey.
- [x] Board counts and dashboard funnel semantics now consume the same shared
  event-backed facts. Credentialed Production visual verification remains an
  external release gate, not a code gap.

### Completion criteria

- Define which pipeline stages are current state, which are optional milestones, and which require an actual domain event.
- Derive completed milestone presentation from persisted lead/timeline/trial facts rather than ordinal position alone.
- Permit valid paths such as contacted → offer sent without visually fabricating a trial.
- Preserve a clear current-stage indicator while distinguishing skipped, completed, and not-applicable milestones.
- Keep board counts, lead detail, dashboard funnel, timeline, and trial state consistent from the same source of truth.
- Add tests for straight-through, skipped-trial, completed-trial, lost, converted, cancelled-trial, and no-show paths.

## P1 — Fix Reception verdict-card collisions and responsive hierarchy

### Observed problem

During the duplicate-check-in verification in Production, the guard correctly blocked a second scan, but the result card's identity and membership-fact regions collided. The long name **Production QA Member** overflowed its shrinking flex column into the adjacent **Plan** heading/value, creating overlapping text and an unclear reading order. The current row gives the facts grid enough intrinsic width to squeeze the identity block below the width of an unbroken word.

### Implementation status

- [x] Replace the identity/facts flex row with bounded grid columns; stack the facts below the identity when the console is narrow.
- [x] Add long English/Arabic text wrapping, explicit RTL direction for the Arabic name, and non-overlapping action wrapping.
- [x] Add component coverage and a browser assertion at desktop and narrow tablet widths.
- [ ] Repeat the duplicate-scan check against the live Production tenant at laptop, tablet, phone, and large-text zoom sizes; retain the exact commit and screenshot in the pilot notes.

### Completion criteria

- Replace the fragile identity/facts flex sizing with an explicit responsive grid or bounded flex basis so neither region can overlap the other.
- Keep the member name readable with deliberate wrapping or truncation, while member number and phone remain visually attached to the identity.
- Move the fact grid below the identity when available width is insufficient; preserve a clean desktop layout at wider widths.
- Verify allowed, warning, blocked, overridden, and committed states with long English names, long Arabic names/RTL, large text zoom, and narrow laptop/tablet/phone widths.
- Keep action buttons reachable without colliding with identity, facts, reasons, or critical notes.
- Add a focused component regression test and a visual/browser assertion for the long-name duplicate-scan state shown during Production verification.

## P1 — Make the default marketing preference transparent and attributable

### Observed problem

The Production lead-conversion flow did not show a marketing-preference choice, while the resulting member record displayed **Marketing: Opted in**. RIVET's chosen product policy is to keep **Opted in** as the default for newly created members. The remaining product gap is transparency and provenance: staff and members should be able to see the default, change it easily, and distinguish a system-applied default from an explicit member choice.

The approved product decision is **Opted in by default** across manual member creation, lead conversion, and imports. An explicit **Opted out** choice must always be preserved. The implementation is aligned with that policy after an overlapping feature slice temporarily changed omitted values to opt-out. Consent provenance, wording/version, revocation history, and a member-facing opt-out flow are still required before marketing automation is enabled.

### Implementation status

The current vertical slice adds an attributable preference object to member details, preserves legacy boolean records with a compatibility `system_default` fact, marks imports as `imported`, shows the choice during lead conversion and manual member creation, and records staff-assisted changes in the member timeline plus audit stream. Member-facing withdrawal, channel-specific suppression, and campaign enforcement remain intentionally open.

### Completion criteria

- Keep **Opted in** as RIVET's consistent default across manual member creation and lead conversion unless the operator or member selects **Opted out**.
- Show the marketing preference clearly before member creation/conversion and never hide the value that will be persisted.
- Store preference status with provenance such as `system_default`, `staff_selected`, or `member_selected`, plus timestamp, actor where applicable, wording/version, and applicable channels; preserve later changes as append-only facts.
- Never describe a system-applied default as explicit consent or claim that the member actively selected it.
- Keep essential transactional/service messages separate from marketing preferences.
- Provide an obvious member-facing and staff-assisted opt-out path and apply the current preference before any campaign send.
- Make the default configurable by channel or market if a later compliance/product review requires different behavior; changing that configuration must not rewrite historical provenance.
- Add tests for omitted/defaulted, explicit false, explicit true, import, conversion, preference changes, cross-channel behavior, and authorization.

## P1 — Build a branded transactional-email system

### Observed problem

The production applicant-confirmation and approval messages deliver successfully but look like minimally formatted text emails. The Clerk organization invitation is also close to the provider default. The production invitation was categorized by Gmail as **Promotions**, and sender avatars were blank. Gmail category placement is ultimately decided by the mailbox provider, so it cannot be guaranteed, but authentication, sender reputation, message construction, and recipient behavior can be improved and measured.

### Email families in scope

- Gym application received — applicant confirmation.
- New gym application — internal RIVET sales/platform notification.
- Application approved/rejected.
- Clerk organization owner invitation.
- Gym staff invitations.
- Authentication and account-recovery emails.
- Future receipts, payment notices, renewals, and operational alerts.

### Design-system work

- Create a reusable, email-safe RIVET template system rather than composing separate HTML strings inside Convex actions.
- Use a restrained 600px layout, hosted RIVET logo, paper/ink/signal palette, clear hierarchy, one primary CTA, useful preheader, contact/help path, and consistent legal footer.
- Provide both HTML and plain-text bodies; keep the message small and usable with images disabled.
- Use table-based email layout and inline styles that render predictably in Gmail, Outlook, and Apple Mail, including mobile and dark-mode checks.
- Keep transactional language direct; do not make service messages resemble campaigns.
- Add rendered fixtures or previews to the repository for visual review and regression testing.

### Resend work

- Replace the current application email HTML builders with the shared template system.
- Use a monitored, reply-capable identity such as `support@rivetjo.com` or `hello@rivetjo.com` where appropriate instead of relying exclusively on `noreply@rivetjo.com`.
- Confirm the From, Reply-To, return path, DKIM, SPF, and DMARC alignment for every production message.
- Run Resend Deliverability Insights on each template.
- Disable open/click tracking for sensitive transactional mail unless there is a demonstrated operational need.
- Consider a dedicated transactional sending subdomain after reviewing reputation and alignment tradeoffs.

References: [Resend Deliverability Insights](https://resend.com/docs/dashboard/emails/deliverability-insights), [Resend DMARC guide](https://resend.com/docs/dashboard/domains/dmarc).

### Clerk work

- Customize the Production organization-invitation, staff-invitation, sign-in, verification, and recovery templates in **Clerk Dashboard → Emails**.
- Version the approved copy/layout in this repository even when the final template must be pasted into Clerk.
- Set the application logo URL and ensure the invitation redirect lands on the correct RIVET owner flow.
- Preview and test Development first, then copy the approved template to Production.

Reference: [Clerk email and SMS templates](https://clerk.com/docs/how-to/email-sms-templates).

### Sender identity and avatars

- Create or verify real Google Workspace identities/aliases for the public sender addresses (`noreply`, `sales`, `support`, and `invitations` as applicable) and assign the approved square RIVET avatar/profile image.
- Register relevant sender addresses with Gravatar for clients that support it.
- Treat BIMI as a later deliverability/brand project: it requires an enforced DMARC policy and, for Gmail logo display, an eligible VMC or CMC plus the required DNS and hosted assets.
- Do not assume an HTML logo controls the mailbox-list avatar; each mailbox provider applies its own identity rules.

References: [Resend sender-avatar guidance](https://resend.com/docs/knowledge-base/how-do-i-send-with-an-avatar), [Google BIMI setup](https://support.google.com/a/answer/10911320).

### Deliverability and Gmail categorization

- Inspect raw headers from Resend and Clerk test messages and record SPF, DKIM, and DMARC pass/alignment results without copying tokens or message IDs into the repository.
- Add the sending domain to Google Postmaster Tools and monitor reputation/spam rate once volume exists.
- Verify link domains match the visible RIVET sender domain and avoid redirect/tracking domains for invitation and authentication CTAs.
- Test Gmail Primary/Promotions placement across several established recipient accounts. Treat placement as an observed metric, not an invariant the application can force.
- Confirm reply handling, bounce/complaint handling, and suppression behavior before inviting real gyms.

Reference: [Google email sender guidelines](https://support.google.com/mail/answer/81126).

## P2 — Email operational controls

- Store provider delivery identifiers and final delivery/bounce/complaint state without exposing credentials.
- Add an operator-visible retry path for failed application and invitation notifications.
- Deduplicate retries so an operator cannot accidentally send repeated approval or invitation messages.
- Add template/version metadata to audit events so support can identify what a recipient received.
- Document provider ownership, DNS ownership, template ownership, and the safe key-rotation procedure in the release runbook.

## P3 — Final pre-launch performance and responsiveness sprint

### Scheduling

Run this as a dedicated, broad launch-hardening pass only after the product workflows, authorization, integrations, responsive behavior, accessibility, and release-critical defects are complete. Continue avoiding obviously wasteful patterns during normal feature work, but do not let speculative micro-optimization interrupt completion of the operational MVP.

### Observed problem

During the 9 August Production onboarding check, the owner navigated from branch settings to the audit log and waited roughly five seconds through a loading state before a single audit row appeared. Opening the empty one-lead Pipeline also took roughly five seconds. Opening that lead's detail screen took roughly five to ten seconds with no immediate navigation or loading feedback, making the application appear frozen. After successful lead conversion, the dialog closed and the stale lead page reappeared for several seconds, followed by a separate loading screen and finally the member record. Those waits and visual reversions are far too slow and unstable for routine operations. The current audit screen starts its staff-filter query and audit-events query on entry, while the Convex audit query collects and filters the organization's full audit stream before producing a page; the Pipeline, lead detail, and conversion transition similarly need their route, authenticated bootstrap, reference-data queries, domain queries, cache invalidation, and rendering paths measured rather than guessed. Both cold and warm navigation must be profiled.

The 10 August local Playwright run also reproduced a preview-only route-transition stall after member signup: the account/persona state committed and the browser requested `/customer/discover?_rsc=…`, but the RSC response did not complete before the test timeout, leaving the URL on `/customer/signup`. This reproduces with the pre-existing signup transition on the current head and needs route/RSC profiling rather than a blind redirect change.

### Required performance work

- Establish reproducible cold and warm baselines for every major owner, manager, salesperson, receptionist, member, and platform-admin route on realistic phones and laptops over realistic Jordan network conditions.
- Add privacy-safe Real User Monitoring for Core Web Vitals, route-transition duration, authentication/session readiness, Convex query/mutation latency, error rate, and long tasks. Never include member, payment, invitation, or credential data in telemetry.
- Define and enforce launch budgets for initial load, authenticated route transitions, useful-content paint, interaction latency, layout shift, JavaScript size, image/font delivery, and critical Convex operations. Treat a five-second routine route transition as a release failure.
- Provide immediate interaction acknowledgement for every navigation. If useful content cannot appear near-instantly, show an accessible pending indicator or route-level skeleton promptly so a click never appears ignored or frozen.
- Keep successful create/convert/sale mutations in one stable transition state until their destination is ready. Do not close a dialog back onto stale source content and then introduce a second loading phase; prefetch or seed the destination record where safe and use `replace` when returning to the completed source action would be misleading.
- Profile the full Clerk → Convex identity/session bootstrap and remove duplicated or serial readiness gates.
- Audit Next.js route and component boundaries, server/client rendering, streaming, Suspense placement, dynamic imports, bundle composition, hydration work, font/image loading, and accidental client-only waterfalls.
- Add deliberate route and data prefetching for likely navigation targets using Next.js link prefetch plus TanStack Query prefetching on safe idle, hover, or focus signals. Do not prefetch privileged data for an unauthorized identity.
- Reuse already-loaded session, branch, user-filter, settings, and other stable reference data with explicit freshness rules instead of refetching it on every screen.
- Replace broad mutation invalidation with precise cache updates/invalidation where correctness permits, while preserving cross-screen financial consistency.
- Inspect every high-traffic Convex operation for full-table/full-tenant collection, in-memory filtering, N+1 lookups, repeated public-ID translation, missing compound indexes, oversized payloads, and pagination performed after collection.
- Optimize the audit log specifically with index-backed filters and bounded pagination before mapping rows; avoid loading the staff filter as a blocker for the audit-event list.
- Add navigation and query performance regression checks to CI for representative data volumes, including tenants with large member, payment, timeline, and audit histories.
- Verify improvements in Production using both cold and warm sessions, record before/after measurements, and keep a small permanent performance budget suite so speed does not regress after launch.

---

## Historical BUG/TODO register — consult the current priorities above

The stable BUG/TODO identifiers below were imported from the former `docs/14_TODO_AND_BUGS.md` so existing commits and discussions remain traceable.

### BUG-001 — Current-head Convex/Clerk/Vercel alignment is not fully verified

- Status: **The current Vercel/CI head is verified; exact Production Convex code, active gym-owner routing, and value-level provider configuration checks remain open**.
- Evidence: this sprint's final application/code tip `3c99fc7` passed GitHub Actions run `33127740606`, and Vercel Production deployment `dpl_28TJU394KFMmiE1bxddpZj2TVMc5` is `READY` for that exact tip. Prior exact-target Convex dry-run/deploy evidence remains historical; this sprint did not deploy Convex. Platform-admin routes passed in the credential-free browser suite, and the unavailable owner boundary was verified in mock preview without console errors or a member bootstrap.
- Risk: alignment can regress after credential, domain, deployment, build, or environment-scope changes.
- Fix/acceptance: complete the active gym-owner read-only acceptance pass after an authorized test-gym restoration or with another active owner, plus the remaining value-free provider/configuration checklist. Never seed Production as a shortcut.

### BUG-002 — Authorization coverage is not yet adversarial at every Convex handler boundary

- Status: **Customer/trial focused slice completed; broader identifier families remain open**.
- Evidence: the new persisted-fixture `convex-test` suite invokes exported `domain.query` and `domain.mutate` handlers with authenticated Clerk identities. It proves subject-only profile resolution, customer/My Gyms/trial/membership isolation, entry-pass ownership, staff/platform denial, deactivated-user denial, inactive staff-membership transition, anonymous-request non-attachment, and stable `NOT_FOUND` behavior for foreign or inactive records. Payment, lead/offer/task staff workflows, refunds/voids, shifts, check-ins, role escalation, and the remaining Milestone 1 identifier families are still tracked under TODO-006.
- Risk: a UI gate or a helper can look correct while a direct authenticated mutation/query still accepts an out-of-scope identifier.
- Fix/acceptance: retain the completed customer slice and add authenticated allow/deny/cross-tenant/cross-branch tests for every remaining private identifier family. Test deactivated users, inactive memberships, branch scope, role escalation, and non-disclosing `NOT_FOUND` behavior. Fix each server boundary exposed by those tests.

### BUG-003 — Production-shaped release sequence is incomplete

- Status: **The supervised disposable-tenant sequence is complete; broader release coverage remains incomplete**.
- Evidence: the Production sequence verified application → provisioning → owner access → setup → CRM conversion → membership → cash receipt → check-in → timeline/audit → balanced shift close/reconciliation → audited listing removal and suspension. Staff invitation/roles, renewal, automation, member portal, alternate payment/refund/variance paths, and broader isolation remain incomplete.
- Risk: individual screens can pass while the real gym workflow fails at a handoff between domains.
- Fix/acceptance: retain the completed pilot evidence and add independently runnable, cleanup-safe staging journeys for the remaining paths using Development Clerk and isolated Convex only. Gate all mutations explicitly and report cleanup results.

### BUG-004 — Customer trial ownership must be proven through real authenticated mutations

- Status: **Resolved in the focused BUG-002/BUG-004 implementation slice**.
- Evidence: five focused handler tests execute the real exported Convex query/mutation boundary with persisted fixtures. They prove the Clerk subject owns the created booking regardless of supplied customer ID/email/membership/trial identifiers, My Gyms excludes foreign and anonymous records, the linked lead and booking persist only in the selected public gym and active mapped branch, and staff/platform/deactivated identities cannot use member-only operations.
- Risk: a caller could submit another customer's email or ID and attach a booking to the wrong person, or route a booking outside the selected gym/branch.
- Fix/acceptance: completed locally. Subject ownership now takes precedence over a legacy profile ID, trial creation rejects private/suspended gyms and inactive/cross-gym branches, inactive or foreign entry-pass memberships return non-disclosing `NOT_FOUND`, and intentionally anonymous stored requests remain unclaimed after sign-in. The explicit mock-mode unauthenticated preview behavior remains compatible through `GymOSApi`; Convex mode continues to require sign-in before trial submission.

## P0 — Confirmed user-facing and runtime issues

### BUG-005 — Trial success copy promises My Gyms persistence when the visitor is not signed in

- Status: **Resolved in `850454c`; production still needs a Convex-mode browser check**.
- Evidence: the public gym form displayed “Your booking is also saved under My Gyms,” while `/customer/my-gyms` correctly requires a member sign-in. In Convex mode, submitting while signed out redirects to login; in mock mode, the public preview could show the success state without a member session.
- Risk: a visitor believes the booking is attached to an account when it is only routed to the gym CRM, then sees an apparently missing booking after opening My Gyms.
- Fix/acceptance: the success copy and CTA now explain that an unauthenticated request was received by the gym and direct the visitor to sign in; authenticated requests still open My Gyms. Browser coverage exists for both authenticated and unauthenticated preview flows.

### BUG-006 — Member QR panel still labels the entry pass as a “Preview code”

- Status: **Resolved in `850454c`; production still needs a Convex-mode browser check**.
- Evidence: `apps/web/src/app/customer/my-gyms/[membershipId]/membership-detail.client.tsx` rendered “Preview code. In production this is a short-lived signed token,” while `CURRENT_STATE.md` says the Convex path already uses a short-lived HMAC-signed, branch-bound entry pass.
- Risk: members and gym staff cannot tell whether the QR shown in the live portal is a real usable credential.
- Fix/acceptance: the label is now runtime-aware, missing tokens show a retryable state, and preview wording is reserved for mock mode. Preview browser coverage exists; add the credential-gated Convex assertion during the production-shaped smoke.

### BUG-007 — Critical screens are polling, not truly realtime

- Status: **Implementation and approved staging evidence are complete; dedicated Production realtime observation remains open**.
- Evidence: the typed `GymOSApi` subscription seam now covers customer/member experience, platform applications/provisioning/snapshot/gym detail/support, CRM pipeline/lead detail/tasks/renewals, role dashboards, reception occupancy/check-ins, payments/shifts, automations, notifications, and operational-email attempts. `ConvexGymOSApi` uses native `ConvexReactClient.watchQuery`; `useRealtimeApiQuery` preserves the last good TanStack snapshot, closes watches on `offline`, reconnects on `online`, and uses bounded polling only after stream failure. Unit coverage verifies snapshot retention, disposal, and reconnect behavior. Before the `009b1b8` release, the authenticated staging smoke, disposable cleaned-up operational flow, two-browser realtime flow, and offline/reconnect flow all passed against the isolated staging target; `009b1b8` hardens their browser assertions.
- Risk: a dedicated read-only Production realtime observation is still absent, and broader production-shaped workflow coverage remains incomplete.
- Fix/acceptance: retain the staging-only two-browser and offline/reconnect journeys, record their target classification and cleanup evidence for each material realtime change, and add a read-only Production observation without creating product data.

### BUG-008 — Generated Next route types dirty the worktree during local dev and Playwright

- Status: **Resolved locally and verified on current main**.
- Evidence: running `next dev`/Playwright rewrote `apps/web/next-env.d.ts` from `./.next/types/routes.d.ts` to a mode-specific path such as `./.next-playwright/dev/types/routes.d.ts`. A typecheck before a successful build also reported a missing generated route module.
- Risk: routine tests create unrelated diffs, and a clean checkout may depend on generated `.next` files before `typecheck` is run.
- Fix/acceptance: `next-env.d.ts` is no longer tracked, and stable framework declarations are committed in `apps/web/next-types.d.ts`; generated `.next` output remains untracked. The current-main local typecheck, Convex codegen, lint, unit suite, Production build, and `git diff --check` completed without creating a worktree diff. Retain the CI clean-workspace assertion after preview/Playwright execution.

### BUG-009 — Login and role-routing regressions need permanent browser coverage

- Status: **Resolved in the credential-free browser matrix; credentialed
  provider acceptance remains open**.
- Evidence: `apps/web/e2e/role-routing.spec.ts` covers member, owner, manager,
  sales, reception, trainer, and platform-admin destinations, direct
  forbidden routes, sign-out, cold refresh, unavailable-gym recovery, and
  wrong-dashboard flash prevention. The local matrix passed 7/7 tests.
- Risk: a valid gym owner, platform admin, or member can land on the wrong surface or see a misleading role error.
- Fix/acceptance: retain the matrix in CI using the sanctioned mock seam; run
  the provider-backed role and two-tenant acceptance only in isolated staging.

### BUG-010 — Public gym application can fail closed with no selectable plan catalog

- Status: **Fallback and credential-free timeout/retry recovery implemented;
  Production verification remains pending**.
- Evidence: a browser run on `/signup` showed “Plans are not available yet” and disabled the application action, even though the UI is designed to show the public catalog. The page now keeps approved launch defaults selectable while the Convex experience provider is loading or in an error state.
- Risk: a temporary public catalog/Convex read failure blocks every new gym application instead of preserving a usable application path and clearly reporting the degraded dependency.
- Fix/acceptance: verify the live `public.catalog` query and the default-plan fallback in both Development and Production. If the catalog is unavailable, keep the approved fallback plans selectable when safe, show a non-blocking “catalog temporarily unavailable” notice, and add a retry/telemetry path. Add a browser test for catalog success, empty, timeout, and recovery.

#### Implementation status

- [x] Centralized the approved Starter/Growth/Pro launch defaults and resolve them whenever the live catalog is empty.
- [x] Kept the application form and submit action usable during loading/error states, with a visible degraded-catalog message and retry control.
- [x] Added bounded first-snapshot timeout, fresh-listener retry, timer/listener
  cleanup, stale-snapshot retention, successful-recovery reset, and focused
  component/helper plus public-browser recovery coverage.
- [ ] Verify live catalog timeout/recovery and the Production browser path after
  provider-backed release closure.

### BUG-011 — Provisioning retry/idempotency after an external Clerk failure needs fault-injection coverage

- Status: **Needs verification; the known Clerk slug failure is fixed**.
- Evidence: provisioning previously failed with Clerk `organization_slugs_disabled` (fixed in `5a7622e` by removing the requirement for Clerk slugs). The protected action now records `failed` state and exposes retry, but there is no end-to-end test that retries after a partial Clerk organization/invitation response without duplicating the workspace, owner membership, invitation, or audit facts.
- Risk: a transient Clerk/API failure can leave an approved application stuck, create duplicate organizations/invitations on retry, or make the UI report success before Convex state is complete.
- Fix/acceptance: add a deterministic fault-injection test around organization creation, owner invitation, and finalization. Retry must converge to one organization, one branch, one subscription, one owner membership, and one invitation; each failure must remain auditable with a correlation ID and an actionable operator message.

### BUG-012 — Platform gym detail renders fabricated operational and billing facts

- Status: **Resolved in `06c5872` and verified in Production on deployed head `6a3678b`**.
- Evidence: the `Hashem Test` Production gym detail correctly loaded the target gym header, branch, plan, subscription status, and public-listing control, but the same page displayed a hardcoded account owner, email pattern, phone, storage usage, automation count, transaction count, subscription renewal/card details, platform health score, and July activity. `apps/web/src/app/platform/gyms/[gymId]/gym-admin-detail.tsx` constructs these values directly in the component; branch member counts and staff usage are also estimated from unrelated formulas rather than authoritative records.
- Risk: a platform administrator can mistake invented data for real tenant identity, billing, usage, or activity, contact the wrong person, or make a Production decision using fabricated evidence. The presentation resembles a cross-tenant leak even though inspection confirmed static placeholders.
- Fix/acceptance: remove every fabricated value from the Production platform route. Introduce an authorized, typed platform-gym detail contract backed by the selected organization, owner membership, real usage aggregates, platform ledger/subscription facts, and platform audit timeline. Render an explicit **Not available** or **Not configured** state for fields that are not implemented; never estimate or synthesize operational facts. Add tests using at least two tenants that prove identity, branches, member/transaction counts, subscription data, and activity remain target-scoped, plus a browser assertion that no preview person, card, invoice, or activity copy appears in Production mode.

#### Implementation status

- [x] Added the authorized `platform.gym.detail` API contract and Convex platform-admin query. It scopes organization, branches, owner membership, active members/staff, automation rules, payment records, plan limits, and platform audit events to the selected gym's target organization.
- [x] Replaced the detail page's owner, health, usage, billing, invoice, and activity placeholders with real target-scoped values or explicit **Not available**/**Not configured** states. No preview owner, card, invoice, July activity, or estimated branch/staff fact remains on the route.
- [x] Added two-tenant projection tests, adapter/mock scope tests, and a browser assertion for the selected gym detail surface. The local full gate passed: 267 unit tests, 21 preview journeys, typechecks, lint, and build.
- [x] The credentialed Production browser assertion passed on deployed head `6a3678b`. The selected tenant showed the provisioned owner identity, one real branch, one active member, one active staff member, zero automations, one payment transaction, its Starter/suspended subscription state, and real platform activity. Health, storage, recurring billing, renewal, payment-method, and invoice fields rendered explicit **Not configured** states; no preview owner, card, health score, or July activity remained.

### BUG-013 — Balanced shifts are labeled “variance approved”

- Status: **Shift-history fix verified in Production on 10 August 2026; legacy audit-badge compatibility fixed in `9931a4a` and awaiting read-only Production verification**.
- Evidence: the supervised `Hashem Test` shift closed with JOD 80.000 expected, JOD 80.000 counted, and JOD 0.000 variance. The audit correctly recorded `shift.close`, but shift history displayed **variance approved** because `apps/web/src/app/(app)/payments/shifts/page.tsx` prioritizes `varianceApprovalStatus === "approved"` without first checking that the variance amount is non-zero.
- Risk: staff may believe a manager approved a discrepancy that never existed, weakening reconciliation semantics and audit confidence.
- Fix/acceptance: display **balanced** or **closed** whenever variance is exactly zero; reserve pending/approved/rejected variance labels and review controls for non-zero discrepancies. Align mock and Convex projections, add focused zero/positive/negative variance tests, and verify history plus audit copy together.

#### Implementation status

- [x] History rendering and review controls now check the numeric variance before any approval status, so zero is always **balanced** and cannot be reviewed as a discrepancy.
- [x] Mock and Convex close projections now use no approval workflow for zero and pending approval only for positive or negative discrepancies; zero, positive, and negative tests cover the server and UI state helpers.
- [x] Credentialed Production shift history passed after a supervised temporary restore: the closed row showed JOD 80.000 expected, JOD 80.000 counted, JOD 0.000 variance, **balanced**, and no review action. The tenant was immediately resuspended and its public listing remained disabled.
- [x] Suppress the stale approval badge for immutable, zero-variance `shift.close` events at the audit presentation boundary while retaining approval badges for `shift.close_variance` and other genuinely reviewed actions. Added focused legacy and reviewed-variance tests; no append-only event was rewritten.
- [ ] Repeat the read-only Production audit check against the deployed `9931a4a` build.

### BUG-014 — Hidden or suspended gyms disappear from the platform tenant directory

- Status: **Resolved and verified in Production on 10 August 2026**.
- Evidence: the known suspended `Hashem Test` tenant was absent from **Platform → Gyms** under both **All** and **Suspended**, while its authorized direct detail URL still loaded correctly. Code inspection confirmed that the platform-admin directory calls `useMarketplaceGyms()` and therefore inherits the public marketplace filter that excludes `isPublic: false` organizations.
- Risk: removing a gym from public discovery can also make it unreachable from the platform administrator's normal tenant-management navigation, including when the operator needs to restore a suspended tenant or inspect an unpublished applicant workspace.
- Fix/acceptance: add a dedicated authorized platform-tenant directory operation that returns every permitted tenant regardless of public-listing state. Keep the public marketplace query filtered for member/public discovery only. Add multi-tenant tests proving that hidden, suspended, and cancelled tenants remain visible and filterable to platform administrators while staying absent from public discovery; retain working links to the authorized detail route.

#### Implementation status

- [x] Added a shared public-directory filter that keeps member discovery limited to public active/trial gyms while preserving hidden, suspended, overdue, and cancelled records for platform use.
- [x] Added `usePlatformGyms()` as the platform-only boundary and switched the platform gym and subscription screens to consume it. Hidden records are labeled **not public** and cancelled records receive danger styling.
- [x] Added filter tests covering public exclusion and platform retention for hidden, suspended, and cancelled records.
- [x] Credentialed Production verification on `0eff62a` confirmed the suspended/private `Hashem Test` tenant was absent from `/customer/discover`, present under Platform → Gyms with its suspended/not-public state, and reachable through the authorized real-data detail route. The tenant remained suspended and private after the check.

### BUG-015 — Suspend/restore shortcuts imply a saved change before controls are persisted

- Status: **Implemented in `76a28a8`; read-only Production UI verification pending**.
- Evidence: on the Production gym-detail page, clicking the top-right **Suspend** or **Restore access** shortcut immediately changes the subscription selector and reverses the shortcut label, making the tenant appear suspended/restored. The change is only a local draft until the operator separately clicks **Save controls**; leaving the page before that save preserves the previous server state.
- Risk: a platform operator can reasonably believe access was suspended or restored when no mutation or audit event occurred, potentially leaving a gym active unintentionally or telling an owner access was restored when it was not.
- Fix/acceptance: keep persisted state visually distinct from draft state. Either make the shortcut an explicit confirmed mutation, or retain the two-step workflow with clear **Unsaved changes — click Save controls to apply** feedback, a cancel/revert action, navigation protection, and shortcut copy derived from persisted rather than draft status. Never show a success toast, completed-state label, or reversed action until the server confirms the save. Add component/browser coverage for draft, save success, save failure, cancel, navigation-away, and background-refresh behavior.

#### Implementation status

- [x] The shortcut and its label are derived from the persisted subscription status; clicking it changes the selector but does not reverse the completed-state action label.
- [x] Unsaved drafts show explicit feedback, require an audit reason before save, support cancel/revert, prompt on internal navigation, and install a browser unload warning.
- [x] Realtime detail snapshots do not overwrite an active local draft; successful saves clear draft protection before refreshing the authoritative projection.
- [x] Preview Playwright verifies draft feedback, disabled save without a reason, persisted-state shortcut copy, and cancellation/revert.
- [ ] Verify the deployed Production UI without saving or mutating a real tenant.

## P1 — Missing or incomplete MVP behavior

### Reception and member attendance history

- Status: **Implemented locally; Production verification pending**.
- The reception rail now shows the tenant-local check-in count and the complete accepted-attendance log for today, rather than estimating who remains inside from a 90-minute window.
- Blocked entry attempts remain available to authorized operational records but are not counted as visits.
- The authenticated customer projection derives visit history from the same persisted check-in records by member ID. My Gyms shows recent visits immediately after login, and membership detail shows weekday, date, time, branch, and the member name used at check-in.
- Focused component and exported Convex tests cover the new reception wording, date/accepted-entry filtering, authenticated customer ownership, blocked-attempt exclusion, and member history rendering. Verify one disposable check-in across simultaneous reception and member sessions after deployment.

### TODO-001 — Membership upgrade and downgrade are not explicit API operations

- Status: **Implemented for the supervised pilot; production verification pending**.
- Evidence: the contract exposes sale, renewal, freeze, unfreeze, extension, cancellation, and transfer, but no dedicated plan-change operation.
- Risk: staff cannot safely change a member's plan while preserving historical terms and reconciling price differences.
- Implementation: `changeMembershipPlan` now exists in the typed API, mock adapter, Convex adapter, and server mutation. It requires a reason, creates an immutable successor term, records a `plan_change` adjustment, timeline event, and audit event, and supports next-renewal or permission-gated immediate changes. Both paths charge the replacement plan at its full integer-minor-unit price; RIVET does not invent proration or an automatic credit/refund. Immediate changes supersede the old term with an auditable cancellation reason.
- Remaining acceptance: exercise both effective-date paths against a disposable Production member, confirm the old/new terms and charges after reload, and verify the permission boundary for immediate changes.

### TODO-002 — Activate and verify operational messaging safely

- Status: **Live worker deployed disabled-by-default; activation and credentialed delivery evidence remain release-gated**.
- Evidence: operational email now shares one durable Resend boundary with leases, provider IDs, idempotency keys, verified webhook outcomes, redacted failures, and bilingual lifecycle templates. WhatsApp remains disabled (SMS was retired on 14 September 2026; the seam, templates and renewal journey are WhatsApp-only), and email stays suppressed unless every activation boundary permits it.
- Risk: renewal reminders, trial confirmations, payment receipts, expiry alerts, and retry behavior are not yet a real-gym communication system.
- Fix/acceptance: configure the exact staging sender/webhook, obtain owner category confirmation, activate selected essential categories, and prove accepted/delivered/transient-retry/terminal-failure paths without replaying historical suppressed attempts. Production activation still requires explicit approval.

#### Implementation status

- [x] Persist message kind/template version, language, recipient reference, dedupe key, provider ID, attempts, redacted failure, next retry, suppression, and queued/provider-accepted/delivered/failed state.
- [x] Encode the initial attempt plus retries after 1, 5, and 30 minutes, with per-message-type activation settings and sandbox suppression as the default.
- [x] Route trial, payment-receipt, renewal/expiry, support, invoice, and subscription lifecycle message intents through this boundary.
- [x] Implement the leased Resend worker, provider acceptance persistence, verified webhook outcomes, terminal-failure notification, and safe activation policy.
- [ ] Configure and approve one isolated staging delivery policy, then collect provider/webhook/retry evidence before enabling any Production message type.

### TODO-003 — Member documents remain a product decision; profile photos are implemented

- Reconciled 17 October: private member photos already use the `member_photo`
  media workflow in `convex/media.ts`; `domain.ts` projects the active private
  photo. `media.authorization.test.ts` covers upload authorization, foreign
  ownership, mismatched storage and expired intents. Do not rebuild photo storage
  from this historical item.
- Remaining product decision: general member document uploads, such as IDs or
  waivers, require explicit retention, file type/size, access, audit and deletion
  rules. They are not part of the current media owner-type contract and remain
  separately scoped. Do not store sensitive files in arbitrary JSON.

### TODO-004 — Discovery empty state needs an operational explanation

- Status: **Implemented in `9931a4a`; Production listing verification remains pending**.
- Evidence: Production can correctly show “No RIVET gyms are live yet” while no tenant has completed approve → provision and public-listing publication. The public catalog plans can still load.
- Risk: visitors may interpret an intentionally empty catalog as a broken backend.
- Fix/acceptance: keep the safe empty state, but explain that gyms appear after approval and publication, provide a clear application CTA, and add a platform/admin verification that provisioning publishes a listing. Do not seed fake Production gyms.

#### Implementation status

- [x] The public directory empty state now explains the approve → provision → publish lifecycle and links directly to **Send a gym application**.
- [x] Added a focused empty-state action regression test; verify the real Production listing/public-directory path after the next deployment.

### TODO-005 — Error handling can silently hide background failures

- Status: **Implemented locally; credentialed offline/reconnect browser
  verification remains open**.
- Evidence: provider/background refresh code contains deliberate `.catch(() => undefined)` paths for some snapshots and refreshes.
- Risk: the UI can remain stale without a visible retry or diagnostic state, especially when Convex or Clerk is temporarily unavailable.
- Fix/acceptance: classify expected unauthenticated/empty cases separately from network/configuration failures; preserve the last good data, surface a non-blocking stale/retry indicator, and log redacted correlation context server-side. Add offline/reconnect tests.

#### Implementation status

- [x] Experience-provider refreshes now retain the last rendered snapshot after a transient failure, keep the route in its ready state, and show a non-blocking retry notice.
- [x] Initial hydration still fails closed with the existing actionable error state; focused tests cover both first-load and post-hydration failures.
- [x] `useApiQuery` now masks background refetch failures from full-page `isError` gates while retaining `isBackgroundError`; `AppProviders` shows a global active-query stale notice with a retry action. Focused tests cover both initial and post-hydration query failures.
- [x] `useRealtimeApiQuery` now preserves the last good cache snapshot, switches to bounded polling only after stream failure, stops polling after recovery, and disposes the previous subscription on tenant/branch/route/record key changes.
- [x] Add redacted server-side correlation logging at the shared Convex domain boundary; logs include only operation, correlation ID, safe error name, and safe error code.
- [x] Add unit coverage for last-snapshot retention, listener disposal while offline, and immediate reconnect after `online`.
- [x] Public catalog and marketplace subscriptions now share the same bounded
  first-snapshot timeout/retry/disposal contract; retry and stale-state
  recovery are covered in the public browser suite.
- [ ] Run the browser offline/reconnect journey against isolated staging and verify no duplicate listeners or stale full-screen loading state.

## P1 — Security, finance, and audit hardening

### TODO-006 — Expand real-handler isolation tests across money and entry flows

- Status: **Code-shaped matrix complete in integrated code `1f29af3`; realistic-volume/concurrency evidence remains under TODO-007/staging**.
- Scope: the customer profile/My Gyms/trial/entry-pass slice is complete. Persisted exported-handler evidence now covers routine payment collection, refund/void reason and replay paths, non-zero shift-variance review, check-in overrides, member/lead/offer/task identifiers, invitation role/branch escalation, post-state-change deactivation, concurrent two-tenant writes, branch transfers, and discount approvals.
- Evidence: `apps/web/convex/domain.money-staff-matrix.test.ts` proves the branch-transfer allow/forbidden/cross-tenant/cross-branch/inactive/deactivated/reason/idempotency/immutable-timeline-and-audit matrix. The discount matrix proves zero-discount routine sales remain ungated, within-limit approvals, over-limit post-action pending review, authorized approval/rejection with reasons, forbidden/cross-tenant/cross-branch/deactivated actors, whole-sale replay safety, and immutable before/after/reason evidence. `apps/web/src/features/membership-actions/sale-dialog.test.tsx` proves listed-price/today sales remain ungated while only actual price/date variance exposes and requires `overrideReason`; ordinary payment/member/lead/check-in paths remain ungated.
- Acceptance: each code-shaped family has allow, forbidden, cross-tenant, cross-branch, deactivated-user, reason-required where applicable, idempotency/replay where applicable, and immutable-audit assertions. Routine actions must not acquire a reason gate merely to satisfy this matrix. The full code-shaped matrix is closed; Production-volume/concurrency proof is explicitly not claimed here and remains a TODO-007/staging milestone.

Current evidence also covers exported platform invoice/subscription/support/notification/automation handlers with persisted identities, reason gates, audit assertions, recipient isolation, and idempotent dedupe. The completed TODO-006 matrix adds real payment/refund/void/variance records, duplicate payment-audit prevention on replay, same-day void replay, post-write deactivation rechecks, concurrent two-tenant member-number allocation, replay-safe membership transfers, and replay-safe discount-sale/payment/approval evidence. Cross-tenant resources return non-disclosing `NOT_FOUND` after the caller reaches the authorized resource boundary; an attempted explicit foreign organization selection without membership remains `FORBIDDEN`.

#### Reason-gate policy (verified at the handler and relevant UX boundary)

- A non-empty reason is required for subscription suspension, refunds, voids, price/date overrides, non-zero variance close and review decisions, permission changes, destructive membership changes, and forced automation actions.
- A reason is not required for routine member/lead creation, standard check-in, listed-price membership sale, ordinary payment collection, contact logging, or task creation.
- New members remain opted in by default; this policy does not alter the existing marketing default.

### BUG-016 — Owner “Needs attention” treats ordinary cash-shift lifecycle as an exception

- Status: **Resolved locally in the PT/email/settings safety slice; deployment verification remains open**.
- Evidence: the owner dashboard builds `alerts` from every reconciliation audit category, so ordinary `shift.open`/balanced `shift.close` events can appear in **Needs attention**. At least one rendered item exposes the raw audit UUID instead of a useful operational detail.
- Risk: owners are trained to ignore genuine exceptions, and an internal identifier leaks into an executive-facing surface.
- Resolution: the owner projection now includes only unresolved pending approvals in **Needs attention** and uses a human review detail rather than an entity identifier. Routine `shift.open` and balanced `shift.close` events remain available through the audit/timeline record, not the exception rail. Add persisted dashboard normal-versus-exceptional coverage before marking deployed verification complete.

### Pilot-readiness safety resolutions — PT, email, profile, and settings (2026-08-12)

- **PT outcomes:** Complete, no-show, and gym cancellation now open an accessible confirmation with member, trainer, session time, and a stated credit consequence. Completion remains ungated; no-shows and cancellations require a meaningful reason in both UI and handler/mock boundaries. The fabricated `Cancelled by gym team` reason has been removed. PT payment queue rows now show member/package/payment context with a member link instead of a raw charge ID.
- **Email ownership:** tenant settings expose only gym-controlled member service categories. RIVET platform invoices, past-due/suspension/cancellation, and account-access notices are mandatory and bypass tenant preferences. Prior-minus-next set comparison requires a reason whenever any category is removed, including a same-count swap; enable-only and no-op changes remain ungated. Convex independently enforces the same rule. The durable worker is implemented with leases, provider acceptance, verified webhooks, and three transient retries after the initial attempt. It remains off unless the global live switch, provider configuration, owner confirmation, and relevant tenant/global category allowlist all permit the message.
- **Profile and settings UX:** shared fields prefer existing child ids, generate ids only for known id-forwarding controls, and avoid false custom-control associations. Profile uploads have named file/alt-text controls without raw enum announcements; category/audience/amenities use constrained choices; the settings tablist scrolls rather than wrapping. Dirty profile edits disable Publish and guard internal links, Settings-tab changes, and browser unload with explicit Save/Discard/Stay choices.
- **Persisted media lifecycle:** backend commit `a58166b` stores gym-profile uploads as pending with a 24-hour expiry, promotes only assets referenced by a saved draft, deletes explicit discarded uploads immediately, and lets scheduled cleanup delete abandoned storage after the browser is gone. Persisted Convex tests cover the database and storage lifecycle.
- **Evidence still required:** run the exact branch against isolated staging for PT role/credit concurrency, then perform read-only deployed visual verification of the reviewed Settings surfaces. No Production email or tenant/product-data mutation is authorized by this slice.

### BUG-017 — Next-renewal plan changes create an immediately outstanding charge

- Status: **Fix deployed in `0cea424`; supervised Production workflow verification pending**.
- Evidence: scheduling `Pilot Card Member` from `Pilot Monthly` to `Pilot Quarterly` for 11 September created the expected scheduled successor term and PT-credit schedule, but also exposed the full JOD 120.000 successor charge as the member's current outstanding balance and included it in today's owner report. The report therefore showed JOD 170.000 outstanding instead of the JOD 50.000 currently due from the two active pilot terms.
- Risk: reception may collect a future renewal early by mistake, entry warnings and owner receivables are overstated, and the member header presents the scheduled term as the primary account state.
- Resolution: future renewal invoices are created immediately with issue/due dates but are non-collectible before the successor term begins. They render separately as upcoming, are excluded from current balance/entry/outstanding/receivables projections, direct early payment is rejected in Convex, scheduled-term cancellation voids the unpaid charge, and the active term remains primary. Handler, projection, mock-adapter, and charge-policy regressions cover the behavior; deployed browser verification remains required.

### BUG-018 — Public free-trial form can render no selectable times for configured operating days

- Status: **Fix deployed in `0cea424`; signed-out/member Production verification pending**.
- Evidence: the published pilot gym displayed persisted Sunday–Thursday 06:00–23:00 and Saturday 07:00–22:00 hours, but the public trial form's time selector contained no options for a Thursday date.
- Resolution: owners/managers now configure a weekday trial-request opening and closing time per branch, using the same interaction pattern as operating hours. Members may choose any preferred time inside that window. Convex canonicalizes legacy exact-slot data, validates that each enabled window sits inside operating hours, revalidates the submitted branch/date/time, and enforces one open request per customer and gym. Public directory branches and active membership plans are now projected from live tenant records rather than the original provisioning snapshot, so later branches/plans remain visible. Focused settings, arbitrary-time, customer-ownership, plan-branch, and public-projection regressions are in place; deployed signed-out/member verification remains required.

### BUG-025 — Future freezes are treated as active immediately

- Status: **Fix deployed in `0cea424`; supervised Production lifecycle verification pending**.
- Evidence: membership status previously treated any active freeze row as current even when its start date was in the future.
- Resolution: effective status now evaluates the freeze start/end dates; past freeze starts and overlapping scheduled/current freezes are rejected, and early unfreeze is limited to a freeze currently in progress. Convex, mock, and pure status regressions cover scheduled and active boundaries.

### BUG-019 — Inline membership collection cannot capture required card/CliQ reference

- Status: **Fixed locally after Production reproduction on 2026-08-11; deployment verification pending**.
- Evidence: `Sell membership` allows `Collect payment now` with card or CliQ, but exposes no external-reference input. The server correctly rejects the sale with “An external reference is required.” The separate `Collect` dialog does expose the field and succeeds.
- Fix/acceptance: the inline form now shows and requires the external reference for card, bank-transfer, and CliQ collection, passes it through the typed sale/renewal contract, and keeps the mock adapter aligned with Convex validation. Focused component and adapter tests pass; verify one non-cash inline sale after deployment.

### BUG-020 — Public-profile publish can ignore newer unsaved edits

- Status: **Resolved in the 12 August reviewed Settings hardening pass; deployed read-only verification pending**.
- Evidence: Publish is unavailable while the local form differs from the persisted draft or while save/discard is in flight. A focused regression saves one draft, creates newer local edits, and proves the stale persisted draft cannot be published.
- Remaining operator check: after the matching Vercel release is ready, open the real Settings profile read-only, make a local-only edit, verify Publish remains disabled, then use **Stay** or **Discard and leave** without saving.

### BUG-021 — Abandoned public-profile uploads can outlive the browser draft

- Status: **Resolved and deployed in backend commit `a58166b`**.
- Evidence: gym-profile uploads persist as pending with a 24-hour server expiry, save promotes referenced assets, explicit discard deletes pending unreferenced storage immediately, and scheduled cleanup deletes expired storage even after the browser is gone. Persisted Convex tests exercise the database and storage lifecycle.

### BUG-022 — Internal navigation can drop unsaved public-profile edits

- Status: **Resolved in the 12 August reviewed Settings hardening pass; deployed read-only verification pending**.
- Evidence: Settings-tab changes and same-origin internal links are guarded with explicit **Save and leave**, **Discard and leave**, and **Stay** outcomes. Focused tests cover all three outcomes; browser unload remains protected separately.

### BUG-023 — Operational-email disable reasons were inferred from array length

- Status: **Resolved across UI, mock parity, and Convex in backend commit `a58166b` plus the matching frontend release**.
- Evidence: prior-minus-next set comparison requires a reason for disable-only and same-count swap changes while enable-only and no-op changes stay ungated. Exported-handler tests prove direct backend mutations cannot bypass the rule. External delivery remains off by default and independently guarded by the live switch, provider configuration, owner confirmation, and category allowlist.

### BUG-024 — Shared Field labels can target the wrong or nonexistent control

- Status: **Resolved in the 12 August reviewed Settings hardening pass**.
- Evidence: an existing child id takes precedence; generated ids are limited to native controls and known id-forwarding Input/Textarea components; untrusted custom controls receive no invented label target. Focused accessibility tests prove label-click focus and absence of false associations.

### TODO-007 — Complete supervised finance/reconciliation evidence

- Status: **Cash, card, CliQ-style, partial balance, partial refund, same-day void, PT charge, receipts, and balanced reconciliation are verified in Production; non-zero variance review, realistic volume, and concurrency remain open for staging/TODO-007**.
- Scope: open shift, opening float, cash/card/CliQ-style configured payments, partial balance, receipt, refund/void review, close shift, expected-vs-counted cash, manager variance decision, daily reconciliation.
- Evidence to date: the 9–10 August cash pilot remains valid. On 11 August, a second explicitly labelled demo day verified three active members; cash/card/CliQ-style membership collection; a JOD 20.000 partial CliQ balance; receipt generation; allowed and outstanding-balance-warning check-ins; a JOD 100.000 opening float; JOD 145.000 expected/counted balanced close; a JOD 5.000 partial cash refund; same-day CliQ void; and a fully paid JOD 240.000 card PT package that atomically granted 12 purchased credits alongside 2 included credits. The final report correctly excluded the void and showed JOD 330.000 gross completed collections plus a JOD 5.000 refund (JOD 325.000 net). The separate JOD 120.000 future-plan charge overstates current outstanding and is tracked as BUG-017.
- Acceptance: the credential-gated `finance-reconciliation` browser body now creates a disposable unpaid membership, records card-reference and cash partial payments, closes an intentional non-zero variance, requires manager approval, archives the member, and preserves immutable financial/audit facts through its cleanup ledger. It still must be executed against isolated staging; realistic-volume reconciliation, rejection, payment concurrency, and cross-browser finance propagation remain open. Volume/concurrency proof must be generated against an isolated staging dataset with documented load results rather than inferred from this Production demo day.

### TODO-008 — Verify automation scheduling, deduplication, quiet hours, and retries end to end

17 October reconciliation: the 7 October channel decision retired automated
WhatsApp/SMS and its worker. The historical provider-sender criteria below must
not reactivate that work. Verify the retained staff-task and email behavior in
staging; operational-email delivery acceptance is tracked in docs/19.

- Status: **Paused by product decision; the backend and local coverage are preserved, while staging acceptance is deferred until the Convex foundation is settled**.
- Scope: expiry/follow-up trigger, task creation, sandbox message attempt, daily dedupe key, quiet-hours suppression, retry metadata, and manager notification.
- Acceptance: one trigger produces one action per dedupe window; retryable failures do not report false success; audit/execution records remain queryable.

The UI/API now expose persisted execution/action/attempt history, dedupe keys, suppression and retry metadata, reason-gated previews/forced runs/manual retries, immutable audit facts, and manager attention notifications. Scheduler tests now run the internal evaluator twice to prove one execution per dedupe window, verify manager notification fan-out, and suppress opted-out marketing messages. Existing command tests verify retry limits/reason gates, the form/command regressions cover canonical parameters and template validation, and the pure scheduler tests cover quiet-hour boundaries. The remaining acceptance work is a credentialed scheduler-driven staging journey covering quiet hours and transient retry recovery.

### TODO-009 — Record marketing-preference provenance and revocation history

- Status: **Member-facing preference/history slice implemented; channel scope, migration, and Production verification remain open**.
- Evidence: RIVET intentionally defaults new members to **Opted in** across manual creation, lead conversion, imports, and consumer profiles, while explicit opt-out remains supported. Member details now expose source, timestamp/actor metadata, and wording version; staff edits create a `marketing_preference_changed` timeline fact and an immutable audit event. Imports are marked `imported`, while omitted legacy booleans are surfaced as a `system_default` compatibility fact. The member My Gyms surface now separates promotional updates from essential service messages, lets the member opt out or back in, and shows an append-only preference history. Convex stores the consumer preference and history globally by authenticated user, outside a gym tenant.
- Risk: historical profiles still need an explicit migration/backfill decision before withdrawal can be treated as a complete operational guarantee, and live provider delivery is still disabled by policy.
- Remaining acceptance: define migration/backfill treatment for historical records, verify opt-out behavior in Production, and retain clear service-message exceptions. Never describe the system default as explicit consent.
- Implementation checklist:
  - [x] Persist consumer preference metadata and append-only history in Convex; keep the mock adapter behaviorally aligned.
  - [x] Add member-facing opt-out/re-enable control and readable history with current-state labeling.
  - [x] Apply the preference at the shared automation message boundary for email, SMS, and WhatsApp requests; explicit opt-out suppresses the message while operational/service notifications remain separate.
  - [x] Add `explicit_opt_in`, `explicit_opt_out`, and `unknown`; migrate historical missing/system defaults to unknown without fabricated consent facts.
  - [x] Add migration preview counts, bounded idempotent apply batches, progress/failure state, and immutable audit summary.
  - [ ] Run a disposable Production member verification and document the migration/backfill decision.

### TODO-011 — Complete PT staging and Production acceptance

- Status: **Core domain, adapters, UI surfaces, notifications, and handler tests implemented; credentialed acceptance remains open**.
- Scope: trainer profile/publication, availability/time off, included and purchased credits, partial/full payment, member/staff booking, cancellation/no-show/completion/reschedule, proportional unused-credit refund, realtime balances, and deactivation safety.
- Lifecycle verification (2026-09-14): `convex/domain.pt-lifecycle.test.ts` proves credit conservation across payment activation, booking, rescheduling, every cancellation kind, outcomes, refunds, expiry, concurrent slot/final-credit attempts and trainer deactivation; deactivation now archives the profile and the preview activates paid orders. The staged journey was repaired for the current dialogs, realtime from an open trainer page and exact-booking cleanup, and still needs the isolated staging credentials named in `CURRENT_STATE.md` before acceptance is claimed.
- Trainer-journey audit (2026-09-14): the preview adapter now mirrors the Convex trainer scoping and booking rules, the workspace and trainer dashboard name the missing setup step (profile, publication, hours), a trainer can cancel their own session, Convex refuses profiles for unaccepted invitations, and a deactivated account is told so at sign-in. Credential-free coverage lives in `e2e/trainer-journey.spec.ts`; the real Clerk acceptance and the credentialed staging journeys below remain the open acceptance.
- Acceptance: the credential-gated `personal-training` browser body now reserves a real member credit, verifies the assigned trainer view in a second browser, cancels, and verifies credit restoration with cleanup evidence. It still must be run against isolated staging and expanded to owner/manager package setup, foreign-tenant denial, package-payment activation, outcome/no-show, and concurrency before any separately approved disposable Production PT path.

### TODO-012 — Complete all registered production-shaped staging journeys

- Status: **Safety/dispatch/role/cleanup harness complete; all five formerly missing product journey bodies are now authored and wired, but credential-complete execution remains open. The latest isolated-staging dispatch passed membership-lifecycle, realtime-smoke, and owner-settings, then stopped before functional writes because the manager Clerk storage state is not configured.**
- Registered journeys: provisioning, owner settings, staff authorization, trial/CRM, membership lifecycle, reception entry, finance/reconciliation, automation, member portal, isolation/audit, and personal training. A separate `realtime-smoke` is also registered. The owner-settings body persists a valid branch trial time, reloads it, and restores the prior schedule through its cleanup ledger.
- Acceptance: each journey uses unique markers, correct role files, audited archive/deactivate/unpublish/suspend cleanup, and refuses Production. The combined dispatch requires owner, manager, salesperson, receptionist, trainer, member, platform-admin, and foreign-tenant Clerk states plus an isolated invitation inbox template. Provisioning, reception-entry, automation, member-portal, and isolation/audit are now implemented but unexecuted; each must still pass against the exact isolated staging deployment before additional Production mutation. The latest run archived disposable members and preserved/restored the operational policy; it stopped before functional writes at the missing manager-state credential gate.

### TODO-010 — Verify application review-note editing in Production

- Status: **Implemented locally; Production verification pending**.
- Evidence: platform review notes now save independently, remain editable after final decisions, support clearing, and write platform audit before/after snapshots through both Convex and the mock adapter. Background application polling no longer resets unsaved text.
- Fix/acceptance: use a disposable Production application to save, edit, clear, and reload a final review note; confirm the audit event and note survive the refresh. Do not use a real gym application for this test.

## P2 — Deliberately deferred until after the first pilot

- The five-pillar release implements server-owned workspace entitlements and owner-controlled module preferences. The first-owner survey, later dashboard-block preferences, final tier packaging, and premium-placeholder behavior remain deferred for product steering.
- Full class schedules, capacity, waitlists, and no-shows.
- Corporate accounts and commissions.
- Native mobile app and offline-tolerant reception queue.
- Advanced churn/anomaly prediction.
- Live WhatsApp/SMS and external SaaS billing beyond approved provider boundaries.
- Google authentication unless the pilot proves it is necessary and a project-owned OAuth client is configured.

## Regression checklist before closing a bug

Run the focused test first, then the full gate:

```bash
corepack pnpm typecheck
corepack pnpm convex:typecheck
corepack pnpm lint
corepack pnpm test
corepack pnpm test:e2e
corepack pnpm build
git diff --check
```

For staged Convex writes, use only the documented explicit switches and a disposable Development Clerk identity/storage state. For Production, complete the read-only verification and obtain approval for each mutation before running it.

## Closure log

When closing an item, add one line here with the issue ID, date, commit SHA, test evidence, and any operator action still required. Do not mark a release blocker closed because a local mock test passed.

| Issue | Closed on | Commit | Evidence |
| --- | --- | --- | --- |
| Production cash-shift render crash | 2026-08-09 | `8e81bd4` | 236 unit/component tests, both typechecks, lint, and production build passed; Vercel deployed the fix; the existing Production shift then rendered its JOD 50.000 float and later reconciled one JOD 30.000 cash payment into a JOD 80.000 expected drawer. Final shift close remains open under TODO-007. |
| BUG-005, BUG-006 | 2026-08-09 | `850454c` | 238 unit tests; 7 public-experience Playwright tests passed, including authenticated/unauthenticated trial confirmation and preview QR wording. Convex-mode production assertion remains release-gated. |
| Historical provisioning slug failure | 2026-08-09 | `5a7622e` | Clerk organization creation no longer requires the optional Clerk slug feature; the internal RIVET organization slug remains stable. Retry/idempotency coverage remains open as BUG-011. |
| Historical public plan-catalog fallback | 2026-08-09 | `55cead9` | Approved launch defaults keep the public gym application usable when editable catalog rows are absent; production success/timeout/recovery coverage remains open as BUG-010. |
| Dashboard scope and CRM capture slice | 2026-08-09 | `2269863` + `1bd4b05` | 248 unit tests, 19 preview Playwright journeys, typecheck, Convex typecheck, lint, and production build passed after merging branch-aware dashboard copy, lead email capture, explicit unassigned-owner handling, assignment authorization, and cash-shift error-path coverage. Production one-branch visual verification and TODO-009 preference provenance/revocation remain open. The overlapping opt-out default was subsequently realigned to the product owner's opted-in default decision. |
| Application review notes | 2026-08-09 | `8c0d34f` | 249 unit tests, 19 preview Playwright journeys, typecheck, Convex typecheck, lint, and production build pass. Notes can be saved, cleared, edited after final decisions, and audited; disposable Production reload verification remains required. |
| Supervised disposable Production pilot | 2026-08-10 | Production deployed head plus operator evidence | `Hashem Test` completed application, approval, provisioning, owner invitation/account creation, settings, branch and plan setup, CRM conversion, membership sale, JOD 30.000 cash receipt, check-in, unified timeline, sensitive-action audit review, JOD 80.000 balanced shift close, daily reconciliation, public-listing removal, subscription suspension, and audited platform-control save. BUG-012 and BUG-013 capture defects discovered during cleanup. |
| BUG-012 | 2026-08-10 | `06c5872` deployed in `6a3678b` | 267 unit tests across 27 files, 21 preview Playwright journeys passed with 2 trusted Convex journeys skipped without credential switches, typecheck, Convex typecheck, lint, build, and diff check passed. GitHub Actions run `31378028265` and the Vercel Production deployment passed. Credentialed Production verification showed only target-scoped tenant facts and explicit provider configuration gaps; no fabricated preview owner, billing, health, or activity data remained. |
| BUG-013 implementation slice | 2026-08-10 | `06c5872` deployed in `6a3678b` | Zero/positive/negative variance tests passed in Convex, mock, and UI reconciliation helpers. Credentialed Production verification confirmed the shift-history row is **balanced** with JOD 0.000 variance and no review action. The immutable pre-fix `shift.close` audit event still renders a generic **approved** badge; audit compatibility presentation remains open under BUG-013. |
| Invited-owner acceptance flow | 2026-08-10 | `947e4d2` | Dedicated branded Clerk ticket route, owner signup form, existing-user sign-in finalization, explicit expiry/revocation/mismatch recovery, owner/staff provisioning redirect coverage, and cancelled/hidden platform-directory handling. Local 277-test suite, typechecks, lint, production build, and targeted invitation/filter tests pass. Credentialed Production fresh-owner, existing-user, and directory visibility acceptance remain required. |
| BUG-014 | 2026-08-10 | `947e4d2` | Platform-only directory hook/filter preserves hidden, suspended, overdue, and cancelled tenants while public discovery stays filtered; 2 focused filter tests pass. Credentialed Production directory/detail verification remains required. |
| BUG-014 Production verification | 2026-08-10 | deployed `0eff62a` | The suspended/private `Hashem Test` tenant remained absent from public discovery, appeared under Platform → Gyms with the correct state, and opened its authorized target-scoped detail. It was left suspended with public listing disabled. The separate unsaved shortcut behavior is tracked as BUG-015. |
| BUG-010 / TODO-004 / BUG-013 presentation slice | 2026-08-10 | `9931a4a` | 283 unit tests across 32 files, typecheck, Convex typecheck, lint, and diff check passed. Public applications retain approved fallback plans during catalog failure, discovery explains the empty publication state with an application CTA, and historical balanced-shift audit rows no longer show a false approval badge. Production read-only checks remain required. |
| TODO-005 experience refresh recovery slice | 2026-08-10 | `110b0d3` | 285 unit tests across 33 files, typecheck, Convex typecheck, and lint passed. Initial live-data failures remain explicit; post-hydration failures preserve the last good snapshot and expose a retry notice. Broader operational-query and offline/reconnect coverage remains open. |
| TODO-005 operational query recovery slice | 2026-08-10 | `4a6eaea` | 287 unit tests across 34 files, typecheck, Convex typecheck, lint, and the full unit suite passed. TanStack Query operational screens now preserve loaded snapshots after background refetch failures, expose `isBackgroundError`, and show a global retry notice; offline/reconnect browser coverage and redacted server-side logging remain open. |
| TODO-009 member preference/history slice | 2026-08-10 | `0e42018` | 291 unit tests across 35 files, typecheck, Convex typecheck, lint, diff check, and production build passed. Consumer preference metadata, append-only history, member opt-out/re-enable UI, and mock/Convex adapter coverage are implemented. Channel enforcement, migration/backfill, Convex Production deployment, and Production member verification remain required before closing the item. |
| BUG-002 / BUG-004 customer ownership slice | 2026-08-10 | This focused commit | Both typechecks, lint with zero warnings, Convex codegen/typecheck, the 304-test/37-file unit suite, the focused 8-test public-experience Playwright suite, the full 22-pass/2-environment-gated-skip Playwright suite, the 39-route production build, and `git diff --check` passed. Five persisted-fixture exported-handler tests cover subject-only identity, hostile IDs/email, cross-tenant My Gyms data, selected-gym/active-branch routing, private/suspended/inactive targets, staff/platform/deactivated denial, inactive membership behavior, anonymous transition isolation, and non-disclosing `NOT_FOUND`. Broader Milestone 1 identifier families remain under TODO-006; Production was not mutated or deployed. |
| Pilot-readiness platform operations pass | 2026-08-10 | `135a5f1` | 324 tests across 44 files, both typechecks, zero-warning lint, 22 preview browser journeys with 2 credential-gated skips, production build, and diff check passed. Added persisted platform overview/subscriptions/invoices/support, role dashboards, notifications, automation controls, durable sandbox email attempts, broad typed realtime subscriptions, and platform handler tests. Live provider delivery, credentialed staging journeys, and remaining adversarial money/staff matrices stay open. |
| BUG-015 implementation | 2026-08-10 | `76a28a8` | 324 tests across 44 files, both typechecks, zero-warning lint, 23 preview browser journeys with 2 credential-gated skips, production build, and diff check passed. Persisted-state action labels, explicit unsaved drafts, cancel/revert, navigation/reload protection, and realtime draft preservation are implemented; deployed read-only UI verification remains. |
| Engineering/security hardening pass | 2026-08-10 | Current working slice | 332 tests across 49 files, both typechecks, zero-warning lint, production build, `git diff --check`, and 23 preview Playwright journeys passed; 3 credential-gated Convex journeys skipped without trusted staging credentials. Added persisted authorization matrices, immediate/next-renewal plan-change tests, redacted Convex correlation logging, offline/reconnect cache behavior, two-browser staging journey, automation scheduler dedupe/opt-out/manager tests, and shared email/SMS/WhatsApp marketing suppression. Staging credentialed execution, live delivery, and Production verification remain intentionally open. |
| Production frontend/backend alignment | 2026-08-11 | `009b1b8` | `main` fast-forwarded without rewriting partner work; Actions run `31481872192` passed and Vercel Production `dpl_5M3xaECxsTtqxEqcN1NfLNmQ3g2x` is `READY` at the commit. Production Convex `descriptive-meerkat-589` passed dry-run and deploy with no index deletions; health and persisted platform surfaces passed; `Hashem Test` stayed hidden/suspended and the unsaved restore draft was cancelled. Vercel showed no release runtime errors and the latest 20 Convex events had no schema/missing-function/auth/uncaught/JavaScript-runtime error. No Production product data was seeded, imported, restored, or mutated. Owner-dashboard and automation-ledger visual checks require a separate gym-owner session. |
| TODO-006 code-shaped money/staff matrix | 2026-08-11 | `1f29af3` (handoff/main `d200ba5`) | Persisted branch-transfer and discount-approval matrices, sale-dialog reason-gate tests, and mock/Convex idempotency parity passed. Local gates passed: 51 files/340 tests, both typechecks, Convex codegen, lint, build, 23 preview E2E passes, and diff check. Final credentialed staging run `31488471463` at `d200ba5`, with both operational/realtime switches enabled, passed authenticated smoke, ungated routine membership/payment flow, cleanup, two-browser realtime, and offline/reconnect. Main run `31488715756` passed ordinary checks. Vercel Production `dpl_Ai7fZ2X64q4eTNWrvW4DJspK89NC` is `READY`; Convex Production `descriptive-meerkat-589` passed exact-target dry-run/deploy from `d200ba5`, with no index deletions, and `health:check` returned `status: ok`. Realistic Production-volume/concurrency proof remains under TODO-007/staging; no Production mutation or seed was run. |
| Pilot completion and gym-owned PT implementation | 2026-08-11 | current release commit | 365 tests across 60 files, both typechecks, zero-warning lint, Convex codegen consistency, `git diff --check`, all 23 credential-free browser journeys, and the 41-route Production build passed. Added PT commercial/scheduling/credit surfaces, public gym/trainer profiles and photos-only media, explicit consent migration, durable Resend queue/webhooks/templates/application queue, PT reminders, finance lifecycle evidence, trainer dashboard, and staging journey safety/dispatch. Convex Production was deployed separately; Vercel frontend deployment follows the matching main push. Live email activation and Production test-data mutation remain disabled. |
| Navigation active-route and cash-shift input safety | 2026-08-11 | `991d7e2` | Credentialed owner browser verification covered all gym workspace routes read-only; the pre-fix `/memberships` page visibly marked both **Members** and **Memberships** active, fixed by a segment-boundary matcher shared by desktop/mobile navigation. The opening-shift form no longer creates a JOD 50.000 record from a default/fallback and now rejects blank, invalid, and negative amounts. 64 Vitest files / 379 tests, both typechecks, zero-warning lint, production build, 23 preview Playwright passes with 4 staging skips, and diff check passed. Post-deploy visual verification of the active nav state and empty opening-float form remains required. No Production mutation was run. |
| BUG-020 through BUG-024 reviewed Settings/media hardening | 2026-08-12 | backend `a58166b` + matching Phase 2 release | Backend exact-target Convex Production dry run was additive with no index deletion; deploy and health check passed. Local gates passed: both typechecks, Convex codegen, zero-warning lint, 71 files / 400 tests, 41-route Production build, 24 Playwright passes with 4 credential-gated staging skips, and diff check. Persisted media expiry/promotion/deletion and direct email-set mutation coverage pass; deployed frontend read-only verification remains required. No Production tenant/product data or external email was mutated. |
| PT, CMS, member experience, and staging-body completion | 2026-08-14 | `a374f0e` | 83 test files / 453 tests, both typechecks, Convex codegen, zero-warning lint, production build, 24 local Playwright passes, and GitHub Actions push run `31761445414` passed. Vercel Production deployment status `36Zjw9Q6wAAoXjnQW8Epc5Cdksr7` completed. Convex Production `descriptive-meerkat-589` exact-target dry run/deploy reported no index deletions, added only the two profile-event indexes, and health returned `ok`. Staging run `31761753434` passed smoke, membership lifecycle, realtime, and owner settings with cleanup; functional bodies stopped before writes at the missing manager storage secret. |
| PT package volume-pricing correction | 2026-08-14 | `11504b9` | Replaced the fixed 12/20/30 selector with one numeric sessions field, added deterministic suggested totals and an explicit price-per-session tracker, and aligned mock/test fixtures to 12/JOD 240, 20/JOD 300, and 30/JOD 400. Local gates passed with 83 files / 454 tests and 24 Playwright passes with 14 staging-gated skips. GitHub Actions run `31803917097` passed generated-code verification, typecheck/lint/unit/build, and preview Playwright; Vercel Production deployment status `AjxuxEW8m2qGgf3hVj3K7vYU9ovU` completed. No Convex deploy or Production product-data mutation was performed. |
| BUG-009 role-routing coverage | 2026-08-28 | `5ab98c3`, `98d1f14` | Credential-free role-routing matrix passed 7/7 focused tests and the final full Playwright run passed 39 journeys with 14 explicit staging/Convex skips. It covers member, gym-staff, platform-admin, direct-forbidden, sign-out, cold-refresh, unavailable-access, and wrong-dashboard transitions. Provider-backed role acceptance remains open. |
| BUG-010 / TODO-005 public recovery | 2026-08-28 | `8703b6a` | Public catalog and marketplace retry/timeout/disposal behavior, stale-snapshot retention, fallback plans, and successful recovery passed focused helper/component tests and the public browser recovery journey; the final full browser run passed 39/39 credential-free journeys. Live provider and isolated-staging verification remain open. |
| CRM identity and event progression | 2026-08-28 | `42c3e79`, `bdbb1f4`, `fb16a69` | Convex, mock, adapter, component, authorization, audit, duplicate-detection, progression, and browser coverage passed within the final 148-file / 913-test Vitest gate. Lead facts now drive detail, board, and dashboard progression; Production/staging acceptance remains open. |
| Repository-hardening dependency, CI, image, and billing safety | 2026-08-28 | `d499e01`, `6d61979`, `49c58b4`, `4a0d63a`, `e06bb8b`, `4ce643c`, `3c99fc7` | Next production audit reports no known vulnerabilities; CI includes audit/diff/clean-worktree and credential-free Playwright; RIVET image aspect warnings are gone; billing deep-link focus is deterministic; the final hosted browser gate passed after the focused assertion follow-up. No provider configuration or Production data was changed. |
| Trainer account journey audit | 2026-09-14 | `3c58988`, `0300366`, `afc4c91`, `994fded`, `c2e022b` | Mock PT workspace/cancel/reschedule/deactivation parity with Convex, trainer setup guidance on `/pt` and the dashboard, own-session cancel, invitation list refresh, Convex active-trainer profile rule and deactivated identity projection, role-neutral invitation copy. 249 unit files / 1,531 tests, both typechecks, zero-warning lint; 24 `trainer-journey`/`role-routing`/`workflow-pass-2` browser journeys passed with retries disabled. Operator action still required: guarded `pnpm convex:deploy` for the identity/domain change, and a real Clerk staff invitation acceptance plus the credentialed staging trainer journeys. |
| Currency text and amount-entry cleanup | 2026-09-14 | `aaa7ab5`, `c53666a`, `eba4696`, `936da61`, `8c83f47`, `05d3f65`, `2cea04d` | Payment, membership, retail, PT-refund and cash-shift audit/timeline/notification text formats at the record currency's precision in both adapters; every amount-entry form (PT package, plan, custom plan, offer, discount limits, freeze fee, opening float, supplier payment) reads through the shared parser with inline errors; JOD/USD regressions in Convex and the mock compare written text with stored amounts. 250 files / 1,572 unit tests, both typechecks, lint, production build. Operator action still required: guarded `pnpm convex:deploy` for the Convex text changes. Intentional JOD-only platform pricing, marketing and seed history were left as they are. |
| Release status reconciliation, 14 September 2026 | 2026-09-14 | `bef1656` | Frontend Production established at `3894f1e` via GitHub deployment status; Convex Production still at `db43d7d` with eight unreleased backend commits named in the runbook and a guarded dry run confirming the target, schema validation and no index deletions (no deploy executed). 30 credential-free business-day preview journeys and 33 Convex denial tests passed. Operator action still required: guarded Convex deploy for `bef1656`, and the credentialed isolated-staging business day, which was blocked here for lack of storage-state files. |
| WhatsApp-only messaging and the guarded tenant purge tool | 2026-09-14 | `d38b6c1`, `34c37a3` | The SMS channel is retired at the provider seam, worker, templates and renewal journey; legal drafts 1.1; docs/19 records Elias's decisions (WhatsApp only from RIVET's number, `noreply@rivetjo.com`, Convex capacity resolved, test gyms to be removed). Internal `tenantPurge` functions with schema-derived table coverage, guards, Clerk cleanup and residue deletion are tested (8 tests) but not run: Production still holds both test gyms pending the docs/12 "Fresh start" procedure after a backend release and snapshot. Full suite 253 files / 1,603 tests, both typechecks, lint and `git diff --check` passed. |
