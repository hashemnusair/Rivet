import { latinDigits } from "../src/lib/utils/text";
import { SUBSCRIPTION_AGREEMENT_SECTIONS_AR, SUBSCRIPTION_AGREEMENT_SECTIONS_AR_V1_2, SUBSCRIPTION_AGREEMENT_SECTIONS_AR_V1_3, SUBSCRIPTION_AGREEMENT_VERSION_AR, SUBSCRIPTION_AGREEMENT_VERSION_AR_1_2, SUBSCRIPTION_AGREEMENT_VERSION_AR_1_3, SUBSCRIPTION_AGREEMENT_VERSION_AR_1_4 } from "./legalAgreementArabic";
export { SUBSCRIPTION_AGREEMENT_VERSION_AR, SUBSCRIPTION_AGREEMENT_VERSION_AR_1_2, SUBSCRIPTION_AGREEMENT_VERSION_AR_1_3, SUBSCRIPTION_AGREEMENT_VERSION_AR_1_4 } from "./legalAgreementArabic";
/**
 * The subscription agreement RIVET asks a gym owner to sign at onboarding.
 *
 * The text is code-owned and versioned. A signing hashes the exact canonical
 * text the signer saw (SHA-256), so every published version must stay in the
 * repository for as long as a signed agreement can reference it. Editing a
 * published version in place would silently orphan every hash signed under
 * it: add a new version instead.
 *
 * This module has no Convex imports so the browser, the mock adapter and
 * the server all render and hash the same document.
 *
 * 1.1 removes the quote number and the fixed initial term from the signature
 * block: the plan comes from the account RIVET set up, fees from RIVET's
 * written quote or published prices, and the agreement runs until ended
 * with 30 days' notice. 1.0 was never signed outside tests.
 *
 * 1.2 changes nothing in substance. The clauses are numbered 3 to 12 so the
 * document reads as one sequence: 1 Parties and 2 Details in the signature
 * block, the clauses, then 13 Signatures. The one internal cross-reference
 * moves with its section. 1.1 stays here because a test gym signed it.
 *
 * 1.3 corrects only the public website domain in the Terms and Privacy links.
 *
 * 1.4 changes only section 4, Plan, fees and payment (owner decisions of 18
 * December 2026; not reviewed by counsel): the second paragraph adds when a
 * renewal invoice is issued and due for payment other than by card
 * (`subscriptionTerm.manualRenewalDueAt`), and a new third paragraph sets out
 * card payments: US dollars, the 2% foreign currency fee, tax added by the
 * payment partner, automatic renewal until stopped, and the 3-day rule after
 * a failed card renewal (`subscriptionTerm.cardRenewalStage`). A gym that
 * signed 1.4 has agreed to the card rules (`agreementIncludesCardTerms`).
 *
 * Published 1.1, 1.2, 1.3, 1.2-ar and 1.3-ar text stays byte-for-byte
 * reproducible; legalAgreementText.test.ts pins every published fingerprint.
 */
export const SUBSCRIPTION_AGREEMENT_VERSION_1_4 = "1.4 · 18 December 2026";
export const SUBSCRIPTION_AGREEMENT_VERSION = SUBSCRIPTION_AGREEMENT_VERSION_1_4;
export const SUBSCRIPTION_AGREEMENT_VERSION_1_3 = "1.3 · 9 November 2026";
export const SUBSCRIPTION_AGREEMENT_VERSION_1_2 = "1.2 · 4 September 2026";
export const SUBSCRIPTION_AGREEMENT_VERSION_1_1 = "1.1 · 3 September 2026";

export interface AgreementSection {
  number: string;
  heading: string;
  paragraphs: string[];
}

