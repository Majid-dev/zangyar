import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import type { ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { schoolAcademicYears, classrooms, enrollments, guardians, studentGuardians, students } from "@/lib/db/schema";

import { acceptsEnrollments } from "@/features/academics/policy";
import { requireStudentManagementAccess } from "./policy";
import { assertNoActiveEnrollmentElsewhere, resolveGlobalYearId } from "./enrollment-integrity";
import { normalizeMobile } from "./normalization";
import {
  closeEnrollmentSchema,
  createEnrollmentSchema,
  createAndLinkGuardianSchema,
  createGuardianSchema,
  createStudentSchema,
  linkGuardianSchema,
  registerStudentSchema,
  registerStudentWorkflowSchema,
  registrationIdentifiersSchema,
  studentLookupSchema,
  transitionGuardianSchema,
  transferEnrollmentSchema,
  updateGuardianSchema,
  updateStudentGuardianSchema,
  updateStudentSchema,
  type CloseEnrollmentInput,
  type CreateAndLinkGuardianInput,
  type CreateEnrollmentInput,
  type CreateGuardianInput,
  type CreateStudentInput,
  type LinkGuardianInput,
  type RegisterStudentInput,
  type RegisterStudentWorkflowInput,
  type StudentLookupInput,
  type TransitionGuardianInput,
  type TransferEnrollmentInput,
  type UpdateGuardianInput,
  type UpdateStudentGuardianInput,
  type UpdateStudentInput,
} from "./schema";

import { fieldConflictFromConstraint } from "@/lib/actions/conflict";
import { postgresErrorCode, postgresErrorDetail, UNIQUE_VIOLATION, EXCLUSION_VIOLATION } from "@/lib/db/errors";

function databaseConflict(error: unknown, fallback: string): never {
  if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
    const refusal = fieldConflictFromConstraint(postgresErrorDetail(error), STUDENT_IDENTITY_CONSTRAINTS);
    if (refusal) throw refusal;
    throw new Error("A record with these unique values already exists.");
  }
  if (postgresErrorCode(error) === EXCLUSION_VIOLATION) {
    throw new Error("Enrollment dates overlap an existing enrollment.");
  }
  throw error instanceof Error ? error : new Error(fallback);
}

/**
 * The unique rules a student write can meet, and the field each one blames.
 *
 * The two platform-wide indexes are listed first because they are the rules the
 * registration form can actually avoid: an operator typing a student number that
 * already exists anywhere should be told it belongs to that field, not handed a
 * banner. `(school_id, id)` exists only to support the composite foreign keys and
 * a violation of it is a bug, so it is deliberately absent and falls through to
 * the generic conflict sentence.
 */
const STUDENT_IDENTITY_CONSTRAINTS = {
  students_student_number_unique: { field: "studentNumber", message: "This student number is already used." },
  students_national_id_unique: { field: "nationalId", message: "This national ID is already registered." },
  enrollments_school_year_admission_unique: { field: "admissionNumber", message: "This admission number is already used in this academic year." },
} as const;

async function assertEnrollmentResources(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], schoolId: string, input: { studentId: string; academicYearId: string; classroomId: string }) {
  // The student is a global identity; whether they may be enrolled here is decided by
  // this school's own enrollment, not by a status column on the person. An active
  // enrollment in the same year is what would block a second one, and the overlap rule
  // and the range constraint already state that.
  const [student] = await tx.select().from(students).where(eq(students.id, input.studentId)).limit(1);
  if (!student) throw new Error("Student is not available for enrollment.");

  const [academicYear] = await tx.select().from(schoolAcademicYears).where(and(eq(schoolAcademicYears.id, input.academicYearId), eq(schoolAcademicYears.schoolId, schoolId))).limit(1);
  // A year accepts students while it is not activated or running; both closed states
  // refuse. The rule lives in the academics policy so the enrollment service, the
  // pickers that offer years, and any future caller ask one question.
  if (!academicYear || !acceptsEnrollments(academicYear.status)) throw new Error("Only an active academic year is available for enrollment.");

  const [classroom] = await tx.select().from(classrooms).where(and(eq(classrooms.id, input.classroomId), eq(classrooms.schoolId, schoolId))).limit(1);
  if (!classroom || classroom.status === "ARCHIVED" || classroom.academicYearId !== academicYear.id) throw new Error("Classroom is not available in this academic year.");

  return { student, academicYear, classroom };
}

