import "server-only";

import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getSchoolBusinessDate } from "@/lib/date";
import { JALALI_MONTHS, isoToJalali } from "@/lib/jalali";

import {
  attendancePercentage,
  dataCompletenessPercentage,
  occurrenceTally,
  punctualPercentage,
  type AttendanceOccurrenceTally,
  type AttendanceStatusCounts,
} from "./attendance-policy";
import { clampMonthToYear, jalaliMonthRange, type JalaliMonthRange } from "./month-range";
import type { StudentPerformanceReportData } from "./performance";
import { buildClassroomSummary, buildStudentPerformanceReport, buildStudentSummary, type ClassroomSummary, type StudentSummary } from "./summary-queries";
import {
  countRecordedStatuses,
  countTimetableOccurrences,
  listDailyRosterCoverage,
  listDailySessionTallies,
  listOperatingDays,
  listReportScopeOptions,
  listReportYears,
  listStudentAttendanceTallies,
  type ReportScope,
  type StudentAttendanceRow,
} from "./queries";

/**
 * The report page's data, assembled from the query layer.
 *
 * Everything that decides *what* a report covers lives here so the page only renders:
 * which year is current, which month is current, which range a month maps to, and how the
 * month is clamped to the year. The page receives resolved values and a scope it can draw,
 * which is what keeps the daily and monthly tabs from each re-deriving a default and
 * disagreeing about it.
 */

export type ReportYear = Awaited<ReturnType<typeof listReportYears>>[number];

export function resolveSelectedYear(years: readonly ReportYear[], requestedId: string | undefined): ReportYear | null {
  if (years.length === 0) return null;
  return years.find((year) => year.id === requestedId)
    ?? years.find((year) => year.status === "ACTIVE")
    ?? years[0];
}

export function currentJalaliMonth(businessDate: string) {
  const jalali = isoToJalali(businessDate);
  return jalali ? { jy: jalali.jy, jm: jalali.jm } : null;
}

export type MonthOption = { value: string; label: string };

/**
 * The months a year offers.
 *
 * Derived from the year's term rather than from the calendar year, so a school whose term
 * starts in Mehr is offered Mehr through its end rather than twelve months of which four
 * have no school days. A month is offered when it overlaps the term at all; the report
 * itself clamps to the exact days.
 */
export function monthsForYear(year: { startDate: string; endDate: string }): MonthOption[] {
  const start = isoToJalali(year.startDate);
  const end = isoToJalali(year.endDate);
  if (!start || !end) return [];
  const options: MonthOption[] = [];
  let cursor = { jy: start.jy, jm: start.jm };
  // A year's term spans at most a little over twelve Jalali months from its start.
  for (let guard = 0; guard < 24; guard += 1) {
    const range = jalaliMonthRange(cursor.jy, cursor.jm);
    if (!range) break;
    if (range.start >= year.endDate) break;
    if (range.endExclusive > year.startDate) {
      options.push({ value: `${cursor.jy}-${cursor.jm}`, label: range.label });
    }
    const nextMonth = cursor.jm === 12 ? 1 : cursor.jm + 1;
    if (cursor.jy === end.jy && cursor.jm === end.jm) break;
    cursor = { jy: cursor.jm === 12 ? cursor.jy + 1 : cursor.jy, jm: nextMonth };
  }
  return options;
}

export function parseMonthValue(value: string | undefined): { jy: number; jm: number } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{1,2})$/.exec(value);
  if (!match) return null;
  const jy = Number(match[1]);
  const jm = Number(match[2]);
  if (jm < 1 || jm > 12) return null;
  return { jy, jm };
}

export type DailyReport = {
  date: string;
  counts: AttendanceStatusCounts;
  percentage: number | null;
  /** On-time share of the periods that were attended; null when none were. */
  punctualPercentage: number | null;
  /** Recorded over scheduled occurrences; null when the timetable schedules nothing. */
  completenessPercentage: number | null;
  occurrences: AttendanceOccurrenceTally;
  rosterTotal: number;
  unrecordedStudents: number;
  sessions: Awaited<ReturnType<typeof listDailySessionTallies>>;
  coverage: Record<string, { roster: number; recorded: number }>;
  isPast: boolean;
};

/**
 * The daily report for one date.
 *
 * `occurrences` compares what the timetable schedules for that date against the registers
 * that exist; `rosterTotal` and `unrecordedStudents` answer the different question of how
 * many enrolled students have a status. The two are deliberately separate figures: a
 * register can exist with three of thirty students marked, and the percentage is over the
 * three that were recorded while the roster line says what is missing.
 *
 * `isPast` marks a date before the school's today, where the scheduled count is the
 * current timetable's view rather than a record of what happened; the page labels it.
 */