export const SUBSCRIPTION_AGREEMENT_SECTIONS_V1_1: readonly AgreementSection[] = [
  {
    number: "01",
    heading: "What this agreement covers",
    paragraphs: [
      "RIVET will provide the Customer with access to the RIVET platform for the gym or gyms named in the signature block, on the Plan selected there. This agreement incorporates RIVET's Terms of service, including the data processing addendum, and the Privacy policy, both published at rivet.jo/terms and rivet.jo/privacy, as they stand on the date of signing. If this agreement and the Terms of service conflict, this agreement applies for the plan, fees, dates and anything else it sets out expressly.",
    ],
  },
  {
    number: "02",
    heading: "Plan, fees and payment",
    paragraphs: [
      "The Customer subscribes to the Plan shown in the signature block, which RIVET has set up on the Customer's account, with the modules, branches and staff accounts that Plan includes. Fees are those RIVET has quoted to the Customer in writing or, absent a written quote, RIVET's published prices for that Plan, in Jordanian dinars, exclusive of sales tax, which is added at the rate in force.",
      "Fees are invoiced in advance, monthly or yearly as agreed with RIVET, from the Contract Start Date. Invoices are payable within 14 days by bank transfer, CliQ, card or another method agreed in writing. If an invoice is more than 14 days overdue, RIVET may suspend access after 7 days' written notice, and will restore it on payment. Suspension does not reduce the Fees for the period. RIVET may change Fees with at least 60 days' written notice; a change takes effect from the first billing period that starts after the notice period ends.",
    ],
  },
  {
    number: "03",
    heading: "Term and ending",
    paragraphs: [
      "This agreement starts on the Contract Start Date and continues until either party ends it. Either party may end it by written notice of at least 30 days; the agreement ends at the close of the billing period in which the notice period expires.",
      "Fees already invoiced for a period that has started are not refunded, unless the Customer ends this agreement because RIVET is in material breach and has not fixed the breach within 30 days of written notice. After the agreement ends, the Customer's data is handled as section 06 sets out.",
    ],
  },
  {
    number: "04",
    heading: "Onboarding",
    paragraphs: [
      "RIVET will set up the Customer's account, import existing member and membership lists supplied by the Customer in a spreadsheet, configure plans and prices as the Customer instructs, and train the Customer's staff: one on-site session for gyms in Amman, or remote sessions elsewhere. The Customer will provide accurate data, a named contact, and the computers, card readers, printers and internet connection needed at the front desk, which are not included.",
    ],
  },
  {
    number: "05",
    heading: "The Customer's responsibilities",
    paragraphs: [
      "The Customer is responsible for the accuracy of the details it provides, for using the platform lawfully as the controller of its members' data under the Personal Data Protection Law No. 24 of 2023, for having a lawful basis and any required consent for messages sent to members through the platform and for honouring opt-outs, for obtaining a parent's or guardian's consent before recording a member under 18, for the actions of its staff on its account, and for keeping login credentials confidential.",
    ],
  },
  {
    number: "06",
    heading: "Data",
    paragraphs: [
      "Customer data belongs to the Customer. RIVET processes it only to provide and support the platform, keep it secure and meet legal obligations, as the data processing addendum in the Terms of service sets out. The Customer may export its data at any time. After this agreement ends, the Customer may export its data for 30 days; RIVET deletes it within 90 days unless the law requires otherwise.",
    ],
  },
  {
    number: "07",
    heading: "Availability and support",
    paragraphs: [
      "RIVET aims to keep the platform available at least 99.5% of the time in any calendar month, excluding planned maintenance announced at least 48 hours ahead. Support is available on WhatsApp and by phone during RIVET's published support hours, currently 09:00 to 21:00 Amman time, Saturday to Thursday. Issues that stop the front desk from working are treated first.",
    ],
  },
  {
    number: "08",
    heading: "Liability",
    paragraphs: [
      "Neither party is liable to the other for lost profits, lost revenue or indirect or consequential loss. RIVET's total liability under this agreement in any twelve-month period is limited to the Fees paid by the Customer for that period. These limits do not apply to fraud, breach of confidentiality, or anything the law does not allow to be limited.",
    ],
  },
  {
    number: "09",
    heading: "Governing law and disputes",
    paragraphs: [
      "This agreement is governed by the laws of the Hashemite Kingdom of Jordan. The parties will first try to resolve any dispute in good faith within 30 days of written notice. Failing that, the courts of Amman have exclusive jurisdiction.",
    ],
  },
  {
    number: "10",
    heading: "Electronic signature",
    paragraphs: [
      "The parties agree to sign this agreement electronically. The signature captured in RIVET, together with the signatory's name and identity document number, the date and time of signing as recorded by RIVET's server, the device used, and the cryptographic fingerprint of this text as displayed, constitutes the signed agreement and has the same legal effect as a handwritten signature under the Electronic Transactions Law No. 15 of 2015. RIVET will countersign and send the Customer a copy of the completed agreement.",
    ],
  },
];

const RENUMBERED: Record<string, string> = { "01": "3", "02": "4", "03": "5", "04": "6", "05": "7", "06": "8", "07": "9", "08": "10", "09": "11", "10": "12" };

/** Published 1.2 text: the 1.1 clauses, numbered to follow Parties and Details. */
export const SUBSCRIPTION_AGREEMENT_SECTIONS_V1_2: readonly AgreementSection[] = SUBSCRIPTION_AGREEMENT_SECTIONS_V1_1.map((section) => ({
  number: RENUMBERED[section.number] ?? section.number,
  heading: section.heading,
  paragraphs: section.paragraphs.map((paragraph) => paragraph.replaceAll("as section 06 sets out", "as section 8 sets out")),
}));

