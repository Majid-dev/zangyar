import { config } from "dotenv";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, asc, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  auditLogs,
  classrooms,
  grades,
  guardians,
  notificationLogs,
  notificationOutbox,
  schoolMemberships,
  schoolOperatingDays,
  schoolPeriods,
  schoolSettings,
  schools,
  studentGuardians,
  subjects,
  timetableEntries,
  users,
  type schools as SchoolTable,
} from "@/lib/db/schema";
import type { ActiveSchoolMembership } from "@/lib/auth/authorization";
import { insertEnrollment, insertStudentIdentity, randomDigitString } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { submitAttendanceForContext } from "@/features/attendance/services";
import type { SmsProvider, SmsSendRequest, SmsSendResult } from "@/lib/sms";

import { processNotifications } from "./processing";
import { MAX_MANUAL_RESENDS, listResendableNotificationsForContext, resendNotificationForContext } from "./resend";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

type SchoolRow = typeof SchoolTable.$inferSelect;

/**
 * Which school the test currently drives.
 *
 * `processNotifications` deliberately sweeps every tenant — that is what makes one interval
 * per process enough. In a test file, though, a tick must not claim rows another test just
 * queued, so every call is scoped to the school the test built last.
 */
let currentSchoolId: string | undefined;


/** A school with one class, one student, and one SMS-eligible guardian. */
async function buildSchool(options: { status?: "ACTIVE" | "SUSPENDED" | "ARCHIVED" } = {}) {
  const db = getDb();
  const [school] = await db.insert(schools).values({
    slug: `audit-${crypto.randomUUID()}`, name: "Audit School", status: options.status ?? "ACTIVE", timezone: "Asia/Tehran",
  }).returning();
  currentSchoolId = school.id;
  const year = await insertSchoolYear({ schoolId: school.id, code: `A${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`, name: "سال", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
  const [period] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const adminUser = `audit-admin-${crypto.randomUUID()}`;
  const teacherUser = `audit-teacher-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherUser, name: "دبیر", email: `${teacherUser}@example.com`, emailVerified: true },
  ]);
  const [admin] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE" }).returning();
  const [teacher] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherUser, role: "TEACHER", status: "ACTIVE" }).returning();
  await db.insert(timetableEntries).values({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id, periodId: period.id,
    dayOfWeek: 1, hourIndex: 1, subjectId: subject.id, teacherMembershipId: teacher.id,
  });
  await db.insert(schoolOperatingDays).values({ schoolId: school.id, dayOfWeek: 1 });
  await db.insert(schoolSettings).values({
    schoolId: school.id, notifyOnPresent: true, notifyOnAbsent: true,
    notifyOnAttendance: true, notifyOnLate: true, notifyOnExcused: true, notifyOnActivity: true,
    notifyGroupWork: true,
    notifyClassroomExam: true,
    notifyClassroomHomework: true,
  });

  const suffix = randomDigitString(9);
  const [student] = await insertStudentIdentity({
    studentNumber: `61${suffix.slice(1)}`, firstName: "آرین", lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix), birthDate: "2016-01-01",
  }, db);
  const [enrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "A-1",
    academicYearId: year.id, classroomId: classroom.id, startDate: "2026-09-23",
  }, db);
  const [guardian] = await db.insert(guardians).values({
    schoolId: school.id, firstName: "مریم", lastName: "احمدی",
    normalizedMobile: `09${randomDigitString(9)}`,
  }).returning();
  await db.insert(studentGuardians).values({
    schoolId: school.id, studentId: student.id, guardianId: guardian.id, relationshipType: "مادر", receivesSms: true, isPrimary: true,
  });

  return {
    db, school, classroom, period, admin, teacher, enrollment, guardian, subjectId: subject.id,
    adminContext: contextFor(school, admin.id, admin.userId, "SCHOOL_ADMIN"),
    teacherContext: contextFor(school, teacher.id, teacher.userId, "TEACHER"),
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}

type Fixture = Awaited<ReturnType<typeof buildSchool>>;

function stubProvider(answer: SmsSendResult | (() => SmsSendResult)): SmsProvider & { calls: SmsSendRequest[] } {
  const calls: SmsSendRequest[] = [];
  return {
    name: "stub",
    calls,
    async send(request) {
      calls.push(request);
      return typeof answer === "function" ? answer() : answer;
    },
  };
}

const accept = (): SmsSendResult => ({ ok: true, providerName: "stub", providerMessageId: "stub-accepted" });
const transient = (): SmsSendResult => ({ ok: false, providerName: "stub", errorCategory: "timeout", retryable: true });
const permanent = (): SmsSendResult => ({ ok: false, providerName: "stub", errorCategory: "rejected", retryable: false });

/** An attendance intent on a Saturday, made due at the fixture's fixed clock. */
async function attendanceIntent(fixture: Fixture, businessDate = "2026-11-28") {
  await submitAttendanceForContext(fixture.adminContext, {
    classroomId: fixture.classroom.id, periodId: fixture.period.id, businessDate,
    records: [{ enrollmentId: fixture.enrollment.id, status: "ABSENT" }],
  }, { now: new Date("2026-11-28T06:30:00Z") });
  const [row] = await fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id), eq(notificationOutbox.eventType, "ATTENDANCE"),
  )).orderBy(desc(notificationOutbox.createdAt), desc(notificationOutbox.id)).limit(1);
  await fixture.db.update(notificationOutbox).set({ nextAttemptAt: new Date("2026-11-28T00:00:00Z") }).where(eq(notificationOutbox.id, row.id));
  return row;
}

async function reload(fixture: Fixture, id: string) {
  const [row] = await fixture.db.select().from(notificationOutbox)
    .where(and(eq(notificationOutbox.id, id), eq(notificationOutbox.schoolId, fixture.school.id))).limit(1);
  return row;
}

async function attempts(fixture: Fixture, id: string) {
  return fixture.db.select().from(notificationLogs)
    .where(and(eq(notificationLogs.schoolId, fixture.school.id), eq(notificationLogs.notificationOutboxId, id)))
    .orderBy(asc(notificationLogs.attemptNumber));
}

const DUE = new Date("2026-11-28T07:00:00Z");

describe.skipIf(!canRun)("notification reliability", () => {
  describe("idempotency", () => {
    it("keeps one key across every retry of the same notification", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      const keys = new Set<string>();

      let now = DUE;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await processNotifications({ now, provider: stubProvider(transient) , schoolId: currentSchoolId });
        const after = await reload(fixture, row.id);
        keys.add(after.idempotencyKey);
        now = after.nextAttemptAt!;
      }

      expect(keys.size).toBe(1);
      expect([...keys][0]).toBe(row.idempotencyKey);
      // The provider is handed the same logical notification every time.
      expect((await attempts(fixture, row.id)).map((a) => a.attemptNumber)).toEqual([1, 2, 3]);
    });

    it("does not create a second outbox row for a re-saved attendance record", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      // A second submission of the same status is a no-op for the intent.
      await submitAttendanceForContext(fixture.adminContext, {
        classroomId: fixture.classroom.id, periodId: fixture.period.id, businessDate: "2026-11-28",
        records: [{ enrollmentId: fixture.enrollment.id, status: "ABSENT" }],
      }, { now: new Date("2026-11-28T06:40:00Z") });

      const rows = await fixture.db.select().from(notificationOutbox).where(and(
        eq(notificationOutbox.schoolId, fixture.school.id), eq(notificationOutbox.eventType, "ATTENDANCE"),
      ));
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(row.id);
    });

    it("records the accepted attempt and leaves the row SENT exactly once", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await processNotifications({ now: DUE, provider: stubProvider(accept), schoolId: currentSchoolId });

      expect((await reload(fixture, row.id)).attemptCount).toBe(1);
      const log = await attempts(fixture, row.id);
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ attemptNumber: 1, provider: "stub", status: "SENT", providerMessageId: "stub-accepted", errorCategory: null });
    });

    it("does not re-send a row that is already SENT", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await processNotifications({ now: DUE, provider: stubProvider(accept), schoolId: currentSchoolId });

      const provider = stubProvider(accept);
      const summary = await processNotifications({ now: new Date(DUE.getTime() + 60_000), provider , schoolId: currentSchoolId });
      expect(summary.claimed).toBe(0);
      expect(provider.calls).toHaveLength(0);
      expect((await reload(fixture, row.id)).attemptCount).toBe(1);
    });
  });

  describe("attempt logs", () => {
    it("records a transient failure as RETRYABLE and a separate record for the retry", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);

      await processNotifications({ now: DUE, provider: stubProvider(transient), schoolId: currentSchoolId });
      const first = await attempts(fixture, row.id);
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ attemptNumber: 1, status: "RETRYABLE", errorCategory: "timeout" });

      const scheduled = await reload(fixture, row.id);
      await processNotifications({ now: scheduled.nextAttemptAt!, provider: stubProvider(accept), schoolId: currentSchoolId });

      const all = await attempts(fixture, row.id);
      expect(all.map((a) => [a.attemptNumber, a.status])).toEqual([[1, "RETRYABLE"], [2, "SENT"]]);
      // A failed attempt is history, not something a later attempt overwrites.
      expect(all[0].errorCategory).toBe("timeout");
    });

    it("records a permanent failure as PERMANENT and does not retry", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await processNotifications({ now: DUE, provider: stubProvider(permanent), schoolId: currentSchoolId });

      const log = await attempts(fixture, row.id);
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ attemptNumber: 1, status: "PERMANENT", errorCategory: "rejected" });
      expect((await reload(fixture, row.id)).status).toBe("FAILED");
    });

    it("keeps attempt numbers unique under concurrent ticks", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);

      const provider = stubProvider(accept);
      await Promise.all([
        processNotifications({ now: DUE, provider , schoolId: currentSchoolId }),
        processNotifications({ now: DUE, provider , schoolId: currentSchoolId }),
      ]);

      const log = await attempts(fixture, row.id);
      expect(log).toHaveLength(1);
      expect(new Set(log.map((a) => a.attemptNumber)).size).toBe(1);
      expect(provider.calls).toHaveLength(1);
    });

    it("stores no message body and no phone number on the attempt record", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await processNotifications({ now: DUE, provider: stubProvider(accept), schoolId: currentSchoolId });

      const [log] = await attempts(fixture, row.id);
      const persisted = JSON.stringify(log);
      expect(persisted).not.toContain("آرین");
      expect(persisted).not.toContain(fixture.guardian.normalizedMobile!);
      expect(Object.keys(log)).not.toContain("message");
      expect(Object.keys(log)).not.toContain("recipientMobile");
    });

    it("writes no attempt record for a cancellation, because no provider was called", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await fixture.db.update(studentGuardians).set({ receivesSms: false }).where(and(
        eq(studentGuardians.schoolId, fixture.school.id), eq(studentGuardians.guardianId, fixture.guardian.id),
      ));

      await processNotifications({ now: DUE, provider: stubProvider(accept), schoolId: currentSchoolId });
      expect(await attempts(fixture, row.id)).toHaveLength(0);
      expect((await reload(fixture, row.id)).cancelReason).toBe("CONSENT_WITHDRAWN");
    });
  });

  describe("audit events", () => {
    it("records a terminal failure against the school, attributed to the processor", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await processNotifications({ now: DUE, provider: stubProvider(permanent), schoolId: currentSchoolId });

      const [event] = await fixture.db.select().from(auditLogs).where(and(
        eq(auditLogs.schoolId, fixture.school.id), eq(auditLogs.action, "NOTIFICATION_FAILED"),
      ));
      expect(event).toMatchObject({ entityType: "NOTIFICATION_OUTBOX", entityId: row.id, systemActor: "notification_processor", actorUserId: null });
      expect(event.metadata).toMatchObject({ errorCategory: "rejected", attemptCount: 1 });
      // No message body or phone number in the audit metadata.
      expect(JSON.stringify(event.metadata)).not.toContain("آرین");
      expect(JSON.stringify(event.metadata)).not.toContain(fixture.guardian.normalizedMobile!);
    });

    it("records a cancellation with its reason and the event type", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await fixture.db.update(guardians).set({ status: "ARCHIVED" }).where(eq(guardians.id, fixture.guardian.id));

      await processNotifications({ now: DUE, provider: stubProvider(accept), schoolId: currentSchoolId });

      const [event] = await fixture.db.select().from(auditLogs).where(and(
        eq(auditLogs.schoolId, fixture.school.id), eq(auditLogs.action, "NOTIFICATION_CANCELLED"),
      ));
      expect(event).toMatchObject({ entityId: row.id, systemActor: "notification_processor" });
      expect(event.metadata).toMatchObject({ reason: "GUARDIAN_INACTIVE", eventType: "ATTENDANCE" });
    });

    it("records exactly one event per failed notification, not one per retry", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);

      // Two retryable failures, then a permanent one: only the last is a business fact.
      let now = DUE;
      await processNotifications({ now, provider: stubProvider(transient) , schoolId: currentSchoolId });
      now = (await reload(fixture, row.id)).nextAttemptAt!;
      await processNotifications({ now, provider: stubProvider(transient) , schoolId: currentSchoolId });
      now = (await reload(fixture, row.id)).nextAttemptAt!;
      await processNotifications({ now, provider: stubProvider(permanent) , schoolId: currentSchoolId });

      const events = await fixture.db.select().from(auditLogs).where(and(
        eq(auditLogs.schoolId, fixture.school.id), eq(auditLogs.action, "NOTIFICATION_FAILED"),
      ));
      expect(events).toHaveLength(1);
    });

    it("scopes every event to its own school", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      await attendanceIntent(alpha);
      await processNotifications({ now: DUE, provider: stubProvider(permanent), schoolId: currentSchoolId });

      const alphaEvents = await alpha.db.select().from(auditLogs).where(eq(auditLogs.schoolId, alpha.school.id));
      const betaEvents = await beta.db.select().from(auditLogs).where(eq(auditLogs.schoolId, beta.school.id));
      expect(alphaEvents.length).toBeGreaterThan(0);
      expect(betaEvents).toHaveLength(0);
    });
  });

  describe("manual re-send", () => {
    async function aSentNotification(fixture: Fixture) {
      const row = await attendanceIntent(fixture);
      await processNotifications({ now: DUE, provider: stubProvider(accept), schoolId: currentSchoolId });
      return reload(fixture, row.id);
    }

    it("creates a new row linked to the original and leaves the original untouched", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);
      const before = { ...original };

      const created = await resendNotificationForContext(fixture.adminContext, {
        notificationId: original.id, reason: "خانواده پیام را دریافت نکرده است",
      }, { now: DUE });

      expect(created.id).not.toBe(original.id);
      expect(created).toMatchObject({
        resendOfId: original.id,
        status: "PENDING",
        eventType: original.eventType,
        attendanceRecordId: original.attendanceRecordId,
        guardianId: original.guardianId,
        recipientMobile: original.recipientMobile,
        message: original.message,
        attemptCount: 0,
      });
      // The original is byte-for-byte unchanged, including its claim and attempt count.
      expect(await reload(fixture, original.id)).toMatchObject({
        status: before.status, attemptCount: before.attemptCount, processedAt: before.processedAt, resendOfId: null,
      });
    });

    it("audits the request with the actor and the reason", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);
      const created = await resendNotificationForContext(fixture.adminContext, {
        notificationId: original.id, reason: "پیامک ناموفق بود",
      }, { now: DUE });

      const [event] = await fixture.db.select().from(auditLogs).where(and(
        eq(auditLogs.schoolId, fixture.school.id), eq(auditLogs.action, "NOTIFICATION_RESENT"),
      ));
      expect(event).toMatchObject({
        actorUserId: fixture.admin.userId,
        actorMembershipId: fixture.admin.id,
        entityId: created.id,
        systemActor: null,
      });
      expect(event.metadata).toMatchObject({ originalId: original.id, rootId: original.id, reason: "پیامک ناموفق بود", resendNumber: 1 });
    });

    it("enforces the cap of two server-side", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);

      await resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "بار اول" }, { now: DUE });
      await resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "بار دوم" }, { now: DUE });

      await expect(
        resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "بار سوم" }, { now: DUE }),
      ).rejects.toThrow(/دو بار/);
      expect(MAX_MANUAL_RESENDS).toBe(2);

      const children = await fixture.db.select().from(notificationOutbox).where(and(
        eq(notificationOutbox.schoolId, fixture.school.id), eq(notificationOutbox.resendOfId, original.id),
      ));
      expect(children).toHaveLength(2);
    });

    it("does not let concurrent requests exceed the cap", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);

      const results = await Promise.allSettled([
        resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "هم‌زمان ۱" }, { now: DUE }),
        resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "هم‌زمان ۲" }, { now: DUE }),
        resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "هم‌زمان ۳" }, { now: DUE }),
      ]);

      const created = results.filter((r) => r.status === "fulfilled");
      expect(created.length).toBeLessThanOrEqual(MAX_MANUAL_RESENDS);
      const children = await fixture.db.select().from(notificationOutbox).where(and(
        eq(notificationOutbox.schoolId, fixture.school.id), eq(notificationOutbox.resendOfId, original.id),
      ));
      expect(children.length).toBeLessThanOrEqual(MAX_MANUAL_RESENDS);
    });

    it("refuses a notification that is still in flight", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await expect(
        resendNotificationForContext(fixture.adminContext, { notificationId: row.id, reason: "زودتر" }, { now: DUE }),
      ).rejects.toThrow(/صف/);
    });

    it("refuses a notification from another school", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const original = await aSentNotification(beta);

      await expect(
        resendNotificationForContext(alpha.adminContext, { notificationId: original.id, reason: "بین مدرسه" }, { now: DUE }),
      ).rejects.toThrow(/پیدا نشد/);
    });

    it("refuses a teacher", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);
      await expect(
        resendNotificationForContext(fixture.teacherContext, { notificationId: original.id, reason: "دبیر" }, { now: DUE }),
      ).rejects.toThrow(/School Admin/);
    });

    it("refuses a re-send for a suspended or archived school, without touching the queue", async () => {
      for (const status of ["SUSPENDED", "ARCHIVED"] as const) {
        const fixture = await buildSchool({ status });
        // The fixture is built non-operational, so the row is held rather than sent. It is
        // still a terminal enough row to re-send from, which is the point: the refusal must
        // come from the school's status, not from the row's.
        const row = await attendanceIntent(fixture);
        await fixture.db.update(notificationOutbox).set({ status: "FAILED" }).where(eq(notificationOutbox.id, row.id));

        const before = (await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.schoolId, fixture.school.id))).length;
        await expect(
          resendNotificationForContext(fixture.adminContext, { notificationId: row.id, reason: "دوباره" }, { now: DUE }),
        ).rejects.toThrow("School is not operational.");
        const after = await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.schoolId, fixture.school.id));
        // Nothing was queued and no audit event was written for a refused request.
        expect(after).toHaveLength(before);
        expect(after.some((candidate) => candidate.resendOfId === row.id)).toBe(false);
        expect(await fixture.db.select().from(auditLogs).where(and(
          eq(auditLogs.schoolId, fixture.school.id), eq(auditLogs.action, "NOTIFICATION_RESENT"),
        ))).toHaveLength(0);
      }
    });

    it("refuses once the original's delivery day has passed", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);
      await expect(
        resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "فردا" }, {
          now: new Date("2026-11-29T06:00:00Z"),
        }),
      ).rejects.toThrow(/مهلت/);
    });

    it("still passes through consent on the processor's next tick", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);
      const created = await resendNotificationForContext(fixture.adminContext, {
        notificationId: original.id, reason: "تکرار",
      }, { now: DUE });

      // Consent withdrawn after the re-send was queued: the re-send is cancelled, not sent.
      await fixture.db.update(studentGuardians).set({ receivesSms: false }).where(and(
        eq(studentGuardians.schoolId, fixture.school.id), eq(studentGuardians.guardianId, fixture.guardian.id),
      ));
      await processNotifications({ now: new Date(DUE.getTime() + 1000), provider: stubProvider(accept), schoolId: currentSchoolId });

      expect((await reload(fixture, created.id)).cancelReason).toBe("CONSENT_WITHDRAWN");
    });

    it("lists the school's originals with their re-send counts", async () => {
      const fixture = await buildSchool();
      const original = await aSentNotification(fixture);
      await resendNotificationForContext(fixture.adminContext, { notificationId: original.id, reason: "شمارش" }, { now: DUE });

      const listed = await listResendableNotificationsForContext(fixture.adminContext);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({ id: original.id, resendCount: 1 });
    });
  });
});