async function assertNoEnrollmentOverlap(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], schoolId: string, input: { studentId: string; academicYearId: string; startDate: string; endDate: string | null; excludeId?: string }) {
  const candidates = await tx.select({ id: enrollments.id, startDate: enrollments.startDate, endDate: enrollments.endDate }).from(enrollments).where(and(
    eq(enrollments.schoolId, schoolId),
    eq(enrollments.studentId, input.studentId),
    eq(enrollments.academicYearId, input.academicYearId),
    input.excludeId ? undefined : eq(enrollments.status, "ACTIVE"),
    input.excludeId ? undefined : undefined,
    input.excludeId ? undefined : undefined,
    input.excludeId ? undefined : undefined,
  ));

  if (candidates.some((candidate) => candidate.id !== input.excludeId && input.startDate < (candidate.endDate ?? "9999-12-31") && candidate.startDate < (input.endDate ?? "9999-12-31"))) {
    throw new Error("Enrollment dates overlap an existing enrollment.");
  }
}

async function operationalContext(headers: Headers) {
  return requireStudentManagementAccess(headers);
}

/**
 * Prove this school may act on a person it does not own.
 *
 * Student identity is global now, so the identity row carries no `schoolId` to filter on.
 * Tenancy is instead proven by an enrollment: a school may edit a student it has enrolled
 * and no other. `restrict` deletes mean an enrollment outlives a school's normal life, so
 * this is also the historical-access check.
 */
async function assertStudentEnrolledAtSchool(
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  schoolId: string,
  studentId: string,
) {
  const [row] = await tx.select({ id: enrollments.id }).from(enrollments)
    .where(and(eq(enrollments.studentId, studentId), eq(enrollments.schoolId, schoolId)))
    .limit(1);
  if (!row) throw new Error("Student not found.");
}


/**
 * Resolve an operator's identifier to a person, without saying more than the workflow
 * needs.
 *
 * Two things are deliberately absent from the response. The first is anything about a
 * person this school has never enrolled: the answer says "found" and returns nothing
 * else, so a school cannot use the registration form to read another school's student
 * record. The second is the identity payload itself for a person it *has* enrolled —
 * the workflow receives the id and re-reads the row through its own tenancy check, so
 * there is exactly one place that decides whether this school may see a person.
 */
export async function lookupStudentForRegistration(options: { headers: Headers; input: StudentLookupInput }) {
  const context = await operationalContext(options.headers);
  return lookupStudentForContext(context, options.input);
}

export async function lookupStudentForContext(context: ActiveSchoolMembership, rawInput: StudentLookupInput) {
  const input = studentLookupSchema.parse(rawInput);
  const [row] = await getDb().select({
    id: students.id,
    studentNumber: students.studentNumber,
    nationalId: students.nationalId,
  }).from(students)
    .where(input.kind === "nationalId" ? eq(students.nationalId, input.value) : eq(students.studentNumber, input.value))
    .limit(1);

  if (!row) return { found: false as const };

  // Whether this school may see the person is decided by its own enrollment, not by the
  // platform-unique identifier that found them. A match it has never enrolled is
  // reported as found but empty, and the create path will refuse rather than let the
  // wizard edit a stranger.
  const [membership] = await getDb().select({ id: enrollments.id }).from(enrollments)
    .where(and(eq(enrollments.studentId, row.id), eq(enrollments.schoolId, context.schoolId)))
    .limit(1);

  if (!membership) return { found: true as const, visible: false as const };

  const [identity] = await getDb().select({
    id: students.id,
    studentNumber: students.studentNumber,
    nationalId: students.nationalId,
    firstName: students.firstName,
    lastName: students.lastName,
    fatherName: students.fatherName,
    gender: students.gender,
    birthDate: students.birthDate,
  }).from(students).where(eq(students.id, row.id)).limit(1);

  const history = await getDb().select({
    id: enrollments.id,
    admissionNumber: enrollments.admissionNumber,
    academicYearId: enrollments.academicYearId,
    classroomId: enrollments.classroomId,
    status: enrollments.status,
    closureReason: enrollments.closureReason,
    startDate: enrollments.startDate,
    endDate: enrollments.endDate,
  }).from(enrollments)
    .where(and(eq(enrollments.studentId, row.id), eq(enrollments.schoolId, context.schoolId)))
    .orderBy(desc(enrollments.startDate));

  return { found: true as const, visible: true as const, student: identity, enrollments: history };
}

