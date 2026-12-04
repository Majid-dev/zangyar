/**
 * The arithmetic of an attendance report, and the vocabulary it reports in.
 *
 * Everything here is pure: it takes counts and returns figures, so a daily cell, a
 * monthly row, and a unit test all compute the same numbers the same way. The database
 * does the counting; this module does the division.
 *
 * Three rules are stated here rather than in the query, because a second restatement of
 * any of them is how a report starts disagreeing with itself:
 *
 * 1. **A percentage is over recorded entries only.** The denominator is the attendance
 *    records that actually exist for the selected scope — never the number of students
 *    times the number of periods, which is a guess about a timetable that may have
 *    changed. A period nobody registered is reported separately as *unrecorded*, and is
 *    never counted as an absence. This is the approved recorded-only rule, and it is the
 *    reason a report on a school that has recorded nothing shows no percentage at all
 *    rather than 0%.
 *
 * 2. **`PRESENT` is the present-equivalent status, and only `PRESENT`.** `LATE` and
 *    `EXCUSED` are distinct facts the register records and the report reports as
 *    themselves; folding a late arrival into "present" or an excused absence into
 *    "absent" would be the report inventing a judgement the school did not make. Nothing
 *    here adds a status: the four are the four Phase 6 writes.
 *
 * 3. **No recorded entries means no percentage.** The function returns `null` rather than
 *    `0`, and the interface renders a dash. 0% would say every student was absent, which
 *    is the opposite of "nobody has recorded anything".
 */

/** The four attendance statuses, in the order a report reads them. */
export const ATTENDANCE_REPORT_STATUSES = ["PRESENT", "ABSENT", "LATE", "EXCUSED"] as const;

export type AttendanceReportStatus = (typeof ATTENDANCE_REPORT_STATUSES)[number];

/** Persian labels, so the report and the register name the statuses with the same words. */
export const ATTENDANCE_REPORT_STATUS_LABELS: Record<AttendanceReportStatus, string> = {
  PRESENT: "حاضر",
  ABSENT: "غایب",
  LATE: "تأخیر",
  EXCUSED: "موجه",
};

/**
 * The one status that counts as present for a percentage.
 *
 * A set rather than a single comparison so the rule has a name a caller reads, and so that
 * changing it later is one edit rather than a hunt for `=== "PRESENT"`.
 */
export const PRESENT_EQUIVALENT_STATUSES: readonly AttendanceReportStatus[] = ["PRESENT"];

export type AttendanceStatusCounts = Record<AttendanceReportStatus, number> & {
  /** The sum of the four statuses: every attendance record in the scope. */
  recorded: number;
};

export function emptyAttendanceCounts(): AttendanceStatusCounts {
  return { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0, recorded: 0 };
}

/** Adds one record's status to a running total. */
export function addAttendanceStatus(counts: AttendanceStatusCounts, status: AttendanceReportStatus) {
  counts[status] += 1;
  counts.recorded += 1;
  return counts;
}

/**
 * The present-equivalent count among a set of counts.
 *
 * Named separately from `counts.PRESENT` because it is a rule, not a column: the day the
 * product decides a late arrival is also present, this function changes and no caller does.
 */
export function presentEquivalentCount(counts: AttendanceStatusCounts) {
  return PRESENT_EQUIVALENT_STATUSES.reduce((total, status) => total + counts[status], 0);
}

/**
 * The recorded-only percentage, or null when nothing was recorded.
 *
 * Rounded to one decimal place, because a school reads "۹۳.۸٪" and not "۹۳.۷۶٪", and
 * because the precision beyond that is not something an attendance register can support.
 */
export function attendancePercentage(counts: AttendanceStatusCounts): number | null {
  if (counts.recorded === 0) return null;
  const raw = (presentEquivalentCount(counts) / counts.recorded) * 100;
  return Math.round(raw * 10) / 10;
}

/**
 * The scheduled occurrences a report scoped, and how many of them hold a register.
 *
 * `unrecorded` is the subtraction, stated here so a page cannot compute it from the wrong
 * two numbers — the trap being to compare recorded *rows* (one per student) against
 * scheduled *occurrences* (one per class-period), which yields a nonsense negative.
 */
export type AttendanceOccurrenceTally = {
  scheduled: number;
  recorded: number;
  unrecorded: number;
};

export function occurrenceTally(scheduled: number, recorded: number): AttendanceOccurrenceTally {
  return { scheduled, recorded, unrecorded: Math.max(0, scheduled - recorded) };
}
