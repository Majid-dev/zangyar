/**
 * Splitting and classifying a pasted list of mobile numbers.
 *
 * A school onboards teachers in a batch — a list arrives as a column out of a
 * spreadsheet, a message, or a form somebody typed — and entering them one at a time
 * through one form field per number is the whole reason this exists. The parsing is
 * kept here, as pure functions over the text, because both the form (which shows the
 * numbers it read back before anything is submitted) and the service (which decides
 * what to write) must agree exactly on what the blob contained.
 *
 * The crucial rule is that a bad entry is *reported*, not fatal: one mistyped number
 * must not cost the administrator the other nineteen. So nothing here throws — every
 * candidate comes back with either its canonical number or the reason it was refused,
 * and the caller decides what to do with each.
 */
import { toAsciiDigits } from "@/lib/digits";
import { CANONICAL_MOBILE_PATTERN, normalizeIranianMobile } from "@/lib/mobile";

/** Why a candidate number will not be registered. */
export type MobileRejectionReason =
  /** Not an Iranian mobile number in any accepted spelling. */
  | "INVALID"
  /** The same number appears more than once in the pasted list. */
  | "DUPLICATE_IN_BATCH"
  /** A school already authorized this number. */
  | "ALREADY_REGISTERED"
  /**
   * The number belongs to an account that cannot be given a school membership at all —
   * a platform administrator, whose authority is mutually exclusive with a membership
   * (ADR-064). Reported per entry like every other refusal.
   */
  | "UNSUPPORTED_ACCOUNT";

export type MobileCandidate = {
  /** Exactly what was typed, so the report can quote it back. */
  raw: string;
  /** The canonical `09XXXXXXXXX` form, or null when the entry could not be read. */
  mobile: string | null;
  reason: MobileRejectionReason | null;
};

/**
 * Splits a pasted blob into the individual entries somebody intended.
 *
 * Commas, semicolons, and every kind of whitespace — including the newlines a pasted
 * column arrives with — are separators, because the administrator is not choosing a
 * punctuation convention, they are pasting a list. Persian and Arabic commas are
 * included: on a Persian keyboard the comma key produces `،`, and a splitter that only
 * knew about `,` would read the whole list as one unparseable number.
 *
 * Empty entries are dropped rather than reported, since a trailing separator is a
 * formatting accident and not a number the administrator meant to add.
 */
export function splitMobileInput(text: string): string[] {
  return toAsciiDigits(text)
    .split(/[,;،؛\s]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Reads the pasted text into candidates, with each entry's verdict.
 *
 * Duplicates *within the batch* are reported as such rather than collapsed silently:
 * an administrator who pasted the same number twice should be told, because either they
 * have a duplicate in their source list — worth knowing — or they meant a different
 * number and mistyped it. The first occurrence is the one kept, so the reported order
 * matches what was pasted.
 *
 * This does not consult the database. Whether a number is already registered is a
 * question about the school's own rows and is answered by the service, which reports it
 * through the same `reason` field so the interface has one shape of result to render.
 */
export function classifyMobileInput(text: string): MobileCandidate[] {
  const seen = new Set<string>();
  return splitMobileInput(text).map((raw) => {
    const mobile = normalizeIranianMobile(raw);
    if (!mobile || !CANONICAL_MOBILE_PATTERN.test(mobile)) return { raw, mobile: null, reason: "INVALID" as const };
    if (seen.has(mobile)) return { raw, mobile, reason: "DUPLICATE_IN_BATCH" as const };
    seen.add(mobile);
    return { raw, mobile, reason: null };
  });
}

/** What each refusal is called, in the words the administrator reads. */
export const MOBILE_REJECTION_LABELS: Record<MobileRejectionReason, string> = {
  INVALID: "شماره همراه معتبر ایران نیست",
  DUPLICATE_IN_BATCH: "در همین فهرست تکرار شده است",
  ALREADY_REGISTERED: "از قبل برای این مدرسه ثبت شده است",
  UNSUPPORTED_ACCOUNT: "این حساب را نمی‌توان به مدرسه افزود",
};

/**
 * The outcome of a batch, as the interface reports it.
 *
 * `added` and `rejected` are separate lists rather than one list of results because the
 * two are read differently: the added numbers are a confirmation, and the rejected ones
 * are a to-do list, each with the reason that makes it actionable.
 */
export type BulkRegistrationOutcome = {
  /**
   * Each number written, with whether the platform already knew it. A known, already
   * registered teacher is admitted directly and reported as such; the interface says so
   * because it explains why that row appears as pending approval rather than awaiting
   * registration.
   */
  added: { mobile: string; admittedTeacher: boolean }[];
  rejected: { raw: string; mobile: string | null; reason: MobileRejectionReason }[];
};
