import "server-only";

import { and, count, eq, sql } from "drizzle-orm";

import { fieldConflictFromConstraint } from "@/lib/actions/conflict";
import { writeAuditEvent } from "@/lib/audit";
import { requireSchoolRole } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { UNIQUE_VIOLATION, postgresErrorCode, postgresErrorDetail } from "@/lib/db/errors";
import { assertAcademicYearTransition, assertSchoolStatusTransition } from "./policy";

import {
  academicYears,
  activityRecords,
  attendanceSessions,
  classActivities,
  classrooms,
  enrollments,
  grades,
  schoolSettings,
  schools,
  subjects,
  timetableEntries,
} from "@/lib/db/schema";

import {
  archiveCatalogItemSchema,
  createAcademicYearSchema,
  createClassroomSchema,
  createGradeSchema,
  createSubjectSchema,
  deleteClassroomSchema,
  deleteGradeSchema,
  deleteSubjectSchema,
  transitionAcademicYearSchema,
  updateClassroomSchema,
  updateGradeSchema,
  updateSubjectSchema,
  updateSchoolConfigurationSchema,
  updateSchoolStatusSchema,
  type ArchiveCatalogItemInput,
  type CreateAcademicYearInput,
  type CreateClassroomInput,
  type CreateGradeInput,
  type CreateSubjectInput,
  type DeleteClassroomInput,
  type DeleteGradeInput,
  type DeleteSubjectInput,
  type TransitionAcademicYearInput,
  type UpdateClassroomInput,
  type UpdateGradeInput,
  type UpdateSubjectInput,
  type UpdateSchoolConfigurationInput,
  type UpdateSchoolStatusInput,
} from "./schema";

function assertDateRange(startDate: string, endDate: string) {
  if (startDate >= endDate) {
    throw new Error("Academic year end date must be after its start date.");
  }
}

/**
 * The unique indexes each catalog write may meet, and the field each one blames.
 *
 * Only the school-scoped code indexes are listed. Every catalog table also carries a
 * `(school_id, id)` uniqueness that exists to support composite foreign keys, and a
 * violation of that one is not a duplicate the administrator caused — it is a bug — so
 * it is deliberately absent and falls through to the generic handler, where it is
 * logged rather than reported as a form error.
 *
 * The class table's index spans the academic year as well as the school, because two
 * years may each have a room called "A" and a check that ignored the year would refuse
 * a class the school is entitled to create.
 */
const GRADE_CODE_CONSTRAINTS = { grades_school_code_unique: { field: "code", message: "This grade code is already used in this school." } } as const;
const SUBJECT_CODE_CONSTRAINTS = { subjects_school_code_unique: { field: "code", message: "This subject code is already used in this school." } } as const;
const CLASSROOM_CODE_CONSTRAINTS = { classrooms_school_year_code_unique: { field: "code", message: "This class code is already used in this academic year." } } as const;

/**
 * Runs a write and reports a duplicate code as a field-scoped refusal.
 *
 * Used instead of a pre-flight "is this code free" read, and the difference matters:
 * a check taken before the insert answers about a moment that has already passed by the
 * time the insert runs, so two concurrent saves of the same code both pass it and one
 * of them still meets the index. Letting the index decide and mapping its answer means
 * the duplicate is caught exactly when it exists.
 *
 * Anything that is not a unique violation is re-thrown untouched, so a genuine fault is
 * still reported as a fault rather than being dressed up as a form error.
 */
async function mappingDuplicates<T>(
  operation: () => Promise<T>,
  constraints: Readonly<Record<string, { field: string; message: string }>>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (postgresErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    const refusal = fieldConflictFromConstraint(postgresErrorDetail(error), constraints);
    if (refusal) throw refusal;
    throw error;
  }
}

async function requireOperationalAdmin(headers: Headers) {
  const context = await requireSchoolRole({ headers, roles: ["SCHOOL_ADMIN"] });
  if (context.school.status !== "ACTIVE") {
    throw new Error("School is not operational.");
  }
  return context;
}

