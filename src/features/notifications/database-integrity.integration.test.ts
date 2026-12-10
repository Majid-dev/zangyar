import { config } from "dotenv";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  activityRecords,
  attendanceRecords,
  attendanceSessions,
  classActivities,
  classrooms,
  grades,
  guardians,
  notificationLogs,
  notificationOutbox,
  schools,
  schoolPeriods,
  studentGuardians,
  subjects,
  users,
  schoolMemberships,
} from "@/lib/db/schema";
import { requireE2eDatabaseUrl } from "@/lib/e2e-database";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import { insertEnrollment, insertStudentIdentity, randomDigitString } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

/**
 * Database-enforced integrity, tested through raw SQL.
 *
 * Every other persisted suite drives a service and asserts what it did. This suite deliberately
 * goes around the services: it executes the statement PostgreSQL would receive and asserts the
 * database's own answer. The question is not "does the service refuse this" — that is covered
 * where the rule lives — but "would the database still hold if the service did not".
 *
 * Three kinds of invariant are separated here, because they fail differently in production:
 *
 * - **Constraint-enforced** — a CHECK, UNIQUE, or foreign key. Bypassing the application is
 *   harmless; the statement is rejected with a named SQLSTATE.
 * - **Transaction-enforced** — the claim fence, the re-send cap. Correct only because two
 *   concurrent transactions are serialized by a lock or an atomic predicate, so it is proven
 *   with two real connections, never sequential mocks.
 * - **Application-enforced** — no database rule exists, and none could cheaply. Recorded in
 *   `docs/ARCHITECTURE.md`; not asserted here as a constraint.
 */

/** A school with the rows the notification tables need to point at. */
async function buildSchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({
    slug: `dbint-${crypto.randomUUID()}`, name: "DB Integrity School", timezone: "Asia/Tehran",
  }).returning();
  const year = await insertSchoolYear({
    schoolId: school.id, code: `D${randomDigitString(8)}`, name: "سال",
    startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE",
  }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({
    schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف",
  }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();
  const [period] = await db.insert(schoolPeriods).values({
    schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00",
  }).returning();

  const adminUser = `dbint-admin-${crypto.randomUUID()}`;
  await db.insert(users).values({ id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true });
  const [admin] = await db.insert(schoolMemberships).values({
    schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE",
  }).returning();

  const suffix = randomDigitString(9);
  const [student] = await insertStudentIdentity({
    studentNumber: `DI${suffix.slice(0, 8)}`, firstName: "آرین", lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix), birthDate: "2016-01-01",
  }, db);
  const [enrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "DI-1",
    academicYearId: year.id, classroomId: classroom.id, startDate: "2026-09-23",
  }, db);
  const [guardian] = await db.insert(guardians).values({
    schoolId: school.id, firstName: "مریم", lastName: "احمدی", normalizedMobile: `09${randomDigitString(9)}`,
  }).returning();
  await db.insert(studentGuardians).values({
    schoolId: school.id, studentId: student.id, guardianId: guardian.id,
    relationshipType: "مادر", receivesSms: true, isPrimary: true,
  });
  const [session] = await db.insert(attendanceSessions).values({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id, periodId: period.id,
    businessDate: "2026-11-28", teacherMembershipId: admin.id,
    applicableShift: "MORNING", createdByMembershipId: admin.id,
    submissionDeadlineAt: new Date("2026-11-28T07:00:00Z"),
  }).returning();
  const [record] = await db.insert(attendanceRecords).values({
    schoolId: school.id, attendanceSessionId: session.id, enrollmentId: enrollment.id,
    classroomId: classroom.id, status: "ABSENT", recordedByMembershipId: admin.id,
  }).returning();

  return {
    db, school, year, classroom, subject, enrollment, guardian, session, record, admin,
  };
}

type Fixture = Awaited<ReturnType<typeof buildSchool>>;

/** One outbox row, written directly so a test can choose its state. */
async function anOutboxRow(
  fixture: Fixture,
  overrides: Partial<typeof notificationOutbox.$inferInsert> = {},
) {
  const [row] = await fixture.db.insert(notificationOutbox).values({
    schoolId: fixture.school.id,
    eventType: "ATTENDANCE",
    attendanceRecordId: fixture.record.id,
    guardianId: fixture.guardian.id,
    recipientMobile: fixture.guardian.normalizedMobile ?? "09120000000",
    message: "پیام آزمایشی",
    policyDecision: true,
    idempotencyKey: `dbint:${crypto.randomUUID()}`,
    ...overrides,
  }).returning();
  return row;
}

