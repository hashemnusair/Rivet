# RIVET — external legal/commercial review brief

Prepared 7 October 2026; commercial facts refreshed 8 October 2026 against
implementation `0f5a92f`. **Not sent; counsel not yet appointed.** The lawyer's
name/email and the founders' legal-entity details remain missing. Start review
with the open questions below rather than waiting for every decision. No fees,
engagement terms or legal text have been approved by this preparation.

## Material ready to review

Open the [English snapshot](SOURCE_SNAPSHOT.html) and [Arabic snapshot](SOURCE_SNAPSHOT_AR.html) in a browser or print them.
Each renders all 34 current privacy/terms sections, including the DPA in Terms
section 09, and the canonical subscription agreement clause body. They contain
no customer/signatory records. Each is a snapshot of the existing source, not a
rewritten contract; the contract's signature fields are described below.

Legal snapshot baseline `4fe7be1`; the privacy/terms/DPA and agreement source
remains unchanged at implementation `0f5a92f`:

- Privacy: `apps/web/src/features/legal/privacy-policy.tsx`, v1.1, 14 September.
- Terms and DPA: `apps/web/src/features/legal/terms-of-service.tsx`, same date.
- Agreement: `apps/web/convex/legalAgreementText.ts`, v1.2, 4 September.
- Arabic: `src/lib/i18n/messages/ar/publicPrivacy.ts`, `publicTerms.ts` and
  `convex/legalAgreementArabic.ts` (agreement v1.2-ar, 2 October).
- E-signature flow: `subscription-agreement-signing.tsx`, `convex/legalAgreement.ts`.
- Current commercial facts (paths under `apps/web`): `convex/planCatalogue.ts`
  (prices, fees, discount and limits), `convex/planCapacity.ts` (effective
  catalogue overrides and capacity), `convex/workspaceModules.ts` and
  `convex/platformPlanCatalog.ts` (module selection).
- Public pricing/signup: `src/lib/public/pricing.ts`, `src/app/signup/page.tsx`.
  Setup capture/invoicing: `convex/platformProvisioning.ts`,
  `convex/onboardingBilling.ts`, `convex/domain.ts` and
  `convex/subscriptionReconciliation.ts`.

## Decisions and redlines requested

1. **Entity and signatories.** Confirm legal name in English/Arabic, registration
   and tax IDs, registered/service address, jurisdiction, authorized signatory,
   invoice issuer and bank/CliQ payee. `BRAND_LEGAL` is currently empty. Do not
   substitute the RIVET brand for an unconfirmed legal entity.
2. **Pricing/package sign-off.** Implemented launch defaults:

   | Plan | Monthly (JOD) | One-time onboarding (JOD) | Branches | Owner/staff accounts | Active members | Operational emails/month |
   |---|---:|---:|---:|---:|---:|---:|
   | Starter | 39 | 75 | 1 | 3 | 150 | 600 |
   | Growth | 89 | 75 | 2 | 8 | 300 | 1,500 |
   | Pro | 199 | 75 | 5 | 20 | 1,000 | 5,000 |

   Since 19 October 2026 onboarding is one JOD 75 fee on every plan (it was
   75/150/300). Gyms now **pay before they get access**: the first invoice is
   issued when RIVET approves the gym, and the workspace opens when RIVET
   confirms the payment; there is no free trial month. Applicants can ask for
   a **custom website** (free for the first 5 gyms that ask, then JOD 150) and
   enter **promo codes** that discount the first payment. What the website
   includes is not yet defined. See docs/19 §5.

   Annual subscription billing is twelve monthly fees billed once at **5% off**;
   onboarding is outside that discount. Public/signup first-payment subtotals
   combine the selected subscription term with the one-time onboarding fee
   before applicable tax; signup takes no immediate payment. New gyms capture
   that fee for a separate line on their first subscription invoice for the
   post-trial term. Existing gyms without a captured fee receive no retroactive
   onboarding charge. This describes
   implementation and collection timing, not legal approval or a new commitment.
   Member capacity is pooled across branches; future and frozen membership terms
   reserve capacity. Staff capacity includes owners and pending invitations.
   Member-facing operational email allowances use the Amman calendar month;
   authentication and platform billing/agreement/support/admin mail are exempt.
   Excess operational mail is deferred; no automatic overage charge is implemented.
   Valid operator catalogue overrides remain authoritative.

   Enterprise is publicly **quote-only**, including pricing, onboarding and
   capacity. Its retained negotiated/legacy configuration is JOD 500/month,
   25 branches, 250 owner/staff accounts, 50,000 members and 20,000 operational
   emails/month, with onboarding stored as zero; this is not a public fixed-price
   or free-onboarding promise.

   **Questions for counsel/founders:** confirm tax inclusion, onboarding fee
   disclosure and collection timing, fair-use/email costs, negotiated overrides
   and limits. Terms section 05 says "Onboarding is included"; reconcile that
   wording with the implemented fee. Agreement 1.2 section 4 refers to written
   quotes or published pricing, and section 6 describes onboarding services;
   it does **not** explicitly promise free onboarding. Review the website
   add-on and free-place offer, promo-code terms, paying before the agreement
   is signed (it is signed on first entry to the workspace), and whether
   access may end sooner than the agreement's 14 + 7 days. These facts do not record
   founder sign-off or resolve the legal wording.
