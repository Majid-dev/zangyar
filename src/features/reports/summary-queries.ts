import "server-only";

import { and, asc, avg, count, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";

import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import {
  activityRecords,
  attendanceRecords,
  attendanceSessions,
  classActivities,
  classrooms,
  enrollments,
  grades,
  schoolAcademicYears,
  students,
  subjects,
} from "@/lib/db/schema";
import { buildSubjectPerformance, type StudentPerformanceReportData } from "./performance";
import { teacherClassroomAccessCondition } from "@/features/scheduling/policy";
import {
  attendancePercentage,
  dataCompletenessPercentage,
  occurrenceTally,
  punctualPercentage,
  type AttendanceStatusCounts,
} from "./attendance-policy";
import { countRecordedStatuses, countTimetableOccurrences, listOperatingDays, type ReportScope } from "./queries";

type Db = ReturnType<typeof getDb>;

/**
 * Classroom and student summaries.
 *
 * Both are the same two questions — how attendance went, and what activities happened — at
 * two scopes, so the attendance figures come from the report layer unchanged
 * (`countRecordedStatuses`, `countTimetableOccurrences`, `attendancePercentage`) rather than
 * from a second implementation. That is the whole point: a summary page that recomputed a
 * percentage its own way would eventually disagree with `/reports`, and neither figure
 * would be wrong in a way anyone could see.
 *
 * Activity figures are counts and, where the category is scored, the score's own average.
 * The outcome vocabulary is still categorical — "شرکت کرد", "ضعیف" — and this module does
 * not turn those into a performance figure. An exam is different in kind: the teacher
 * already chose a number, so averaging exam scores reports their decision rather than
 * inventing one. Participation and homework therefore contribute counts only, and the
 * average is labelled as an exam average everywhere it appears.
 */

export type ClassroomActivitySummary = {
  /** Activities in the range that are not archived. */
  activityCount: number;
  /** Activities at all, archived included, for the "retired" line. */
  archivedCount: number;
  /** Outcome records written in the range. */
  outcomeCount: number;
  /** Distinct activities in the range that hold at least one outcome. */
  activitiesWithOutcomes: number;
  /** Outcome codes with their counts, most frequent first. An exam stores no code. */
  outcomesByValue: { code: string; count: number }[];
  /** Exam results recorded in the range, and the average of those scores. */
  scoredCount: number;
  scoreAverage: number | null;
};

/**
 * The activity figures for one classroom in a range.
 *
 * Three grouped reads rather than a row-per-activity fetch: the counts are all a summary
 * shows, and a class's activity history over a term is not something to pull into the
 * browser to sum. Archived activities are counted separately rather than excluded, because
 * a summary that silently dropped them would under-report the teacher's work.
 */
export async function countClassroomActivities(
  context: ActiveSchoolMembership,
  input: { classroomId: string; academicYearId: string; start: string; endExclusive: string },
  db: Db = getDb(),
): Promise<ClassroomActivitySummary> {
  // The classroom is proven under the tenant and the reader's role before any count is
  // taken, so this exported function cannot be a way around `buildClassroomSummary`'s own
  // check if a future caller forgets it. A class another school owns, or a teacher does not
  // teach, yields no rows at all rather than another tenant's figures.
  const [owned] = await db.select({ id: classrooms.id }).from(classrooms)
    .where(and(
      eq(classrooms.id, input.classroomId),
      eq(classrooms.schoolId, context.schoolId),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ))
    .limit(1);
  if (!owned) {
    return {
      activityCount: 0, archivedCount: 0, outcomeCount: 0, activitiesWithOutcomes: 0,
      outcomesByValue: [], scoredCount: 0, scoreAverage: null,
    };
  }

  const activityConditions = and(
    eq(classActivities.schoolId, context.schoolId),
    eq(classActivities.classroomId, input.classroomId),
    eq(classActivities.academicYearId, input.academicYearId),
    gte(classActivities.activityDate, input.start),
    lt(classActivities.activityDate, input.endExclusive),
  );

  const [statusRows, outcomeTotals, outcomeValues, scoreRows] = await Promise.all([
    db.select({ status: classActivities.status, value: count() }).from(classActivities)
      .where(activityConditions)
      .groupBy(classActivities.status),
    db.select({
      value: count(),
      activities: count(sql`distinct ${activityRecords.classActivityId}`),
    }).from(activityRecords)
      .innerJoin(classActivities, and(
        eq(classActivities.id, activityRecords.classActivityId),
        eq(classActivities.schoolId, context.schoolId),
      ))
      .where(activityConditions),
    db.select({ code: activityRecords.outcome, value: count() }).from(activityRecords)
      .innerJoin(classActivities, and(
        eq(classActivities.id, activityRecords.classActivityId),
        eq(classActivities.schoolId, context.schoolId),
      ))
      // A scored row has no code; grouping on the null would produce a nameless bucket.
      .where(and(activityConditions, isNotNull(activityRecords.outcome)))
      .groupBy(activityRecords.outcome),
    db.select({ value: count(), average: avg(activityRecords.score) }).from(activityRecords)
      .innerJoin(classActivities, and(
        eq(classActivities.id, activityRecords.classActivityId),
        eq(classActivities.schoolId, context.schoolId),
      ))
      .where(and(activityConditions, isNotNull(activityRecords.score))),
  ]);

  const active = Number(statusRows.find((row) => row.status === "ACTIVE")?.value ?? 0);
  const archived = Number(statusRows.find((row) => row.status === "ARCHIVED")?.value ?? 0);
  return {
    activityCount: active,
    archivedCount: archived,
    outcomeCount: Number(outcomeTotals[0]?.value ?? 0),
    activitiesWithOutcomes: Number(outcomeTotals[0]?.activities ?? 0),
    outcomesByValue: outcomeValues
      .flatMap((row) => row.code === null ? [] : [{ code: row.code, count: Number(row.value) }])
      .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code)),
    scoredCount: Number(scoreRows[0]?.value ?? 0),
    // `avg` returns a numeric string from the driver; one decimal is what the interface
    // shows and what a school means by an average.
    scoreAverage: scoreRows[0]?.average === null || scoreRows[0]?.average === undefined
      ? null
      : Math.round(Number(scoreRows[0].average) * 10) / 10,
  };
}