/**
 * Runs a statement expected to be refused, and returns the SQLSTATE.
 *
 * Error codes rather than message text: a message is a translation detail, while `23514` is
 * PostgreSQL promising that a check constraint refused the row. Saying which constraint by
 * name is stronger still, so every caller asserts the code *and* the name where stable.
 */
async function expectSqlFailure(run: () => Promise<unknown>): Promise<{ code: string; constraint?: string }> {
  try {
    await run();
  } catch (error) {
    const driverError = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
    // Drizzle wraps a driver failure; the pg code may sit one level down.
    const code = driverError.code ?? driverError.cause?.code;
    const constraint = driverError.constraint ?? driverError.cause?.constraint;
    if (!code) throw error;
    return { code, constraint };
  }
  throw new Error("Expected the database to refuse this statement, but it succeeded.");
}

describe.skipIf(!canRun)("database-enforced notification integrity", () => {
  it("keeps a guard test: the e2e database variable is refused here on purpose", () => {
    // This suite resets nothing and writes through the ordinary `DATABASE_URL`, unlike the
    // browser suite, so the e2e guard must not be silently in play. Asserting the refusal
    // documents the separation rather than leaving it to convention.
    expect(() => requireE2eDatabaseUrl({ ...process.env, E2E_DATABASE_URL: undefined })).toThrow(/required/);
  });

  describe("claim mark and status", () => {
    it("refuses a PROCESSING row with no claim mark", async () => {
      const fixture = await buildSchool();
      const failure = await expectSqlFailure(() => fixture.db.insert(notificationOutbox).values({
        schoolId: fixture.school.id,
        eventType: "ATTENDANCE",
        attendanceRecordId: fixture.record.id,
        guardianId: fixture.guardian.id,
        recipientMobile: "09120000000",
        message: "بدون نشانه‌یclaim",
        policyDecision: true,
        idempotencyKey: `dbint:${crypto.randomUUID()}`,
        status: "PROCESSING",
        claimedAt: null,
      }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_claim_check" });
    });

    it("refuses a claim mark on a row that is not PROCESSING", async () => {
      const fixture = await buildSchool();
      const failure = await expectSqlFailure(() => fixture.db.insert(notificationOutbox).values({
        schoolId: fixture.school.id,
        eventType: "ATTENDANCE",
        attendanceRecordId: fixture.record.id,
        guardianId: fixture.guardian.id,
        recipientMobile: "09120000000",
        message: "نشانه روی ردیف در صف",
        policyDecision: true,
        idempotencyKey: `dbint:${crypto.randomUUID()}`,
        status: "PENDING",
        claimedAt: new Date(),
      }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_claim_check" });
    });

    it("accepts the two states the claim check describes", async () => {
      const fixture = await buildSchool();
      await expect(anOutboxRow(fixture, { status: "PENDING" })).resolves.toBeTruthy();
      await expect(anOutboxRow(fixture, { status: "PROCESSING", claimedAt: new Date() })).resolves.toBeTruthy();
    });
  });

  describe("cancellation reason", () => {
    it("refuses a CANCELLED row with no reason", async () => {
      const fixture = await buildSchool();
      const failure = await expectSqlFailure(() => anOutboxRow(fixture, { status: "CANCELLED", cancelReason: null }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_cancel_reason_check" });
    });

    it("refuses a reason on a row that was not cancelled", async () => {
      const fixture = await buildSchool();
      const failure = await expectSqlFailure(() => anOutboxRow(fixture, { status: "SENT", cancelReason: "EXPIRED" }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_cancel_reason_check" });
    });

    it("accepts a cancelled row that names its reason", async () => {
      const fixture = await buildSchool();
      const row = await anOutboxRow(fixture, { status: "CANCELLED", cancelReason: "EXPIRED" });
      expect(row.cancelReason).toBe("EXPIRED");
    });
  });

  describe("source pair and counters", () => {
    it("refuses an ATTENDANCE row with no attendance record", async () => {
      const fixture = await buildSchool();
      const failure = await expectSqlFailure(() => anOutboxRow(fixture, { attendanceRecordId: null }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_source_check" });
    });

    it("refuses a row naming both sources", async () => {
      const fixture = await buildSchool();
      const [activity] = await fixture.db.insert(classActivities).values({
        schoolId: fixture.school.id, academicYearId: fixture.year.id, classroomId: fixture.classroom.id,
        subjectId: fixture.subject.id, activityDate: "2026-11-28", category: "CLASSROOM_HOMEWORK",
        title: "تکلیف", createdByMembershipId: fixture.admin.id,
      }).returning();
      const [outcome] = await fixture.db.insert(activityRecords).values({
        schoolId: fixture.school.id, classActivityId: activity.id, enrollmentId: fixture.enrollment.id,
        classroomId: fixture.classroom.id, outcome: "WEAK", score: null,
        recordedByMembershipId: fixture.admin.id,
      }).returning();

      const failure = await expectSqlFailure(() => anOutboxRow(fixture, { activityRecordId: outcome.id }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_source_check" });
    });

    it("refuses a negative attempt count", async () => {
      const fixture = await buildSchool();
      const failure = await expectSqlFailure(() => anOutboxRow(fixture, { attemptCount: -1 }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_attempt_count_check" });
    });

    it("refuses a row that names itself as its own original", async () => {
      const fixture = await buildSchool();
      // The self-reference is only expressible as an update, because the id exists only
      // after the insert.
      const row = await anOutboxRow(fixture);
      const failure = await expectSqlFailure(() => fixture.db.update(notificationOutbox)
        .set({ resendOfId: row.id }).where(eq(notificationOutbox.id, row.id)));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_outbox_resend_not_self_check" });
    });
  });

  describe("attempt uniqueness", () => {
    it("refuses a second record for the same attempt number", async () => {
      const fixture = await buildSchool();
      const row = await anOutboxRow(fixture, { status: "SENT", attemptCount: 1 });
      await fixture.db.insert(notificationLogs).values({
        schoolId: fixture.school.id, notificationOutboxId: row.id, attemptNumber: 1,
        provider: "stub", status: "SENT",
      });
      const failure = await expectSqlFailure(() => fixture.db.insert(notificationLogs).values({
        schoolId: fixture.school.id, notificationOutboxId: row.id, attemptNumber: 1,
        provider: "stub", status: "RETRYABLE",
      }));
      expect(failure).toMatchObject({ code: "23505", constraint: "notification_logs_attempt_unique" });
    });

    it("accepts a new attempt number and refuses attempt zero", async () => {
      const fixture = await buildSchool();
      const row = await anOutboxRow(fixture, { status: "SENT", attemptCount: 2 });
      await fixture.db.insert(notificationLogs).values([
        { schoolId: fixture.school.id, notificationOutboxId: row.id, attemptNumber: 1, provider: "stub", status: "RETRYABLE" },
        { schoolId: fixture.school.id, notificationOutboxId: row.id, attemptNumber: 2, provider: "stub", status: "SENT" },
      ]);
      expect(await fixture.db.select().from(notificationLogs).where(
        eq(notificationLogs.notificationOutboxId, row.id),
      )).toHaveLength(2);

      const failure = await expectSqlFailure(() => fixture.db.insert(notificationLogs).values({
        schoolId: fixture.school.id, notificationOutboxId: row.id, attemptNumber: 0,
        provider: "stub", status: "SENT",
      }));
      expect(failure).toMatchObject({ code: "23514", constraint: "notification_logs_attempt_number_check" });
    });

    it("refuses an attempt record for an outbox row that does not exist", async () => {
      const fixture = await buildSchool();
      const failure = await expectSqlFailure(() => fixture.db.insert(notificationLogs).values({
        schoolId: fixture.school.id, notificationOutboxId: crypto.randomUUID(), attemptNumber: 1,
        provider: "stub", status: "SENT",
      }));
      expect(failure).toMatchObject({ code: "23503", constraint: "notification_logs_school_outbox_fk" });
    });
  });

  describe("cross-tenant references", () => {
    it("refuses an outbox row naming another school's attendance record", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();

      // Both ids are real; only the pair is wrong. A plain foreign key on `attendance_record_id`
      // alone would accept this — the composite (schoolId, id) key is what refuses it.
      const failure = await expectSqlFailure(() => alpha.db.insert(notificationOutbox).values({
        schoolId: alpha.school.id,
        eventType: "ATTENDANCE",
        attendanceRecordId: beta.record.id,
        guardianId: alpha.guardian.id,
        recipientMobile: "09120000000",
        message: "منبع مدرسه‌ی دیگر",
        policyDecision: true,
        idempotencyKey: `dbint:${crypto.randomUUID()}`,
      }));
      expect(failure).toMatchObject({ code: "23503", constraint: "notification_outbox_school_attendance_record_fk" });
    });

    it("refuses an outbox row naming another school's guardian", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const failure = await expectSqlFailure(() => anOutboxRow(alpha, { guardianId: beta.guardian.id }));
      expect(failure).toMatchObject({ code: "23503", constraint: "notification_outbox_school_guardian_fk" });
    });

    it("refuses an outbox row naming another school's activity outcome", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const [activity] = await beta.db.insert(classActivities).values({
        schoolId: beta.school.id, academicYearId: beta.year.id, classroomId: beta.classroom.id,
        subjectId: beta.subject.id, activityDate: "2026-11-28", category: "CLASSROOM_HOMEWORK",
        title: "تکلیف", createdByMembershipId: beta.admin.id,
      }).returning();
      const [outcome] = await beta.db.insert(activityRecords).values({
        schoolId: beta.school.id, classActivityId: activity.id, enrollmentId: beta.enrollment.id,
        classroomId: beta.classroom.id, outcome: "WEAK", score: null,
        recordedByMembershipId: beta.admin.id,
      }).returning();

      const failure = await expectSqlFailure(() => alpha.db.insert(notificationOutbox).values({
        schoolId: alpha.school.id,
        eventType: "ACTIVITY",
        activityRecordId: outcome.id,
        guardianId: alpha.guardian.id,
        recipientMobile: "09120000000",
        message: "نتیجه‌ی مدرسه‌ی دیگر",
        policyDecision: true,
        idempotencyKey: `dbint:${crypto.randomUUID()}`,
      }));
      expect(failure).toMatchObject({ code: "23503", constraint: "notification_outbox_school_activity_record_fk" });
    });

    it("refuses a re-send link that crosses schools", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const original = await anOutboxRow(beta, { status: "SENT" });
      const failure = await expectSqlFailure(() => anOutboxRow(alpha, { resendOfId: original.id }));
      expect(failure).toMatchObject({ code: "23503", constraint: "notification_outbox_school_resend_fk" });
    });

    it("refuses an attempt record in the wrong school for an existing outbox row", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const row = await anOutboxRow(beta, { status: "SENT", attemptCount: 1 });

      const failure = await expectSqlFailure(() => alpha.db.insert(notificationLogs).values({
        schoolId: alpha.school.id, notificationOutboxId: row.id, attemptNumber: 1,
        provider: "stub", status: "SENT",
      }));
      expect(failure).toMatchObject({ code: "23503", constraint: "notification_logs_school_outbox_fk" });
    });

    it("refuses an enrollment naming another school's classroom", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const suffix = randomDigitString(9);
      const [student] = await insertStudentIdentity({
        studentNumber: `DX${suffix.slice(0, 8)}`, firstName: "سارا", lastName: "رضایی",
        nationalId: nationalIdWithChecksum(suffix), birthDate: "2016-01-02",
      }, alpha.db);

      const failure = await expectSqlFailure(() => insertEnrollment({
        schoolId: alpha.school.id, studentId: student.id, admissionNumber: "DX-1",
        academicYearId: alpha.year.id, classroomId: beta.classroom.id, startDate: "2026-09-23",
      }, alpha.db));
      expect(failure.code).toBe("23503");
    });

    it("refuses an attendance record naming another school's enrollment", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();

      const failure = await expectSqlFailure(() => alpha.db.insert(attendanceRecords).values({
        schoolId: alpha.school.id, attendanceSessionId: alpha.session.id, enrollmentId: beta.enrollment.id,
        classroomId: alpha.classroom.id, status: "ABSENT", recordedByMembershipId: alpha.admin.id,
      }));
      // The enrollment half of the composite key: same school, different enrollment id.
      // The constraint name is the assertion, not just the code — it says *which* rule
      // refused the row, and a plain `enrollment_id → enrollments(id)` key would have
      // accepted this pair.
      expect(failure).toMatchObject({ code: "23503", constraint: "attendance_records_school_enrollment_classroom_fk" });
    });
  });
});
