import { latinDigits, searchKey } from "../utils/text";
import { canonicalPhoneKey, DEFAULT_PHONE_COUNTRY_CALLING_CODE, phoneDigits, phoneSearchMatches } from "../utils/contact";

/** The identity fields a front-desk lookup may match on. */
export interface LookupCandidate {
  id: string;
  memberNumber: string;
  fullName: string;
  fullNameAr?: string;
  phone: string;
  email?: string;
  status: string;
}

export interface MemberLookupResolution<T extends LookupCandidate> {
  /** The one person the query unambiguously identifies, when there is one. */
  member?: T;
  /** Everyone the query could mean when it does not identify one person. */
  candidates: T[];
  /** True when the match came from a complete identifier (number or phone). */
  exact: boolean;
}

/** How many ambiguous matches the desk is shown before being asked to narrow the search. */
export const MAX_LOOKUP_CANDIDATES = 8;

export function memberNumberKey(value: string): string {
  return latinDigits(value.normalize("NFKC")).toLowerCase().replace(/[\s\u200e\u200f\u2066-\u2069-]/g, "");
}

export function isPhoneInput(query: string): boolean {
  return /^\+?[\d\s().-]+$/.test(query) && phoneDigits(query).length > 0;
}

function partialMatch(candidate: LookupCandidate, query: string, callingCode: string): boolean {
  const key = searchKey(query);
  const compact = key.replace(/[\s-]/g, "");
  if (!compact) return false;
  return memberNumberKey(candidate.memberNumber).includes(memberNumberKey(query))
    || [candidate.fullName, candidate.fullNameAr, candidate.email].some(value =>
      value && searchKey(value).replace(/[\s-]/g, "").includes(compact))
    || (isPhoneInput(key) && phoneSearchMatches(candidate.phone, key, callingCode));
}

function rank(candidate: LookupCandidate): number {
  return candidate.status === "active" ? 0 : 1;
}

/** A single partial match is still a suggestion. Only exact results authorize a verdict. */
export function resolveMemberLookup<T extends LookupCandidate>(
  candidates: readonly T[],
  rawQuery: string,
  callingCode: string = DEFAULT_PHONE_COUNTRY_CALLING_CODE,
): MemberLookupResolution<T> {
  const query = latinDigits(rawQuery.trim());
  if (!query) return { candidates: [], exact: false };
  const squeezed = memberNumberKey(query);
  if (!squeezed) return { candidates: [], exact: false };
  const byNumber = candidates.filter((candidate) => memberNumberKey(candidate.memberNumber) === squeezed);
  if (byNumber.length === 1) return { member: byNumber[0], candidates: byNumber, exact: true };

  if (byNumber.length > 1) return { candidates: sortCandidates(byNumber), exact: false };

  // Seven digits is the shortest complete local number RIVET stores; shorter
  // digit runs are treated as partial searches rather than identities.
  if (isPhoneInput(query) && phoneDigits(query).length >= 7) {
    const key = canonicalPhoneKey(query, callingCode);
    const byPhone = candidates.filter((candidate) => canonicalPhoneKey(candidate.phone, callingCode) === key);
    if (byPhone.length === 1) return { member: byPhone[0], candidates: byPhone, exact: true };
    if (byPhone.length > 1) return { candidates: sortCandidates(byPhone), exact: false };
  }

  const partial = candidates.filter((candidate) => partialMatch(candidate, query, callingCode));
  return { candidates: sortCandidates(partial), exact: false };
}

function sortCandidates<T extends LookupCandidate>(items: T[]): T[] {
  return [...items].sort((left, right) => rank(left) - rank(right) || left.fullName.localeCompare(right.fullName) || left.memberNumber.localeCompare(right.memberNumber));
}