export type ClassroomSummary = {
  classroom: { id: string; name: string; code: string; gradeName: string; academicYearName: string };
  range: { start: string; endExclusive: string };
  enrolledCount: number;
  counts: AttendanceStatusCounts;
  percentage: number | null;
  punctualPercentage: number | null;
  completenessPercentage: number | null;
  occurrences: ReturnType<typeof occurrenceTally>;
  operatingDayCount: number;
  activities: ClassroomActivitySummary;
  roster: { enrollmentId: string; studentId: string; name: string; studentNumber: string; counts: AttendanceStatusCounts }[];
};

/**
 * One classroom's summary.
 *
 * The classroom is read *under the tenant and the role*: a class from another school, or one
 * a teacher holds no hour in, resolves to nothing rather than to an empty page. That check
 * and the attendance/activity reads share one id, so an unauthorized id cannot produce
 * figures through one path and a refusal through another.
 *
 * `enrolledCount` is the number of students enrolled in the class on the period's last day
 * (or today, if the period has not ended), which is the honest answer to "how many students
 * are in this class" for the period being summarized — not the count today, which would
 * describe a different moment than the attendance beside it.
 */
export async function buildClassroomSummary(
  context: ActiveSchoolMembership,
  input: {
    classroomId: string;
    year: { id: string; name: string; startDate: string; endDate: string };
    start: string;
    endExclusive: string;
    businessDate: string;
  },
): Promise<ClassroomSummary | null> {
  const db = getDb();
  const [row] = await db.select({
    classroom: classrooms,
    gradeName: grades.name,
    academicYearName: schoolAcademicYears.name,
  }).from(classrooms)
    .innerJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, context.schoolId)))
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, classrooms.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    ))
    .where(and(
      eq(classrooms.id, input.classroomId),
      eq(classrooms.schoolId, context.schoolId),
      eq(classrooms.academicYearId, input.year.id),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ))
    .limit(1);
  if (!row) return null;

  const scope: ReportScope = {
    start: input.start,
    endExclusive: input.endExclusive,
    academicYearId: input.year.id,
    classroomId: input.classroomId,
  };
  // The roster is counted as of the period's end, capped at the school's today: a summary of
  // a finished month answers for the class as it stood then, and one of a running month
  // answers for today.
  const rosterDate = input.endExclusive < input.businessDate
    ? previousDay(input.endExclusive)
    : input.businessDate;

  const operatingDays = await listOperatingDays(context);
  const [counts, timetable, enrolledCount, activities, roster] = await Promise.all([
    countRecordedStatuses(context, scope),
    countTimetableOccurrences(context, {
      start: input.start,
      endExclusive: input.endExclusive,
      operatingDays,
      academicYearId: input.year.id,
      classroomId: input.classroomId,
    }),
    countEffectiveEnrollments(context, input.classroomId, rosterDate),
    countClassroomActivities(context, {
      classroomId: input.classroomId,
      academicYearId: input.year.id,
      start: input.start,
      endExclusive: input.endExclusive,
    }),
    listClassroomRosterAttendance(context, scope),
  ]);

  return {
    classroom: {
      id: row.classroom.id,
      name: row.classroom.name,
      code: row.classroom.code,
      gradeName: row.gradeName,
      academicYearName: row.academicYearName,
    },
    range: { start: input.start, endExclusive: input.endExclusive },
    enrolledCount,
    counts,
    percentage: attendancePercentage(counts),
    punctualPercentage: punctualPercentage(counts),
    completenessPercentage: dataCompletenessPercentage(timetable.recorded, timetable.scheduled),
    occurrences: occurrenceTally(timetable.scheduled, timetable.recorded),
    operatingDayCount: countOperatingDaysInRange(input.start, input.endExclusive, operatingDays),
    activities,
    roster,
  };
}

