import { importIdentities } from "./member-identity";
import { describe, expect, it } from "vitest";
import { reconcileMemberImport, inferMemberImportMapping, mappedMemberCsv, parseCsvMatrix, rejectedMemberRowsCsv, sourcePlanNames } from "./member-import";

describe("member import mapping", () => {
  it("preserves household flags in Arabic files and sums committed rows only", () => {
    const matrix = [["الاسم", "رقم العضو", "هاتف مشترك"], ["Test", "00042", "نعم"]];
    const mapping = inferMemberImportMapping(matrix[0]!);
    expect(mapping).toMatchObject({ memberNumber: 1, sharedPhone: 2 });
    expect(mappedMemberCsv(matrix, mapping)).toMatch(/,00042,نعم$/);
    const row = { rowNumber: 2, status: "committed" as const, fullName: "Test", phone: "0790000000", sharedPhone: true, planId: "plan",
      membershipEndDate: "2025-03-12", openingBalanceMinor: 1_250, historicalPaidMinor: 30_000, errors: [], duplicateMemberIds: [] };
    expect(reconcileMemberImport([
      row, { ...row, membershipEndDate: "2025-02-01", historicalPaidMinor: 15_000, openingBalanceMinor: 0 },
      { ...row, status: "skipped" }, { ...row, status: "duplicate" },
    ], "2025-03-01")).toEqual({ added: 2, skipped: 2, shared: 2, terms: 2, expired: 1, historical: 45_000, opening: 1_250 });
  });

  it("recognizes common English and Arabic spreadsheet headers", () => {
    expect(inferMemberImportMapping(["Customer Name", "Mobile Number", "Gender", "Email Address"])).toEqual({ fullName: 0, phone: 1, gender: 2, email: 3 });
    expect(inferMemberImportMapping(["رقم الهاتف", "اسم العضو", "الجنس"])).toEqual({ fullName: 1, phone: 0, gender: 2 });
  });

  it("preserves a zero-padded card and Arabic preferences through the mapping step", () => {
    const matrix = [["الاسم", "رقم العضو", "اللغة المفضلة", "الموافقة على التسويق"], ["Test", "00042", "العربية", "لا"]];
    const mapping = inferMemberImportMapping(matrix[0]!);
    expect(mapping).toMatchObject({ memberNumber: 1, preferredLanguage: 2, marketingOptIn: 3 });
    expect(mappedMemberCsv(matrix, mapping)).toMatch(/,00042,العربية,لا$/);
  });

  it("honors negative opt-out columns and flags conflicting or malformed preferences", () => {
    const rows = importIdentities(["marketing_opt_out", "marketing_opt_in"], [["نعم", ""], ["no", ""], ["yes", "yes"], ["maybe", "no"]], new Set());
    expect(rows[0]?.fields.marketingOptIn).toBe(false);
    expect(rows[1]?.fields.marketingOptIn).toBeUndefined();
    expect(rows[2]?.errors).toContain("Invalid marketing preference");
    expect(rows[3]?.errors).toContain("Invalid marketing preference");
  });

  it("converts arbitrary mapped columns into the canonical server contract", () => {
    const matrix = parseCsvMatrix('Notes,Mobile,Name,Sex\n"Likes, mornings",0790000001,Rana Odeh,Female');
    expect(mappedMemberCsv(matrix, { fullName: 2, phone: 1, gender: 3 })).toBe("full_name,phone,gender,email,source_plan_name,membership_start_date,membership_end_date,remaining_visits,freeze_start_date,freeze_end_date,opening_balance,historical_paid_total,historical_payment_date,historical_payment_reference\r\nRana Odeh,0790000001,Female,,,,,,,,,,,");
  });

  it("recognizes migration fields and returns each source plan once", () => {
    const headers = ["Member", "Mobile", "Package Name", "Expiry Date", "Amount Due"];
    const mapping = inferMemberImportMapping(headers);
    expect(mapping).toMatchObject({ fullName: 0, phone: 1, sourcePlanName: 2, membershipEndDate: 3, openingBalance: 4 });
    expect(sourcePlanNames([headers, ["Rana", "079", "Monthly", "2027-01-01", "10"], ["Mira", "078", "Annual", "2027-02-01", "0"], ["Omar", "077", "Monthly", "2027-03-01", "5"]], mapping)).toEqual(["Annual", "Monthly"]);
  });

  it("creates a portable rejection report", () => {
    expect(rejectedMemberRowsCsv([{ rowNumber: 2, fullName: "Rana", phone: "079", gender: "female", status: "invalid", errors: ["Enter a valid phone number"], duplicateMemberIds: [] }])).toContain("Enter a valid phone number");
  });
});