export async function buildDailyReport(
  context: ActiveSchoolMembership,
  options: { businessDate: string; year: ReportYear; gradeId?: string; classroomId?: string; periodId?: string },
): Promise<DailyReport> {
  const scope: ReportScope = {
    start: options.businessDate,
    // A single day: the exclusive upper bound is the next day.
    endExclusive: nextDay(options.businessDate),
    academicYearId: options.year.id,
    gradeId: options.gradeId,
    classroomId: options.classroomId,
    periodId: options.periodId,
  };

  const operatingDays = await listOperatingDays(context);
  const [counts, sessions, coverage, timetable] = await Promise.all([
    countRecordedStatuses(context, scope),
    listDailySessionTallies(context, scope),
    listDailyRosterCoverage(context, scope),
    countTimetableOccurrences(context, {
      start: scope.start,
      endExclusive: scope.endExclusive,
      operatingDays,
      academicYearId: options.year.id,
      gradeId: options.gradeId,
      classroomId: options.classroomId,
      periodId: options.periodId,
    }),
  ]);

  let rosterTotal = 0;
  let recordedStudents = 0;
  for (const entry of coverage.values()) {
    rosterTotal += entry.roster;
    recordedStudents += entry.recorded;
  }

  return {
    date: options.businessDate,
    counts,
    percentage: attendancePercentage(counts),
    punctualPercentage: punctualPercentage(counts),
    completenessPercentage: dataCompletenessPercentage(timetable.recorded, timetable.scheduled),
    occurrences: occurrenceTally(timetable.scheduled, timetable.recorded),
    rosterTotal,
    unrecordedStudents: Math.max(0, rosterTotal - recordedStudents),
    sessions,
    coverage: Object.fromEntries(coverage),
    isPast: options.businessDate < getSchoolBusinessDate(context.school.timezone),
  };
}

export type MonthlyReport = {
  range: { start: string; endExclusive: string };
  month: JalaliMonthRange | null;
  months: MonthOption[];
  operatingDayCount: number;
  counts: AttendanceStatusCounts;
  percentage: number | null;
  /** On-time share of the periods that were attended; null when none were. */
  punctualPercentage: number | null;
  /** Recorded over scheduled occurrences; null when the timetable schedules nothing. */
  completenessPercentage: number | null;
  occurrences: AttendanceOccurrenceTally;
  students: StudentAttendanceRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** True when the chosen month falls wholly outside the year's term. */
  outsideYear: boolean;
};

/**
 * The monthly report for one Jalali month.
 *
 * The month is converted once to a Gregorian range and then clamped to the year's frozen
 * term, so a month that starts before the year does reports only the days the year covers
 * rather than silently reaching into another term. A month with no overlap returns
 * `outsideYear` and no rows, which the page explains rather than showing zeros.
 *
 * The per-student table is paginated: a page of students is one query and their counts are
 * another, so the payload is the size of what is shown, not of the school.
 */
export async function buildMonthlyReport(
  context: ActiveSchoolMembership,
  options: {
    year: ReportYear;
    month: { jy: number; jm: number };
    gradeId?: string;
    classroomId?: string;
    page: number;
    pageSize: number;
  },
): Promise<MonthlyReport> {
  const months = monthsForYear(options.year);
  const month = jalaliMonthRange(options.month.jy, options.month.jm);
  if (!month) {
    return emptyMonthlyReport(options, months);
  }
  const clamped = clampMonthToYear(month, { startDate: options.year.startDate, endDate: options.year.endDate });
  if (clamped.empty) {
    return { ...await emptyMonthlyReport(options, months), month, outsideYear: true };
  }

  const scope: ReportScope = {
    start: clamped.start,
    endExclusive: clamped.endExclusive,
    academicYearId: options.year.id,
    gradeId: options.gradeId,
    classroomId: options.classroomId,
  };
  const operatingDays = await listOperatingDays(context);
  const pageSize = Math.max(1, Math.min(options.pageSize, 100));
  const page = Math.max(1, options.page);

  const [counts, timetable, studentPage] = await Promise.all([
    countRecordedStatuses(context, scope),
    countTimetableOccurrences(context, {
      start: scope.start,
      endExclusive: scope.endExclusive,
      operatingDays,
      academicYearId: options.year.id,
      gradeId: options.gradeId,
      classroomId: options.classroomId,
    }),
    listStudentAttendanceTallies(context, scope, { limit: pageSize, offset: (page - 1) * pageSize }),
  ]);

  return {
    range: { start: clamped.start, endExclusive: clamped.endExclusive },
    month,
    months,
    operatingDayCount: countDaysWithin(clamped.start, clamped.endExclusive, operatingDays),
    counts,
    percentage: attendancePercentage(counts),
    punctualPercentage: punctualPercentage(counts),
    completenessPercentage: dataCompletenessPercentage(timetable.recorded, timetable.scheduled),
    occurrences: occurrenceTally(timetable.scheduled, timetable.recorded),
    students: studentPage.rows,
    total: studentPage.total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(studentPage.total / pageSize)),
    outsideYear: false,
  };
}