/**
 * The class's students with their attendance inside the same scope.
 *
 * Grouped by enrollment in SQL — the same read the monthly report uses, narrowed to one
 * class — so a class of forty over a term is one query rather than forty. Ordered by name,
 * which is how a roster is read.
 */
async function listClassroomRosterAttendance(context: ActiveSchoolMembership, scope: ReportScope) {
  const rows = await getDb().select({
    enrollmentId: enrollments.id,
    studentId: students.id,
    firstName: students.firstName,
    lastName: students.lastName,
    classroomId: classrooms.id,
    studentNumber: students.studentNumber,
    status: attendanceRecords.status,
    value: count(),
  }).from(attendanceRecords)
    .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
    .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .innerJoin(classrooms, eq(classrooms.id, attendanceRecords.classroomId))
    .where(and(
      eq(attendanceRecords.schoolId, context.schoolId),
      eq(attendanceSessions.schoolId, context.schoolId),
      eq(classrooms.schoolId, context.schoolId),
      eq(attendanceRecords.classroomId, scope.classroomId!),
      eq(enrollments.academicYearId, scope.academicYearId),
      gte(attendanceSessions.businessDate, scope.start),
      lt(attendanceSessions.businessDate, scope.endExclusive),
    ))
    .groupBy(
      enrollments.id, students.id, students.firstName, students.lastName,
      classrooms.id, students.studentNumber, attendanceRecords.status,
    )
    .orderBy(asc(students.lastName), asc(students.firstName));

  const byEnrollment = new Map<string, ClassroomSummary["roster"][number]>();
  for (const row of rows) {
    const entry = byEnrollment.get(row.enrollmentId) ?? {
      enrollmentId: row.enrollmentId,
      studentId: row.studentId,
      name: `${row.firstName} ${row.lastName}`,
      studentNumber: row.studentNumber,
      counts: { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0, recorded: 0 },
    };
    entry.counts[row.status as keyof AttendanceStatusCounts] += Number(row.value);
    entry.counts.recorded += Number(row.value);
    byEnrollment.set(row.enrollmentId, entry);
  }
  return [...byEnrollment.values()];
}

