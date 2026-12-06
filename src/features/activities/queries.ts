import "server-only";

import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, or, type SQL } from "drizzle-orm";

import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import {
  activityRecords,
  classActivities,
  classrooms,
  enrollments,
  grades,
  schoolAcademicYears,
  schoolMemberships,
  schoolSettings,
  students,
  subjects,
  timetableEntries,
  users,
} from "@/lib/db/schema";
import { teacherClassroomAccessCondition } from "@/features/scheduling/policy";
import { isOperationalSchool } from "@/features/schools/policy";

import { canManageActivity, canRecordActivityOutcomes } from "./policy";
import { requireActivityReadAccess, resolveActivityForContext } from "./policy.server";
import { activityListFilterSchema, type ActivityListFilter } from "./schema";

/**
 * The classes an activity may be filed under, as the reader may reach them.
 *
 * A School Admin sees the school's operative classes; a teacher sees only the classes
 * their timetable reaches, through the same condition that grants them the roster and the
 * register. Keeping the rule in `teacherClassroomAccessCondition` rather than restating it
 * is what stops the activity picker from offering a class whose save the service would
 * refuse.
 *
 * Classes of a closed year are excluded: activities are operational records, and a closed
 * year's classes stay readable through the class's own page but are not where new work is
 * filed. A not-yet-activated year is *included*, because its classes exist and a school
 * builds next year's structure before it begins — the same rule the classroom list uses.
 */
export async function listActivityClassroomsForContext(context: ActiveSchoolMembership) {
  const conditions = and(
    eq(classrooms.schoolId, context.schoolId),
    eq(classrooms.status, "ACTIVE"),
    or(
      eq(schoolAcademicYears.status, "NOT_ACTIVATED"),
      eq(schoolAcademicYears.status, "ACTIVE"),
    ),
    context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
  );

  return getDb().select({
    id: classrooms.id,
    name: classrooms.name,
    code: classrooms.code,
    academicYearId: classrooms.academicYearId,
    gradeName: grades.name,
    // The year's frozen term start, so the form can bound its date picker by the same
    // rule the service enforces without a second read.
    yearStartDate: schoolAcademicYears.originalStartDate,
  }).from(classrooms)
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, classrooms.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    ))
    .innerJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, context.schoolId)))
    .where(conditions)
    .orderBy(asc(grades.sortOrder), asc(classrooms.name));
}

/**
 * The lessons a teacher may attach an activity to, per classroom.
 *
 * A lesson is a subject the teacher's own timetable assigns to a class — the same rows
 * `teacherClassroomAccessCondition` counts, so the picker cannot offer a lesson the write
 * would refuse. Returned as one flat list carrying its classroom, which lets the form filter
 * locally when the chosen class changes instead of asking the server again; the service
 * re-reads the pair under the tenant on every write, so the list is a convenience rather
 * than the boundary.
 *
 * An administrator gets nothing: they do not author activities (ADR-077), so there is no
 * lesson for them to choose.
 */
export async function listActivityLessonsForContext(context: ActiveSchoolMembership) {
  if (context.role !== "TEACHER") return [];
  return getDb().select({
    subjectId: subjects.id,
    subjectName: subjects.name,
    classroomId: timetableEntries.classroomId,
  }).from(timetableEntries)
    .innerJoin(subjects, and(
      eq(subjects.id, timetableEntries.subjectId),
      eq(subjects.schoolId, context.schoolId),
      eq(subjects.status, "ACTIVE"),
    ))
    .innerJoin(classrooms, and(
      eq(classrooms.id, timetableEntries.classroomId),
      eq(classrooms.schoolId, context.schoolId),
    ))
    .where(and(
      eq(timetableEntries.schoolId, context.schoolId),
      eq(timetableEntries.status, "ACTIVE"),
      eq(timetableEntries.teacherMembershipId, context.membershipId),
    ))
    // One row per (class, lesson): a subject taught twice a week is still one lesson to
    // choose, and offering it twice would be a picker that lies about the choice.
    .groupBy(subjects.id, subjects.name, timetableEntries.classroomId)
    .orderBy(asc(subjects.name));
}

