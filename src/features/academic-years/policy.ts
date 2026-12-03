/**
 * The global academic year's lifecycle, as one rule.
 *
 * A global year is the platform's calendar, not a school's. It has exactly three
 * states, deliberately fewer than the school-level enum: a global year is never
 * "closed", because closing is what a single school does to its own participation and
 * that lives on the school-year relationship in a later phase. Adding `CLOSED` here
 * would make one school's decision look like the platform's.
 */
export type GlobalAcademicYearStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

const transitions: Record<GlobalAcademicYearStatus, readonly GlobalAcademicYearStatus[]> = {
  // Draft: being prepared. Publish when the calendar is settled; abandon it by archiving.
  DRAFT: ["DRAFT", "PUBLISHED", "ARCHIVED"],
  // Published: the dates are fixed. The only onward move is archival, because a
  // published calendar may already have schools running against it and reopening it
  // for edits would be exactly the silent re-dating the product forbids.
  PUBLISHED: ["PUBLISHED", "ARCHIVED"],
  ARCHIVED: ["ARCHIVED"],
};

export function assertGlobalAcademicYearTransition(current: GlobalAcademicYearStatus, next: GlobalAcademicYearStatus) {
  if (!transitions[current].includes(next)) {
    throw new Error(`Invalid global academic year transition: ${current} to ${next}.`);
  }
}

/**
 * Whether a global year's identity — its code, title, and dates — may be rewritten.
 *
 * Only a draft. A published year's calendar is the basis on which schools participate
 * and record terms, so its dates are frozen; the title may still be corrected, because
 * it is a label rather than a fact anything is dated against.
 */
export function isGlobalAcademicYearEditable(status: GlobalAcademicYearStatus) {
  return status === "DRAFT";
}

export const GLOBAL_ACADEMIC_YEAR_STATUS_LABELS: Record<GlobalAcademicYearStatus, string> = {
  DRAFT: "پیش‌نویس",
  PUBLISHED: "منتشر‌شده",
  ARCHIVED: "بایگانی",
};

export const GLOBAL_ACADEMIC_YEAR_STATUS_TONES: Record<GlobalAcademicYearStatus, "neutral" | "success" | "warning"> = {
  DRAFT: "warning",
  PUBLISHED: "success",
  ARCHIVED: "neutral",
};
