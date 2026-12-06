import { schoolDayOfWeek } from "@/features/scheduling/week";

import type { AttendanceReportStatus } from "./attendance-policy";

/**
 * One student's month, laid out as the calendar draws it.
 *
 * Pure: the schedule (which periods a class meets on a weekday) and the student's records
 * are handed in, and the days come out. That is what lets the segment count follow the
 * timetable rather than a hardcoded four, and lets a test exercise different period counts
 * and partial registers without a database.
 *
 * A day's segments are the union of the periods the timetable schedules for the student's
 * class that weekday and the periods the student actually has a record for. A period with
 * no record is `null` (drawn gray) and is never treated as present or absent. A day with
 * neither a scheduled period nor a record is left out, so the calendar never presents a
 * day the school had nothing on as an attendance day.
 */
export type StudentCalendarDay = {
  date: string;
  periods: { ordinal: number; status: AttendanceReportStatus | null }[];
};

export function buildStudentCalendarDays(input: {
  start: string;
  endExclusive: string;
  operatingDays: readonly number[];
  periods: readonly { id: string; ordinal: number }[];
  enrollments: readonly { classroomId: string; startDate: string; endDate: string | null }[];
  timetable: readonly { classroomId: string; periodId: string; dayOfWeek: number }[];
  records: readonly { businessDate: string; periodId: string; status: string }[];
}): StudentCalendarDay[] {
  const operating = new Set(input.operatingDays);
  const ordinalById = new Map(input.periods.map((period) => [period.id, period.ordinal]));

  // The timetable as "this class meets these periods on this weekday". Keyed by class and
  // weekday because the calendar asks the question per date, not per week.
  const scheduled = new Map<string, Set<string>>();
  for (const entry of input.timetable) {
    const key = `${entry.classroomId}|${entry.dayOfWeek}`;
    const set = scheduled.get(key) ?? new Set<string>();
    set.add(entry.periodId);
    scheduled.set(key, set);
  }

  const recordedByDate = new Map<string, Map<string, AttendanceReportStatus>>();
  for (const record of input.records) {
    const byPeriod = recordedByDate.get(record.businessDate) ?? new Map<string, AttendanceReportStatus>();
    byPeriod.set(record.periodId, record.status as AttendanceReportStatus);
    recordedByDate.set(record.businessDate, byPeriod);
  }

  // Ascending, so the last match is the enrollment in force on the date.
  const enrollments = [...input.enrollments].sort((left, right) => left.startDate.localeCompare(right.startDate));
  const days: StudentCalendarDay[] = [];

  let cursor = input.start;
  while (cursor < input.endExclusive) {
    const weekday = schoolDayOfWeek(cursor);
    if (operating.has(weekday)) {
      const enrollment = enrollments.findLast(
        (row) => row.startDate <= cursor && (!row.endDate || row.endDate > cursor),
      );
      const scheduledPeriods = enrollment ? scheduled.get(`${enrollment.classroomId}|${weekday}`) : undefined;
      const records = recordedByDate.get(cursor);
      const periodIds = new Set<string>([...(scheduledPeriods ?? []), ...(records?.keys() ?? [])]);

      const periods = [...periodIds]
        .map((periodId) => ({ ordinal: ordinalById.get(periodId) ?? null, status: records?.get(periodId) ?? null }))
        .filter((entry): entry is { ordinal: number; status: AttendanceReportStatus | null } => entry.ordinal !== null)
        .sort((left, right) => left.ordinal - right.ordinal);

      if (periods.length > 0) days.push({ date: cursor, periods });
    }
    cursor = nextDay(cursor);
  }

  return days;
}

function nextDay(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}
