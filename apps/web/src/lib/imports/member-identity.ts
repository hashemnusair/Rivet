import { memberNumberKey } from "../members/lookup";
import { searchKey } from "../utils/text";

export const duplicateNumber = "Member number already in use";
export const identityColumns = ["memberNumber", "preferredLanguage", "marketingOptIn", "marketingOptOut", "sharedPhone"] as const;

function importedBoolean(value: string): boolean | undefined {
  if (["yes", "true", "1", "نعم"].includes(value)) return true;
  if (["no", "false", "0", "لا"].includes(value)) return false;
  return undefined;
}

// Compare legacy identifiers exactly as reception will. Reject every row in
// a collision so file order cannot assign a card to the wrong person.
export function importIdentities(headers: string[], rows: string[][], existing: Set<string>) {
  const number = headers.findIndex(item => ["member_number", "legacy_member_number", "membership_number"].includes(item));
  const language = headers.findIndex(item => ["preferred_language", "language"].includes(item));
  const marketing = headers.findIndex(item => ["marketing_opt_in", "marketing_consent"].includes(item));
  const optOut = headers.findIndex(item => ["marketing_opt_out", "do_not_market"].includes(item));
  const shared = headers.indexOf("shared_phone");
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = memberNumberKey(row[number] ?? "");
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return rows.map(row => {
    const memberNumber = row[number]?.trim() || undefined;
    const key = memberNumberKey(memberNumber ?? "");
    const lang = searchKey(row[language] ?? "");
    const preference = searchKey(row[marketing] ?? "");
    const preferredLanguage = ["ar", "arabic", "العربية", "عربي"].includes(lang) ? "ar" as const
      : ["en", "english", "الانجليزية", "انجليزي"].includes(lang) ? "en" as const : undefined;
    const negative = searchKey(row[optOut] ?? "");
    const optedOut = importedBoolean(negative);
    const optedIn = ["opt_in", "opted_in"].includes(preference) ? true
      : ["opt_out", "opted_out"].includes(preference) ? false : importedBoolean(preference);
    // "Not opted out" alone does not indicate a positive preference.
    const marketingOptIn = optedOut ? false : optedIn;
    const conflicting = optedIn != null && optedIn === optedOut;
    const unknown = ["", "unknown", "غير معروف"];
    const duplicate = !!key && (existing.has(key) || (counts.get(key) ?? 0) > 1);
    const sharing = searchKey(row[shared] ?? "");
    const sharedPhone = importedBoolean(sharing);
    const errors = [
      ...(sharing && (sharedPhone == null || (sharedPhone && !memberNumber)) ? ["Check shared phone and member number"] : []),
      ...(duplicate ? [duplicateNumber] : []),
      ...(memberNumber && (!key || !/^[\p{L}\p{N}][\p{L}\p{N} ./_-]{2,63}$/u.test(memberNumber) || memberNumber.startsWith("rivet-pass.")) ? ["Invalid member number"] : []),
      ...(lang && !preferredLanguage ? ["Invalid preferred language"] : []),
      ...(conflicting || (optedIn == null && !unknown.includes(preference)) || (optedOut == null && !unknown.includes(negative)) ? ["Invalid marketing preference"] : []),
    ];
    return { fields: { memberNumber, preferredLanguage, marketingOptIn, sharedPhone }, errors, duplicate };
  });
}

// Use the same normalized contacts for file rows, existing members and
// changes made between preview and commit. Emails are never shareable.
export class ImportContacts {
  private phones = new Map<string, Map<string, string>>();
  private emails = new Map<string, string>();

  add(id: string, fullName: string, phone: string, email?: string) {
    if (phone) {
      const names = this.phones.get(phone) ?? new Map<string, string>();
      names.set(searchKey(fullName), id);
      this.phones.set(phone, names);
    }
    if (email) this.emails.set(email.trim().toLowerCase(), id);
  }

  matches(fullName: string, phone: string, email: string | undefined, shared: boolean) {
    const names = this.phones.get(phone);
    const ids = new Set<string>();
    const name = searchKey(fullName);
    if (names) {
      if (!shared || !name || names.has("")) for (const id of names.values()) ids.add(id);
      else if (names.has(name)) ids.add(names.get(name)!);
    }
    const byEmail = email && this.emails.get(email.trim().toLowerCase());
    if (byEmail) ids.add(byEmail);
    return [...ids];
  }
}