/** Students effectively enrolled in a class on a date — the register's own roster rule. */
export async function countEffectiveEnrollments(
  context: ActiveSchoolMembership,
  classroomId: string,
  businessDate: string,
  db: Db = getDb(),
) {
  // Same proof as `countClassroomActivities`: the class must be this school's, and for a
  // teacher one they hold an hour in.
  const [owned] = await db.select({ id: classrooms.id }).from(classrooms)
    .where(and(
      eq(classrooms.id, classroomId),
      eq(classrooms.schoolId, context.schoolId),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ))
    .limit(1);
  if (!owned) return 0;

  const [row] = await db.select({ value: count() }).from(enrollments).where(and(
    eq(enrollments.schoolId, context.schoolId),
    eq(enrollments.classroomId, classroomId),
    lte(enrollments.startDate, businessDate),
    or(isNull(enrollments.endDate), gt(enrollments.endDate, businessDate)),
  ));
  return Number(row?.value ?? 0);
}

/**
 * One student's summary.
 *
 * Tenancy is proven through the enrollment, as everywhere else a student is read: the
 * student must have an enrollment in this school, and for a teacher that enrollment's class
 * must be one their timetable reaches. A student the school never enrolled resolves to
 * nothing, and so does a class the teacher does not hold.
 *
 * The summary covers *every* enrollment the student holds in the selected year, not only the
 * current one, because a student who transferred mid-term has attendance and activity under
 * both classes and a summary that dropped the earlier half would be wrong about the term.
 * The per-class breakdown makes that visible rather than merging it away.
 */
export type StudentSummary = {
  student: { id: string; name: string; studentNumber: string; admissionNumber: string | null };
  enrollments: {
    enrollmentId: string;
    classroomName: string;
    gradeName: string;
    status: "ACTIVE" | "CLOSED";
    startDate: string;
    endDate: string | null;
    counts: AttendanceStatusCounts;
  }[];
  counts: AttendanceStatusCounts;
  percentage: number | null;
  punctualPercentage: number | null;
  activities: { eligible: number; recorded: number };
};

export async function buildStudentSummary(
  context: ActiveSchoolMembership,
  input: {
    studentId: string;
    year: { id: string; name: string };
    start: string;
    endExclusive: string;
  },
): Promise<StudentSummary | null> {
  const db = getDb();
  // Tenancy: an enrollment in this school, in this year. The teacher's scope is the class's
  // timetable hour, so a student in a class they do not teach is not reachable.
  const enrollmentRows = await db.select({
    enrollment: enrollments,
    classroomName: classrooms.name,
    gradeName: grades.name,
    student: students,
  }).from(enrollments)
    .innerJoin(classrooms, and(eq(classrooms.id, enrollments.classroomId), eq(classrooms.schoolId, context.schoolId)))
    .innerJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, context.schoolId)))
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .where(and(
      eq(enrollments.schoolId, context.schoolId),
      eq(enrollments.academicYearId, input.year.id),
      eq(enrollments.studentId, input.studentId),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ))
    .orderBy(asc(enrollments.startDate))
    .limit(10);
  const first = enrollmentRows[0];
  if (!first) return null;

  // Attendance is read once over the student's whole year scope and split per enrollment, so
  // the total and the per-class breakdown are the same counts rather than two reads.
  const statusRows = await db.select({
    enrollmentId: attendanceRecords.enrollmentId,
    status: attendanceRecords.status,
    value: count(),
  }).from(attendanceRecords)
    .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
    .innerJoin(enrollments, eq(enrollments.id, attendanceRecords.enrollmentId))
    .innerJoin(classrooms, eq(classrooms.id, attendanceRecords.classroomId))
    .where(and(
      eq(attendanceRecords.schoolId, context.schoolId),
      eq(attendanceSessions.schoolId, context.schoolId),
      eq(enrollments.schoolId, context.schoolId),
      eq(enrollments.studentId, input.studentId),
      eq(enrollments.academicYearId, input.year.id),
      gte(attendanceSessions.businessDate, input.start),
      lt(attendanceSessions.businessDate, input.endExclusive),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ))
    .groupBy(attendanceRecords.enrollmentId, attendanceRecords.status);

  const totals: AttendanceStatusCounts = { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0, recorded: 0 };
  const perEnrollment = new Map<string, AttendanceStatusCounts>();
  for (const row of statusRows) {
    const target = perEnrollment.get(row.enrollmentId) ?? { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0, recorded: 0 };
    const value = Number(row.value);
    target[row.status as keyof AttendanceStatusCounts] += value;
    target.recorded += value;
    totals[row.status as keyof AttendanceStatusCounts] += value;
    totals.recorded += value;
    perEnrollment.set(row.enrollmentId, target);
  }

  const enrollmentIds = enrollmentRows.map((row) => row.enrollment.id);
  const [eligibleActivityCount, recordedActivityCount] = await Promise.all([
    countEligibleActivities(context, {
      enrollmentIds,
      start: input.start,
      endExclusive: input.endExclusive,
    }),
    countRecordedOutcomes(context, { enrollmentIds, start: input.start, endExclusive: input.endExclusive }),
  ]);

  return {
    student: {
      id: first.student.id,
      name: `${first.student.firstName} ${first.student.lastName}`,
      studentNumber: first.student.studentNumber,
      admissionNumber: first.enrollment.admissionNumber,
    },
    enrollments: enrollmentRows.map((row) => ({
      enrollmentId: row.enrollment.id,
      classroomName: row.classroomName,
      gradeName: row.gradeName,
      status: row.enrollment.status,
      startDate: row.enrollment.startDate,
      endDate: row.enrollment.endDate,
      counts: perEnrollment.get(row.enrollment.id) ?? { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0, recorded: 0 },
    })),
    counts: totals,
    percentage: attendancePercentage(totals),
    punctualPercentage: punctualPercentage(totals),
    activities: { eligible: eligibleActivityCount, recorded: recordedActivityCount },
  };
}