/**
 * Answer the one question the workflow must settle before it writes: do the two typed
 * identifiers name the same person, two different people, or nobody?
 *
 * - `none` — neither identifier exists; the operator creates a new identity.
 * - `existing` — a person matches; reuse that person.
 * - `conflict` — each identifier names a *different* person; refuse, because merging
 *   them would silently attach one family's record to another's.
 *
 * Matching is exact on the normalized values, so this answers about the platform rather
 * than about the school. That is the point: a pre-existing identity is what must be
 * reused even when this school has never enrolled it.
 */
export async function resolveRegistrationIdentity(options: { headers: Headers; input: { nationalId: string; studentNumber: string } }) {
  await operationalContext(options.headers);
  const parsed = registrationIdentifiersSchema.parse(options.input);
  const db = getDb();
  const [byNationalId] = await db.select({ id: students.id }).from(students).where(eq(students.nationalId, parsed.nationalId)).limit(1);
  const [byStudentNumber] = await db.select({ id: students.id }).from(students).where(eq(students.studentNumber, parsed.studentNumber)).limit(1);

  if (byNationalId && byStudentNumber && byNationalId.id !== byStudentNumber.id) {
    return { kind: "conflict" as const, nationalIdStudentId: byNationalId.id, studentNumberStudentId: byStudentNumber.id };
  }
  if (byNationalId) return { kind: "existing" as const, studentId: byNationalId.id, matchedBy: "nationalId" as const };
  if (byStudentNumber) return { kind: "existing" as const, studentId: byStudentNumber.id, matchedBy: "studentNumber" as const };
  return { kind: "none" as const };
}

/**
 * The lookup-first registration. Identity is resolved before anything is written:
 *
 * - nobody matches -> a new global identity is created from the supplied payload;
 * - one person matches -> that identity is reused, never re-created;
 * - the two identifiers name different people -> refused with a data-conflict sentence;
 * - an existing person already has a running enrollment in this school year -> refused
 *   with the enrollment it would have duplicated.
 *
 * The person is never edited on this path. Reuse registers schooling against an
 * identity whose name and birth date are already somebody else's fact; a correction
 * belongs to the explicit student-edit operation, not to a registration form.
 */