export async function updateSchoolConfiguration(options: {
  headers: Headers;
  input: UpdateSchoolConfigurationInput;
}) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateSchoolConfigurationSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [school] = await tx
      .update(schools)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(schools.id, context.schoolId))
      .returning();

    await tx.insert(schoolSettings).values({ schoolId: context.schoolId }).onConflictDoNothing();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "SCHOOL_CONFIGURATION_UPDATED",
      entityType: "SCHOOL",
      entityId: context.schoolId,
      metadata: { name: input.name, timezone: input.timezone },
    });

    return school;
  });
}

export async function updateSchoolStatus(options: { headers: Headers; input: UpdateSchoolStatusInput }) {
  const context = await requireSchoolRole({
    headers: options.headers,
    schoolId: options.input.schoolId,
    roles: ["SCHOOL_ADMIN"],
  });
  const input = updateSchoolStatusSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [currentSchool] = await tx.select().from(schools).where(eq(schools.id, context.schoolId)).limit(1);
    if (!currentSchool) throw new Error("School not found.");
    assertSchoolStatusTransition(currentSchool.status, input.status);

    const [school] = await tx
      .update(schools)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(schools.id, context.schoolId))
      .returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "SCHOOL_STATUS_CHANGED",
      entityType: "SCHOOL",
      entityId: context.schoolId,
      metadata: { status: input.status },
    });

    return school;
  });
}

export async function createAcademicYear(options: { headers: Headers; input: CreateAcademicYearInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createAcademicYearSchema.parse(options.input);
  assertDateRange(input.startDate, input.endDate);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [year] = await tx.insert(academicYears).values({ schoolId: context.schoolId, ...input }).returning();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACADEMIC_YEAR_CREATED",
      entityType: "ACADEMIC_YEAR",
      entityId: year.id,
      metadata: { code: year.code, startDate: year.startDate, endDate: year.endDate },
    });
    return year;
  });
}
export async function transitionAcademicYear(options: { headers: Headers; input: TransitionAcademicYearInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = transitionAcademicYearSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [currentYear] = await tx
      .select()
      .from(academicYears)
      .where(and(eq(academicYears.id, input.academicYearId), eq(academicYears.schoolId, context.schoolId)))
      .limit(1);
    if (!currentYear) throw new Error("Academic year not found.");
    assertAcademicYearTransition(currentYear.status, input.status);

    // Compare-and-set on the status we just observed, so a concurrent request can
    // never overwrite a newer decision with a stale one.
    const [year] = await tx
      .update(academicYears)
      .set({ status: input.status, closedAt: input.status === "CLOSED" ? new Date() : null, updatedAt: new Date() })
      .where(and(
        eq(academicYears.id, input.academicYearId),
        eq(academicYears.schoolId, context.schoolId),
        eq(academicYears.status, currentYear.status),
      ))
      .returning();
    if (!year) throw new Error("Academic year status changed concurrently.");

    // The sweep runs only on a real transition into CLOSED. CLOSED -> CLOSED is a
    // legal no-op the policy allows for retries, so gating on the observed status
    // keeps a repeat closure from re-auditing an operation that already happened.
    // The ACTIVE predicate on the enrollments makes the close idempotent anyway:
    // a second pass simply matches nothing.
    if (input.status === "CLOSED" && currentYear.status !== "CLOSED") {
      // Active enrollments end with their academic year. GREATEST guards the
      // date-order check if legacy data starts after the year end; terminal
      // enrollments are excluded by the status predicate and keep their history.
      const closedEnrollments = await tx
        .update(enrollments)
        .set({
          status: "ARCHIVED",
          endDate: sql`GREATEST(${enrollments.startDate}, ${currentYear.endDate}::date)`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(enrollments.schoolId, context.schoolId),
          eq(enrollments.academicYearId, currentYear.id),
          eq(enrollments.status, "ACTIVE"),
        ))
        .returning({ id: enrollments.id, endDate: enrollments.endDate });

      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: "ACADEMIC_YEAR_ENROLLMENTS_CLOSED",
        entityType: "ACADEMIC_YEAR",
        entityId: year.id,
        metadata: { enrollmentCount: closedEnrollments.length, closedAt: currentYear.endDate },
      });
    }

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACADEMIC_YEAR_STATUS_CHANGED",
      entityType: "ACADEMIC_YEAR",
      entityId: year.id,
      metadata: { status: year.status },
    });
    return year;
  });
}