3. **Term conflict.** Terms default to 12 months with renewal; agreement 1.2
   continues until ended with 30 days' notice. Reconcile monthly/annual billing,
   commitment, renewals, cancellation, refunds and the precedence clause.
   Check 14-day payment, overdue suspension, 60-day price-change notices and
   actual billing implementation against the final commercial decision.
4. **Scope.** On 7 October Elias removed automated WhatsApp/SMS. Staff initiate
   WhatsApp manually; RIVET records the handoff without delivery proof. All
   email transport moves to Resend; Clerk still owns authentication. Redline
   obsolete messaging/provider/opt-out promises and any messaging surcharge.
   Do not add Twilio/Meta API processing as a launch dependency.
5. **Privacy and DPA.** Review controller/processor roles for gym members and
   direct RIVET accounts, lawful grounds/notices, access/deletion processes,
   security obligations, subprocessor list and cross-border transfers. Confirm
   actual providers: Clerk identity, Convex database, Vercel web hosting,
   Resend email and Spacemail founder inboxes. Confirm AI processing where
   enabled. Do not assume an unverified provider region or executed DPA.
6. **Sensitive records and retention.** Review signatory national ID/passport
   collection, authorization to reveal it, signature images/hashes, member
   photos/health-related notes if collected, minors, export and deletion
   duties. Verify the draft's 30-day export and 90-day deletion promises
   against backups and actual purge behavior; identify any retention exception.
7. **Service commitments.** Review 99.5% availability target, support hours
   09:00–21:00 Amman Saturday–Thursday, exclusions, liability cap, governing
   law/dispute process and notices. Confirm these are commercially supportable.
8. **E-signature and Arabic.** Review signatory identity, authority, consent,
   typed/drawn signatures, timestamp/hash evidence, countersignatures and
   immutable version retention. Signer fields include gym details, name/role,
   ID/passport, contact details, contract start date and selected plan. Review the existing full Arabic privacy/terms/DPA/agreement with language precedence
   and matching numbered clauses. Arabic UI/email copy is not legal review.
9. **Consistency corrections.** Terms omit Enterprise. Agreement 1.2 uses
   older `rivet.jo` legal links; current public host is `www.rivetjo.com`.
   Issue a new reviewed version and preserve existing signed versions/hashes.

10. **Added after the snapshot: Terms 1.2 beta clause (15 October 2026).**
    The founders asked for a short beta clause. It was drafted without
    counsel and published as Terms 1.2, section 11 "Beta period", right
    after section 10 "Availability and support". The sections after it moved
    up by one (old 11–19 are now 12–20). The notices clause now points to
    section 20 for RIVET's contact details. The snapshots above still show
    1.1. Source: `apps/web/src/lib/i18n/messages/en/publicTerms.ts` and
    `ar/publicTerms.ts`, keys `text095`–`text098`.

    English as published:

    > **11. Beta period**
    >
    > RIVET is in its beta period. We are still finishing and improving the
    > Platform, so features may be added, changed or removed at short notice,
    > and the Platform may have errors or be unavailable for longer than the
    > aim in section 10 allows.
    >
    > The Customer should check important records, such as payments, unpaid
    > amounts and membership dates, before relying on them, and report any
    > error to us so we can correct it.
    >
    > The beta period ends on the date we announce on this page that the
    > Platform is generally available. This section does not change the
    > Customer’s ownership of Customer Data, our duties under section 09, or
    > any right that cannot be limited by law.

    Arabic as published (drafted to docs/arabic/STANDARD.md, not legally
    reviewed):

    > **11. مرحلة الإطلاق التجريبي**
    >
    > منصة RIVET في مرحلة الإطلاق التجريبي. ما زلنا نستكمل المنصة ونحسّنها، لذا
    > قد نضيف ميزات أو نغيّرها أو نوقفها بإشعار قصير، وقد تظهر فيها أخطاء أو
    > تتعذّر إتاحتها لفترات تتجاوز ما يسمح به الهدف الوارد في القسم 10.
    >
    > ينبغي للعميل التحقق من السجلات المهمة، مثل الدفعات والمبالغ المتبقية
    > وتواريخ الاشتراكات، قبل الاعتماد عليها، وإبلاغنا بأي خطأ لنصححه.
    >
    > تنتهي مرحلة الإطلاق التجريبي في التاريخ الذي نعلن فيه في هذه الصفحة أن
    > المنصة أصبحت متاحة للاستخدام العام. ولا يغيّر هذا القسم ملكية العميل
    > لبيانات العميل، أو التزاماتنا بموجب القسم 09، أو أي حق لا يجوز تقييده
    > قانونًا.

    **Questions for counsel:**
    - Agreement 1.2 section 07 repeats the 99.5% availability aim, and the
      agreement prevails for anything it sets out expressly. Does the beta
      clause need a matching new agreement version to take effect for
      signing gyms, or does the precedence clause make it ineffective for
      them?
    - Agreement 1.2 incorporates the Terms "as they stand on the date of
      signing". Gyms that signed before 15 October are bound by Terms 1.1.
      Confirm this, and whether the 30-day notice in the Changes clause
      (now section 18) applies to them.
    - Is "the date we announce on this page" a sufficient way to end the
      beta period, or should notice go to each Customer?
    - Is asking the Customer to check records and report errors enough, or
      should the clause also address loss caused by a Platform error during
      the beta, alongside the liability section (now section 15)?