export async function registerStudentWithLookup(options: { headers: Headers; input: RegisterStudentWorkflowInput }) {
  const context = await operationalContext(options.headers);
  const input = registerStudentWorkflowSchema.parse(options.input);
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [byNationalId] = await tx.select({ id: students.id }).from(students).where(eq(students.nationalId, input.nationalId)).limit(1);
      const [byStudentNumber] = await tx.select({ id: students.id }).from(students).where(eq(students.studentNumber, input.studentNumber)).limit(1);

      // Two identifiers, two people: refuse before writing anything. This is the one
      // outcome that must never be resolved by guessing which identifier is "right".
      if (byNationalId && byStudentNumber && byNationalId.id !== byStudentNumber.id) {
        throw new Error("The national ID and student number belong to different students.");
      }

      const matchedId = (byNationalId ?? byStudentNumber)?.id ?? null;
      let student: typeof students.$inferSelect;

      if (matchedId) {
        // Reuse. The identity is platform-global, so a person enrolled only at another
        // school is a legitimate *destination* of a transfer — allowed precisely when the
        // source enrollment is already closed, which the platform-wide check below
        // enforces under a student-year lock. A running enrollment anywhere refuses here.
        // No silent overwrite: submitted names are ignored on this path.
        [student] = await tx.select().from(students).where(eq(students.id, matchedId)).limit(1);
      } else {
        if (!input.student) throw new Error("Student identity details are required for a new student.");
        [student] = await tx.insert(students).values({
          studentNumber: input.studentNumber,
          nationalId: input.nationalId,
          firstName: input.student.firstName,
          lastName: input.student.lastName,
          fatherName: input.student.fatherName ?? null,
          gender: input.student.gender ?? null,
          birthDate: input.student.birthDate,
        }).returning();
      }

      // The platform-wide invariant, under a student-year advisory lock: no other running
      // enrollment in the same global year, at this school or any other. Taking the lock
      // before the check is what makes it safe under concurrency.
      const globalAcademicYearId = await resolveGlobalYearId(tx, context.schoolId, input.enrollment.academicYearId);
      await assertNoActiveEnrollmentElsewhere(tx, { studentId: student.id, schoolId: context.schoolId, globalAcademicYearId });

      await assertEnrollmentResources(tx, context.schoolId, { studentId: student.id, academicYearId: input.enrollment.academicYearId, classroomId: input.enrollment.classroomId });
      await validateEnrollmentDates(tx, context.schoolId, input.enrollment);
      await assertNoEnrollmentOverlap(tx, context.schoolId, { studentId: student.id, academicYearId: input.enrollment.academicYearId, startDate: input.enrollment.startDate, endDate: input.enrollment.endDate });

      const linkedGuardians: Array<typeof studentGuardians.$inferSelect> = [];
      for (const entry of input.guardians) {
        let guardian: typeof guardians.$inferSelect | undefined;
        const normalizedMobile = normalizeMobile(entry.normalizedMobile);
        if (normalizedMobile) {
          [guardian] = await tx.select().from(guardians).where(and(eq(guardians.schoolId, context.schoolId), eq(guardians.normalizedMobile, normalizedMobile), eq(guardians.status, "ACTIVE"))).limit(1);
        }
        if (!guardian) {
          [guardian] = await tx.insert(guardians).values({ schoolId: context.schoolId, firstName: entry.firstName, lastName: entry.lastName, normalizedMobile, email: entry.email }).returning();
        } else {
          const changes = { email: guardian.email ?? entry.email ?? undefined, updatedAt: new Date() };
          [guardian] = await tx.update(guardians).set(changes).where(and(eq(guardians.id, guardian.id), eq(guardians.schoolId, context.schoolId))).returning();
        }
        const [relationship] = await tx.insert(studentGuardians).values({ schoolId: context.schoolId, studentId: student.id, guardianId: guardian.id, relationshipType: entry.relationshipType, isPrimary: entry.isPrimary, receivesSms: entry.receivesSms, isEmergency: entry.isEmergency }).returning();
        linkedGuardians.push(relationship);
      }

      const [enrollment] = await tx.insert(enrollments).values({
        schoolId: context.schoolId,
        studentId: student.id,
        admissionNumber: input.enrollment.admissionNumber,
        academicYearId: input.enrollment.academicYearId,
        classroomId: input.enrollment.classroomId,
        startDate: input.enrollment.startDate,
        endDate: input.enrollment.endDate ?? null,
      }).returning();

      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: matchedId ? "STUDENT_REGISTERED_EXISTING" : "STUDENT_REGISTERED",
        entityType: "STUDENT",
        entityId: student.id,
        metadata: { reusedIdentity: Boolean(matchedId), guardianCount: linkedGuardians.length, enrollmentId: enrollment.id },
      });
      return { student, guardians: linkedGuardians, enrollment, reusedIdentity: Boolean(matchedId) };
    });
  } catch (error) {
    return databaseConflict(error, "Student registration could not be completed.");
  }
}