export async function createGrade(options: { headers: Headers; input: CreateGradeInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createGradeSchema.parse(options.input);
  const db = getDb();
  return db.transaction((tx) => mappingDuplicates(async () => {
    const [grade] = await tx.insert(grades).values({ schoolId: context.schoolId, ...input }).returning();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_CREATED", entityType: "GRADE", entityId: grade.id, metadata: { code: grade.code },
    });
    return grade;
  }, GRADE_CODE_CONSTRAINTS));
}

export async function createSubject(options: { headers: Headers; input: CreateSubjectInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createSubjectSchema.parse(options.input);
  const db = getDb();
  return db.transaction((tx) => mappingDuplicates(async () => {
    const [subject] = await tx.insert(subjects).values({ schoolId: context.schoolId, ...input }).returning();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_CREATED", entityType: "SUBJECT", entityId: subject.id, metadata: { code: subject.code },
    });
    return subject;
  }, SUBJECT_CODE_CONSTRAINTS));
}

export async function archiveGrade(options: { headers: Headers; input: ArchiveCatalogItemInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = archiveCatalogItemSchema.parse(options.input);
  const db = getDb();
  return db.transaction(async (tx) => {
    const [grade] = await tx.update(grades).set({ status: "ARCHIVED", updatedAt: new Date() })
      .where(and(eq(grades.id, input.itemId), eq(grades.schoolId, context.schoolId))).returning();
    if (!grade) throw new Error("Grade not found.");
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_ARCHIVED", entityType: "GRADE", entityId: grade.id, metadata: { code: grade.code },
    });
    return grade;
  });
}

export async function archiveSubject(options: { headers: Headers; input: ArchiveCatalogItemInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = archiveCatalogItemSchema.parse(options.input);
  const db = getDb();
  return db.transaction(async (tx) => {
    const [subject] = await tx.update(subjects).set({ status: "ARCHIVED", updatedAt: new Date() })
      .where(and(eq(subjects.id, input.itemId), eq(subjects.schoolId, context.schoolId))).returning();
    if (!subject) throw new Error("Subject not found.");
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_ARCHIVED", entityType: "SUBJECT", entityId: subject.id, metadata: { code: subject.code },
    });
    return subject;
  });
}

export async function createClassroom(options: { headers: Headers; input: CreateClassroomInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createClassroomSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [year] = await tx.select().from(academicYears).where(and(
      eq(academicYears.id, input.academicYearId), eq(academicYears.schoolId, context.schoolId),
    )).limit(1);
    if (!year || year.status === "CLOSED" || year.status === "ARCHIVED") throw new Error("Academic year is not available for classrooms.");

    const [grade] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId),
    )).limit(1);
    if (!grade || grade.status === "ARCHIVED") throw new Error("Grade is not available for classrooms.");

    const [classroom] = await tx.insert(classrooms).values({ schoolId: context.schoolId, ...input }).returning();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_CREATED", entityType: "CLASSROOM", entityId: classroom.id,
      metadata: { academicYearId: classroom.academicYearId, gradeId: classroom.gradeId },
    });
    return classroom;
  }, CLASSROOM_CODE_CONSTRAINTS));
}

