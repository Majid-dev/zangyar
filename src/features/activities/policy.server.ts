import "server-only";

import { and, eq } from "drizzle-orm";

import { requireSchoolRole, type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { classActivities, classrooms, schoolAcademicYears } from "@/lib/db/schema";
import { assertTeacherHasClassroomAccess } from "@/features/scheduling/policy";
import { isOperationalSchool } from "@/features/schools/policy";

import { canManageActivity } from "./policy";

/**
 * Who may open the activities surface at all, and what they must be inside to write.
 *
 * Reading and writing differ here by one fact: a suspended school is still readable, so
 * the read gate is membership only; the write gate adds the operational check, exactly
 * as attendance does. Teachers and School Admins both reach the surface because both
 * record what happened in a class — the difference between them is scope, enforced in
 * the queries, not reachability.
 */
export async function requireActivityReadAccess(headers: Headers) {
  return requireSchoolRole({ headers, roles: ["SCHOOL_ADMIN", "TEACHER"] });
}

export async function requireActivityWriteAccess(headers: Headers) {
  const context = await requireSchoolRole({ headers, roles: ["SCHOOL_ADMIN", "TEACHER"] });
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");
  return context;
}

/**
 * The classroom an activity belongs to, resolved *through the school*.
 *
 * Every relationship an activity needs — the academic year, the school, the grade — is a
 * fact about the classroom row, so the client is never asked for any of them and a
 * mismatch is not a possibility to validate but one that cannot be expressed. The
 * classroom is narrower than "exists in this school": for a teacher it must also be one
 * their timetable reaches, which is the same rule the roster and the register use. An
 * identifier from another school, or from a class this teacher does not teach, resolves
 * to nothing here rather than to a refusal further down.
 *
 * The year is read with the classroom because the date rules need its frozen term, and
 * it is read under the same tenant so a classroom could not name a year from elsewhere.
 */
export async function resolveActivityClassroom(
  context: ActiveSchoolMembership,
  classroomId: string,
  executor: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
) {
  const [row] = await executor.select({
    classroom: classrooms,
    academicYear: schoolAcademicYears,
  }).from(classrooms)
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, classrooms.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    ))
    .where(and(
      eq(classrooms.id, classroomId),
      eq(classrooms.schoolId, context.schoolId),
      eq(classrooms.status, "ACTIVE"),
    ))
    .limit(1);

  if (!row) throw new Error("Classroom not found.");
  if (row.academicYear.status === "CLOSED") throw new Error("Classroom is not available in this academic year.");
  if (context.role === "TEACHER") {
    await assertTeacherHasClassroomAccess(context, executor, row.classroom.id);
  }
  return row;
}

/**
 * An activity, resolved through the school, with the facts the permission rule needs.
 *
 * Reading is scoped the same way writing is: the row must belong to this school, and for
 * a teacher its classroom must be one their timetable reaches. A second teacher in the
 * same class may therefore read the activity — a colleague's record of a lesson they both
 * teach is part of that class's history — while only the creator or a School Admin may
 * change or archive it. Those are two different questions and are answered by two
 * different functions (`canManageActivity` for the second).
 */
export async function resolveActivityForContext(
  context: ActiveSchoolMembership,
  classActivityId: string,
  executor: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
) {
  const [row] = await executor.select({
    activity: classActivities,
    classroom: classrooms,
    academicYear: schoolAcademicYears,
  }).from(classActivities)
    .innerJoin(classrooms, and(
      eq(classrooms.id, classActivities.classroomId),
      eq(classrooms.schoolId, context.schoolId),
    ))
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, classActivities.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    ))
    .where(and(
      eq(classActivities.id, classActivityId),
      eq(classActivities.schoolId, context.schoolId),
      // An activity is private to its author. A teacher who teaches the same class still
      // resolves nothing here, which is what makes the write services refuse a colleague's
      // record without each of them remembering to check: reaching this row at all is the
      // permission. An administrator keeps the school-wide read (ADR-077) and is refused
      // later by the write gate instead.
      context.role === "TEACHER" ? eq(classActivities.createdByMembershipId, context.membershipId) : undefined,
    ))
    .limit(1);

  if (!row) throw new Error("Activity not found.");
  if (context.role === "TEACHER") {
    await assertTeacherHasClassroomAccess(context, executor, row.classroom.id);
  }
  return row;
}

/**
 * Whether this actor may change or archive this activity, or a sentence explaining why not.
 *
 * Reading is not enough to manage: a teacher sees their class's activities, but only the
 * one they wrote (or any, if they administer the school) is theirs to edit or archive.
 * Stated as a refusal rather than a boolean so the caller cannot silently proceed.
 */
export function assertCanManageActivity(
  context: ActiveSchoolMembership,
  activity: { createdByMembershipId: string },
) {
  if (!canManageActivity({
    role: context.role,
    membershipId: context.membershipId,
    createdByMembershipId: activity.createdByMembershipId,
  })) {
    throw new Error("Activity can only be changed by its creator or a School Admin.");
  }
}
