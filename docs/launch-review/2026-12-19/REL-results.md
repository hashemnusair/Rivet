# Release readiness · remediation

The [launch checklist](../../12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md#launch-checklist) owns operational acceptance. Local implementation does not verify provider configuration.

| Finding | Outcome | Change or next evidence |
|---|---|---|
| REL-01 | Open blocker | Record backup owner, cadence, retention and a timed restore into a restricted, isolated target. See the [rehearsal](../../12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md#restore-rehearsal). |
| REL-02 | Partial | Added a billing heartbeat, per-gym failures and delayed email checks at `/api/health/jobs`. Choose responders and monitoring, configure the monitor and independently verify callbacks and redacted error alerts. |
| REL-03 | Implemented, rollout needed | Demo requests queue an acknowledgement and operator copy once per distinct request. Confirm enabled kinds and routing in the dashboard. |
| REL-04 | Implemented | Hourly reconciliation pages over gyms. Each runs in its own transaction and a failed gym gets an audit record. A pause is checked again before processing scheduled work. |
| REL-05 | Implemented | Production validation requires the Arabic build switch. |
| REL-06 | Partial | Web and backend versions are checked through health and the live-document script. The release order is stated once in [docs/12](../../12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md#release-order-current-rule). Decide whether to require successful CI before Vercel promotes production. |
| REL-07 | Implemented | One current checklist links dated evidence. Older checkboxes are marked historical. |
| REL-08 | Open | Finance owner must verify the approved payment details against a signed-in production billing page and invoice PDF. No account data belongs in the report. |
| REL-09 | Implemented wording; hosting and upkeep still open | Elias decided on 19 December 2026 that the founders build a public landing page for the gym. Public pricing and signup wording now says that and promises no domain, shop, page count, duration or redesigns. "First 3 gyms" and the price are unchanged. Recorded in docs/19 (open items). Still to decide: how long it is hosted, who maintains it, Terms wording. Invoice and PDF lines still say "Custom website". |
| REL-10 | Implemented | Localized error and missing-page states with recovery and support. |
| REL-11 | Implemented | Simplified staff-facing error and dashboard messages. New Arabic copy still needs the founder read. |
| REL-12 | Partial | Removed the public implementation prompt and obsolete deployment override. Preserved the repository prompt, review room, votes and exports. Confirm AI and automation scope and pending legacy jobs before removal. Owner decision 19 Dec 2026: keep Automations and the WhatsApp/SMS stubs as dormant code (marked, listed in docs/12 "Dormant code"); `automations.evaluate` is already a no-op unless `RIVET_AUTOMATIONS_LIVE=true`. AI crons and the Arabic review room are still undecided. |
| REL-13 | Implemented | Only the explicit email mode enables delivery. Confirm it before release. Clerk email relay stays optional and dormant. |
| REL-14 | Implemented | Archived five historical plans, fixed the network anchor and added a single launch entry point. Existing handoff history remains in place for references. |
| REL-15 | Implemented | Missing production backend configuration returns HTTP 503. Local preview behavior is unchanged. |

## Unverified leads (checked 22 December 2026)

- Per-operation permissions in `domain.ts`: checked by scanning every operation and its sub-dispatcher. Each has a permission check, or only touches the caller's own records, or is open to any staff by design (settings, branches, workspace, own support cases). No automated test enforces this.
- `CONVEX_DEPLOY_KEY`, backups and plan limits, contact delivery, link previews, Terms and Privacy wording, credentialed browser journeys: cannot be checked from the repo. Still open.