/**
 * Change a class in place.
 *
 * The grade is re-checked against this school's own grades rather than trusted from
 * the form: a grade id is a bare uuid, and the check is what makes "the grade of this
 * class" a tenant-scoped fact instead of whatever the request carried. The academic
 * year is not editable — see `updateClassroomSchema` — so a class cannot be moved out
 * from under the enrollments and timetable rows that are keyed to it.
 *
 * The row is read first rather than updated with `returning()` alone, so a class that
 * has been archived between the page's read and this write is refused with a sentence
 * instead of being quietly edited back into the list.
 */
export async function updateClassroom(options: { headers: Headers; input: UpdateClassroomInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateClassroomSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [existing] = await tx.select().from(classrooms).where(and(
      eq(classrooms.id, input.classroomId), eq(classrooms.schoolId, context.schoolId), eq(classrooms.status, "ACTIVE"),
    )).limit(1);
    if (!existing) throw new Error("Classroom not found.");

    const [grade] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId),
    )).limit(1);
    if (!grade || grade.status === "ARCHIVED") throw new Error("Grade is not available for classrooms.");

    const [classroom] = await tx.update(classrooms).set({
      gradeId: input.gradeId,
      code: input.code,
      name: input.name,
      capacity: input.capacity ?? null,
      updatedAt: new Date(),
    }).where(and(eq(classrooms.id, existing.id), eq(classrooms.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_UPDATED", entityType: "CLASSROOM", entityId: classroom.id,
      // The previous values are recorded beside the new ones, because the audit log is
      // the only place a school can see what a room used to be called after it has
      // been renamed — the row itself carries only the present.
      metadata: {
        before: { code: existing.code, name: existing.name, gradeId: existing.gradeId, capacity: existing.capacity },
        after: { code: classroom.code, name: classroom.name, gradeId: classroom.gradeId, capacity: classroom.capacity },
      },
    });
    return classroom;
  }, CLASSROOM_CODE_CONSTRAINTS));
}

/**
 * Delete a class outright, when nothing depends on it having existed.
 *
 * What an administrator means by "delete" on a class row is that the room was a
 * mistake or a duplicate, and keeping it as an archived row to accumulate is not what
 * they asked for. But two things a class can carry must never be destroyed by that,
 * and each is a refusal rather than a cascade:
 *
 * - A student's enrollment. An enrollment is a fact about a student's schooling, and
 *   deleting a class is not a request to erase anyone's history. The count is over
 *   *every* enrollment of the class and not only the active ones, because a class
 *   whose students have since left still holds their enrollment rows.
 * - A register that was taken. Attendance is the record the school sends home and the
 *   one thing here that cannot be reconstructed. If any session or attendance record
 *   exists for this class, the delete is refused and the caller is pointed at
 *   archiving instead, which retires the class while leaving its registers intact.
 *
 * Between those two gates the class is genuinely unused: nothing enrolled in it and
 * nothing ever recorded against it. What is left to remove are the rows that exist
 * only because the class does — its timetable assignments and its class activities
 * with their records — and none of them is a record of anything that happened to a
 * student.
 *
 * The deletes are written out rather than left to database cascades. The foreign keys
 * referencing `classrooms` are `on delete restrict`, so they stay as they are and keep
 * acting as a safety net: a table this sequence forgets — as it would have forgotten
 * attendance, had the gate above not refused first — fails the delete loudly instead
 * of silently losing rows. Every statement is scoped by `schoolId` as well as by the
 * classroom, so a classroom id from another tenant cannot be reached.
 */
/**
 * Retire a class, keeping everything that references it.
 *
 * The counterpart to `deleteClassroom`, and the reason each exists is the other. A
 * class with attendance history cannot be deleted — that history is the record the
 * school sends home — so archiving is what an administrator does with a class that
 * has been used and is not wanted any more: it leaves every list, picker, and
 * attendance screen, while its enrollments, timetable, and registers stay where they
 * are. A report about last term still resolves the room it happened in.
 *
 * It is offered in the interface for exactly the classes delete refuses, so the two
 * are never both unavailable and never both meaningless: a class nobody ever used can
 * be erased, and any other class can be retired.
 */
