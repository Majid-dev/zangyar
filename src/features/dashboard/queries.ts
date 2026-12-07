import "server-only";

import { and, count, countDistinct, desc, eq, inArray } from "drizzle-orm";

import { requireSchoolAccess, type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { attendanceRecords, auditLogs, classrooms, enrollments, schoolMemberships, students } from "@/lib/db/schema";
import { getSchoolBusinessDate } from "@/lib/date";
import {
  getAttendanceSummaryForContext,
  listAttendanceSlotsForContext,
  type AttendanceSlot,
  type AttendanceSummary,
} from "@/features/attendance/queries";
import { resolveAttendanceWindow, type AttendanceOccurrenceState } from "@/features/attendance/window";
import { teacherClassroomAccessCondition } from "@/features/scheduling/policy";

/**
 * The dashboard, in two shapes.
 *
 * An administrator and a teacher open the same screen with different questions, and
 * the difference is not decoration: the admin is asking whether the school's day is
 * being recorded at all, and the teacher is asking which of their own periods they
 * owe a register for. Serving both from one read would mean either showing a teacher
 * school-wide figures they have no business ranking themselves against, or showing an
 * admin one classroom's worth of a school they are responsible for. So the split is
 * made here, on the role the membership already carries, and the result is a union
 * the page narrows on — a teacher's payload has no school-wide field to render by
 * mistake, because the field is not there.
 *
 * Both shapes are built from the same role-scoped slot list the attendance page uses,
 * which already excludes any period the week has not handed to the asking teacher.
 * Nothing here re-derives responsibility, shifts, or deadlines: those live in
 * `listAttendanceSlotsForContext` and `resolveAttendanceWindow`, and the dashboard
 * only counts what they returned — so it cannot report an occurrence the register
 * would refuse to open.
 */

export type DashboardSlotSummary = {
  classroomId: string;
  periodId: string;
  classroomName: string;
  periodOrdinal: number;
  subjectNames: string[];
  startTime: string;
  endTime: string;
  state: AttendanceOccurrenceState;
  sessionId: string | null;
  /** True when the week alternates this period with another teacher. */
  rotates: boolean;
  teacherName: string;
  nextWeekTeacherName: string | null;
};

/** One occurrence the reader still owes something for, most urgent first. */
export type DashboardAttentionItem = {
  classroomId: string;
  periodId: string;
  classroomName: string;
  periodOrdinal: number;
  state: AttendanceOccurrenceState;
  detail: string;
};

/** Figures that only make sense for someone responsible for the whole school. */
export type SchoolOverview = {
  classroomCount: number;
  studentCount: number;
  teacherCount: number;
  /**
   * How many periods the day is scheduled to hold, whether or not any is registered.
   *
   * The three occurrence counts below are registers owed, so all three are zero both on
   * a day with nothing scheduled and on a day with four periods nobody has recorded yet.
   * Those are different situations and the dashboard was reporting them with the same
   * sentence, which is what made it say no period was scheduled while the card beside it
   * counted four. This is the count that tells them apart.
   */
  scheduledPeriodCount: number;
  submittedCount: number;
  pendingCount: number;
  missingCount: number;
};

/** Figures that are a teacher's own, over the occurrences the week gave them. */
export type TeacherOverview = {
  classroomCount: number;
  /** Distinct students across the classes this teacher holds an hour in. */
  studentCount: number;
  assignedPeriodCount: number;
  submittedPeriodCount: number;
  pendingPeriodCount: number;
  missingPeriodCount: number;
  /**
   * How many of the teacher's periods actually have a saved register.
   *
   * Distinct from `submittedPeriodCount`, which counts the *window* state: a period
   * whose register was taken reports SUBMITTED, but a period a teacher has never
   * touched reports the state of its clock rather than of their work. This counts
   * records, so "how much of the day have I recorded" is answerable without a timetable
   * or an assignment being mistaken for the act of recording.
   */
  recordedPeriodCount: number;
  /** Periods this teacher holds this week that alternate with another teacher. */
  rotatingPeriodCount: number;
};

export type DashboardData = {
  schoolName: string;
  date: string;
  attendance: AttendanceSummary;
  slots: DashboardSlotSummary[];
  attention: DashboardAttentionItem[];
  /** Present for a School Admin; null for a teacher. */
  overview: SchoolOverview | null;
  /** Present for a teacher; null for a School Admin. */
  teacherOverview: TeacherOverview | null;
  /** Genuinely recorded operations by this user, newest first; empty when there are none. */
  activities: DashboardActivity[];
};

/** The window state of a slot, resolved for the asking role. */
function stateOf(slot: AttendanceSlot, now: Date, role: ActiveSchoolMembership["role"]) {
  return resolveAttendanceWindow({
    now,
    periodStartAt: slot.periodStartAt,
    periodEndAt: slot.periodEndAt,
    submissionDeadlineAt: slot.submissionDeadlineAt,
    hasSession: slot.sessionId !== null,
    sessionClosed: slot.sessionClosed,
    role,
  }).state;
}

const URGENCY: Record<AttendanceOccurrenceState, number> = {
  EXPIRED: 0,
  GRACE: 1,
  OPEN: 2,
  UPCOMING: 3,
  SUBMITTED: 4,
  CLOSED: 5,
};

/**
 * The occurrences worth putting in front of the reader, most urgent first.
 *
 * Urgency is the window state rather than the hour, because a period past its
 * deadline is a problem now and one not yet begun is just the shape of the day —
 * ordering by clock time would put a settled morning above an overdue one. Only
 * occurrences still owed are listed; a submitted register is what the count beside it
 * is for, and repeating all of them would bury the ones that need an action.
 */
function attentionFrom(slots: readonly { slot: AttendanceSlot; state: AttendanceOccurrenceState }[]): DashboardAttentionItem[] {
  return slots
    .filter((entry) => URGENCY[entry.state] <= URGENCY.OPEN)
    .sort((left, right) => URGENCY[left.state] - URGENCY[right.state] || left.slot.startTime.localeCompare(right.slot.startTime))
    .slice(0, 6)
    .map(({ slot, state }) => ({
      classroomId: slot.classroomId,
      periodId: slot.periodId,
      classroomName: slot.classroomName,
      periodOrdinal: slot.periodOrdinal,
      state,
      detail: state === "EXPIRED"
        ? `بدون ثبت و گذشته از مهلت`
        : state === "GRACE"
          ? `داخل مهلت ثبت`
          : state === "OPEN"
            ? `همین حالا قابل ثبت`
            : `هنوز آغاز نشده`,
    }));
}

/**
 * School-wide figures, each a real count over the school's own rows.
 *
 * Every one is a query rather than a stored number, for the same reason the
 * assigned-hours report reads the timetable: a counter kept beside the data is a
 * second source of truth that drifts the first time a path forgets to update it.
 * "Teacher" counts active teacher memberships, which is the set that can actually be
 * scheduled and can sign in — a suspended or pending membership is not a teacher the
 * school currently has.
 *
 * The three occurrence counts are read off the resolved windows rather than from the
 * sessions table, because "missing" is not the absence of a row: it is the absence of
 * a row on an occurrence whose deadline has passed, which only the resolver knows.
 */
async function getSchoolOverview(context: ActiveSchoolMembership, resolved: readonly { state: AttendanceOccurrenceState }[]): Promise<SchoolOverview> {
  const db = getDb();
  const [classroomRows, studentRows, teacherRows] = await Promise.all([
    db.select({ value: count() }).from(classrooms).where(and(eq(classrooms.schoolId, context.schoolId), eq(classrooms.status, "ACTIVE"))),
    // The school's active students are the ones it has an active enrollment for — the
    // person's identity no longer carries a school or a status.
    db.select({ value: countDistinct(enrollments.studentId) }).from(enrollments)
      .where(and(eq(enrollments.schoolId, context.schoolId), eq(enrollments.status, "ACTIVE"))),
    db.select({ value: count() }).from(schoolMemberships).where(and(
      eq(schoolMemberships.schoolId, context.schoolId),
      eq(schoolMemberships.role, "TEACHER"),
      eq(schoolMemberships.status, "ACTIVE"),
    )),
  ]);
  return {
    classroomCount: Number(classroomRows[0]?.value ?? 0),
    studentCount: Number(studentRows[0]?.value ?? 0),
    teacherCount: Number(teacherRows[0]?.value ?? 0),
    scheduledPeriodCount: resolved.length,
    submittedCount: resolved.filter((entry) => entry.state === "SUBMITTED" || entry.state === "CLOSED").length,
    pendingCount: resolved.filter((entry) => entry.state === "OPEN" || entry.state === "GRACE").length,
    missingCount: resolved.filter((entry) => entry.state === "EXPIRED").length,
  };
}

/**
 * A teacher's own figures, each scoped by the same condition that grants them access.
 *
 * The class and student counts reuse `teacherClassroomAccessCondition` — the single
 * statement of "a teacher's claim to a class is a timetable hour in it" — rather than
 * restating it, so a teacher's dashboard and their roster access cannot disagree about
 * which classes are theirs. The period counts come from the slot list, so they are
 * already filtered to the weeks the rotation names this teacher.
 */
async function getTeacherOverview(context: ActiveSchoolMembership, resolved: readonly { slot: AttendanceSlot; state: AttendanceOccurrenceState }[]): Promise<TeacherOverview> {
  const db = getDb();
  const [classroomRows, studentRows, recordedPeriodCount] = await Promise.all([
    db.select({ value: countDistinct(classrooms.id) }).from(classrooms).where(and(
      eq(classrooms.schoolId, context.schoolId),
      eq(classrooms.status, "ACTIVE"),
      teacherClassroomAccessCondition(context),
    )),
    db.select({ value: countDistinct(enrollments.studentId) })
      .from(enrollments)
      .innerJoin(students, eq(students.id, enrollments.studentId))
      .innerJoin(classrooms, and(eq(classrooms.id, enrollments.classroomId), eq(classrooms.schoolId, context.schoolId), eq(classrooms.status, "ACTIVE")))
      .where(and(
        eq(enrollments.schoolId, context.schoolId),
        eq(enrollments.status, "ACTIVE"),
        teacherClassroomAccessCondition(context),
      )),
    countRecordedTeacherPeriods(context, resolved),
  ]);
  return {
    classroomCount: Number(classroomRows[0]?.value ?? 0),
    studentCount: Number(studentRows[0]?.value ?? 0),
    assignedPeriodCount: resolved.length,
    recordedPeriodCount,
    submittedPeriodCount: resolved.filter((entry) => entry.state === "SUBMITTED" || entry.state === "CLOSED").length,
    pendingPeriodCount: resolved.filter((entry) => entry.state === "OPEN" || entry.state === "GRACE").length,
    missingPeriodCount: resolved.filter((entry) => entry.state === "EXPIRED").length,
    rotatingPeriodCount: resolved.filter((entry) => entry.slot.rotates).length,
  };
}

/**
 * How many of the teacher's occurrences really have a register.
 *
 * Counted from `attendance_records` narrowed to the sessions of this teacher's own
 * class/period pairs — never from the timetable, the assignments, or the mere existence
 * of a scheduled period. A session row cannot be created except by
 * `submitAttendanceForContext`, which validates the operating day, the weekday, and the
 * week's rotation before it writes, so a session that exists *and* carries records is
 * proof the register was taken and accepted. A session with zero records is not counted,
 * because a register with nobody on it is not a register.
 *
 * The count is per period rather than per record: a class of thirty produces thirty
 * rows and one recorded period.
 */
async function countRecordedTeacherPeriods(
  context: ActiveSchoolMembership,
  resolved: readonly { slot: AttendanceSlot }[],
): Promise<number> {
  if (resolved.length === 0) return 0;
  const sessionIds = resolved.map(({ slot }) => slot.sessionId).filter((id): id is string => id !== null);
  if (sessionIds.length === 0) return 0;
  const rows = await getDb().select({ sessionId: attendanceRecords.attendanceSessionId })
    .from(attendanceRecords)
    .where(and(
      eq(attendanceRecords.schoolId, context.schoolId),
      inArray(attendanceRecords.attendanceSessionId, sessionIds),
    ))
    .groupBy(attendanceRecords.attendanceSessionId);
  return rows.length;
}

/** One thing that demonstrably happened, as the dashboard renders it. */
export type DashboardActivity = {
  id: string;
  title: string;
  meta: string;
  tone: "success" | "info" | "warning";
};

/**
 * What actually happened, read from the log rather than composed.
 *
 * The feed is a query over `audit_logs` narrowed to this membership as the actor, so an
 * entry exists only because an operation was performed and recorded — there is no path
 * by which a sentence appears for something that did not occur. That is the correction:
 * the previous feed was a fixed pair of strings chosen by comparing a count against
 * zero, which let it announce "all of today's registers are complete" to a teacher who
 * had recorded nothing, because a count of periods still *owed* says nothing about what
 * was done.
 *
 * Only attendance and enrollment actions are listed, because those are what this
 * dashboard is about; a school's whole audit trail belongs on an audit screen, not
 * beside a teacher's day. Each title is phrased from the log's own action and metadata,
 * and a field the metadata does not carry is simply left out rather than invented.
 */
async function getRecentActivities(context: ActiveSchoolMembership, timezone: string): Promise<DashboardActivity[]> {
  const rows = await getDb().select({
    id: auditLogs.id,
    action: auditLogs.action,
    metadata: auditLogs.metadata,
    occurredAt: auditLogs.occurredAt,
  }).from(auditLogs)
    .where(and(
      eq(auditLogs.schoolId, context.schoolId),
      eq(auditLogs.actorMembershipId, context.membershipId),
      inArray(auditLogs.action, [
        "ATTENDANCE_SUBMITTED",
        "ATTENDANCE_CORRECTED",
        "ATTENDANCE_CORRECTED_BY_ADMIN",
        "ENROLLMENT_CREATED",
        "ENROLLMENT_CLOSED",
        "ENROLLMENT_TRANSFERRED",
      ]),
    ))
    .orderBy(desc(auditLogs.occurredAt))
    .limit(6);

  const formatter = new Intl.DateTimeFormat("fa-IR", {
    timeZone: timezone, month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });

  return rows.map((row) => {
    const meta = row.metadata ?? {};
    const ordinal = typeof meta.periodOrdinal === "number" ? meta.periodOrdinal : null;
    const businessDate = typeof meta.businessDate === "string" ? meta.businessDate : null;
    const periodSuffix = ordinal === null ? "" : ` زنگ ${ordinal}`;
    const dateSuffix = businessDate === null ? "" : ` (${businessDate})`;
    return {
      id: row.id,
      meta: formatter.format(row.occurredAt),
      tone: row.action === "ATTENDANCE_SUBMITTED" ? "success" as const
        : row.action === "ATTENDANCE_CORRECTED_BY_ADMIN" ? "warning" as const
          : "info" as const,
      title: row.action === "ATTENDANCE_SUBMITTED"
        ? `حضور و غیاب${periodSuffix} ثبت شد${dateSuffix}`
        : row.action === "ATTENDANCE_CORRECTED"
          ? `حضور و غیاب${periodSuffix} اصلاح شد${dateSuffix}`
          : row.action === "ATTENDANCE_CORRECTED_BY_ADMIN"
            ? `حضور و غیاب${periodSuffix} توسط مدیر اصلاح شد${dateSuffix}`
            : row.action === "ENROLLMENT_CREATED"
              ? "ثبت‌نام دانش‌آموز انجام شد"
              : row.action === "ENROLLMENT_CLOSED"
                ? "ثبت‌نام دانش‌آموز بسته شد"
                : "دانش‌آموز به کلاس دیگری منتقل شد",
    };
  });
}

export async function getDashboardDataForContext(context: ActiveSchoolMembership): Promise<DashboardData> {  const date = getSchoolBusinessDate(context.school.timezone);
  const now = new Date();
  const [attendance, slots] = await Promise.all([
    getAttendanceSummaryForContext(context),
    listAttendanceSlotsForContext(context, date),
  ]);
  const resolved = slots.map((slot) => ({ slot, state: stateOf(slot, now, context.role) }));

  const [overview, teacherOverview, activities] = await Promise.all([
    context.role === "SCHOOL_ADMIN" ? getSchoolOverview(context, resolved) : null,
    context.role === "TEACHER" ? getTeacherOverview(context, resolved) : null,
    // The teacher's own operations. An administrator's dashboard does not show a feed,
    // so the read is skipped rather than fetched and discarded.
    context.role === "TEACHER" ? getRecentActivities(context, context.school.timezone) : Promise.resolve([]),
  ]);

  return {
    schoolName: context.school.name,
    date,
    attendance,
    slots: resolved.map(({ slot, state }) => ({
      classroomId: slot.classroomId,
      periodId: slot.periodId,
      classroomName: slot.classroomName,
      periodOrdinal: slot.periodOrdinal,
      subjectNames: slot.subjectNames,
      startTime: slot.startTime,
      endTime: slot.endTime,
      state,
      sessionId: slot.sessionId,
      rotates: slot.rotates,
      teacherName: slot.teacherName,
      nextWeekTeacherName: slot.nextWeekTeacherName,
    })),
    attention: attentionFrom(resolved),
    overview,
    teacherOverview,
    activities,
  };
}

export async function getDashboardData(options: { headers: Headers }) {
  const context = await requireSchoolAccess({ headers: options.headers, roles: ["SCHOOL_ADMIN", "TEACHER"] });
  return getDashboardDataForContext(context);
}
