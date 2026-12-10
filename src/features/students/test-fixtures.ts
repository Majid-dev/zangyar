import { getDb } from "@/lib/db";
import { enrollments, students } from "@/lib/db/schema";

/**
 * A person who may exist before or after the separation.
 *
 * Tests that need a student should say which half they mean: `insertStudentIdentity`
 * creates the global person, and `insertEnrollment` attaches a school's registration to
 * them. Before this phase a single row was both; the helpers make the new split explicit
 * at every call site instead of hiding it behind a default.
 */
type Db = ReturnType<typeof getDb>;

/**
 * Random decimal digits, for a fixture identifier that must not collide.
 *
 * A UUID's hex characters are not digits: a helper that strips `a`–`f` leaves roughly five
 * usable digits padded with zeros, so two suites running together could mint the same
 * national ID. This draws from the same source without discarding entropy.
 */
export function randomDigitString(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => String(byte % 10)).join("");
}

export function insertStudentIdentity(
  input: {
    id?: string;
    studentNumber: string;
    firstName: string;
    lastName: string;
    nationalId: string;
    birthDate: string;
    fatherName?: string | null;
    gender?: "MALE" | "FEMALE" | null;
  },
  db: Db = getDb(),
) {
  return db.insert(students).values({
    id: input.id,
    studentNumber: input.studentNumber,
    firstName: input.firstName,
    lastName: input.lastName,
    fatherName: input.fatherName ?? null,
    gender: input.gender ?? null,
    nationalId: input.nationalId,
    birthDate: input.birthDate,
  }).returning();
}

export function insertEnrollment(
  input: {
    schoolId: string;
    studentId: string;
    admissionNumber: string;
    academicYearId: string;
    classroomId: string;
    startDate: string;
    endDate?: string | null;
    status?: "ACTIVE" | "CLOSED";
    closureReason?: "TRANSFERRED" | "DROPPED_OUT" | "GRADUATED" | "CANCELLED" | "COMPLETED" | null;
  },
  db: Db = getDb(),
) {
  return db.insert(enrollments).values({
    schoolId: input.schoolId,
    studentId: input.studentId,
    admissionNumber: input.admissionNumber,
    academicYearId: input.academicYearId,
    classroomId: input.classroomId,
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    status: input.status ?? "ACTIVE",
    // A closed fixture without a reason would be refused by the database check, so the
    // helper mirrors the service: closing always names a reason.
    closureReason: input.status === "CLOSED" ? input.closureReason ?? "COMPLETED" : input.closureReason ?? null,
  }).returning();
}