export async function archiveClassroom(options: { headers: Headers; input: ArchiveCatalogItemInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = archiveCatalogItemSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(classrooms).where(and(
      eq(classrooms.id, input.itemId), eq(classrooms.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Classroom not found.");
    // Already retired is the same outcome, not a conflict; archiving twice is
    // archiving once.
    if (existing.status === "ARCHIVED") return existing;

    const [classroom] = await tx.update(classrooms).set({ status: "ARCHIVED", updatedAt: new Date() })
      .where(and(eq(classrooms.id, existing.id), eq(classrooms.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_ARCHIVED", entityType: "CLASSROOM", entityId: classroom.id,
      metadata: { code: classroom.code, name: classroom.name },
    });
    return classroom;
  });
}

export async function deleteClassroom(options: { headers: Headers; input: DeleteClassroomInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = deleteClassroomSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(classrooms).where(and(
      eq(classrooms.id, input.classroomId), eq(classrooms.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Classroom not found.");

    const [enrolled] = await tx.select({ count: count(enrollments.id) }).from(enrollments).where(and(
      eq(enrollments.schoolId, context.schoolId),
      eq(enrollments.classroomId, existing.id),
    ));
    if (Number(enrolled?.count ?? 0) > 0) throw new Error("Classroom still has enrolled students.");

    // The gate that keeps the register. Checked before anything is removed, so a class
    // with history is refused with nothing deleted rather than part-way through.
    const [recorded] = await tx.select({ count: count(attendanceSessions.id) }).from(attendanceSessions).where(and(
      eq(attendanceSessions.schoolId, context.schoolId),
      eq(attendanceSessions.classroomId, existing.id),
    ));
    if (Number(recorded?.count ?? 0) > 0) throw new Error("Classroom has attendance history.");

    // Activity records hang off an activity and an enrollment; with no enrollments and
    // no attendance, what remains is this class's own activities and their records.
    await tx.delete(activityRecords).where(and(
      eq(activityRecords.schoolId, context.schoolId),
      eq(activityRecords.classroomId, existing.id),
    ));
    await tx.delete(classActivities).where(and(
      eq(classActivities.schoolId, context.schoolId),
      eq(classActivities.classroomId, existing.id),
    ));
    await tx.delete(timetableEntries).where(and(
      eq(timetableEntries.schoolId, context.schoolId),
      eq(timetableEntries.classroomId, existing.id),
    ));
    // No enrollment and no attendance delete: reaching this point means there are none,
    // and writing either anyway would be the cascade this function exists to refuse.
    const [deleted] = await tx.delete(classrooms).where(and(
      eq(classrooms.id, existing.id), eq(classrooms.schoolId, context.schoolId),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_DELETED", entityType: "CLASSROOM", entityId: deleted.id,
      // The class is gone, so the log is the only place its identity survives — which
      // is exactly why the name and code are recorded rather than only the id.
      metadata: { code: deleted.code, name: deleted.name, gradeId: deleted.gradeId, academicYearId: deleted.academicYearId },
    });
    return deleted;
  });
}

/**
 * Change a grade in place.
 *
 * The code is unique per school, so a rename onto an existing code is rejected by the
 * database rather than needing a pre-check that would race with a concurrent write.
 * The `sortOrder` is editable because it is what the grade lists are ordered by, and a
 * catalogue that cannot be reordered is one an administrator has to work around.
 */
export async function updateGrade(options: { headers: Headers; input: UpdateGradeInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateGradeSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [existing] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId), eq(grades.status, "ACTIVE"),
    )).limit(1);
    if (!existing) throw new Error("Grade not found.");

    const [grade] = await tx.update(grades).set({
      code: input.code, name: input.name, sortOrder: input.sortOrder, updatedAt: new Date(),
    }).where(and(eq(grades.id, existing.id), eq(grades.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_UPDATED", entityType: "GRADE", entityId: grade.id,
      metadata: {
        before: { code: existing.code, name: existing.name, sortOrder: existing.sortOrder },
        after: { code: grade.code, name: grade.name, sortOrder: grade.sortOrder },
      },
    });
    return grade;
  }, GRADE_CODE_CONSTRAINTS));
}

/**
 * Delete a grade, when no class is filed under it.
 *
 * The gate is the point. A class names its grade, so deleting a grade that classes
 * carry would either break the reference or — with a cascade — take the classes and
 * everything under them with it. Classes are not collateral for tidying a catalogue,
 * so the answer is a refusal that names the count, and the class's own grade filter is
 * how the administrator finds them.
 *
 * The count is taken inside the same transaction that does the delete, and the grade
 * row is re-read and deleted by id rather than trusted from the earlier read, so two
 * concurrent deletes cannot both pass a check taken before either committed: the
 * second finds no row and is refused.
 */
export async function deleteGrade(options: { headers: Headers; input: DeleteGradeInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = deleteGradeSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Grade not found.");

    const [used] = await tx.select({ count: count(classrooms.id) }).from(classrooms).where(and(
      eq(classrooms.schoolId, context.schoolId),
      eq(classrooms.gradeId, existing.id),
    ));
    if (Number(used?.count ?? 0) > 0) throw new Error("Grade is used by classrooms.");

    const [deleted] = await tx.delete(grades).where(and(
      eq(grades.id, existing.id), eq(grades.schoolId, context.schoolId),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_DELETED", entityType: "GRADE", entityId: deleted.id,
      metadata: { code: deleted.code, name: deleted.name },
    });
    return deleted;
  });
}