export type ActivityListRow = {
  id: string;
  activityDate: string;
  category: string;
  title: string;
  description: string | null;
  status: "ACTIVE" | "ARCHIVED";
  classroomId: string;
  classroomName: string;
  gradeName: string;
  academicYearId: string;
  academicYearName: string;
  subjectId: string | null;
  lessonName: string | null;
  createdByMembershipId: string;
  creatorName: string;
  updatedByMembershipId: string | null;
  archivedAt: string | null;
  /** Whether the asking membership may edit or archive this row. Decided server-side. */
  canManage: boolean;
};

/**
 * The activity list, narrowed by the filters and by the reader's scope.
 *
 * The scope is applied in SQL and cannot be widened by a parameter: a teacher's read joins
 * the timetable-access condition, so a class id from another teacher, another school, or
 * another year simply matches nothing. An administrator's read is the whole school, still
 * narrowed by `schoolId`.
 *
 * The year filter is optional. Absent one, the list spans the school's years so a reader
 * who has not chosen one sees history rather than an empty page; the page resolves a
 * default year only for the *creation* form, where a class must be picked. The archived
 * flag is a widening, not a switch: active activities are always in scope, and archived
 * ones join them only when asked for — which is what makes "normal active activity lists"
 * the default rather than a filter each caller must remember to apply.
 */
export async function listActivitiesForContext(
  context: ActiveSchoolMembership,
  rawFilter: Partial<ActivityListFilter> = {},
): Promise<ActivityListRow[]> {
  const filter = activityListFilterSchema.parse(rawFilter);
  const conditions: (SQL | undefined)[] = [
    eq(classActivities.schoolId, context.schoolId),
    // A year id from another school matches nothing: the row's own year is pinned to this
    // school by a composite foreign key, so the filter cannot widen the tenant.
    filter.academicYearId ? eq(classActivities.academicYearId, filter.academicYearId) : undefined,
    filter.classroomId ? eq(classActivities.classroomId, filter.classroomId) : undefined,
    filter.category ? eq(classActivities.category, filter.category) : undefined,
    filter.fromDate ? gte(classActivities.activityDate, filter.fromDate) : undefined,
    filter.toDate ? lte(classActivities.activityDate, filter.toDate) : undefined,
    filter.includeArchived ? undefined : eq(classActivities.status, "ACTIVE"),
    // A teacher's list is their own record of the class, not the class's shared history:
    // an activity is a teacher's note about a lesson they taught, so a colleague's note is
    // not theirs to read even when both teach the same class. The classroom condition is
    // kept beside it because it is what pins the row to a class the teacher still reaches;
    // the creator condition is what makes the list private.
    context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
    context.role === "TEACHER" ? eq(classActivities.createdByMembershipId, context.membershipId) : undefined,
  ];

  const rows = await getDb().select({
    activity: classActivities,
    classroomName: classrooms.name,
    gradeName: grades.name,
    academicYearName: schoolAcademicYears.name,
    creatorName: users.name,
    lessonName: subjects.name,
  }).from(classActivities)
    .innerJoin(classrooms, and(
      eq(classrooms.id, classActivities.classroomId),
      eq(classrooms.schoolId, context.schoolId),
    ))
    .innerJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, context.schoolId)))
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, classActivities.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    ))
    .innerJoin(schoolMemberships, and(
      eq(schoolMemberships.id, classActivities.createdByMembershipId),
      eq(schoolMemberships.schoolId, context.schoolId),
    ))
    .innerJoin(users, eq(users.id, schoolMemberships.userId))
    // A left join because an activity written before the lesson column has none; the list
    // still shows it rather than dropping a real record.
    .leftJoin(subjects, and(eq(subjects.id, classActivities.subjectId), eq(subjects.schoolId, context.schoolId)))
    .where(and(...conditions))
    // The school's own day is the natural reading order: newest lesson first, and within
    // one day the most recently written.
    .orderBy(desc(classActivities.activityDate), desc(classActivities.createdAt));

  return rows.map(({ activity, classroomName, gradeName, academicYearName, creatorName, lessonName }) => ({
    id: activity.id,
    activityDate: activity.activityDate,
    category: activity.category,
    title: activity.title,
    description: activity.description,
    status: activity.status,
    classroomId: activity.classroomId,
    classroomName,
    gradeName,
    academicYearId: activity.academicYearId,
    academicYearName,
    subjectId: activity.subjectId,
    lessonName,
    createdByMembershipId: activity.createdByMembershipId,
    creatorName,
    updatedByMembershipId: activity.updatedByMembershipId,
    archivedAt: activity.archivedAt?.toISOString() ?? null,
    // The same rule the service refuses with, read for the row so the interface can hide a
    // control it would only be refused for. Presentation only: the service is the guard.
    canManage: canManageActivity({ role: context.role, membershipId: context.membershipId, createdByMembershipId: activity.createdByMembershipId }),
  }));
}

