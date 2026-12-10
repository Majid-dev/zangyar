import { config } from "dotenv";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  classrooms,
  grades,
  guardians,
  notificationLogs,
  notificationOutbox,
  otpChallenges,
  schoolMemberships,
  schoolPeriods,
  schools,
  studentGuardians,
  subjects,
  users,
} from "@/lib/db/schema";
import { maskIranianMobile } from "@/lib/mobile";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import { insertEnrollment, insertStudentIdentity, randomDigitString } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import {
  NOTIFICATION_CONTENT_RETENTION_DAYS,
  REDACTION_BATCH_SIZE,
  REDACTED_MESSAGE,
} from "./policy";
import { redactExpiredNotificationContent } from "./redaction";
import { OTP_CHALLENGE_RETENTION_HOURS, deleteSpentOtpChallenges } from "@/features/otp/cleanup";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

const NOW = new Date("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
/** A moment that is inside the window: 29 days old is kept. */
const INSIDE_WINDOW = new Date(NOW.getTime() - (NOTIFICATION_CONTENT_RETENTION_DAYS - 1) * DAY);
/** A moment past it: 31 days old is redacted. */
const OUTSIDE_WINDOW = new Date(NOW.getTime() - (NOTIFICATION_CONTENT_RETENTION_DAYS + 1) * DAY);

/**
 * Retention and redaction, against a real database.
 *
 * The point of these tests is the *distinction* the policy rests on: a delivered notification
 * keeps every fact that explains it and loses only the two fields that are personal content.
 * So each case asserts both halves — the message and number are gone, and the status,
 * attempts, timestamps, cancel reason, and re-send links are still exactly what they were.
 */

async function buildSchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({
    slug: `ret-${crypto.randomUUID()}`, name: "Retention School", timezone: "Asia/Tehran",
  }).returning();
  const year = await insertSchoolYear({
    schoolId: school.id, code: `T${randomDigitString(8)}`, name: "سال",
    startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE",
  }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({
    schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف",
  }).returning();
  await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" });
  const [period] = await db.insert(schoolPeriods).values({
    schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00",
  }).returning();

  const adminUser = `ret-admin-${crypto.randomUUID()}`;
  await db.insert(users).values({ id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true });
  const [admin] = await db.insert(schoolMemberships).values({
    schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE",
  }).returning();

  const suffix = randomDigitString(9);
  const [student] = await insertStudentIdentity({
    studentNumber: `RT${suffix.slice(0, 8)}`, firstName: "آرین", lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix), birthDate: "2016-01-01",
  }, db);
  const [enrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "RT-1",
    academicYearId: year.id, classroomId: classroom.id, startDate: "2026-09-23",
  }, db);
  const mobile = `0912${randomDigitString(7)}`;
  const [guardian] = await db.insert(guardians).values({
    schoolId: school.id, firstName: "مریم", lastName: "احمدی", normalizedMobile: mobile,
  }).returning();
  await db.insert(studentGuardians).values({
    schoolId: school.id, studentId: student.id, guardianId: guardian.id,
    relationshipType: "مادر", receivesSms: true, isPrimary: true,
  });

  // The outbox's source check requires an attendance row for an ATTENDANCE intent, so the
  // fixture writes a real register rather than leaving the reference dangling.
  const { attendanceRecords, attendanceSessions } = await import("@/lib/db/schema");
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

  return { db, school, classroom, period, enrollment, guardian, admin, mobile, record };
}

type Fixture = Awaited<ReturnType<typeof buildSchool>>;

/** One outbox row in a state the test chooses, with a message that names the student. */
async function aNotification(
  fixture: Fixture,
  overrides: Partial<typeof notificationOutbox.$inferInsert> = {},
) {
  const [row] = await fixture.db.insert(notificationOutbox).values({
    schoolId: fixture.school.id,
    eventType: "ATTENDANCE",
    attendanceRecordId: fixture.record.id,
    guardianId: fixture.guardian.id,
    recipientMobile: fixture.mobile,
    message: `زنگ‌یار: وضعیت حضور آرین احمدی، تاریخ ۱۴۰۵/۰۹/۰۷ — زنگ ۱: غایب`,
    policyDecision: true,
    idempotencyKey: `ret:${crypto.randomUUID()}`,
    status: "SENT",
    attemptCount: 1,
    processedAt: OUTSIDE_WINDOW,
    ...overrides,
  }).returning();
  return row;
}

async function reload(fixture: Fixture, id: string) {
  const [row] = await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.id, id));
  return row;
}