export async function registerStudent(options: { headers: Headers; input: RegisterStudentInput }) {
  const context = await operationalContext(options.headers);
  const input = registerStudentSchema.parse(options.input);
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [student] = await tx.insert(students).values({
        studentNumber: input.student.studentNumber,
        firstName: input.student.firstName,
        lastName: input.student.lastName,
        fatherName: input.student.fatherName ?? null,
        gender: input.student.gender ?? null,
        nationalId: input.student.nationalId,
        birthDate: input.student.birthDate,
      }).returning();

      const linkedGuardians: Array<typeof studentGuardians.$inferSelect> = [];
      for (const entry of input.guardians) {
        let guardian: typeof guardians.$inferSelect | undefined;
        const normalizedMobile = normalizeMobile(entry.normalizedMobile);
        if (normalizedMobile) {
          [guardian] = await tx.select().from(guardians).where(and(eq(guardians.schoolId, context.schoolId), eq(guardians.normalizedMobile, normalizedMobile), eq(guardians.status, "ACTIVE"))).limit(1);
        }
        if (!guardian) {
          [guardian] = await tx.insert(guardians).values({ schoolId: context.schoolId, firstName: entry.firstName, lastName: entry.lastName, normalizedMobile, email: entry.email }).returning();
        } else {
          // Keep matching sibling contact stable. Fill missing optional details,
          // but do not overwrite an existing contact with a different name/email.
          const changes = {
            email: guardian.email ?? entry.email ?? undefined,
            updatedAt: new Date(),
          };
          [guardian] = await tx.update(guardians).set(changes).where(and(eq(guardians.id, guardian.id), eq(guardians.schoolId, context.schoolId))).returning();
        }
        const [relationship] = await tx.insert(studentGuardians).values({ schoolId: context.schoolId, studentId: student.id, guardianId: guardian.id, relationshipType: entry.relationshipType, isPrimary: entry.isPrimary, receivesSms: entry.receivesSms, isEmergency: entry.isEmergency }).returning();
        linkedGuardians.push(relationship);
      }

      let enrollment: typeof enrollments.$inferSelect | null = null;
      if (input.enrollment) {
        await assertEnrollmentResources(tx, context.schoolId, { studentId: student.id, academicYearId: input.enrollment.academicYearId, classroomId: input.enrollment.classroomId });
        await validateEnrollmentDates(tx, context.schoolId, input.enrollment);
        await assertNoEnrollmentOverlap(tx, context.schoolId, { studentId: student.id, academicYearId: input.enrollment.academicYearId, startDate: input.enrollment.startDate, endDate: input.enrollment.endDate });
        // A brand-new identity cannot already hold a running enrollment, but the lock is
        // taken anyway so a concurrent registration of the same person is serialized.
        const globalAcademicYearId = await resolveGlobalYearId(tx, context.schoolId, input.enrollment.academicYearId);
        await assertNoActiveEnrollmentElsewhere(tx, { studentId: student.id, schoolId: context.schoolId, globalAcademicYearId });
        [enrollment] = await tx.insert(enrollments).values({ schoolId: context.schoolId, studentId: student.id, ...input.enrollment }).returning();
      }

      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "STUDENT_REGISTERED", entityType: "STUDENT", entityId: student.id, metadata: { guardianCount: linkedGuardians.length, enrollmentId: enrollment?.id ?? null } });
      return { student, guardians: linkedGuardians, enrollment };
    });
  } catch (error) {
    return databaseConflict(error, "Student registration could not be completed.");
  }
}

export async function createStudent(options: { headers: Headers; input: CreateStudentInput }) {
  const context = await operationalContext(options.headers);
  const input = createStudentSchema.parse(options.input);
  const db = getDb();
  try {
    return await db.transaction(async (tx) => {
      const [student] = await tx.insert(students).values({
        studentNumber: input.studentNumber,
        firstName: input.firstName,
        lastName: input.lastName,
        fatherName: input.fatherName ?? null,
        gender: input.gender ?? null,
        nationalId: input.nationalId,
        birthDate: input.birthDate,
      }).returning();
      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "STUDENT_CREATED", entityType: "STUDENT", entityId: student.id, metadata: { studentNumber: student.studentNumber } });
      return student;
    });
  } catch (error) { return databaseConflict(error, "Student could not be created."); }
}

export async function updateStudent(options: { headers: Headers; input: UpdateStudentInput }) {
  const context = await operationalContext(options.headers);
  const input = updateStudentSchema.parse(options.input);
  const { studentId, ...changes } = input;
  try {
    return await getDb().transaction(async (tx) => {
      // The identity row is no longer school-owned, so tenancy is proven by an
      // enrollment: this school may edit a person it has enrolled, and no other.
      await assertStudentEnrolledAtSchool(tx, context.schoolId, studentId);
      const [student] = await tx.update(students).set({
        ...changes,
        updatedAt: new Date(),
      }).where(eq(students.id, studentId)).returning();
      if (!student) throw new Error("Student not found.");
      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "STUDENT_UPDATED", entityType: "STUDENT", entityId: student.id });
      return student;
    });
  } catch (error) { return databaseConflict(error, "Student could not be updated."); }
}