/**
 * One activity, for the detail page and the edit form.
 *
 * Read through the same tenant and timetable scope as the list, so a guessed id from
 * another school or an untaught class throws rather than rendering. The row is returned
 * with its classroom and year names because the page names them, and with the creator's
 * name because "who recorded this" is part of the record.
 */
export async function getActivityForContext(context: ActiveSchoolMembership, classActivityId: string) {
  const rows = await getDb().select({
    activity: classActivities,
    classroomName: classrooms.name,
    gradeName: grades.name,
    academicYearName: schoolAcademicYears.name,
    yearStartDate: schoolAcademicYears.originalStartDate,
    yearEndDate: schoolAcademicYears.originalEndDate,
    creatorName: users.name,
    lessonName: subjects.name,
  }).from(classActivities)
    .innerJoin(classrooms, and(
      eq(classrooms.id, classActivities.classroomId),
      eq(classrooms.schoolId, context.schoolId),
    ))
    .innerJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, context.schoolId)))
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, classActivities.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    ))
    .innerJoin(schoolMemberships, and(
      eq(schoolMemberships.id, classActivities.createdByMembershipId),
      eq(schoolMemberships.schoolId, context.schoolId),
    ))
    .innerJoin(users, eq(users.id, schoolMemberships.userId))
    .leftJoin(subjects, and(eq(subjects.id, classActivities.subjectId), eq(subjects.schoolId, context.schoolId)))
    .where(and(
      eq(classActivities.id, classActivityId),
      eq(classActivities.schoolId, context.schoolId),
      context.role === "TEACHER" ? teacherClassroomAccessCondition(context) : undefined,
      // Private to its author: a colleague who teaches the same class still cannot open
      // another teacher's note, which the detail page's "not found" then states without
      // confirming the id.
      context.role === "TEACHER" ? eq(classActivities.createdByMembershipId, context.membershipId) : undefined,
    ))
    .limit(1);

  const row = rows[0];
  if (!row) throw new Error("Activity not found.");
  return {
    ...row.activity,
    classroomName: row.classroomName,
    gradeName: row.gradeName,
    academicYearName: row.academicYearName,
    yearStartDate: row.yearStartDate,
    yearEndDate: row.yearEndDate,
    creatorName: row.creatorName,
    lessonName: row.lessonName,
    canManage: canManageActivity({ role: context.role, membershipId: context.membershipId, createdByMembershipId: row.activity.createdByMembershipId }),
  };
}

/**
 * The activity's roster for its own date, with whatever is already marked.
 *
 * The roster is the *effective* enrollment list on the activity's date, which is the same
 * read the register uses: a student who joined the class after the lesson, or left before
 * it, was not there to participate. That is why this is a date-scoped read rather than the
 * class's current roster — the activity's date is what decides who could have been marked.
 *
 * Existing outcomes are joined rather than fetched separately, so "recorded" and
 * "unrecorded" come from one read and cannot disagree. The list stays readable on an
 * archived activity, where the grid renders read-only and still shows what was recorded.
 */