11. **Added after the snapshot: agreement 1.4 and Terms 1.4, renewal due
    dates and card payments (18 December 2026).** The founders decided new
    payment rules: CliQ and bank transfer renewals are invoiced 24 days
    before the renewal date and due 10 days before it; card payments go
    through RIVET's payment partner (Polar, merchant of record) in US
    dollars with a 2% foreign currency fee, renew automatically, and a card
    renewal still unpaid 3 days after the renewal date suspends access.
    Drafted without counsel. Agreement 1.4 / 1.4-ar change only section 4
    (paragraph 2 replaced, paragraph 3 added); Terms 1.4 change only section
    05 (`text029`, new `text099`). Earlier signed versions are unchanged.
    Sources: `apps/web/convex/legalAgreementText.ts`
    (`AGREEMENT_PAYMENT_PARAGRAPHS_V1_4`), `legalAgreementArabic.ts`
    (`AGREEMENT_PAYMENT_PARAGRAPHS_AR_V1_4`), `src/lib/i18n/messages/{en,ar}/publicTerms.ts`.

    Agreement 1.4, section 4, paragraphs 2 and 3 (English):

    > Fees are invoiced in advance, monthly or yearly as agreed with RIVET, from the Contract Start Date. Invoices are payable within 14 days by bank transfer, CliQ, card or another method agreed in writing. RIVET issues each renewal invoice before the renewal date, normally 24 days before it. Unless the renewal is paid by automatic card payment under the next paragraph, a renewal invoice is due 14 days after it is issued or 10 days before the renewal date, whichever is later. If an invoice is more than 14 days overdue, RIVET may suspend access after 7 days' written notice, and will restore it on payment. Suspension does not reduce the Fees for the period. RIVET may change Fees with at least 60 days' written notice; a change takes effect from the first billing period that starts after the notice period ends.
    >
    > Card payments are processed by RIVET's payment partner and are priced and charged in US dollars instead of Jordanian dinars: the card price RIVET shows for the Plan before the Customer pays, where there is one, and any other amount converted at 0.709 Jordanian dinars to one US dollar, plus a foreign currency fee of 2% of the total, rounded to the nearest cent. Any tax the payment partner must collect is added on its payment page before the Customer pays. If the Customer turns on automatic card payment, the card is charged on each renewal date for the billing period that starts on that date, until the Customer stops automatic card payment; a renewal stopped before its renewal date is then payable as the previous paragraph sets out. If RIVET learns that a card payment for a renewal has failed, it tells the Customer at that time by email and with a notice in the platform, and the invoice may then be paid by card, bank transfer or CliQ. If the renewal invoice is not paid within 3 days after the renewal date, RIVET may suspend access until it is paid, without the overdue and notice periods in the previous paragraph, and automatic card payment ends. RIVET will restore access on payment. Suspension does not reduce the Fees for the period.

    Arabic (1.4-ar):

    > تُصدر الفواتير مقدمًا، شهريًا أو سنويًا حسب الاتفاق مع RIVET، ابتداءً من تاريخ بدء العقد. تستحق الفواتير الدفع خلال 14 يومًا بحوالة بنكية أو كليك أو بطاقة أو أي وسيلة أخرى يُتفق عليها كتابةً. يُصدر RIVET فاتورة التجديد قبل موعد التجديد، وعادةً قبله بـ 24 يومًا. وما لم يُدفع التجديد بالدفع التلقائي بالبطاقة وفق الفقرة التالية، تستحق فاتورة التجديد بعد 14 يومًا من إصدارها أو قبل موعد التجديد بـ 10 أيام، أيهما لاحق. إذا تجاوز التأخر في دفع فاتورة 14 يومًا، يجوز لـ RIVET تعليق الوصول بعد إشعار كتابي مدته 7 أيام، ويُعاد الوصول عند الدفع. لا يؤدي التعليق إلى تخفيض رسوم الفترة. يجوز لـ RIVET تغيير الرسوم بإشعار كتابي قبل 60 يومًا على الأقل؛ ويسري التغيير من أول فترة فوترة تبدأ بعد انتهاء مدة الإشعار.
    >
    > يعالج شريك الدفع لدى RIVET الدفعات بالبطاقة، وتُسعَّر هذه الدفعات وتُخصم بالدولار الأمريكي بدلًا من الدينار الأردني: سعر الدفع بالبطاقة الذي يعرضه RIVET للباقة قبل أن يدفع العميل، إن وُجد، وأي مبلغ آخر يُحوَّل بسعر 0.709 دينار أردني لكل دولار أمريكي، مضافًا إليها رسوم العملة الأجنبية بنسبة 2% من المجموع، مقرّبةً إلى أقرب سنت. يضيف شريك الدفع أي ضريبة يلزمه تحصيلها في صفحة الدفع الخاصة به قبل أن يدفع العميل. إذا شغّل العميل الدفع التلقائي بالبطاقة، يُخصم من البطاقة في كل موعد تجديد مبلغ فترة الفوترة التي تبدأ في ذلك الموعد، إلى أن يوقف العميل الدفع التلقائي بالبطاقة؛ وإذا أُوقف قبل موعد التجديد، تُدفع فاتورة ذلك التجديد وفق الفقرة السابقة. إذا علم RIVET بعدم نجاح دفعة بالبطاقة لتجديد، يُبلغ العميل بذلك في حينه بالبريد الإلكتروني وبإشعار في المنصة، ويجوز عندئذٍ دفع الفاتورة بالبطاقة أو بحوالة بنكية أو كليك. إذا لم تُدفع فاتورة التجديد خلال 3 أيام بعد موعد التجديد، يجوز لـ RIVET تعليق الوصول إلى أن تُدفع، دون مُهل التأخر والإشعار الواردة في الفقرة السابقة، وينتهي الدفع التلقائي بالبطاقة. ويُعاد الوصول عند الدفع. لا يؤدي التعليق إلى تخفيض رسوم الفترة.

    How a gym becomes bound: new gyms sign 1.4. A gym on 1.1 to 1.3 that
    chooses card ticks a required confirmation in the card panel naming the
    3-day rule and linking to Terms section 05; RIVET records who, when and
    the terms version (1.4) before the checkout opens. A gym with neither is
    never held to the 3-day rule. Existing gyms are not asked to re-sign for
    the 10-day due date, which stays within "payable within 14 days" because
    the invoice is issued 24 days ahead.

    **Questions for counsel:**
    - Is the card-panel confirmation enough to bind a gym whose signed
      agreement (1.1 to 1.3) prevails over the Terms, and may a manager with
      billing access accept it, or only the owner who signed?
    - Suspension of a card renewal without the 7 days' written notice: the
      only notices are the failed-charge email and the in-product warning,
      sent when RIVET learns of the failure. Is that adequate?
    - US-dollar card pricing beside JOD Fees: the fixed 0.709 rate, the 2%
      fee, tax added by the payment partner, and whether the 60-day
      fee-change notice covers card prices.
    - Polar as merchant of record: whose terms govern the card charge and
      refunds, and whether the generic "payment partner" wording (as in the
      Terms' sub-processor list) is sufficient.
    - "Charged on each renewal date": the partner's charge can land up to 12
      hours either side of the renewal instant.
    - Arabic text accuracy and the English-prevails clause.

Requested outputs: annotated English drafts, complete reviewed Arabic drafts,
a decision list for founders, prioritized launch blockers, scope/fee estimate
and expected turnaround. Counsel should distinguish legal requirements from
optional commercial recommendations.

## Outreach draft — ready once a recipient is named

Subject: RIVET launch — English/Arabic privacy, terms, DPA and subscription review

Hello,

We are preparing RIVET, a gym management platform based in Amman, for launch.
Please review the attached current privacy policy, terms including DPA, and
subscription agreement, and the attached existing Arabic versions.

The attached brief lists our open entity/pricing decisions and specific
consistency questions. Please begin the review with these points flagged;
we will supply confirmed entity details and commercial approvals separately.
Our launch scope includes Resend email and staff-initiated manual WhatsApp.
Automated WhatsApp is excluded.

Please confirm your proposed scope, fees and turnaround, and identify the
changes needed before launch. We have not treated these drafts as approved.

Thank you,
RIVET

Attachments: REVIEW_BRIEF.md, SOURCE_SNAPSHOT.html and SOURCE_SNAPSHOT_AR.html. No real signed customer
agreement, identity number or production export is included.