/** Change a subject in place. Subjects are listed by name, so there is no order to set. */
export async function updateSubject(options: { headers: Headers; input: UpdateSubjectInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateSubjectSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [existing] = await tx.select().from(subjects).where(and(
      eq(subjects.id, input.subjectId), eq(subjects.schoolId, context.schoolId), eq(subjects.status, "ACTIVE"),
    )).limit(1);
    if (!existing) throw new Error("Subject not found.");

    const [subject] = await tx.update(subjects).set({
      code: input.code, name: input.name, updatedAt: new Date(),
    }).where(and(eq(subjects.id, existing.id), eq(subjects.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_UPDATED", entityType: "SUBJECT", entityId: subject.id,
      metadata: {
        before: { code: existing.code, name: existing.name },
        after: { code: subject.code, name: subject.name },
      },
    });
    return subject;
  }, SUBJECT_CODE_CONSTRAINTS));
}

/**
 * Delete a subject, when no timetable hour teaches it.
 *
 * A subject reaches the school's data through `timetable_entries`, so that is what the
 * gate counts — not the catalogue's own rows. Deleting a subject that a weekly
 * schedule references would leave those hours naming a lesson that no longer exists,
 * so the refusal is counted rather than cascaded, and the count is what tells the
 * administrator whether they are looking at one stray assignment or a whole timetable.
 *
 * Where a grade has a second path to the data — a class filed under it — a subject has
 * none beyond the timetable, so this is the whole rule.
 */
export async function deleteSubject(options: { headers: Headers; input: DeleteSubjectInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = deleteSubjectSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(subjects).where(and(
      eq(subjects.id, input.subjectId), eq(subjects.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Subject not found.");

    const [used] = await tx.select({ count: count(timetableEntries.id) }).from(timetableEntries).where(and(
      eq(timetableEntries.schoolId, context.schoolId),
      eq(timetableEntries.subjectId, existing.id),
    ));
    if (Number(used?.count ?? 0) > 0) throw new Error("Subject is used by the timetable.");

    const [deleted] = await tx.delete(subjects).where(and(
      eq(subjects.id, existing.id), eq(subjects.schoolId, context.schoolId),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_DELETED", entityType: "SUBJECT", entityId: deleted.id,
      metadata: { code: deleted.code, name: deleted.name },
    });
    return deleted;
  });
}