export async function listActivityOutcomeStudentsForContext(
  context: ActiveSchoolMembership,
  classActivityId: string,
) {
  const { activity, classroom } = await resolveActivityForContext(context, classActivityId);

  const rows = await getDb().select({
    student: students,
    enrollment: enrollments,
    record: activityRecords,
  }).from(enrollments)
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .leftJoin(activityRecords, and(
      eq(activityRecords.schoolId, context.schoolId),
      eq(activityRecords.classActivityId, activity.id),
      eq(activityRecords.enrollmentId, enrollments.id),
    ))
    .where(and(
      eq(enrollments.schoolId, context.schoolId),
      eq(enrollments.classroomId, classroom.id),
      lte(enrollments.startDate, activity.activityDate),
      or(isNull(enrollments.endDate), gt(enrollments.endDate, activity.activityDate)),
    ))
    .orderBy(asc(students.lastName), asc(students.firstName), asc(students.studentNumber));

  const names = await resolveMembershipNames(
    context,
    [...new Set(rows.flatMap((row) => [row.record?.recordedByMembershipId, row.record?.updatedByMembershipId]).filter((id): id is string => Boolean(id)))],
  );

  return {
    archived: activity.status === "ARCHIVED",
    // Writing a result is a teacher's work (ADR-077), so an administrator reading the same
    // page gets a read-only grid rather than buttons the service would refuse.
    writable: activity.status === "ACTIVE"
      && isOperationalSchool(context.school.status)
      && canRecordActivityOutcomes({ role: context.role }),
    category: activity.category,
    students: rows.map(({ student, enrollment, record }) => ({
      studentId: student.id,
      enrollmentId: enrollment.id,
      name: `${student.firstName} ${student.lastName}`,
      // The student's own number, not the enrollment's admission number: a learner keeps
      // one number across schools and years, which is what a teacher searches by.
      studentNumber: student.studentNumber,
      outcome: record?.outcome ?? null,
      score: record?.score ?? null,
      note: record?.note ?? null,
      recordedByName: record ? names.get(record.recordedByMembershipId) ?? null : null,
      updatedByName: record?.updatedByMembershipId ? names.get(record.updatedByMembershipId) ?? null : null,
    })),
  };
}

/**
 * Display names for school memberships.
 *
 * Read under the school, so a membership id that somehow names another tenant resolves to
 * nothing rather than to a name — the same rule the attendance page's name lookup follows.
 */
async function resolveMembershipNames(context: ActiveSchoolMembership, membershipIds: readonly string[]) {
  if (membershipIds.length === 0) return new Map<string, string>();
  const rows = await getDb().select({ id: schoolMemberships.id, name: users.name }).from(schoolMemberships)
    .innerJoin(users, eq(users.id, schoolMemberships.userId))
    .where(and(eq(schoolMemberships.schoolId, context.schoolId), inArray(schoolMemberships.id, [...membershipIds])));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * Whether this school has turned activity notifications on.
 *
 * Read separately from the list because it is a school-level fact, not a property of any
 * activity. A school with no settings row has not enabled anything, which is the same
 * answer a false column gives; the read therefore does not create a row.
 */
export async function getActivityNotificationSettingForContext(context: ActiveSchoolMembership) {
  const [row] = await getDb().select({ notifyOnActivity: schoolSettings.notifyOnActivity })
    .from(schoolSettings)
    .where(eq(schoolSettings.schoolId, context.schoolId))
    .limit(1);
  return row?.notifyOnActivity ?? false;
}

export async function listActivities(options: { headers: Headers; filter?: Partial<ActivityListFilter> }) {
  const context = await requireActivityReadAccess(options.headers);
  return listActivitiesForContext(context, options.filter);
}
