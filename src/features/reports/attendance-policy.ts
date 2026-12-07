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
 * 1. **A percentage is over deciding entries only.** The denominator is the attendance
 *    records that actually exist for the selected scope, minus the excused ones, which
 *    the school has judged not to count against the student. A period nobody registered
 *    is reported separately as *unrecorded*, and is never counted as an absence. This is
 *    the reason a report on a school that has recorded nothing shows no percentage at all
 *    rather than 0%.
 *
 * 2. **`PRESENT` and `LATE` are the attended statuses.** A late arrival is still an
 *    arrival: it counts in the attendance percentage, and it is held out of the *punctual*
 *    percentage, which is the separate measure of coming on time. `EXCUSED` is excluded
 *    from both — an excused absence does not reduce attendance, and an excused student was
 *    not there to be punctual either. Nothing here adds a status: the four are the four
 *    Phase 6 writes.
 *
 * 3. **No deciding entries means no percentage.** The function returns `null` rather than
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
 * The statuses that count as attending.
 *
 * A set rather than a single comparison so the rule has a name a caller reads, and so that
 * changing it later is one edit rather than a hunt for `=== "PRESENT"`.
 */
export const PRESENT_EQUIVALENT_STATUSES: readonly AttendanceReportStatus[] = ["PRESENT", "LATE"];

/** The single status that counts as being on time. `LATE` is attendance, not punctuality. */
export const PUNCTUAL_STATUSES: readonly AttendanceReportStatus[] = ["PRESENT"];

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
 * The attended count among a set of counts.
 *
 * Named separately from `counts.PRESENT` because it is a rule, not a column: present and
 * late both count as attending, and the day the product decides otherwise this function
 * changes and no caller does.
 */
export function presentEquivalentCount(counts: AttendanceStatusCounts) {
  return PRESENT_EQUIVALENT_STATUSES.reduce((total, status) => total + counts[status], 0);
}

/** The punctual count: present only. A late arrival attended but was not on time. */
export function punctualCount(counts: AttendanceStatusCounts) {
  return PUNCTUAL_STATUSES.reduce((total, status) => total + counts[status], 0);
}

/**
 * The deciding entries: everything recorded except the excused absences.
 *
 * This is the attendance percentage's denominator. An excused absence is a fact the school
 * recorded and then judged not to hold against the student, so including it would make the
 * percentage disagree with the school's own decision; an unrecorded period never appears
 * here at all, because it has no record to be counted.
 */
export function decidingCount(counts: AttendanceStatusCounts) {
  return counts.PRESENT + counts.LATE + counts.ABSENT;
}

/**
 * The attendance percentage, or null when nothing was recorded that counts.
 *
 * Numerator and denominator are the same rule written once: attended over deciding. A
 * scope holding only excused absences has a deciding count of zero and therefore no
 * percentage — which is right, since the student attended every period that was judged.
 */
export function attendancePercentage(counts: AttendanceStatusCounts): number | null {
  const deciding = decidingCount(counts);
  if (deciding === 0) return null;
  return roundOneDecimal((presentEquivalentCount(counts) / deciding) * 100);
}

/**
 * The punctual percentage, or null when there is no attended period to be punctual about.
 *
 * Over present-plus-late rather than over the deciding count: "of the days they came, how
 * often were they on time". Absences of either kind are excluded, because a student cannot
 * be late for a school day they did not attend.
 */
export function punctualPercentage(counts: AttendanceStatusCounts): number | null {
  const attended = presentEquivalentCount(counts);
  if (attended === 0) return null;
  return roundOneDecimal((punctualCount(counts) / attended) * 100);
}

/**
 * How much of the schedule actually has a record, or null when nothing was scheduled.
 *
 * A data-quality figure, never an attendance figure: a month where half the periods were
 * never registered shows a completeness of 50% beside an attendance percentage computed
 * from the other half, so a manager can tell a genuinely good month from an unrecorded one.
 */
export function dataCompletenessPercentage(recorded: number, scheduled: number): number | null {
  if (scheduled <= 0) return null;
  return roundOneDecimal((Math.min(recorded, scheduled) / scheduled) * 100);
}

function roundOneDecimal(value: number) {
  return Math.round(value * 10) / 10;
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