/** 1.3 changes the website domain only; keep the literal independent of live brand settings. */
export const SUBSCRIPTION_AGREEMENT_SECTIONS_V1_3: readonly AgreementSection[] = SUBSCRIPTION_AGREEMENT_SECTIONS_V1_2.map((section) => ({
  ...section,
  paragraphs: section.paragraphs.map((paragraph) => paragraph.replaceAll("rivet.jo/", "rivetjo.com/")),
}));

/** 1.4, section 4: the payment paragraph with renewal due dates, and the card payment paragraph. */
export const AGREEMENT_PAYMENT_PARAGRAPHS_V1_4 = [
  "Fees are invoiced in advance, monthly or yearly as agreed with RIVET, from the Contract Start Date. Invoices are payable within 14 days by bank transfer, CliQ, card or another method agreed in writing. RIVET issues each renewal invoice before the renewal date, normally 24 days before it. Unless the renewal is paid by automatic card payment under the next paragraph, a renewal invoice is due 14 days after it is issued or 10 days before the renewal date, whichever is later. If an invoice is more than 14 days overdue, RIVET may suspend access after 7 days' written notice, and will restore it on payment. Suspension does not reduce the Fees for the period. RIVET may change Fees with at least 60 days' written notice; a change takes effect from the first billing period that starts after the notice period ends.",
  "Card payments are processed by RIVET's payment partner and are priced and charged in US dollars instead of Jordanian dinars: the card price RIVET shows for the Plan before the Customer pays, where there is one, and any other amount converted at 0.709 Jordanian dinars to one US dollar, plus a foreign currency fee of 2% of the total, rounded to the nearest cent. Any tax the payment partner must collect is added on its payment page before the Customer pays. If the Customer turns on automatic card payment, the card is charged on each renewal date for the billing period that starts on that date, until the Customer stops automatic card payment; a renewal stopped before its renewal date is then payable as the previous paragraph sets out. If RIVET learns that a card payment for a renewal has failed, it tells the Customer at that time by email and with a notice in the platform, and the invoice may then be paid by card, bank transfer or CliQ. If the renewal invoice is not paid within 3 days after the renewal date, RIVET may suspend access until it is paid, without the overdue and notice periods in the previous paragraph, and automatic card payment ends. RIVET will restore access on payment. Suspension does not reduce the Fees for the period.",
] as const;

/** 1.4 changes section 4 only; every other clause is the 1.3 text. */
export const SUBSCRIPTION_AGREEMENT_SECTIONS: readonly AgreementSection[] = SUBSCRIPTION_AGREEMENT_SECTIONS_V1_3.map((section) => section.number === "4"
  ? { ...section, paragraphs: [section.paragraphs[0]!, ...AGREEMENT_PAYMENT_PARAGRAPHS_V1_4] }
  : section);

/** The clauses that were published under a given version string. */
export function agreementSectionsForVersion(version: string): readonly AgreementSection[] | undefined {
  if (version === SUBSCRIPTION_AGREEMENT_VERSION_AR) return SUBSCRIPTION_AGREEMENT_SECTIONS_AR;
  if (version === SUBSCRIPTION_AGREEMENT_VERSION_AR_1_3) return SUBSCRIPTION_AGREEMENT_SECTIONS_AR_V1_3;
  if (version === SUBSCRIPTION_AGREEMENT_VERSION_AR_1_2) return SUBSCRIPTION_AGREEMENT_SECTIONS_AR_V1_2;
  if (version === SUBSCRIPTION_AGREEMENT_VERSION) return SUBSCRIPTION_AGREEMENT_SECTIONS;
  if (version === SUBSCRIPTION_AGREEMENT_VERSION_1_3) return SUBSCRIPTION_AGREEMENT_SECTIONS_V1_3;
  if (version === SUBSCRIPTION_AGREEMENT_VERSION_1_2) return SUBSCRIPTION_AGREEMENT_SECTIONS_V1_2;
  if (version === SUBSCRIPTION_AGREEMENT_VERSION_1_1) return SUBSCRIPTION_AGREEMENT_SECTIONS_V1_1;
  return undefined;
}

export function agreementVersionForLanguage(language: "en" | "ar" = "en"): string { return language === "ar" ? SUBSCRIPTION_AGREEMENT_VERSION_AR : SUBSCRIPTION_AGREEMENT_VERSION; }
export function agreementLanguageForVersion(version: string): "en" | "ar" { return version === SUBSCRIPTION_AGREEMENT_VERSION_AR || version === SUBSCRIPTION_AGREEMENT_VERSION_AR_1_3 || version === SUBSCRIPTION_AGREEMENT_VERSION_AR_1_2 ? "ar" : "en"; }

/**
 * The card payment terms (US dollars, the 2% fee, automatic renewal, the
 * 3-day rule after a failed card renewal) first appear in agreement 1.4,
 * section 4. A gym bound by them either signed a version listed here or
 * accepted them before its first card checkout, which records this version.
 */
