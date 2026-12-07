import "server-only";

import { and, asc, count, desc, eq, gt, ilike, isNull, lte, or, sql } from "drizzle-orm";

import { requireStudentManagementAccess, requireStudentReadAccess, assertTeacherCanReadClassroom } from "./policy";
import { maskMobile } from "./normalization";
import { studentListFilterSchema, rosterSchema, type StudentListFilter } from "./schema";
import { getDb } from "@/lib/db";
import { schoolAcademicYears, classrooms, enrollments, guardians, studentGuardians, students } from "@/lib/db/schema";
import type { ActiveSchoolMembership } from "@/lib/auth/authorization";

export type StudentListRow = {
  id: string;
  /** The school's admission number for the effective enrollment, not the person's. */
  admissionNumber: string | null;
  studentNumber: string;
  firstName: string;
  lastName: string;
  status: typeof enrollments.$inferSelect.status | null;
  /** Present only on a closed enrollment; null while it is running. */
  closureReason: typeof enrollments.$inferSelect.closureReason;
  classroomName: string | null;
  academicYearName: string | null;
  guardianName: string | null;
  guardianMobile: string | null;
};

export async function listStudents(options: { headers: Headers; filters?: Partial<StudentListFilter> }) {
  const context = await requireStudentReadAccess(options.headers);
  return listStudentsForContext(context, studentListFilterSchema.parse(options.filters ?? {}));
}