async function emptyMonthlyReport(
  options: { month: { jy: number; jm: number }; page: number; pageSize: number; year: ReportYear },
  months: MonthOption[],
): Promise<MonthlyReport> {
  const month = jalaliMonthRange(options.month.jy, options.month.jm);
  return {
    range: { start: month?.start ?? options.year.startDate, endExclusive: month?.endExclusive ?? options.year.startDate },
    month,
    months,
    operatingDayCount: 0,
    counts: { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0, recorded: 0 },
    percentage: null,
    punctualPercentage: null,
    completenessPercentage: null,
    occurrences: { scheduled: 0, recorded: 0, unrecorded: 0 },
    students: [],
    total: 0,
    page: Math.max(1, options.page),
    pageSize: options.pageSize,
    pageCount: 1,
    outsideYear: false,
  };
}

/** Counts the operating days between two bounds, for the month's context line. */
function countDaysWithin(start: string, endExclusive: string, operatingDays: readonly number[]) {
  const operating = new Set(operatingDays);
  let total = 0;
  let cursor = start;
  while (cursor < endExclusive) {
    const [year, month, day] = cursor.split("-").map(Number);
    const weekday = ((new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 1) % 7) + 1;
    if (operating.has(weekday)) total += 1;
    cursor = nextDay(cursor);
  }
  return total;
}

function nextDay(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/** The Jalali month label for a range, or a fallback when the range is unusable. */
export function monthLabel(range: JalaliMonthRange | null, fallback = "—") {
  return range ? `${JALALI_MONTHS[range.jm - 1]} ${range.jy}` : fallback;
}

/** Month choices for the page's picker, defaulting to the school's current month if listed. */
export function defaultMonthValue(months: readonly MonthOption[], businessDate: string): string | undefined {
  const current = currentJalaliMonth(businessDate);
  if (!current) return months[0]?.value;
  const value = `${current.jy}-${current.jm}`;
  return months.some((option) => option.value === value) ? value : months[0]?.value;
}

/**
 * The range a summary covers.
 *
 * A summary is about a period, and the product already has one period concept users
 * understand: the Jalali month the attendance report opens on. Reusing it means the three
 * tabs describe the same window by default, and a reader switching from "this class's month"
 * to "this class's summary" is not silently shown a different one.
 *
 * The month is clamped to the year exactly as the monthly report clamps it, so a term that
 * opens or closes mid-month trims the same way in both.
 */
export function summaryRange(
  year: ReportYear,
  month: { jy: number; jm: number },
): { start: string; endExclusive: string; outsideYear: boolean } {
  const range = jalaliMonthRange(month.jy, month.jm);
  if (!range) return { start: year.startDate, endExclusive: year.startDate, outsideYear: true };
  const clamped = clampMonthToYear(range, { startDate: year.startDate, endDate: year.endDate });
  return { start: clamped.start, endExclusive: clamped.endExclusive, outsideYear: clamped.empty };
}

/** Builds the classroom tab's data, or null when the class is not the reader's to see. */
export async function buildClassroomTab(
  context: ActiveSchoolMembership,
  options: { classroomId: string | undefined; year: ReportYear; month: { jy: number; jm: number }; businessDate: string },
): Promise<ClassroomSummary | null> {
  if (!options.classroomId) return null;
  const range = summaryRange(options.year, options.month);
  if (range.outsideYear) return null;
  return buildClassroomSummary(context, {
    classroomId: options.classroomId,
    year: options.year,
    start: range.start,
    endExclusive: range.endExclusive,
    businessDate: options.businessDate,
  });
}

/**
 * Builds the student tab's data, or null when the student is not the reader's to see.
 *
 * The activity history is bounded here rather than in the component: a student's term can
 * hold dozens of activities, and the summary lists recent ones — the full list lives on the
 * activities page, which is already filterable.
 */
export async function buildStudentTab(
  context: ActiveSchoolMembership,
  options: { studentId: string | undefined; year: ReportYear; month: { jy: number; jm: number } },
): Promise<StudentSummary | null> {
  if (!options.studentId) return null;
  const range = summaryRange(options.year, options.month);
  if (range.outsideYear) return null;
  return buildStudentSummary(context, {
    studentId: options.studentId,
    year: options.year,
    start: range.start,
    endExclusive: range.endExclusive,
  });
}

export { listReportScopeOptions, listReportYears };

/**
 * The student performance report's data, or null when the student is not the reader's.
 *
 * The same year-and-month window the summary tab uses, so "this student's month" keeps
 * one meaning in both places.
 */
export async function buildStudentPerformanceTab(
  context: ActiveSchoolMembership,
  options: { studentId: string; year: ReportYear; month: { jy: number; jm: number } },
): Promise<StudentPerformanceReportData | null> {
  const range = summaryRange(options.year, options.month);
  if (range.outsideYear) return null;
  return buildStudentPerformanceReport(context, {
    studentId: options.studentId,
    year: options.year,
    start: range.start,
    endExclusive: range.endExclusive,
  });
}