export async function closeEnrollment(options: { headers: Headers; input: CloseEnrollmentInput }) {
  const context = await operationalContext(options.headers);
  const input = closeEnrollmentSchema.parse(options.input);
  return getDb().transaction(async (tx) => {
    const [current] = await tx.select().from(enrollments).where(and(eq(enrollments.id, input.enrollmentId), eq(enrollments.schoolId, context.schoolId))).limit(1);
    // Closing a closed enrollment is not reopening it and not re-stamping it: the first
    // decision is the record. A returning student gets a new enrollment instead.
    if (!current) throw new Error("Enrollment not found.");
    if (current.status === "CLOSED") throw new Error("This enrollment is already closed.");
    if (input.endDate <= current.startDate) throw new Error("Enrollment end date must be after its start date.");
    const [enrollment] = await tx.update(enrollments).set({
      endDate: input.endDate,
      status: "CLOSED",
      closureReason: input.closureReason,
      updatedAt: new Date(),
    }).where(and(eq(enrollments.id, input.enrollmentId), eq(enrollments.schoolId, context.schoolId))).returning();
    await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "ENROLLMENT_CLOSED", entityType: "ENROLLMENT", entityId: enrollment.id, metadata: { endDate: enrollment.endDate, closureReason: enrollment.closureReason } });
    return enrollment;
  });
}

export async function createGuardian(options: { headers: Headers; input: CreateGuardianInput }) {
  const context = await operationalContext(options.headers);
  const input = createGuardianSchema.parse(options.input);
  try {
    return await getDb().transaction(async (tx) => {
      const [guardian] = await tx.insert(guardians).values({ schoolId: context.schoolId, firstName: input.firstName, lastName: input.lastName, normalizedMobile: normalizeMobile(input.normalizedMobile), email: input.email }).returning();
      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "GUARDIAN_CREATED", entityType: "GUARDIAN", entityId: guardian.id });
      return guardian;
    });
  } catch (error) { return databaseConflict(error, "Guardian could not be created."); }
}

export async function updateGuardian(options: { headers: Headers; input: UpdateGuardianInput }) {
  const context = await operationalContext(options.headers);
  const input = updateGuardianSchema.parse(options.input);
  const { guardianId, ...changes } = input;
  try {
    return await getDb().transaction(async (tx) => {
      const [guardian] = await tx.update(guardians).set({ ...changes, normalizedMobile: changes.normalizedMobile === undefined ? undefined : normalizeMobile(changes.normalizedMobile), email: changes.email === undefined ? undefined : changes.email, updatedAt: new Date() }).where(and(eq(guardians.id, guardianId), eq(guardians.schoolId, context.schoolId))).returning();
      if (!guardian) throw new Error("Guardian not found.");
      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "GUARDIAN_UPDATED", entityType: "GUARDIAN", entityId: guardian.id });
      return guardian;
    });
  } catch (error) { return databaseConflict(error, "Guardian could not be updated."); }
}

export async function transitionGuardian(options: { headers: Headers; input: TransitionGuardianInput }) {
  const context = await operationalContext(options.headers);
  const input = transitionGuardianSchema.parse(options.input);
  return getDb().transaction(async (tx) => {
    const [guardian] = await tx.update(guardians).set({ status: input.status, updatedAt: new Date() }).where(and(eq(guardians.id, input.guardianId), eq(guardians.schoolId, context.schoolId))).returning();
    if (!guardian) throw new Error("Guardian not found.");
    await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "GUARDIAN_STATUS_CHANGED", entityType: "GUARDIAN", entityId: guardian.id, metadata: { status: guardian.status } });
    return guardian;
  });
}

export async function createAndLinkGuardian(options: { headers: Headers; input: CreateAndLinkGuardianInput }) {
  const context = await operationalContext(options.headers);
  const input = createAndLinkGuardianSchema.parse(options.input);
  const normalizedMobile = normalizeMobile(input.normalizedMobile);

  return getDb().transaction(async (tx) => {
    await assertStudentEnrolledAtSchool(tx, context.schoolId, input.studentId);
    const [student] = await tx.select({ id: students.id }).from(students).where(eq(students.id, input.studentId)).limit(1);
    if (!student) throw new Error("Student not found.");
    let guardian: typeof guardians.$inferSelect | undefined;
    if (normalizedMobile) {
      [guardian] = await tx.select().from(guardians).where(and(eq(guardians.schoolId, context.schoolId), eq(guardians.normalizedMobile, normalizedMobile), eq(guardians.status, "ACTIVE"))).limit(1);
    }
    if (!guardian) {
      [guardian] = await tx.insert(guardians).values({ schoolId: context.schoolId, firstName: input.firstName, lastName: input.lastName, normalizedMobile, email: input.email }).returning();
    }
    if (input.receivesSms && !guardian.normalizedMobile) throw new Error("SMS recipients require a guardian mobile.");
    if (input.isPrimary) await tx.update(studentGuardians).set({ isPrimary: false, updatedAt: new Date() }).where(and(eq(studentGuardians.schoolId, context.schoolId), eq(studentGuardians.studentId, student.id)));
    // A guardian already linked to this student is updated rather than inserted:
    // the relationship is unique per (school, student, guardian), so a repeat
    // submission means "change the flags", not "create a second link".
    const [relationship] = await tx.insert(studentGuardians).values({ schoolId: context.schoolId, studentId: student.id, guardianId: guardian.id, relationshipType: input.relationshipType, isPrimary: input.isPrimary, receivesSms: input.receivesSms, isEmergency: input.isEmergency }).onConflictDoUpdate({
      target: [studentGuardians.schoolId, studentGuardians.studentId, studentGuardians.guardianId],
      set: { relationshipType: input.relationshipType, isPrimary: input.isPrimary, receivesSms: input.receivesSms, isEmergency: input.isEmergency, updatedAt: new Date() },
    }).returning();
    await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "STUDENT_GUARDIAN_LINKED", entityType: "STUDENT_GUARDIAN", entityId: `${student.id}:${guardian.id}` });
    return { guardian, relationship };
  });
}

