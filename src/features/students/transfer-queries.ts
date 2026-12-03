import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { classrooms, enrollments, grades, schoolAcademicYears, schools, students } from "@/lib/db/schema";

import { requireStudentManagementAccess } from "./policy";
import { transferLookupSchema } from "./schema";

/** The source school's registration, reduced to the Phase 8 approved fields. */
type TransferPriorEnrollment = {
  schoolName: string;
  academicYearName: string;
  academicYearCode: string;
  gradeName: string | null;
  classroomName: string;
  startDate: string;
  endDate: string | null;
  closureReason: "TRANSFERRED" | "DROPPED_OUT" | "GRADUATED" | "CANCELLED" | "COMPLETED" | null;
};

/**
 * The approved transfer summary a destination school may read.
 *
 * Every field here is on the Phase 8 visibility list: identity, the source school's
 * *name*, the year, grade, classroom, dates, and closure reason. Guardians, attendance,
 * teacher notes, internal notes, audit rows, and any other school-owned record are absent
 * by construction — they are never selected, so no caller or response shape can widen the
 * set by accident.
 */
export type TransferSummary =
  | { found: false; student: null; priorEnrollment: null; eligibleForEnrollment: false }
  | {
      found: true;
      student: {
        id: string;
        studentNumber: string;
        nationalId: string;
        firstName: string;
        lastName: string;
        fatherName: string | null;
        gender: "MALE" | "FEMALE" | null;
        birthDate: string;
      };
      priorEnrollment: TransferPriorEnrollment | null;
      eligibleForEnrollment: boolean;
    };



export async function lookupTransferSummary(options: { headers: Headers; input: unknown }): Promise<TransferSummary> {
  const context = await requireStudentManagementAccess(options.headers);
  const input = transferLookupSchema.parse(options.input);
  const db = getDb();

  const [person] = await db.select({
    id: students.id,
    studentNumber: students.studentNumber,
    nationalId: students.nationalId,
    firstName: students.firstName,
    lastName: students.lastName,
    fatherName: students.fatherName,
    gender: students.gender,
    birthDate: students.birthDate,
  }).from(students)
    .where(input.kind === "nationalId" ? eq(students.nationalId, input.value) : eq(students.studentNumber, input.value))
    .limit(1);

  if (!person) return { found: false as const, student: null, priorEnrollment: null, eligibleForEnrollment: false };

  // The person's enrollment history, newest first, with the school and its year. This is
  // one query so the "is anything still running" answer and the summary row come from the
  // same snapshot rather than two reads that could disagree.
  const history = await db.select({
    id: enrollments.id,
    schoolId: enrollments.schoolId,
    schoolName: schools.name,
    status: enrollments.status,
    closureReason: enrollments.closureReason,
    startDate: enrollments.startDate,
    endDate: enrollments.endDate,
    academicYearName: schoolAcademicYears.name,
    academicYearCode: schoolAcademicYears.code,
    globalAcademicYearId: schoolAcademicYears.globalAcademicYearId,
    classroomName: classrooms.name,
    gradeName: grades.name,
  }).from(enrollments)
    .innerJoin(schools, eq(schools.id, enrollments.schoolId))
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, enrollments.academicYearId),
      eq(schoolAcademicYears.schoolId, enrollments.schoolId),
    ))
    .innerJoin(classrooms, and(eq(classrooms.id, enrollments.classroomId), eq(classrooms.schoolId, enrollments.schoolId)))
    .leftJoin(grades, and(eq(grades.id, classrooms.gradeId), eq(grades.schoolId, enrollments.schoolId)))
    .where(eq(enrollments.studentId, person.id))
    .orderBy(desc(enrollments.startDate));

  const running = history.filter((row) => row.status === "ACTIVE");
  // A destination may enroll only when nobody is still running — a running row at this
  // school is a duplicate this school can see, and a running row elsewhere is a transfer
  // whose source has not closed yet. Neither is fixable by the destination, and naming
  // this school's own row is safe while naming another's is not, so the flag is the only
  // cross-school fact exposed.
  const eligibleForEnrollment = running.length === 0;

  const atOtherSchool = history.find((row) => row.schoolId !== context.schoolId);
  const prior = atOtherSchool ?? history[0] ?? null;

  return {
    found: true as const,
    student: person,
    priorEnrollment: prior ? {
      schoolName: prior.schoolName,
      academicYearName: prior.academicYearName,
      academicYearCode: prior.academicYearCode,
      gradeName: prior.gradeName,
      classroomName: prior.classroomName,
      startDate: prior.startDate,
      endDate: prior.endDate,
      closureReason: prior.closureReason,
    } : null,
    eligibleForEnrollment,
  };
}