export async function listStudentsForContext(context: ActiveSchoolMembership, filters: StudentListFilter) {
  const db = getDb();
  const studentTerm = filters.name ?? filters.search;
  const namePattern = studentTerm ? `%${studentTerm}%` : undefined;
  const admissionPattern = filters.admission ? `%${filters.admission}%` : undefined;
  const guardianPattern = filters.guardian ? `%${filters.guardian}%` : undefined;

  // One row per student, and which row depends on what the list is showing:
  // - normally the *running* enrollment (a student may hold an active row in more than
  //   one year, so the latest start wins and one student never repeats);
  // - when the operator filters to CLOSED, there is no running row to show, so the
  //   latest closed row is the one whose status, reason, class and year are displayed.
  const effectiveEnrollment = db.selectDistinctOn([enrollments.studentId], {
    studentId: enrollments.studentId,
    id: enrollments.id,
    classroomId: enrollments.classroomId,
    academicYearId: enrollments.academicYearId,
    admissionNumber: enrollments.admissionNumber,
    status: enrollments.status,
    closureReason: enrollments.closureReason,
  }).from(enrollments).where(and(
    eq(enrollments.schoolId, context.schoolId),
    // A closure-reason filter only makes sense among closed rows, so asking for a reason
    // without a status selects closed enrollments rather than returning nothing.
    eq(enrollments.status, filters.status ?? (filters.closureReason ? "CLOSED" : "ACTIVE")),
    filters.classroomId ? eq(enrollments.classroomId, filters.classroomId) : undefined,
    filters.academicYearId ? eq(enrollments.academicYearId, filters.academicYearId) : undefined,
  )).orderBy(asc(enrollments.studentId), desc(enrollments.startDate)).as("effective_enrollment");

  const guardianJoinConditions = and(
    eq(studentGuardians.studentId, students.id),
    eq(studentGuardians.schoolId, context.schoolId),
    eq(studentGuardians.isPrimary, true),
  );
  const guardianFilter = guardianPattern ? or(ilike(guardians.firstName, guardianPattern), ilike(guardians.lastName, guardianPattern)) : undefined;
  const enrollmentFilterRequested = Boolean(filters.classroomId || filters.academicYearId || filters.unenrolled);
  // The roster is this school's: every listed student is one the school has enrolled.
  // The status and reason narrow *the enrollment the row displays* rather than any
  // enrollment the person has ever held, so the badge in each row always explains the
  // filter that selected it — a student closed in 1404 does not appear under a 1405
  // "active" filter merely because they were active once.
  const conditions = and(
    sql`exists (select 1 from ${enrollments} e where e.student_id = ${students.id} and e.school_id = ${context.schoolId})`,
    filters.status || filters.closureReason ? sql`${effectiveEnrollment.id} is not null` : undefined,
    filters.closureReason ? eq(effectiveEnrollment.closureReason, filters.closureReason) : undefined,
    namePattern ? or(ilike(students.firstName, namePattern), ilike(students.lastName, namePattern)) : undefined,
    admissionPattern ? ilike(effectiveEnrollment.admissionNumber, admissionPattern) : undefined,
    enrollmentFilterRequested
      ? filters.unenrolled
        ? sql`${effectiveEnrollment.id} is null`
        : sql`${effectiveEnrollment.id} is not null`
      : undefined,
    guardianFilter,
  );

  const [rows, totals] = await Promise.all([
    db.select({
      student: students,
      effectiveAdmissionNumber: effectiveEnrollment.admissionNumber,
      effectiveStatus: effectiveEnrollment.status,
      effectiveClosureReason: effectiveEnrollment.closureReason,
      classroomName: classrooms.name,
      academicYearName: schoolAcademicYears.name,
      guardianFirstName: guardians.firstName,
      guardianLastName: guardians.lastName,
      guardianMobile: guardians.normalizedMobile,
    }).from(students)
      .leftJoin(effectiveEnrollment, eq(effectiveEnrollment.studentId, students.id))
      .leftJoin(classrooms, and(eq(classrooms.id, effectiveEnrollment.classroomId), eq(classrooms.schoolId, context.schoolId)))
      .leftJoin(schoolAcademicYears, and(eq(schoolAcademicYears.id, effectiveEnrollment.academicYearId), eq(schoolAcademicYears.schoolId, context.schoolId)))
      .leftJoin(studentGuardians, guardianJoinConditions)
      .leftJoin(guardians, and(eq(guardians.id, studentGuardians.guardianId), eq(guardians.schoolId, context.schoolId), eq(guardians.status, "ACTIVE")))
      .where(conditions)
      .orderBy(...orderFor(filters.sort, filters.dir, effectiveEnrollment))
      .limit(filters.pageSize)
      .offset((filters.page - 1) * filters.pageSize),
    db.select({ total: count() }).from(students)
      .leftJoin(effectiveEnrollment, eq(effectiveEnrollment.studentId, students.id))
      .leftJoin(studentGuardians, guardianJoinConditions)
      .leftJoin(guardians, and(eq(guardians.id, studentGuardians.guardianId), eq(guardians.schoolId, context.schoolId), eq(guardians.status, "ACTIVE")))
      .where(conditions),
  ]);

  return {
    rows: rows.map((row): StudentListRow => ({
      id: row.student.id,
      admissionNumber: (row as { effectiveAdmissionNumber?: string | null }).effectiveAdmissionNumber ?? null,
      studentNumber: row.student.studentNumber,
      firstName: row.student.firstName,
      lastName: row.student.lastName,
      status: (row as { effectiveStatus?: StudentListRow["status"] }).effectiveStatus ?? null,
      closureReason: (row as { effectiveClosureReason?: StudentListRow["closureReason"] }).effectiveClosureReason ?? null,
      classroomName: row.classroomName,
      academicYearName: row.academicYearName,
      guardianName: row.guardianFirstName && row.guardianLastName ? `${row.guardianFirstName} ${row.guardianLastName}` : null,
      guardianMobile: context.role === "SCHOOL_ADMIN" ? maskMobile(row.guardianMobile) : null,
    })),
    total: Number(totals[0]?.total ?? 0),
    page: filters.page,
    pageSize: filters.pageSize,
  };
}

/**
 * Sort columns are whitelisted by the filter schema, so this maps a validated
 * key to a SQL column and never interpolates unsanitized input. `students.id`
 * is always the final tiebreaker so pagination cannot drop or repeat a row.
 */