export async function linkGuardian(options: { headers: Headers; input: LinkGuardianInput }) {
  const context = await operationalContext(options.headers);
  const input = linkGuardianSchema.parse(options.input);
  return getDb().transaction(async (tx) => {
    // The student is global now, so tenancy is proven by an enrollment at this school —
    // the check that the removed same-school composite used to provide.
    await assertStudentEnrolledAtSchool(tx, context.schoolId, input.studentId);
    const [guardian] = await tx.select().from(guardians).where(and(eq(guardians.id, input.guardianId), eq(guardians.schoolId, context.schoolId))).limit(1);
    if (!guardian) throw new Error("Student or guardian not found.");
    if (guardian.status !== "ACTIVE") throw new Error("Archived guardians cannot be linked.");
    if (input.receivesSms && !guardian.normalizedMobile) throw new Error("SMS recipients require a guardian mobile.");
    if (input.isPrimary) await tx.update(studentGuardians).set({ isPrimary: false, updatedAt: new Date() }).where(and(eq(studentGuardians.schoolId, context.schoolId), eq(studentGuardians.studentId, input.studentId)));
    try {
      const [relationship] = await tx.insert(studentGuardians).values({ schoolId: context.schoolId, ...input }).returning();
      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "STUDENT_GUARDIAN_LINKED", entityType: "STUDENT_GUARDIAN", entityId: `${input.studentId}:${input.guardianId}` });
      return relationship;
    } catch (error) { return databaseConflict(error, "Guardian relationship could not be created."); }
  });
}

export async function updateStudentGuardian(options: { headers: Headers; input: UpdateStudentGuardianInput }) {
  const context = await operationalContext(options.headers);
  const input = updateStudentGuardianSchema.parse(options.input);
  return getDb().transaction(async (tx) => {
    await assertStudentEnrolledAtSchool(tx, context.schoolId, input.studentId);
    const [guardian] = await tx.select().from(guardians).where(and(eq(guardians.id, input.guardianId), eq(guardians.schoolId, context.schoolId))).limit(1);
    if (!guardian) throw new Error("Guardian not found.");
    if (input.receivesSms && !guardian.normalizedMobile) throw new Error("SMS recipients require a guardian mobile.");
    if (input.isPrimary) await tx.update(studentGuardians).set({ isPrimary: false, updatedAt: new Date() }).where(and(eq(studentGuardians.schoolId, context.schoolId), eq(studentGuardians.studentId, input.studentId)));
    const [relationship] = await tx.update(studentGuardians).set({ relationshipType: input.relationshipType, isPrimary: input.isPrimary, receivesSms: input.receivesSms, isEmergency: input.isEmergency, updatedAt: new Date() }).where(and(eq(studentGuardians.schoolId, context.schoolId), eq(studentGuardians.studentId, input.studentId), eq(studentGuardians.guardianId, input.guardianId))).returning();
    if (!relationship) throw new Error("Guardian relationship not found.");
    await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "STUDENT_GUARDIAN_UPDATED", entityType: "STUDENT_GUARDIAN", entityId: `${input.studentId}:${input.guardianId}` });
    return relationship;
  });
}

