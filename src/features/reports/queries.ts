import "server-only";

import { and, asc, count, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";

import { requireSchoolRole, type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import {
  attendanceRecords,
  attendanceSessions,
  classrooms,
  enrollments,
  grades,
  schoolAcademicYears,
  schoolOperatingDays,
  schoolPeriods,
  students,
  timetableEntries,
} from "@/lib/db/schema";
import { teacherClassroomAccessCondition } from "@/features/scheduling/policy";
import { schoolDayOfWeek } from "@/features/scheduling/week";

import {
  emptyAttendanceCounts,
  type AttendanceReportStatus,
  type AttendanceStatusCounts,
} from "./attendance-policy";

type Db = ReturnType<typeof getDb>;


/**
 * Report reads.
 *
 * Every report row is an attendance *record*, reached by joining its session (which names
 * the date, classroom, and period) and its enrollment (which names the student and the
 * class the record was written against). The filters all narrow that same join, so the
 * daily totals, the per-class tallies, and the monthly per-student rows describe one set of
 * rows rather than three queries that happen to agree.
 *
 * Counting is done by PostgreSQL — `count(*)` grouped by status — never by fetching records
 * and summing them here. The per-student monthly page is served by a small page of
 * enrollment ids followed by one grouped query for those ids, so a class of forty is three
 * statements, not forty.
 *
 * Teacher scope is the same condition that grants classroom access everywhere else
 * (`teacherClassroomAccessCondition`), applied to the classroom join, so a report cannot
 * show a class the teacher could not open in the register.
 */

export type ReportScope = {
  /** The clamped range the report covers, `[start, endExclusive)`. */
  start: string;
  endExclusive: string;
  academicYearId: string;
  gradeId?: string;
  classroomId?: string;
  periodId?: string;
  /** Narrow to one student's enrollments, for the student summary. */
  studentId?: string;
};

/**
 * The conditions every report read shares.
 *
 * Written once and composed into each query, rather than repeated per shape: a filter
 * added to the daily report and forgotten in the monthly one is exactly how the two start
 * reporting different schools.
 */
function reportConditions(context: ActiveSchoolMembership, scope: ReportScope): SQL[] {
  return [
    eq(attendanceRecords.schoolId, context.schoolId),
    eq(attendanceSessions.schoolId, context.schoolId),
    eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
    eq(enrollments.schoolId, context.schoolId),
    eq(enrollments.id, attendanceRecords.enrollmentId),
    eq(classrooms.schoolId, context.schoolId),
    eq(classrooms.id, attendanceRecords.classroomId),
    // The record's year is the enrollment's year, which is what a report is scoped to; the
    // session carries the same year through its own composite key.
    eq(enrollments.academicYearId, scope.academicYearId),
    gte(attendanceSessions.businessDate, scope.start),
    lt(attendanceSessions.businessDate, scope.endExclusive),
    scope.classroomId ? eq(attendanceSessions.classroomId, scope.classroomId) : undefined,
    scope.periodId ? eq(attendanceSessions.periodId, scope.periodId) : undefined,
    scope.gradeId ? eq(classrooms.gradeId, scope.gradeId) : undefined,
    scope.studentId ? eq(enrollments.studentId, scope.studentId) : undefined,
    context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
  ].filter((condition): condition is SQL => condition !== undefined);
}

/** Status totals for the report's scope: the denominator and its parts. */
export async function countRecordedStatuses(
  context: ActiveSchoolMembership,
  scope: ReportScope,
  db: Db = getDb(),
): Promise<AttendanceStatusCounts> {
  const rows = await db.select({ status: attendanceRecords.status, value: count() })
    .from(attendanceRecords)
    .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
    .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
    .innerJoin(classrooms, eq(classrooms.id, attendanceRecords.classroomId))
    .where(and(...reportConditions(context, scope)))
    .groupBy(attendanceRecords.status);

  const counts = emptyAttendanceCounts();
  for (const row of rows) {
    counts[row.status as AttendanceReportStatus] = Number(row.value);
    counts.recorded += Number(row.value);
  }
  return counts;
}

/** One recorded occurrence: a class's period on a date, with its status breakdown. */
export type DailySessionRow = {
  sessionId: string;
  businessDate: string;
  classroomId: string;
  classroomName: string;
  periodId: string;
  periodOrdinal: number;
  counts: AttendanceStatusCounts;
};

/**
 * The day's registers, one row per class-period that holds records.
 *
 * Grouped by session rather than by classroom, because the register is per period: two
 * periods of the same class on the same day are two records of attendance and must be
 * reported as two. A class with no register that day does not appear here — it appears in
 * the scheduled-versus-recorded tally instead, which is where "unrecorded" belongs.
 */
export async function listDailySessionTallies(
  context: ActiveSchoolMembership,
  scope: ReportScope,
  db: Db = getDb(),
): Promise<DailySessionRow[]> {
  const rows = await db.select({
    sessionId: attendanceSessions.id,
    businessDate: attendanceSessions.businessDate,
    classroomId: attendanceSessions.classroomId,
    classroomName: classrooms.name,
    periodId: attendanceSessions.periodId,
    periodOrdinal: schoolPeriods.ordinal,
    status: attendanceRecords.status,
    value: count(),
  })
    .from(attendanceRecords)
    .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
    .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
    .innerJoin(classrooms, eq(classrooms.id, attendanceRecords.classroomId))
    .innerJoin(schoolPeriods, and(eq(schoolPeriods.id, attendanceSessions.periodId), eq(schoolPeriods.schoolId, context.schoolId)))
    .where(and(...reportConditions(context, scope)))
    .groupBy(
      attendanceSessions.id,
      attendanceSessions.businessDate,
      attendanceSessions.classroomId,
      classrooms.name,
      attendanceSessions.periodId,
      schoolPeriods.ordinal,
      attendanceRecords.status,
    )
    .orderBy(asc(attendanceSessions.businessDate), asc(classrooms.name), asc(schoolPeriods.ordinal));

  return rows.reduce<DailySessionRow[]>((list, row) => {
    const last = list[list.length - 1];
    const target = last && last.sessionId === row.sessionId ? last : null;
    const entry: DailySessionRow = target ?? {
      sessionId: row.sessionId,
      businessDate: row.businessDate,
      classroomId: row.classroomId,
      classroomName: row.classroomName,
      periodId: row.periodId,
      periodOrdinal: Number(row.periodOrdinal),
      counts: emptyAttendanceCounts(),
    };
    entry.counts[row.status as AttendanceReportStatus] = Number(row.value);
    entry.counts.recorded += Number(row.value);
    if (!target) list.push(entry);
    return list;
  }, []);
}

/**
 * How many students were enrolled in each session's class on its date, and how many have a
 * record.
 *
 * Two correlated counts rather than a join, because the two questions have different
 * grains: the roster is effective-dated per classroom, while the records are per session.
 * A class of thirty with twenty-eight records therefore reports two students with no
 * recorded attendance, which is the figure the daily report must show and which neither
 * total alone can give.
 *
 * The roster count uses the same effective-range predicate as the register's own roster
 * read, so "who was in the class" is answered the same way in both places.
 */
export async function listDailyRosterCoverage(
  context: ActiveSchoolMembership,
  scope: ReportScope,
  db: Db = getDb(),
): Promise<Map<string, { roster: number; recorded: number }>> {
  const rows = await db.select({
    sessionId: attendanceSessions.id,
    roster: sql<number>`(
      select count(*) from ${enrollments} e
      where e.school_id = ${context.schoolId}
        and e.classroom_id = ${attendanceSessions.classroomId}
        and e.start_date <= ${attendanceSessions.businessDate}
        and (e.end_date is null or e.end_date > ${attendanceSessions.businessDate})
    )`,
    recorded: sql<number>`(
      select count(*) from ${attendanceRecords} r
      where r.school_id = ${context.schoolId}
        and r.attendance_session_id = ${attendanceSessions.id}
    )`,
  }).from(attendanceSessions)
    .innerJoin(classrooms, eq(classrooms.id, attendanceSessions.classroomId))
    .where(and(
      eq(attendanceSessions.schoolId, context.schoolId),
      eq(attendanceSessions.academicYearId, scope.academicYearId),
      gte(attendanceSessions.businessDate, scope.start),
      lt(attendanceSessions.businessDate, scope.endExclusive),
      scope.classroomId ? eq(attendanceSessions.classroomId, scope.classroomId) : undefined,
      scope.periodId ? eq(attendanceSessions.periodId, scope.periodId) : undefined,
      scope.gradeId ? eq(classrooms.gradeId, scope.gradeId) : undefined,
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ));

  return new Map(rows.map((row) => [row.sessionId, { roster: Number(row.roster), recorded: Number(row.recorded) }]));
}

/** One student's attendance over the scope, as the monthly table draws it. */
export type StudentAttendanceRow = {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  studentNumber: string;
  admissionNumber: string;
  classroomId: string;
  classroomName: string;
  counts: AttendanceStatusCounts;
};

/**
 * The per-student monthly table, one page at a time.
 *
 * Paginated over the *enrollments* rather than over the grouped rows, because a page is a
 * set of students and grouping by status would split one student across four rows. The
 * page of ids is one small ordered query; the counts for those ids are a second grouped
 * query. The total is a third, so an empty page can still say whether the filter matched
 * anything.
 *
 * Ordering is by the student's name and then the enrollment id, which is deterministic and
 * therefore stable across pages — an unordered `offset` can drop or repeat a row.
 */
export async function listStudentAttendanceTallies(
  context: ActiveSchoolMembership,
  scope: ReportScope,
  options: { limit: number; offset: number },
  db: Db = getDb(),
): Promise<{ rows: StudentAttendanceRow[]; total: number }> {
  const [pageIds, totalRows] = await Promise.all([
    db.selectDistinct({
      enrollmentId: enrollments.id,
      lastName: students.lastName,
      firstName: students.firstName,
    }).from(attendanceRecords)
      .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
      .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
      .innerJoin(students, eq(students.id, enrollments.studentId))
      .innerJoin(classrooms, eq(classrooms.id, attendanceRecords.classroomId))
      .where(and(...reportConditions(context, scope)))
      .orderBy(asc(students.lastName), asc(students.firstName), asc(enrollments.id))
      .limit(options.limit)
      .offset(options.offset),
    db.select({ value: count(sql`distinct ${enrollments.id}`) })
      .from(attendanceRecords)
      .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
      .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
      .innerJoin(classrooms, eq(classrooms.id, attendanceRecords.classroomId))
      .where(and(...reportConditions(context, scope))),
  ]);

  const enrollmentIds = pageIds.map((row) => row.enrollmentId);
  if (enrollmentIds.length === 0) return { rows: [], total: Number(totalRows[0]?.value ?? 0) };

  const grouped = await db.select({
    enrollmentId: enrollments.id,
    studentId: students.id,
    firstName: students.firstName,
    lastName: students.lastName,
    studentNumber: students.studentNumber,
    admissionNumber: enrollments.admissionNumber,
    classroomId: enrollments.classroomId,
    classroomName: classrooms.name,
    status: attendanceRecords.status,
    value: count(),
  }).from(attendanceRecords)
    .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
    .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .innerJoin(classrooms, eq(classrooms.id, enrollments.classroomId))
    .where(and(...reportConditions(context, scope), inArray(enrollments.id, enrollmentIds)))
    .groupBy(
      enrollments.id,
      students.id,
      students.firstName,
      students.lastName,
      students.studentNumber,
      enrollments.admissionNumber,
      enrollments.classroomId,
      classrooms.name,
      attendanceRecords.status,
    );

  const byEnrollment = new Map<string, StudentAttendanceRow>();
  for (const row of grouped) {
    const entry = byEnrollment.get(row.enrollmentId) ?? {
      enrollmentId: row.enrollmentId,
      studentId: row.studentId,
      studentName: `${row.firstName} ${row.lastName}`,
      studentNumber: row.studentNumber,
      admissionNumber: row.admissionNumber,
      classroomId: row.classroomId,
      classroomName: row.classroomName,
      counts: emptyAttendanceCounts(),
    };
    entry.counts[row.status as AttendanceReportStatus] = Number(row.value);
    entry.counts.recorded += Number(row.value);
    byEnrollment.set(row.enrollmentId, entry);
  }

  // Reordered into the page's own order, because the grouped query returns students in
  // whatever order the planner chose and the table must match the page of ids.
  const order = new Map(enrollmentIds.map((id, index) => [id, index]));
  return {
    rows: [...byEnrollment.values()].sort((left, right) => (order.get(left.enrollmentId) ?? 0) - (order.get(right.enrollmentId) ?? 0)),
    total: Number(totalRows[0]?.value ?? 0),
  };
}

/**
 * One student's month, as the calendar needs it: the class they were in on each date, what
 * that class meets each weekday, and their own period-level records.
 *
 * The records go through the same `reportConditions` as every other report read, so the
 * calendar cannot show a record the monthly table did not count, and a student from another
 * school produces nothing. The schedule is the *current* timetable, the same source the
 * daily report's scheduled tally uses.
 */
export async function listStudentCalendarSource(
  context: ActiveSchoolMembership,
  scope: ReportScope & { studentId: string },
  db: Db = getDb(),
) {
  const conditions = and(...reportConditions(context, scope));

  const [records, enrollmentRows, timetable, periods, operatingDays] = await Promise.all([
    db.select({
      businessDate: attendanceSessions.businessDate,
      periodId: attendanceSessions.periodId,
      status: attendanceRecords.status,
    }).from(attendanceRecords)
      .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
      .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
      .innerJoin(classrooms, eq(classrooms.id, attendanceRecords.classroomId))
      .where(conditions),
    db.select({
      classroomId: enrollments.classroomId,
      startDate: enrollments.startDate,
      endDate: enrollments.endDate,
      firstName: students.firstName,
      lastName: students.lastName,
    }).from(enrollments)
      .innerJoin(students, eq(students.id, enrollments.studentId))
      .innerJoin(classrooms, eq(classrooms.id, enrollments.classroomId))
      .where(and(
        eq(enrollments.schoolId, context.schoolId),
        eq(enrollments.academicYearId, scope.academicYearId),
        eq(enrollments.studentId, scope.studentId),
        context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
      )),
    db.selectDistinct({
      classroomId: timetableEntries.classroomId,
      periodId: timetableEntries.periodId,
      dayOfWeek: timetableEntries.dayOfWeek,
    }).from(timetableEntries)
      .innerJoin(classrooms, eq(classrooms.id, timetableEntries.classroomId))
      .where(and(
        eq(timetableEntries.schoolId, context.schoolId),
        eq(timetableEntries.academicYearId, scope.academicYearId),
        eq(timetableEntries.status, "ACTIVE"),
        scope.classroomId ? eq(timetableEntries.classroomId, scope.classroomId) : undefined,
        context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
      )),
    db.select({ id: schoolPeriods.id, ordinal: schoolPeriods.ordinal }).from(schoolPeriods)
      .where(eq(schoolPeriods.schoolId, context.schoolId)),
    listOperatingDays(context),
  ]);

  const first = enrollmentRows[0];
  return {
    records,
    enrollments: enrollmentRows,
    timetable,
    periods,
    operatingDays,
    // Read from the enrollment itself so the calendar names the student even when the
    // monthly table's page does not hold their row.
    studentName: first ? `${first.firstName} ${first.lastName}` : null,
  };
}

/**
 * What the timetable says the scope's week should produce, against what was registered.
 *
 * `scheduled` is derived from the timetable as it stands: for each class, period, and
 * weekday the school operates, one occurrence per date of that weekday inside the range.
 * It is a real count of what the week asks for — the same rows the attendance page reads —
 * but it is *current* state, so for a past range it describes what today's timetable would
 * have produced rather than what the timetable said then. The page labels it that way; the
 * honest figure about the past is `recorded`, and `unrecorded` is the difference the task
 * requires to be shown separately.
 */
export async function countTimetableOccurrences(
  context: ActiveSchoolMembership,
  input: {
    start: string;
    endExclusive: string;
    operatingDays: readonly number[];
    academicYearId: string;
    gradeId?: string;
    classroomId?: string;
    periodId?: string;
  },
  db: Db = getDb(),
): Promise<{ scheduled: number; recorded: number }> {
  const [timetableRows, sessionRows] = await Promise.all([
    db.selectDistinct({
      classroomId: timetableEntries.classroomId,
      periodId: timetableEntries.periodId,
      dayOfWeek: timetableEntries.dayOfWeek,
    }).from(timetableEntries)
      .innerJoin(classrooms, eq(classrooms.id, timetableEntries.classroomId))
      .where(and(
        eq(timetableEntries.schoolId, context.schoolId),
        eq(timetableEntries.academicYearId, input.academicYearId),
        eq(timetableEntries.status, "ACTIVE"),
        input.classroomId ? eq(timetableEntries.classroomId, input.classroomId) : undefined,
        input.periodId ? eq(timetableEntries.periodId, input.periodId) : undefined,
        input.gradeId ? eq(classrooms.gradeId, input.gradeId) : undefined,
        context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
      )),
    db.select({ value: count() }).from(attendanceSessions)
      .innerJoin(classrooms, eq(classrooms.id, attendanceSessions.classroomId))
      .where(and(
        eq(attendanceSessions.schoolId, context.schoolId),
        eq(attendanceSessions.academicYearId, input.academicYearId),
        gte(attendanceSessions.businessDate, input.start),
        lt(attendanceSessions.businessDate, input.endExclusive),
        input.classroomId ? eq(attendanceSessions.classroomId, input.classroomId) : undefined,
        input.periodId ? eq(attendanceSessions.periodId, input.periodId) : undefined,
        input.gradeId ? eq(classrooms.gradeId, input.gradeId) : undefined,
        context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
      )),
  ]);

  const weekdayCounts = weekdayOccurrences(input.start, input.endExclusive, input.operatingDays);
  let scheduled = 0;
  for (const row of timetableRows) {
    scheduled += weekdayCounts.get(row.dayOfWeek) ?? 0;
  }
  return { scheduled, recorded: Number(sessionRows[0]?.value ?? 0) };
}

/** How many times each school weekday falls inside `[start, endExclusive)`. */
export function weekdayOccurrences(start: string, endExclusive: string, operatingDays: readonly number[]) {
  const operating = new Set(operatingDays);
  const counts = new Map<number, number>();
  let cursor = start;
  while (cursor < endExclusive) {
    const weekday = schoolDayOfWeek(cursor);
    if (operating.has(weekday)) counts.set(weekday, (counts.get(weekday) ?? 0) + 1);
    cursor = nextDay(cursor);
  }
  return counts;
}

function nextDay(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/**
 * The classrooms and grades a reader may report on, within one academic year.
 *
 * The grade list is derived from the reachable classrooms rather than read from the
 * catalogue, so a teacher is never offered a grade whose classes they cannot open.
 */
export async function listReportScopeOptions(context: ActiveSchoolMembership, academicYearId: string) {
  const rows = await getDb().select({
    id: classrooms.id,
    name: classrooms.name,
    gradeId: classrooms.gradeId,
    gradeName: grades.name,
    gradeSortOrder: grades.sortOrder,
  }).from(classrooms)
    .innerJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, context.schoolId)))
    .where(and(
      eq(classrooms.schoolId, context.schoolId),
      eq(classrooms.academicYearId, academicYearId),
      eq(classrooms.status, "ACTIVE"),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ))
    .orderBy(asc(grades.sortOrder), asc(classrooms.name));

  const gradeMap = new Map<string, { id: string; name: string; sortOrder: number }>();
  for (const row of rows) {
    if (!gradeMap.has(row.gradeId)) gradeMap.set(row.gradeId, { id: row.gradeId, name: row.gradeName, sortOrder: row.gradeSortOrder });
  }

  return {
    classrooms: rows.map((row) => ({ id: row.id, name: row.name, gradeId: row.gradeId, gradeName: row.gradeName })),
    grades: [...gradeMap.values()]
      .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
      .map(({ id, name }) => ({ id, name })),
  };
}

/** The school's own academic years, newest first, so a picker opens on the running one. */
export async function listReportYears(context: ActiveSchoolMembership) {
  return getDb().select({
    id: schoolAcademicYears.id,
    code: schoolAcademicYears.code,
    name: schoolAcademicYears.name,
    status: schoolAcademicYears.status,
    startDate: schoolAcademicYears.originalStartDate,
    endDate: schoolAcademicYears.originalEndDate,
  }).from(schoolAcademicYears)
    .where(eq(schoolAcademicYears.schoolId, context.schoolId))
    .orderBy(desc(schoolAcademicYears.originalStartDate));
}

/** The school's operating weekdays. */
export async function listOperatingDays(context: ActiveSchoolMembership) {
  const rows = await getDb().select({ dayOfWeek: schoolOperatingDays.dayOfWeek }).from(schoolOperatingDays)
    .where(eq(schoolOperatingDays.schoolId, context.schoolId))
    .orderBy(asc(schoolOperatingDays.dayOfWeek));
  return rows.map((row) => row.dayOfWeek);
}

export async function requireReportAccess(headers: Headers) {
  return requireSchoolRole({ headers, roles: ["SCHOOL_ADMIN", "TEACHER"] });
}
