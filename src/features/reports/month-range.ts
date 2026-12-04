import { addJalaliMonths, isoToJalali, jalaliToIso, JALALI_MONTHS, jalaliMonthDays, toPersianDigits } from "@/lib/jalali";

/**
 * A Jalali month, as the Gregorian half-open range the database is queried with.
 *
 * Reports are chosen in the Persian calendar and stored in the Gregorian one, so the
 * conversion has to happen somewhere and this is the one place it does. The bounds are
 * `[start, endExclusive)` — the same shape the enrollment's effective range uses — so a
 * date is in the month exactly when `start <= date < end`, which is what makes the SQL a
 * pair of simple comparisons rather than a calendar function on a column.
 *
 * Both ends are Gregorian ISO `YYYY-MM-DD`. `endExclusive` is the first day of the next
 * month, which is not the same as `start + monthDays - 1` only in that it never has to be
 * inclusive-clamped; the two agree because the conversion is exact.
 */
export type JalaliMonthRange = {
  jy: number;
  jm: number;
  label: string;
  start: string;
  /** The month's last day, inclusive. Useful for a label or a picker bound. */
  endInclusive: string;
  /** The first day of the following month: the exclusive upper bound for a query. */
  endExclusive: string;
  days: number;
};

export function jalaliMonthRange(jy: number, jm: number): JalaliMonthRange | null {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || jm < 1 || jm > 12) return null;
  const start = jalaliToIso(jy, jm, 1);
  const days = jalaliMonthDays(jy, jm);
  const endInclusive = jalaliToIso(jy, jm, days);
  const next = addJalaliMonths({ jy, jm, jd: 1 }, 1);
  const endExclusive = jalaliToIso(next.jy, next.jm, 1);
  if (!start || !endInclusive || !endExclusive) return null;
  return { jy, jm, label: `${JALALI_MONTHS[jm - 1]} ${toPersianDigits(jy)}`, start, endInclusive, endExclusive, days };
}

/**
 * The month a Gregorian date falls in, as a range.
 *
 * Used to default the monthly report to the school's current month rather than to a fixed
 * one, so the page opens on the month the reader is living in.
 */
export function jalaliMonthRangeForDate(iso: string): JalaliMonthRange | null {
  return jalaliMonthForDate(iso)?.range ?? null;
}

/** The month a Gregorian date falls in, as its Jalali year/month plus the resolved range. */
export function jalaliMonthForDate(iso: string): { jy: number; jm: number; range: JalaliMonthRange } | null {
  const jalali = isoToJalali(iso);
  if (!jalali) return null;
  const range = jalaliMonthRange(jalali.jy, jalali.jm);
  return range ? { jy: jalali.jy, jm: jalali.jm, range } : null;
}

/**
 * Clamps a month range to an academic year's frozen term.
 *
 * A month can straddle a term boundary — a year opening mid-month, or a school adopting a
 * year whose start falls after the month's first day — and a report must not read outside
 * the year it claims to cover. The returned bounds are the intersection; `empty` reports
 * that the month and the year do not overlap at all, which a page renders as "no school
 * days in this month of this year" rather than as a zero row.
 *
 * The term bounds are `[originalStartDate, originalEndDate)`, matching every other date
 * rule in the school.
 */
export function clampMonthToYear(
  month: JalaliMonthRange,
  year: { startDate: string; endDate: string },
): { start: string; endExclusive: string; empty: boolean } {
  const start = month.start > year.startDate ? month.start : year.startDate;
  const endExclusive = month.endExclusive < year.endDate ? month.endExclusive : year.endDate;
  return { start, endExclusive, empty: start >= endExclusive };
}