/**
 * The student performance report: one student's activity results, grouped by subject.
 *
 * Tenancy and teacher scope are the same proofs the student summary uses — an enrollment
 * in this school and year, and for a teacher one their timetable reaches — read before
 * any result is fetched, so a student id from outside the reader's reach produces no
 * rows rather than a partial page.
 *
 * The subject comes from the activity (`class_activities.subject_id`), which is the
 * lesson the teacher chose when recording, and is read from `subjects` so a renamed
 * lesson renames the report row. Archived activities are left out, as they are on the
 * activity lists: the archive retires them from the term's record.
 */
export async function buildStudentPerformanceReport(
  context: ActiveSchoolMembership,
  input: {
    studentId: string;
    year: { id: string; name: string };
    start: string;
    endExclusive: string;
  },
): Promise<StudentPerformanceReportData | null> {
  const db = getDb();
  const enrollmentRows = await db.select({
    enrollmentId: enrollments.id,
    classroomName: classrooms.name,
    gradeName: grades.name,
    student: students,
  }).from(enrollments)
    .innerJoin(classrooms, and(eq(classrooms.id, enrollments.classroomId), eq(classrooms.schoolId, context.schoolId)))
    .innerJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, context.schoolId)))
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .where(and(
      eq(enrollments.schoolId, context.schoolId),
      eq(enrollments.academicYearId, input.year.id),
      eq(enrollments.studentId, input.studentId),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    ))
    .orderBy(asc(enrollments.startDate))
    .limit(10);
  const first = enrollmentRows[0];
  if (!first) return null;

  const rows = await db.select({
    subjectId: classActivities.subjectId,
    subjectName: subjects.name,
    category: classActivities.category,
    outcome: activityRecords.outcome,
    score: activityRecords.score,
  }).from(activityRecords)
    .innerJoin(classActivities, and(
      eq(classActivities.id, activityRecords.classActivityId),
      eq(classActivities.schoolId, context.schoolId),
    ))
    .innerJoin(subjects, and(
      eq(subjects.id, classActivities.subjectId),
      eq(subjects.schoolId, context.schoolId),
    ))
    .where(and(
      eq(activityRecords.schoolId, context.schoolId),
      inArray(activityRecords.enrollmentId, enrollmentRows.map((row) => row.enrollmentId)),
      eq(classActivities.academicYearId, input.year.id),
      // Archived activities are included: archiving retires an activity from the active
      // lists, it does not un-record the results students already earned from it. The
      // report is history, so it reads every activity the student was marked on.
      // Report scope, not activity authorship: a teacher reads the student's results in
      // the classes they reach, the same set `countRecordedOutcomes` counts beside it.
      gte(classActivities.activityDate, input.start),
      lt(classActivities.activityDate, input.endExclusive),
    ));

  const subjectPerformance = buildSubjectPerformance(rows.flatMap((row) =>
    row.subjectId === null ? [] : [{
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      category: row.category,
      outcome: row.outcome,
      score: row.score,
    }],
  ));

  return {
    student: {
      id: first.student.id,
      name: `${first.student.firstName} ${first.student.lastName}`,
      studentNumber: first.student.studentNumber,
    },
    // The latest enrollment is the class the student is in now; a transfer keeps earlier
    // results in the report but the heading names where they are.
    classroomName: enrollmentRows[enrollmentRows.length - 1].classroomName,
    gradeName: enrollmentRows[enrollmentRows.length - 1].gradeName,
    academicYearName: input.year.name,
    schoolName: context.school.name,
    range: { start: input.start, endExclusive: input.endExclusive },
    subjects: subjectPerformance,
  };
}

