import { toPersianDigits } from "@/lib/jalali";

import { assertAcademicYearTransition, isEditableAcademicYear, type AcademicYearStatus } from "./policy";

export { assertAcademicYearTransition, isEditableAcademicYear };
export type { AcademicYearStatus };

/** The school's own word for each lifecycle status. */
export const ACADEMIC_YEAR_STATUS_LABELS: Record<AcademicYearStatus, string> = {
  NOT_ACTIVATED: "آغاز نشده",
  ACTIVE: "فعال",
  REGISTRATION_CLOSED: "ثبت‌نام بسته",
  CLOSED: "بسته‌شده",
};


/**
 * Whether today's date falls inside an academic year's range.
 *
 * `startDate <= today <= endDate`, both ends inclusive: a school year includes its
 * first and last day. Reported for display only — the *effective* year is the one
 * whose management status is `ACTIVE`, and this says something narrower about the
 * calendar. The two are shown separately so an administrator can see the case worth
 * acting on: an active year whose dates have expired, or a dated year nothing has
 * been activated for.
 */
export function isDateActive(startDate: string, endDate: string, today: string) {
  return startDate <= today && today <= endDate;
}

/**
 * Whether a published global year may be added to a school that starts with no history.
 *
 * A brand-new school has nothing behind it, so a year whose term has already ended is not
 * something it can take up: adopting it would create a participation for a term the school
 * never ran, and its "history" would begin with a closed period nobody attended. A year is
 * therefore eligible when its term has not ended yet — exactly `endDate >= today`, in the
 * school's own business date.
 *
 * The rule deliberately does not apply to a school that already has academic years: those
 * are the schools that *do* have history, and refusing them a term they already ran would
 * be the opposite mistake. Both callers of this rule — the page that lists what can be
 * added and the service that adds it — read it here, so the two cannot disagree.
 */
export function isAdoptableAcademicYear(endDate: string, today: string) {
  return endDate >= today;
}

/**
 * Whether two date ranges share any day, treating each range as closed at both ends.
 *
 * Two ranges [a1, a2] and [b1, b2] are disjoint exactly when one ends before the
 * other begins. Using `<` rather than `<=` on the ends is the whole rule: a year that
 * ends on the day another begins still overlaps, because both claim that day, and a
 * school cannot be in two school years at once on a single date.
 *
 * This is stated here, as a pure function, because the service checks it in SQL while
 * the form's live check compares the same ranges in the browser, and the two must give
 * the same answer about a boundary date.
 */
export function rangesOverlap(a: { startDate: string; endDate: string }, b: { startDate: string; endDate: string }) {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/** A range already held by another of the school's academic years, or null. */
export function findOverlappingYear<T extends { id: string; startDate: string; endDate: string; name: string }>(
  years: readonly T[],
  candidate: { startDate: string; endDate: string },
  excludeId?: string | null,
): T | null {
  return years.find((year) => year.id !== excludeId && rangesOverlap(year, candidate)) ?? null;
}

/**
 * Why a typed range is unusable, or null when it is fine.
 *
 * The two checks are the database's own (`start_date < end_date`) plus the overlap rule,
 * in the order a person would fix them: a reversed range is a typo to correct before its
 * overlap with anything matters.
 *
 * The overlap sentence is word-for-word the one the server reports for the same rule. It
 * deliberately does not name the year that owns the conflicting dates: a live message that
 * said more than the server's would leave the administrator reading one sentence as they
 * type and a different one if they submit anyway, for the same refusal.
 */
export function academicYearRangeError(
  candidate: { startDate: string; endDate: string },
  years: readonly { id: string; startDate: string; endDate: string; name: string }[],
  excludeId?: string | null,
): string | null {
  if (!candidate.startDate || !candidate.endDate) return null;
  if (candidate.startDate >= candidate.endDate) {
    return "تاریخ پایان باید بعد از تاریخ شروع باشد.";
  }
  if (findOverlappingYear(years, candidate, excludeId)) {
    return "بازه زمانی انتخاب‌شده با سال تحصیلی دیگری هم‌پوشانی دارد.";
  }
  return null;
}

/**
 * The one day an academic year may start and end on, in Jalali terms.
 *
 * A school year opens on the first of Mehr and closes on the last day of Khordad, so
 * the default range is derived from the current Jalali year rather than from a
 * Gregorian one: 1 Mehr of this Jalali year to 31 Khordad of the next. Khordad has 31
 * days in every Jalali year, so the closing date needs no leap-year handling.
 *
 * Returned as Jalali parts rather than as ISO strings so the caller decides the
 * conversion, keeping the calendar boundary in one place (`@/lib/jalali`).
 */
export const MEHR = 7;
export const KHORDAD = 3;
export const KHORDAD_DAYS = 31;

/** The Jalali year a date belongs to, for the default range. */
export function defaultAcademicYearRange(jalaliYear: number) {
  return {
    start: { jy: jalaliYear, jm: MEHR, jd: 1 },
    end: { jy: jalaliYear + 1, jm: KHORDAD, jd: KHORDAD_DAYS },
  };
}

/** A Persian label for a Jalali year range, e.g. «۱۴۰۵–۱۴۰۶». */
export function academicYearRangeLabel(jalaliYear: number) {
  return `${toPersianDigits(jalaliYear)}–${toPersianDigits(jalaliYear + 1)}`;
}