describe.skipIf(!canRun)("notification content retention", () => {
  describe("eligibility", () => {
    it("redacts a terminal notification older than the window", async () => {
      const fixture = await buildSchool();
      const row = await aNotification(fixture);

      const summary = await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });

      expect(summary.redacted).toBeGreaterThanOrEqual(1);
      const after = await reload(fixture, row.id);
      expect(after.message).toBe(REDACTED_MESSAGE);
      expect(after.recipientMobile).not.toBe(fixture.mobile);
      expect(after.redactedAt).not.toBeNull();
    });

    it("leaves a terminal notification younger than the window untouched", async () => {
      const fixture = await buildSchool();
      const row = await aNotification(fixture, { processedAt: INSIDE_WINDOW });

      await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });

      const after = await reload(fixture, row.id);
      expect(after.message).toContain("آرین احمدی");
      expect(after.recipientMobile).toBe(fixture.mobile);
      expect(after.redactedAt).toBeNull();
    });

    it("never touches a PENDING or PROCESSING row, however old", async () => {
      const fixture = await buildSchool();
      const pending = await aNotification(fixture, { status: "PENDING", processedAt: null });
      const processing = await aNotification(fixture, {
        status: "PROCESSING", claimedAt: OUTSIDE_WINDOW, processedAt: null,
      });

      await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });

      for (const row of [pending, processing]) {
        const after = await reload(fixture, row.id);
        expect(after.message).toContain("آرین احمدی");
        expect(after.redactedAt).toBeNull();
      }
    });

    it("leaves a row with no processedAt alone", async () => {
      const fixture = await buildSchool();
      // A terminal row without a processing time should not exist, but the predicate must not
      // guess: an absent timestamp is "we do not know when", not "long ago".
      const row = await aNotification(fixture, { processedAt: null });

      await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });

      const after = await reload(fixture, row.id);
      expect(after.message).toContain("آرین احمدی");
      expect(after.redactedAt).toBeNull();
    });

    it("redacts every terminal status, not only SENT", async () => {
      const fixture = await buildSchool();
      const failed = await aNotification(fixture, { status: "FAILED", lastError: "rejected" });
      const cancelled = await aNotification(fixture, { status: "CANCELLED", cancelReason: "EXPIRED" });

      await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });

      expect((await reload(fixture, failed.id)).redactedAt).not.toBeNull();
      expect((await reload(fixture, cancelled.id)).redactedAt).not.toBeNull();
    });
  });

  describe("idempotency and bounds", () => {
    it("redacts a record once and does not touch it again", async () => {
      const fixture = await buildSchool();
      const row = await aNotification(fixture);

      const first = await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });
      const firstPass = await reload(fixture, row.id);

      // A second run at a later time must not move `redactedAt`, which is the only visible
      // evidence of when the content went.
      const second = await redactExpiredNotificationContent({ now: new Date(NOW.getTime() + DAY), schoolId: fixture.school.id });
      const secondPass = await reload(fixture, row.id);

      expect(first.redacted).toBeGreaterThanOrEqual(1);
      expect(second.redacted).toBe(0);
      expect(secondPass.redactedAt?.getTime()).toBe(firstPass.redactedAt?.getTime());
      expect(secondPass.updatedAt?.getTime()).toBe(firstPass.updatedAt?.getTime());
    });

    it("respects the batch limit and drains a backlog over several runs", async () => {
      const fixture = await buildSchool();
      const created = [];
      for (let index = 0; index < REDACTION_BATCH_SIZE + 3; index += 1) {
        created.push(await aNotification(fixture));
      }

      const first = await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });
      expect(first.redacted).toBe(REDACTION_BATCH_SIZE);

      const second = await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });
      expect(second.redacted).toBe(3);

      const third = await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });
      expect(third.redacted).toBe(0);

      const remaining = await fixture.db.select().from(notificationOutbox).where(and(
        eq(notificationOutbox.schoolId, fixture.school.id),
        eq(notificationOutbox.message, REDACTED_MESSAGE),
      ));
      expect(remaining).toHaveLength(created.length);
    });
  });

  describe("what survives redaction", () => {
    it("keeps delivery history, attempts, cancel reason, and re-send links", async () => {
      const fixture = await buildSchool();
      const original = await aNotification(fixture, { status: "FAILED" });
      const child = await aNotification(fixture, {
        status: "CANCELLED", cancelReason: "CONSENT_WITHDRAWN", resendOfId: original.id,
      });
      await fixture.db.insert(notificationLogs).values({
        schoolId: fixture.school.id, notificationOutboxId: original.id, attemptNumber: 1,
        provider: "stub", providerMessageId: "stub-1", status: "PERMANENT", errorCategory: "rejected",
      });

      await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });

      const afterOriginal = await reload(fixture, original.id);
      const afterChild = await reload(fixture, child.id);
      expect(afterOriginal).toMatchObject({ status: "FAILED", attemptCount: 1, processedAt: OUTSIDE_WINDOW });
      expect(afterChild).toMatchObject({ status: "CANCELLED", cancelReason: "CONSENT_WITHDRAWN", resendOfId: original.id });

      // The attempt record is untouched: it never held the message or the number.
      const [attempt] = await fixture.db.select().from(notificationLogs).where(
        eq(notificationLogs.notificationOutboxId, original.id),
      );
      expect(attempt).toMatchObject({ attemptNumber: 1, provider: "stub", providerMessageId: "stub-1", status: "PERMANENT", errorCategory: "rejected" });
    });

    it("leaves no original message or number anywhere in the row", async () => {
      const fixture = await buildSchool();
      const row = await aNotification(fixture);

      await redactExpiredNotificationContent({ now: NOW, schoolId: fixture.school.id });
      const after = await reload(fixture, row.id);

      // The whole row, serialized: a shadow column or a metadata copy would show up here.
      const serialized = JSON.stringify(after);
      expect(serialized).not.toContain("آرین احمدی");
      expect(serialized).not.toContain(fixture.mobile);
      // And the masked form matches the one the interface already renders.
      expect(after.recipientMobile).toBe(maskIranianMobile(fixture.mobile));
    });

    it("does not redact another school's rows when scoped to one school", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const alphaRow = await aNotification(alpha);
      const betaRow = await aNotification(beta);

      await redactExpiredNotificationContent({ now: NOW, schoolId: alpha.school.id });

      expect((await reload(alpha, alphaRow.id)).redactedAt).not.toBeNull();
      expect((await reload(beta, betaRow.id)).redactedAt).toBeNull();
    });
  });
});