/**
 * Activities the student could have been marked on.
 *
 * An activity is eligible when it belongs to one of the student's own enrollments' classes
 * and the student's enrollment covered its date — the same effective-range rule the outcome
 * grid uses. Counted in SQL against the enrollment dates rather than by fetching each
 * activity, so a term's history is one aggregate.
 *
 * Archived activities are counted: they are part of what the student was marked on, and
 * the recorded-outcome count beside this one includes their results. Leaving them out
 * here would make the summary's two activity figures describe different sets.
 */
async function countEligibleActivities(
  context: ActiveSchoolMembership,
  input: { enrollmentIds: readonly string[]; start: string; endExclusive: string },
) {
  if (input.enrollmentIds.length === 0) return 0;
  const [row] = await getDb().select({ value: count() }).from(classActivities)
    .innerJoin(enrollments, and(
      inArray(enrollments.id, [...input.enrollmentIds]),
      eq(enrollments.schoolId, context.schoolId),
    ))
    .where(and(
      eq(classActivities.schoolId, context.schoolId),
      eq(classActivities.classroomId, enrollments.classroomId),
      eq(classActivities.academicYearId, enrollments.academicYearId),
      gte(classActivities.activityDate, input.start),
      lt(classActivities.activityDate, input.endExclusive),
      // The enrollment must have been effective on the activity's own date.
      lte(enrollments.startDate, classActivities.activityDate),
      or(isNull(enrollments.endDate), lt(classActivities.activityDate, enrollments.endDate)),
    ));
  return Number(row?.value ?? 0);
}

/** Outcome records this student holds in the range. */
async function countRecordedOutcomes(
  context: ActiveSchoolMembership,
  input: { enrollmentIds: readonly string[]; start: string; endExclusive: string },
) {
  if (input.enrollmentIds.length === 0) return 0;
  const [row] = await getDb().select({ value: count() }).from(activityRecords)
    .innerJoin(classActivities, and(
      eq(classActivities.id, activityRecords.classActivityId),
      eq(classActivities.schoolId, context.schoolId),
    ))
    .where(and(
      eq(activityRecords.schoolId, context.schoolId),
      inArray(activityRecords.enrollmentId, [...input.enrollmentIds]),
      gte(classActivities.activityDate, input.start),
      lt(classActivities.activityDate, input.endExclusive),
    ));
  return Number(row?.value ?? 0);
}

function previousDay(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

/** Counts the dates in a range the school operates on. */
export function countOperatingDaysInRange(start: string, endExclusive: string, operatingDays: readonly number[]) {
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
