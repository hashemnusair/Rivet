// @vitest-environment node
import { describe, expect, it } from "vitest";
import { AGREEMENT_PAYMENT_PARAGRAPHS_V1_4, CARD_PAYMENT_TERMS_VERSION, agreementIncludesCardTerms, agreementLanguageForVersion, agreementSectionsForVersion, agreementVersionForLanguage, canonicalAgreementText, sha256Hex } from "./legalAgreementText";
import { AGREEMENT_PAYMENT_PARAGRAPHS_AR_V1_4 } from "./legalAgreementArabic";

/**
 * Every published version, as signed. A signed agreement's fingerprint must
 * stay reproducible for as long as the record exists, so these never change:
 * a new text is a new version.
 */
const PUBLISHED = [
  ["1.1 · 3 September 2026", "a7739cafef818f349f22f586504de9314abf946141f610367be5bd6b64ccadd0"],
  ["1.2 · 4 September 2026", "af0a917ebc219e4cda2901b489a6708a1f9e6d23e8ddf6adbbe76294b86a8c9b"],
  ["1.3 · 9 November 2026", "215e8fe7fbcad9e88bafadb66a15d008490c25ea23ac1fcd74a1c75e2be26714"],
  ["1.2-ar · 2 October 2026", "65dfe50b35e8d4316c38d9f14fa12d6390c985505e34c23b70b0ef1d48994721"],
  ["1.3-ar · 9 November 2026", "910ba3348062e39b1c4a6d5441ff1b80cc21a85370dc96be1bd803a0f258542c"],
] as const;

/**
 * 1.4 and 1.4-ar, as drafted on 18 December 2026. Not yet released or signed:
 * until the first real signature a wording fix may change these (and must be
 * a deliberate edit here). After that they are as fixed as the list above.
 */
const CURRENT = [
  ["1.4 · 18 December 2026", "78b63f0cf40b1078db8aeaf865459c1f037d3c329bda9c3683b09be2181a9845"],
  ["1.4-ar · 18 December 2026", "5cf2bda3770df120bc16d6c85a0babb5e37312057c008ab555c48a6f3b04b783"],
] as const;

describe("published agreement versions", () => {
  it.each([...PUBLISHED, ...CURRENT])("preserves the published fingerprint for %s", async (version, hash) => {
    expect(agreementSectionsForVersion(version)).toBeDefined();
    expect(await sha256Hex(canonicalAgreementText(version))).toBe(hash);
  });

  it.each([
    ["en", "1.2 · 4 September 2026", "1.3 · 9 November 2026"],
    ["ar", "1.2-ar · 2 October 2026", "1.3-ar · 9 November 2026"],
  ] as const)("1.3 used rivetjo.com for %s agreements without changing any other wording", (language, previous, current) => {
    expect(agreementLanguageForVersion(previous)).toBe(language);
    expect(agreementLanguageForVersion(current)).toBe(language);
    const clauses = JSON.stringify(agreementSectionsForVersion(current));
    expect(clauses).toBe(JSON.stringify(agreementSectionsForVersion(previous)).replaceAll("rivet.jo/", "rivetjo.com/"));
    expect(clauses).toContain("rivetjo.com/terms");
    expect(clauses).toContain("rivetjo.com/privacy");
    expect(clauses).not.toContain("rivet.jo/");
  });
});

describe("agreement 1.4: renewal due dates and card payments", () => {
  it.each([
    ["en", "1.3 · 9 November 2026", "1.4 · 18 December 2026", AGREEMENT_PAYMENT_PARAGRAPHS_V1_4],
    ["ar", "1.3-ar · 9 November 2026", "1.4-ar · 18 December 2026", AGREEMENT_PAYMENT_PARAGRAPHS_AR_V1_4],
  ] as const)("is what new %s agreements sign, and changes only section 4's payment paragraphs", async (language, previous, current, payment) => {
    expect(agreementVersionForLanguage(language)).toBe(current);
    expect(agreementLanguageForVersion(current)).toBe(language);
    const before = agreementSectionsForVersion(previous)!;
    const after = agreementSectionsForVersion(current)!;
    expect(after.map((section) => [section.number, section.heading])).toEqual(before.map((section) => [section.number, section.heading]));
    for (const [index, section] of after.entries()) {
      if (section.number === "4") continue;
      expect(section).toEqual(before[index]);
    }
    const fees = after.find((section) => section.number === "4")!;
    const old = before.find((section) => section.number === "4")!;
    // The plan and JOD fee paragraph is untouched; the payment paragraph is replaced and the card paragraph added.
    expect(fees.paragraphs).toEqual([old.paragraphs[0], ...payment]);
    expect(await sha256Hex(canonicalAgreementText(current))).not.toBe(await sha256Hex(canonicalAgreementText(previous)));
  });

  it("keeps every sentence of the old payment paragraph and adds the renewal due date", () => {
    const old = agreementSectionsForVersion("1.3 · 9 November 2026")!.find((section) => section.number === "4")!.paragraphs[1]!;
    const [payment] = AGREEMENT_PAYMENT_PARAGRAPHS_V1_4;
    for (const sentence of old.split(/(?<=\.) /)) expect(payment).toContain(sentence);
    expect(payment).toContain("normally 24 days before it");
    expect(payment).toContain("due 14 days after it is issued or 10 days before the renewal date, whichever is later");
  });

  it("states the card terms the code enforces", () => {
    const card = AGREEMENT_PAYMENT_PARAGRAPHS_V1_4[1];
    expect(card).toContain("priced and charged in US dollars instead of Jordanian dinars");
    expect(card).toContain("0.709 Jordanian dinars to one US dollar");
    expect(card).toContain("foreign currency fee of 2% of the total");
    expect(card).toContain("Any tax the payment partner must collect is added on its payment page");
    expect(card).toContain("charged on each renewal date");
    expect(card).toContain("until the Customer stops automatic card payment");
    expect(card).toContain("by email and with a notice in the platform");
    expect(card).toContain("not paid within 3 days after the renewal date");
    const arabic = AGREEMENT_PAYMENT_PARAGRAPHS_AR_V1_4[1];
    for (const fact of ["0.709", "2%", "3 أيام بعد موعد التجديد", "الدفع التلقائي بالبطاقة", "بالبريد الإلكتروني وبإشعار في المنصة"]) expect(arabic).toContain(fact);
  });

  it("binds a gym to the card terms only through 1.4 or later", () => {
    expect(CARD_PAYMENT_TERMS_VERSION).toBe("1.4 · 18 December 2026");
    expect(agreementIncludesCardTerms("1.4 · 18 December 2026")).toBe(true);
    expect(agreementIncludesCardTerms("1.4-ar · 18 December 2026")).toBe(true);
    for (const [version] of PUBLISHED) expect(agreementIncludesCardTerms(version)).toBe(false);
    expect(agreementIncludesCardTerms(undefined)).toBe(false);
  });
});