async function validateEnrollmentDates(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], schoolId: string, input: { academicYearId: string; startDate: string; endDate: string | null }) {
  const [year] = await tx.select().from(schoolAcademicYears).where(and(eq(schoolAcademicYears.id, input.academicYearId), eq(schoolAcademicYears.schoolId, schoolId))).limit(1);
  if (!year || input.startDate < year.originalStartDate || input.startDate >= year.originalEndDate || (input.endDate !== null && (input.endDate <= input.startDate || input.endDate > year.originalEndDate))) throw new Error("Enrollment dates must fit within the academic year.");
}

export async function createEnrollment(options: { headers: Headers; input: CreateEnrollmentInput }) {
  const context = await operationalContext(options.headers);
  const input = createEnrollmentSchema.parse(options.input);
  try {
    return await getDb().transaction(async (tx) => {
      await assertEnrollmentResources(tx, context.schoolId, input);
      await validateEnrollmentDates(tx, context.schoolId, input);
      await assertNoEnrollmentOverlap(tx, context.schoolId, input);
      const globalAcademicYearId = await resolveGlobalYearId(tx, context.schoolId, input.academicYearId);
      await assertNoActiveEnrollmentElsewhere(tx, { studentId: input.studentId, schoolId: context.schoolId, globalAcademicYearId });
      const [enrollment] = await tx.insert(enrollments).values({ schoolId: context.schoolId, ...input }).returning();
      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "ENROLLMENT_CREATED", entityType: "ENROLLMENT", entityId: enrollment.id });
      return enrollment;
    });
  } catch (error) { return databaseConflict(error, "Enrollment could not be created."); }
}

export async function transferEnrollment(options: { headers: Headers; input: TransferEnrollmentInput }) {
  const context = await operationalContext(options.headers);
  const input = transferEnrollmentSchema.parse(options.input);
  try {
    return await getDb().transaction(async (tx) => {
      const [previous] = await tx.select().from(enrollments).where(and(eq(enrollments.id, input.enrollmentId), eq(enrollments.schoolId, context.schoolId))).limit(1);
      if (!previous || previous.status !== "ACTIVE") throw new Error("Active enrollment not found.");
      await assertEnrollmentResources(tx, context.schoolId, { studentId: previous.studentId, academicYearId: previous.academicYearId, classroomId: input.classroomId });
      await validateEnrollmentDates(tx, context.schoolId, { academicYearId: previous.academicYearId, startDate: input.startDate, endDate: input.endDate ?? null });
      if (input.startDate <= previous.startDate) throw new Error("Transfer must start after the previous enrollment.");
      // An in-school move keeps one running row at a time, so it takes the same lock and
      // asserts the same platform invariant; its own row is closed below before the
      // replacement is inserted.
      const globalAcademicYearId = await resolveGlobalYearId(tx, context.schoolId, previous.academicYearId);
      await assertNoEnrollmentOverlap(tx, context.schoolId, { studentId: previous.studentId, academicYearId: previous.academicYearId, startDate: input.startDate, endDate: input.endDate ?? null, excludeId: previous.id });
      await assertNoActiveEnrollmentElsewhere(tx, { studentId: previous.studentId, schoolId: context.schoolId, globalAcademicYearId, excludeEnrollmentId: previous.id });
      // The superseded row is not a departure — the student is still here, in another
      // class — so it closes as CANCELLED and the replacement carries the same admission
      // number. An in-school move never creates a departure or a second identity.
      await tx.update(enrollments).set({ endDate: input.startDate, status: "CLOSED", closureReason: "CANCELLED", updatedAt: new Date() }).where(and(eq(enrollments.id, previous.id), eq(enrollments.schoolId, context.schoolId)));
      const [next] = await tx.insert(enrollments).values({
        schoolId: context.schoolId,
        studentId: previous.studentId,
        // The admission number belongs to the school year, so a classroom transfer within
        // that year keeps it; a new year would carry its own.
        admissionNumber: previous.admissionNumber,
        academicYearId: previous.academicYearId,
        classroomId: input.classroomId,
        startDate: input.startDate,
        endDate: input.endDate ?? null,
      }).returning();
      await writeAuditEvent(tx, { schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId, action: "ENROLLMENT_TRANSFERRED", entityType: "ENROLLMENT", entityId: next.id, metadata: { previousEnrollmentId: previous.id } });
      return next;
    });
  } catch (error) { return databaseConflict(error, "Enrollment transfer could not be completed."); }
}

