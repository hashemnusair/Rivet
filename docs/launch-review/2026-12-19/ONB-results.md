# Applications and provisioning · remediation

These changes are in the working tree. The original findings and scenarios are in [ONB.md](ONB.md).

| Finding | Outcome | Implementation and remaining decision |
|---|---|---|
| ONB-01 | Owner decision | Confirm whether discovery should start private for every new gym. SUB-12 covers preserving the listing on later payments. |
| ONB-02 | Implemented | New workspaces inherit the applicant's communication language. Provisioning retries preserve existing settings. Original English default applies to older applications. |
| ONB-03 | Implemented, rollout needed | Payment claims, failed provisioning and approvals waiting four hours for setup queue operator alerts. Check the inbox and global kinds in the [runbook](../../12_SYSTEM_MAPS_AND_RELEASE_RUNBOOK.md#verifying-the-december-launch-changes). |
| ONB-04 | Implemented, provider test pending | The console can resend a pending owner invitation and correct an unused, single-gym placeholder. The server checks the operator, membership, provider identity, and concurrent attempts. It audits changes. Test the actual link with a controlled Clerk account before launch. |
| ONB-05 | Implemented | Operator notifications use the admin index and respect the optional operator allowlist. Application lists are bounded. |
| ONB-06 | Implemented | The agreement uses the organization's plan or indexed legacy application. It rejects a conflicting selection before signing and drops the Growth fallback. |
| ONB-07 | Implemented | Unicode names are retained. Pending choices can be amended by the original tab with a separate random edit capability. A fresh session or a legacy submission gets a contact link without plan details. Retries do not overwrite a later amendment. |
| ONB-08 | Implemented | The receipt explains the invitation, provides a home link and keeps existing-user sign-in secondary. The approval copy describes payment and setup. |
| ONB-09 | Partial | The operator can see the age of an unpaid first invoice. Decide when to remind, expire or release a website place. No automatic cancellation or deletion. |
| ONB-10 | Partial | Alert for delayed setup added. Approval and provisioning remain separate pending the decision on combining them. |
| ONB-11 | Partial | Removed signup quote-only branches and the redundant redirect constant. Keep legacy records and migration tools pending confirmation about open applications. |
| ONB-12 | Partial | The provider task now points to the owner's actual member email choices. Confirm the remaining required steps before changing completion requirements. |
| ONB-13 | Owner decision | Decide when signing must block access and which billing or support operations remain available before signing. |

Start with the tests in `apps/web/convex` for owner invitations, application edits, notification recipients, provisioning retries and the legal agreement. These use synthetic fixtures. No invitations or messages have been sent to real people.