function orderFor(
  sort: StudentListFilter["sort"],
  dir: StudentListFilter["dir"],
  // The admission number and status are the *enrollment's* now, so ordering by them
  // reaches into the effective-enrollment subquery the caller built.
  enrollment: { admissionNumber: unknown; status: unknown },
) {
  const direction = dir === "desc" ? desc : asc;
  switch (sort) {
    case "admission": return [direction(enrollment.admissionNumber as never), asc(students.id)];
    case "classroom": return [direction(classrooms.name), asc(students.lastName), asc(students.id)];
    case "guardian": return [direction(guardians.lastName), asc(students.lastName), asc(students.id)];
    case "status": return [direction(enrollment.status as never), asc(students.lastName), asc(students.id)];
    default: return [direction(students.lastName), direction(students.firstName), asc(students.id)];
  }
}

export async function getStudent(options: { headers: Headers; studentId: string }) {
  const context = await requireStudentManagementAccess(options.headers);
  return getStudentForContext(context, options.studentId);
}

export async function getStudentForContext(context: ActiveSchoolMembership, studentId: string) {
  // Tenancy is proven by an enrollment: this school may open a student it has enrolled.
  const [row] = await getDb()
    .select({ student: students })
    .from(students)
    .innerJoin(enrollments, and(eq(enrollments.studentId, students.id), eq(enrollments.schoolId, context.schoolId)))
    .where(eq(students.id, studentId))
    .limit(1);
  if (!row) throw new Error("Student not found.");
  return row.student;
}

export async function listStudentGuardiansForContext(context: ActiveSchoolMembership, studentId: string) {
  return getDb().select({ relationship: studentGuardians, guardian: guardians }).from(studentGuardians)
    .innerJoin(guardians, and(eq(guardians.id, studentGuardians.guardianId), eq(guardians.schoolId, context.schoolId)))
    .where(and(eq(studentGuardians.schoolId, context.schoolId), eq(studentGuardians.studentId, studentId)))
    .orderBy(desc(studentGuardians.isPrimary), asc(guardians.lastName), asc(guardians.firstName));
}

export async function listStudentEnrollmentsForContext(context: ActiveSchoolMembership, studentId: string) {
  return getDb().select({ enrollment: enrollments, classroom: classrooms, academicYear: schoolAcademicYears }).from(enrollments)
    .innerJoin(classrooms, and(eq(classrooms.id, enrollments.classroomId), eq(classrooms.schoolId, context.schoolId)))
    .innerJoin(schoolAcademicYears, and(eq(schoolAcademicYears.id, enrollments.academicYearId), eq(schoolAcademicYears.schoolId, context.schoolId)))
    .where(and(eq(enrollments.schoolId, context.schoolId), eq(enrollments.studentId, studentId)))
    .orderBy(desc(enrollments.startDate));
}

export async function listEffectiveClassroomStudentsForContext(
  context: ActiveSchoolMembership,
  input: { classroomId: string; businessDate: string },
  executor: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
) {
  const parsed = rosterSchema.parse(input);
  const db = executor;
  const conditions = and(
    eq(enrollments.schoolId, context.schoolId),
    eq(enrollments.classroomId, parsed.classroomId),
    eq(enrollments.status, "ACTIVE"),
    lte(enrollments.startDate, parsed.businessDate),
    or(isNull(enrollments.endDate), gt(enrollments.endDate, parsed.businessDate)),
  );

  if (context.role === "TEACHER") {
    await assertTeacherCanReadClassroom(context, db, parsed.classroomId);
  }

  return db.select({
    enrollment: enrollments,
    student: students,
    classroom: classrooms,
  }).from(enrollments).innerJoin(students, eq(students.id, enrollments.studentId))
    .innerJoin(classrooms, and(eq(classrooms.id, enrollments.classroomId), eq(classrooms.schoolId, context.schoolId), eq(classrooms.status, "ACTIVE")))
    .where(conditions)
    .orderBy(asc(students.lastName), asc(students.firstName), asc(enrollments.admissionNumber));
}
