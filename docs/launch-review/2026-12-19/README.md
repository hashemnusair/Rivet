# Pre-launch review, 19 December 2026

The last full review before launch. Seven reviewers read the code area by area; three verifiers then tried to disprove every Launch blocker and Fix-before-launch finding against the code. Nothing was changed in the product by this review.

How to use this folder: each row below points to a finding in one of the area files. The finding there has the file and line, the scenario, the proposed change step by step, the owner question if there is one, the size, and how to verify the fix. An agent picking up an item should read that finding and its `Verifier notes` (which correct line numbers and scope) before starting.

Verification column: `Confirmed`, `Partly right` (read the verifier notes for what is and is not true), `Intended behaviour` (documented decision; only an owner question remains), `Not re-checked` (Simplification and After-launch items were verified by their reviewer only).

Limits: read-only review of code and docs. No browser run, no Production inspection, no test run. Items about Production settings or backups must be checked by an owner in the provider dashboards.

## Fix cycle

The tables below are the original review. Use [onboarding results](ONB-results.md), [release results](REL-results.md) and the [current launch checklist](../../12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md#launch-checklist) for remediation evidence. The status of the combined build and final review belongs in [CURRENT_STATE](../../../CURRENT_STATE.md).

## Area files

- [ONB.md](ONB.md): Sign-up to first payment
- [SUB.md](SUB.md): RIVET subscription billing and card
- [OPS.md](OPS.md): Front desk and members
- [MSG.md](MSG.md): Sales, messages, email and AI
- [FIN.md](FIN.md): Finance, reports and settings
- [SEC.md](SEC.md): Security, tenancy and operator console
- [REL.md](REL.md): Public site, Arabic and release readiness

## Launch blocker (2)

| ID | Finding | Verification | Size | Owner decision |
|---|---|---|---|---|
| [MSG-01](MSG.md) | New gyms send no member email until the owner saves a hidden setting, and earlier emails are lost | Confirmed | S for (A), M for (B) | yes |
| [REL-01](REL.md) | Backup and restore have never been proven | Confirmed | M | yes |

## Fix before launch (58)

| ID | Finding | Verification | Size | Owner decision |
|---|---|---|---|---|
| [ONB-01](ONB.md) | A paid gym is published to public discovery with placeholder content | Confirmed | S | yes |
| [ONB-02](ONB.md) | Arabic applicants get an English workspace and English billing emails | Confirmed | S | no |
| [ONB-03](ONB.md) | Operator is not emailed when a gym sends its first payment | Confirmed | S | no |
| [ONB-04](ONB.md) | No way to resend or replace an owner invitation | Confirmed | M | no |
| [ONB-05](ONB.md) | Every platform notification (including the public application form) reads the whole users table | Confirmed | S | no |
| [ONB-06](ONB.md) | Agreement records whatever plan the browser sends | Confirmed | S | no |
| [ONB-07](ONB.md) | Duplicate application silently discards the visitor's new choices; Arabic gym names collide | Confirmed | S-M | no |
| [ONB-08](ONB.md) | Receipt page and approval email do not say what happens next | Confirmed | S | no |
| [ONB-09](ONB.md) | A never-paying gym leaves everything behind and holds a free-website place | Confirmed | M | yes |
| [ONB-10](ONB.md) | Three manual operator steps per gym, with no single "approve and set up" | Partly right | M | yes |
| [SUB-01](SUB.md) | A voided renewal invoice leaves the gym active forever and never billed again | Confirmed | M | yes |
| [SUB-02](SUB.md) | Returning a CliQ claim after the grace has passed suspends the gym within the hour, with no new time to fix it | Confirmed | S | yes |
| [SUB-03](SUB.md) | A pending claim (or a card "needs review" flag) withholds suspension forever, and the card flag is invisible | Confirmed | M | yes |
| [SUB-04](SUB.md) | An operator-granted paid term is active before payment, and its invoice is never chased | Confirmed | M | yes |
| [SUB-05](SUB.md) | Card renewal: a paying gym can be suspended three days after renewal, with no warning, if the webhook is missed or the amount does not match | Partly right | L | no |
| [SUB-06](SUB.md) | A card payment for an upgrade can be taken and then fail to settle, so Polar retries the webhook with the money already charged | Confirmed | M | no |
| [SUB-07](SUB.md) | Upgrading after the renewal was already paid forfeits the paid days of the current term | Confirmed | M | yes |
| [SUB-08](SUB.md) | Operator "downgrade" or switch to monthly silently throws away most of the credit | Confirmed | S for the warning, M for credit carry-over | yes |
| [SUB-09](SUB.md) | Renewal dates are printed in UTC on English Settings and in Amman time everywhere else | Partly right | S | no |
| [SUB-10](SUB.md) | The automatic renewal invoice email has no PDF and no payment details | Confirmed | M | no |
| [OPS-01](OPS.md) | The default Reception role cannot register a walk-in member | Confirmed | S | yes |
| [OPS-02](OPS.md) | PT package refund has no idempotency key: a retry pays the refund twice | Confirmed | S | no |
| [OPS-03](OPS.md) | PT package cash refund is booked into a possibly closed shift | Confirmed | S | no |
| [OPS-04](OPS.md) | Member freeze requests: invisible to staff, and approval often fails | Confirmed | M | no |
| [OPS-05](OPS.md) | A scheduled future freeze can never be cancelled | Confirmed | S | no |
| [OPS-06](OPS.md) | Trainers can read gym money data (server does not gate it) | Confirmed | M | yes |
| [OPS-07](OPS.md) | A "30 day" plan gives 31 days | Intended behaviour | S (code) / M (with tests and mock) | yes |
| [MSG-02](MSG.md) | Member emails show RIVET's contact details and reply to RIVET, not the gym | Confirmed | M | yes |
| [MSG-03](MSG.md) | Renewal and expiry reminder emails contain no date and no gym contact | Confirmed | M | no |
| [MSG-04](MSG.md) | Email retries stop after 36 minutes and failed mail cannot be re-sent | Confirmed | M | no |
| [MSG-05](MSG.md) | `leads.update` and `leads.contact` accept any field and any stage value | Confirmed | S | no |
| [MSG-07](MSG.md) | The 15-minute automation cron ignores the pause flag | Confirmed | S | no |
| [MSG-08](MSG.md) | Support emails to gym staff are gated by the member-email switchboard | Confirmed | S | no |
| [FIN-01](FIN.md) | A cash shift cannot be closed when refunds plus supplier cash exceed the opening float plus cash taken | Confirmed | S | no |
| [FIN-02](FIN.md) | Reception dashboard "Expected cash" ignores cash paid to suppliers | Confirmed | S | no |
| [FIN-03](FIN.md) | Dashboard "active members" per branch counts expired members | Confirmed | S | yes |
| [FIN-04](FIN.md) | Owner Sales team table mixes "this month" money with all-time sale counts | Confirmed | S | yes |
| [FIN-05](FIN.md) | "Money owed" has three definitions | Confirmed | S | yes |
| [FIN-06](FIN.md) | "Sales tax" setting has no effect | Confirmed | S to hide; M to implement. | yes |
| [FIN-08](FIN.md) | Bookkeeping requires adding each payment to the books by hand, 100 rows at a time | Confirmed | L for (b), M for (c) | yes |
| [FIN-09](FIN.md) | CSV safety prefix puts a visible apostrophe on negative amounts and phone numbers | Confirmed | S | no |
| [SEC-01](SEC.md) | Public forms can be used to mail arbitrary addresses and to flood the operator queue; no bot protection, no global cap | Confirmed | M | yes |
| [SEC-02](SEC.md) | Promo codes can be guessed without limit through the application form (rate-limit rolls back on the error) | Confirmed | S | no |
| [SEC-03](SEC.md) | The user table is read in full by CRM lists, team lists and owner lookups (cliff for every gym) | Confirmed | S to M | no |
| [SEC-04](SEC.md) | The operator console's main query reads every member, booking, invoice, support case and audit event on the platform | Confirmed | M | no |
| [SEC-05](SEC.md) | "Archive gym" cannot be undone from the console, and it also locks the owner out of their billing page and data export | Partly right | S to M | no |
| [SEC-06](SEC.md) | Platform operator accounts have no second factor and one flag grants every power | Confirmed | S (Clerk setting) or M (code allow-list) | yes |
| [SEC-09](SEC.md) | Plan and backups for the production database | Confirmed | S (decision plus setting) | yes |
| [REL-02](REL.md) | Nobody would be told at 3am that billing, email, webhooks or server errors are failing | Confirmed | M | yes |
| [REL-03](REL.md) | "Request a demo" (the main call to action) alerts nobody by email and the requester gets no confirmation | Confirmed | S | no |
| [REL-04](REL.md) | One bad gym record can stop renewal billing and suspensions for every gym, with no alert | Confirmed | M | no |
| [REL-05](REL.md) | Arabic exists only if a build-time flag is set, and the Production build check does not require it | Partly right | S | no |
| [REL-06](REL.md) | A push to `main` deploys to Production before CI finishes, and nothing guards frontend/backend order | Intended behaviour | S for (1) and (3), M for (2) | yes |
| [REL-07](REL.md) | The go-live checklists contradict each other, so nobody can tell what is verified | Confirmed | S | no |
| [REL-08](REL.md) | RIVET's own payment details may not be entered in Production | Confirmed | S | no |
| [REL-09](REL.md) | "Free website for the first 3 gyms" promises an undefined deliverable on the public pricing section | Confirmed | S | yes |
| [REL-10](REL.md) | The 404 and error pages show English to Arabic users | Confirmed | S | no |
| [REL-11](REL.md) | Developer wording reaches staff in error messages and a few busy screens | Confirmed | S | no |

## Simplification (17)

| ID | Finding | Verification | Size | Owner decision |
|---|---|---|---|---|
| [ONB-11](ONB.md) | Dead and retired code in the onboarding path | Not re-checked | M | yes |
| [ONB-12](ONB.md) | Owner checklist contains steps the owner cannot or need not do | Not re-checked | S | yes |
| [SUB-14](SUB.md) | Two price lists: the dollar card price is about 11% higher than the dinar price on Basic | Not re-checked | M | yes |
| [SUB-15](SUB.md) | Card and manual enforcement are two parallel state machines with three copies of the "access ends" date | Not re-checked | L | no |
| [SUB-16](SUB.md) | The invoice's lines and totals are computed in three places; some client code is dead | Not re-checked | M | no |
| [SUB-17](SUB.md) | Add-ons and legacy plans add complexity for a small surface | Not re-checked | S for (a); L for (b); M for (c) | yes |
| [OPS-08](OPS.md) | Classes page keeps a second, unchecked roster per weekly class | Not re-checked | M | no |
| [OPS-15](OPS.md) | Retired WhatsApp consent channel still wired into renewal policy | Not re-checked | M | no |
| [MSG-06](MSG.md) | Automations: a whole feature that cannot deliver, still wired in | Not re-checked | S for hiding from search; L for removal | yes |
| [MSG-09](MSG.md) | Retired-channel scaffolding is still everywhere | Not re-checked | M | no |
| [MSG-10](MSG.md) | AI surface is large; launch with all of it off | Not re-checked | S | yes |
| [MSG-11](MSG.md) | Overlap and what to hide | Not re-checked | S | yes |
| [FIN-13](FIN.md) | Dashboard computes things no screen shows | Not re-checked | S | no |
| [FIN-14](FIN.md) | Overlapping reports, exports and names (what I would cut or merge for launch) | Not re-checked | M | yes |
| [SEC-11](SEC.md) | Retired and dead operator surface still wired in | Not re-checked | S each | no |
| [REL-12](REL.md) | Retired or switched-off code is still scheduled and shipped | Not re-checked | M (each item S) | yes |
| [REL-13](REL.md) | Permanent flags and an env alias that can be deleted | Not re-checked | S | no |

## After launch (23)

| ID | Finding | Verification | Size | Owner decision |
|---|---|---|---|---|
| [ONB-13](ONB.md) | A gym can use the product before it signs the agreement (server does not enforce it) | Not re-checked | M | yes |
| [SUB-11](SUB.md) | Gym that was suspended for several terms pays one invoice and is still behind | Not re-checked | S | yes |
| [SUB-12](SUB.md) | Settling any payment forces the gym back into the public directory | Not re-checked | S | no |
| [SUB-13](SUB.md) | Card paid with a leftover transfer claim stays in the operator's "to confirm" list and cannot be confirmed | Not re-checked | S | no |
| [SUB-18](SUB.md) | Month arithmetic drifts down the calendar and the job reads every gym every hour | Not re-checked | S (anchor), M (fan out) | no |
| [SUB-19](SUB.md) | Superseded upgrade quotes pile up in the gym's invoice list | Not re-checked | S | no |
| [OPS-09](OPS.md) | Payment method is not checked against the allowed list | Not re-checked | S | no |
| [OPS-10](OPS.md) | Check-in override has no duplicate guard | Not re-checked | S | no |
| [OPS-11](OPS.md) | Rejecting a discount or a large refund changes nothing | Not re-checked | S for wording / L for a real gate | yes |
| [OPS-12](OPS.md) | Plan edits do not record the old and new price | Not re-checked | S | no |
| [OPS-13](OPS.md) | Desk payment path reads every charge in the gym | Not re-checked | M | no |
| [OPS-14](OPS.md) | Money inputs without whole-number checks | Not re-checked | S | no |
| [MSG-12](MSG.md) | Smaller verified items | Not re-checked | S each | no |
| [FIN-07](FIN.md) | Organization and payment-method settings are barely validated on the server | Partly right | M | yes |
| [FIN-10](FIN.md) | Front-desk shift reads scan every payment and charge ever recorded | Not re-checked | M | no |
| [FIN-11](FIN.md) | Other whole-history reads in my area | Not re-checked | L (spread over several passes) | no |
| [FIN-12](FIN.md) | Platform-wide `users` table scans on gym screens | Not re-checked | S | no |
| [FIN-15](FIN.md) | Download size caps will refuse real gyms | Not re-checked | M | no |
| [SEC-07](SEC.md) | The platform audit log is written but not shown, and operator reads of gym data are not audited | Not re-checked | M | no |
| [SEC-08](SEC.md) | Audit, approvals list and approval decision read the gym's whole audit history | Not re-checked | M | no |
| [SEC-10](SEC.md) | Operator tasks that still need a developer | Not re-checked | S (runbook) / M (owner-email correction button) | no |
| [REL-14](REL.md) | Docs clutter that hides the live ones | Not re-checked | M | no |
| [REL-15](REL.md) | Health endpoint reports OK when Convex is not configured | Not re-checked | S | no |

## Owner decisions, all in one place

- **ONB-01**: "Should a newly paid gym be hidden from member discovery until its owner publishes the profile?" (recommended: yes).
- **ONB-09**: "How long should an unpaid first invoice wait before RIVET follows up or releases a free website place (suggest 14 days)?"
- **ONB-10**: "Should approving an application also set up the gym and send the invitation at once?"
- **ONB-11**: (is any Enterprise or legacy application still open?)
- **ONB-12**: (which steps are required)
- **ONB-13**: see finding
- **SUB-01**: "When an operator voids a renewal invoice, should the gym be billed again automatically, waived for that month, or left alone?"
- **SUB-02**: "How many days does a gym get to resend payment details after we send them back?" (proposed: 3).
- **SUB-03**: "Longest time a claim may hold off suspension, in days?"
- **SUB-04**: "When support changes a gym's plan or reactivates it by hand, does the gym get access first and pay in 14 days, or pay first?"
- **SUB-07**: "If a gym upgrades after paying next month early, do we credit the days it already paid for the current month?" (proposed: yes).
- **SUB-08**: "Mid-term downgrade or annual -> monthly: forfeit the leftover value, keep it as credit for the next invoice, or only change at renewal?"
- **SUB-11**: "A gym suspended for 3 months pays: does the new term start today, or do they owe the missed months?"
- **SUB-14**: "Should Basic by card cost about JOD 54 (today) or JOD 49 plus 2%?"
- **SUB-17**: "Do we keep add-ons at launch, and if so who buys them?"
- **OPS-01**: "Should the Reception role be allowed to register new members, edit member contact details and add photos?"
- **OPS-06**: "Should a trainer see what a member has paid and owes? Default proposal: no."
- **OPS-07**: "Should a plan of N days cover N days in total (end = start + N - 1), or N plus the first day?"
- **OPS-11**: "Is approval a sign-off after the fact (current) or a gate before the money moves?"
- **MSG-01**: "Should member service emails (receipts, reminders, trial and PT mail) be on by default for a new gym, with the owner able to switch kinds off?"
- **MSG-02**: "Should members reply to the gym or to RIVET?" (Replying to the gym is the usual expectation.)
- **MSG-06**: "Cut Automations entirely, or keep it for a later email-only version?" My recommendation is cut: the only working actions (create task, notify manager) duplicate the renewal call tasks and Today queue.
- **MSG-10**: "Do any gyms get Ask RIVET at launch? If not, say so on the pricing/feature pages."
- **MSG-11**: "Which is the daily screen: Today list or Needs-attention sentences?"
- **FIN-03**: Is a frozen member "active" for the dashboard? (Plans page counts frozen as active.)
- **FIN-04**: Should the table be this month, or the dashboard's selected range?
- **FIN-05**: Should "owed" ever include charges that are not due yet? (Recommended: no, show them separately.)
- **FIN-06**: Are receipts required to show tax at launch? If yes, tax-inclusive or added on top?
- **FIN-07**: Should a manager be allowed to change the timezone?
- **FIN-08**: Auto-post by default, or sell Bookkeeping as manual/beta at launch?
- **FIN-14**: Approve the merge list.
- **SEC-01**: Is it acceptable to add a CAPTCHA to the signup form (adds a step for real applicants)?
- **SEC-06**: Will Hashem and Elias accept enforced MFA on their own operator logins before launch?
- **SEC-09**: Is the Convex plan upgraded, and who owns restoring from a backup?
- **REL-01**: which Convex plan / backup cadence (cost).
- **REL-02**: which provider for error reporting (data stays redacted; cost) and who is on call.
- **REL-06**: is the owners' habit of direct pushes to `main` to remain without a CI gate?
- **REL-09**: what exactly a gym gets for the website and for how long.
- **REL-12**: for AI and automations: keep the code dormant, or remove until accepted?