describe.skipIf(!canRun)("OTP challenge cleanup", () => {
  const OTP_CUTOFF_AGE = new Date(NOW.getTime() - (OTP_CHALLENGE_RETENTION_HOURS + 1) * 3_600_000);

  async function aChallenge(overrides: Partial<typeof otpChallenges.$inferInsert> = {}) {
    const db = getDb();
    const [row] = await db.insert(otpChallenges).values({
      purpose: "LOGIN",
      phoneNumber: `0912${randomDigitString(7)}`,
      codeHash: "a".repeat(64),
      status: "CONSUMED",
      maxAttempts: 5,
      expiresAt: new Date(NOW.getTime() - DAY),
      consumedAt: OTP_CUTOFF_AGE,
      provider: "development",
      createdAt: OTP_CUTOFF_AGE,
      updatedAt: OTP_CUTOFF_AGE,
      ...overrides,
    }).returning();
    return row;
  }

  it("removes a spent challenge older than the retention window", async () => {
    const row = await aChallenge();
    const summary = await deleteSpentOtpChallenges({ now: NOW });
    expect(summary.deleted).toBeGreaterThanOrEqual(1);
    expect(await getDb().select().from(otpChallenges).where(eq(otpChallenges.id, row.id))).toHaveLength(0);
  });

  it("never removes a live pending challenge", async () => {
    const row = await aChallenge({
      status: "PENDING", consumedAt: null,
      expiresAt: new Date(NOW.getTime() + 120_000),
      updatedAt: new Date(NOW.getTime() - 60_000),
    });

    await deleteSpentOtpChallenges({ now: NOW });

    expect(await getDb().select().from(otpChallenges).where(eq(otpChallenges.id, row.id))).toHaveLength(1);
  });

  it("keeps a spent challenge that is inside the retention window", async () => {
    // The rate-limit query counts rows created in the last ten minutes; anything this recent
    // must survive even though it is already consumed.
    const row = await aChallenge({
      consumedAt: new Date(NOW.getTime() - 60_000),
      updatedAt: new Date(NOW.getTime() - 60_000),
    });

    await deleteSpentOtpChallenges({ now: NOW });

    expect(await getDb().select().from(otpChallenges).where(eq(otpChallenges.id, row.id))).toHaveLength(1);
  });

  it("removes a PENDING challenge that expired long ago", async () => {
    // A code nobody used: still PENDING, but unreachable for hours. It must not linger.
    const row = await aChallenge({
      status: "PENDING", consumedAt: null,
      expiresAt: new Date(NOW.getTime() - 2 * DAY),
    });

    await deleteSpentOtpChallenges({ now: NOW });

    expect(await getDb().select().from(otpChallenges).where(eq(otpChallenges.id, row.id))).toHaveLength(0);
  });

  it("respects its batch limit", async () => {
    const created = [];
    for (let index = 0; index < 5; index += 1) created.push(await aChallenge());

    const first = await deleteSpentOtpChallenges({ now: NOW, batchSize: 2 });
    expect(first.deleted).toBe(2);
    const second = await deleteSpentOtpChallenges({ now: NOW, batchSize: 10 });
    expect(second.deleted).toBeGreaterThanOrEqual(3);
    const remaining = await getDb().select().from(otpChallenges)
      .where(eq(otpChallenges.phoneNumber, created[0].phoneNumber));
    expect(remaining).toHaveLength(0);
  });
});