export const CARD_PAYMENT_TERMS_VERSION = SUBSCRIPTION_AGREEMENT_VERSION_1_4;
/** Every published version that contains the card payment terms. A later version that keeps them is added here. */
const CARD_TERMS_AGREEMENT_VERSIONS: readonly string[] = [SUBSCRIPTION_AGREEMENT_VERSION_1_4, SUBSCRIPTION_AGREEMENT_VERSION_AR_1_4];

/** Does this signed agreement version include the card payment terms? Older versions do not. */
export function agreementIncludesCardTerms(version: string | undefined): boolean {
  return version !== undefined && CARD_TERMS_AGREEMENT_VERSIONS.includes(version);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "3 Sep 2026" from an ISO date; anything else is returned as it came. */
export function shortDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return `${Number.parseInt(match[3]!, 10)} ${MONTHS[Number.parseInt(match[2]!, 10) - 1]} ${match[1]}`;
}

export const SUBSCRIPTION_AGREEMENT_PREAMBLE = "Subscription agreement between RIVET, Amman, the Hashemite Kingdom of Jordan (\"RIVET\"), and the Customer identified in the signature block (the gym).";

/** The exact string that is hashed. Never reformat it: whitespace is part of the fingerprint. */
export function canonicalAgreementText(version = SUBSCRIPTION_AGREEMENT_VERSION, sections = agreementSectionsForVersion(version) ?? SUBSCRIPTION_AGREEMENT_SECTIONS): string {
  const body = sections.map((section) => [`${section.number}. ${section.heading}`, ...section.paragraphs].join("\n")).join("\n\n");
  if (agreementLanguageForVersion(version) === "ar") {
    return `RIVET — \u0627\u062a\u0641\u0627\u0642\u064a\u0629 \u0627\u0644\u0627\u0634\u062a\u0631\u0627\u0643\n\u0627\u0644\u0625\u0635\u062f\u0627\u0631 ${version}\n\n\u0627\u062a\u0641\u0627\u0642\u064a\u0629 \u0627\u0634\u062a\u0631\u0627\u0643 \u0628\u064a\u0646 RIVET\u060c \u0639\u0645\u0651\u0627\u0646\u060c \u0627\u0644\u0645\u0645\u0644\u0643\u0629 \u0627\u0644\u0623\u0631\u062f\u0646\u064a\u0629 \u0627\u0644\u0647\u0627\u0634\u0645\u064a\u0629 ("RIVET")\u060c \u0648\u0627\u0644\u0639\u0645\u064a\u0644 \u0627\u0644\u0645\u062d\u062f\u062f \u0641\u064a \u0642\u0633\u0645 \u0627\u0644\u062a\u0648\u0642\u064a\u0639 (\u0627\u0644\u0646\u0627\u062f\u064a).\n\n${body}\n`;
  }
  return `RIVET SUBSCRIPTION AGREEMENT\nVersion ${version}\n\n${SUBSCRIPTION_AGREEMENT_PREAMBLE}\n\n${body}\n`;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Every signed agreement is copied to RIVET's founders as well as to the
 * signer. The copy carries the masked ID number only.
 */
export const AGREEMENT_COPY_RECIPIENTS = ["elias@rivetjo.com", "hashem@rivetjo.com"] as const;
export const AGREEMENT_PLANS = ["Basic", "Starter", "Growth", "Pro", "Enterprise"] as const;
export const AGREEMENT_ID_TYPES = ["national", "passport"] as const;
export const SIGNATURE_METHODS = ["drawn", "typed"] as const;
/** PNG data URL cap; a drawn signature at 2× on a phone is well under this. */
export const MAX_SIGNATURE_IMAGE_LENGTH = 160_000;
/**
 * A drawn signature is captured twice: a transparent PNG for the screen and
 * an opaque JPEG for the PDF, because a PDF embeds JPEG bytes directly and
 * would otherwise need a decompressor RIVET does not have on the server.
 */
export const MAX_SIGNATURE_PRINT_IMAGE_LENGTH = 200_000;

export function maskIdNumber(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return "•".repeat(trimmed.length);
  return `${"•".repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

export function validNationalId(value: string): boolean {
  return /^\d{10}$/.test(latinDigits(value.trim()));
}

export function validPassportNumber(value: string): boolean {
  return /^[A-Za-z0-9]{5,20}$/.test(latinDigits(value.trim()));
}

export function validCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** RVT-YYYYMMDD-XXXXX, dated on the tenant calendar; the suffix is random. */
export function agreementReference(localDate: string, random: () => number = Math.random): string {
  const compact = localDate.replaceAll("-", "");
  let suffix = "";
  for (let index = 0; index < 5; index += 1) suffix += REFERENCE_ALPHABET[Math.floor(random() * REFERENCE_ALPHABET.length)]!;
  return `RVT-${compact}-${suffix}`;
}
