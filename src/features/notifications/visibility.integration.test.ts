import { config } from "dotenv";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  classrooms,
  grades,
  guardians,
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
import { insertEnrollment, insertStudentIdentity } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { submitAttendanceForContext } from "@/features/attendance/services";
import { createClassActivityForContext } from "@/features/activities/services";
import { recordActivityOutcomesForContext } from "@/features/activities/outcome-services";
import type { SmsProvider, SmsSendResult } from "@/lib/sms";

import { processNotifications } from "./processing";
import { notificationListFilterSchema } from "./schema";
import {
  getNotificationDetailForContext,
  listNotificationClassroomsForContext,
  listNotificationStudentsForContext,
  listNotificationsForContext,
} from "./queries";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

async function buildSchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({
    slug: `view-${crypto.randomUUID()}`, name: "View School", timezone: "Asia/Tehran",
  }).returning();
  const year = await insertSchoolYear({ schoolId: school.id, code: `V${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`, name: "سال", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
  const [period] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const adminUser = `view-admin-${crypto.randomUUID()}`;
  const teacherUser = `view-teacher-${crypto.randomUUID()}`;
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

  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [student] = await insertStudentIdentity({
    studentNumber: `81${suffix.slice(1)}`, firstName: "آرین", lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix), birthDate: "2016-01-01",
  }, db);
  const [enrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "A-1",
    academicYearId: year.id, classroomId: classroom.id, startDate: "2026-09-23",
  }, db);
  const [guardian] = await db.insert(guardians).values({
    schoolId: school.id, firstName: "مریم", lastName: "احمدی",
    normalizedMobile: `09${crypto.randomUUID().replaceAll("-", "").replace(/[a-f]/g, "3").slice(0, 9)}`,
  }).returning();
  await db.insert(studentGuardians).values({
    schoolId: school.id, studentId: student.id, guardianId: guardian.id, relationshipType: "مادر", receivesSms: true, isPrimary: true,
  });

  return {
    db, school, classroom, period, admin, teacher, enrollment, guardian, student, subjectId: subject.id,
    adminContext: contextFor(school, admin.id, admin.userId, "SCHOOL_ADMIN"),
    teacherContext: contextFor(school, teacher.id, teacher.userId, "TEACHER"),
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}

type Fixture = Awaited<ReturnType<typeof buildSchool>>;
type SchoolRow = typeof SchoolTable.$inferSelect;

function stubProvider(): SmsProvider {
  return {
    name: "stub",
    async send(): Promise<SmsSendResult> {
      return { ok: true, providerName: "stub", providerMessageId: "stub-1" };
    },
  };
}

/** An attendance intent, due at the fixture's fixed clock. */
async function attendanceIntent(fixture: Fixture, businessDate = "2026-11-28", status: "ABSENT" | "PRESENT" = "ABSENT") {
  await submitAttendanceForContext(fixture.adminContext, {
    classroomId: fixture.classroom.id, periodId: fixture.period.id, businessDate,
    records: [{ enrollmentId: fixture.enrollment.id, status }],
  }, { now: new Date("2026-11-28T06:30:00Z") });
  const [row] = await fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id), eq(notificationOutbox.eventType, "ATTENDANCE"),
  )).limit(1);
  await fixture.db.update(notificationOutbox).set({ nextAttemptAt: new Date("2026-11-28T00:00:00Z") }).where(eq(notificationOutbox.id, row.id));
  return row;
}

/** An activity intent through the real Phase 7 services. */
async function activityIntent(fixture: Fixture) {
  const activity = await createClassActivityForContext(fixture.teacherContext, {
    classroomId: fixture.classroom.id, subjectId: fixture.subjectId, activityDate: "2026-11-28",
    category: "CLASSROOM_HOMEWORK", title: "تکلیف",
  }, new Date("2026-11-28T06:30:00Z"));
  await recordActivityOutcomesForContext(fixture.teacherContext, {
    classActivityId: activity.id, records: [{ enrollmentId: fixture.enrollment.id, outcome: "WEAK" }],
  });
  const [row] = await fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id), eq(notificationOutbox.eventType, "ACTIVITY"),
  )).limit(1);
  await fixture.db.update(notificationOutbox).set({ nextAttemptAt: new Date("2026-11-28T00:00:00Z") }).where(eq(notificationOutbox.id, row.id));
  return row;
}

describe.skipIf(!canRun)("notification visibility", () => {
  describe("list", () => {
    it("returns the school's rows with the student, class, and event date resolved", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);

      const { rows, total } = await listNotificationsForContext(fixture.adminContext);
      expect(total).toBe(1);
      expect(rows[0]).toMatchObject({
        id: row.id,
        eventType: "ATTENDANCE",
        status: "PENDING",
        studentName: "آرین احمدی",
        classroomName: "کلاس الف",
        eventDate: "2026-11-28",
        attemptCount: 0,
      });
    });

    it("resolves an activity notification's student through its own source", async () => {
      const fixture = await buildSchool();
      await activityIntent(fixture);

      const { rows } = await listNotificationsForContext(fixture.adminContext);
      expect(rows[0]).toMatchObject({ eventType: "ACTIVITY", studentName: "آرین احمدی", eventDate: "2026-11-28" });
    });

    it("never returns another school's rows", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      await attendanceIntent(alpha);
      await attendanceIntent(beta);

      const alphaRows = await listNotificationsForContext(alpha.adminContext);
      expect(alphaRows.total).toBe(1);
      expect(alphaRows.rows[0].id).not.toBe((await listNotificationsForContext(beta.adminContext)).rows[0].id);
    });

    it("filters by status, event type, class, and student", async () => {
      const fixture = await buildSchool();
      const attendance = await attendanceIntent(fixture);
      await activityIntent(fixture);

      expect((await listNotificationsForContext(fixture.adminContext, { eventType: "ATTENDANCE" })).rows.map((r) => r.id)).toEqual([attendance.id]);
      expect((await listNotificationsForContext(fixture.adminContext, { eventType: "ACTIVITY" })).total).toBe(1);
      expect((await listNotificationsForContext(fixture.adminContext, { status: "PENDING" })).total).toBe(2);
      expect((await listNotificationsForContext(fixture.adminContext, { status: "SENT" })).total).toBe(0);
      expect((await listNotificationsForContext(fixture.adminContext, { classroomId: fixture.classroom.id })).total).toBe(2);
      expect((await listNotificationsForContext(fixture.adminContext, { studentId: fixture.student.id })).total).toBe(2);
    });

    it("filters by creation date range", async () => {
      const fixture = await buildSchool();
      await attendanceIntent(fixture);
      expect((await listNotificationsForContext(fixture.adminContext, { fromDate: "2000-01-01", toDate: "2000-01-02" })).total).toBe(0);
      expect((await listNotificationsForContext(fixture.adminContext, { fromDate: "2000-01-01" })).total).toBe(1);
    });

    it("counts a re-send against its original and lists it linked", async () => {
      const fixture = await buildSchool();
      const original = await attendanceIntent(fixture);
      // A manual re-send, written directly: the visibility layer must not care who made it.
      await fixture.db.insert(notificationOutbox).values({
        schoolId: fixture.school.id,
        eventType: original.eventType,
        attendanceRecordId: original.attendanceRecordId,
        guardianId: original.guardianId,
        recipientMobile: original.recipientMobile,
        message: original.message,
        policyDecision: true,
        idempotencyKey: `resend:${original.id}:1:${original.guardianId}`,
        resendOfId: original.id,
        status: "PENDING",
      });

      const { rows } = await listNotificationsForContext(fixture.adminContext);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.id === original.id)?.resendCount).toBe(1);
      expect(rows.find((row) => row.resendOfId === original.id)).toBeTruthy();
    });

    it("drops a malformed filter rather than failing the page", async () => {
      const parsed = notificationListFilterSchema.safeParse({ status: "NOT_A_STATUS", page: "-2" });
      expect(parsed.success).toBe(false);

      const fixture = await buildSchool();
      await attendanceIntent(fixture);
      // What the page does with an unparsable query string: no filter at all.
      expect((await listNotificationsForContext(fixture.adminContext, {})).total).toBe(1);
    });
  });

  describe("detail", () => {
    it("explains a delivered notification with its attempt history", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider: stubProvider(), schoolId: fixture.school.id });

      const detail = await getNotificationDetailForContext(fixture.adminContext, row.id);
      expect(detail?.notification).toMatchObject({ id: row.id, status: "SENT", studentName: "آرین احمدی" });
      expect(detail?.attempts).toHaveLength(1);
      expect(detail?.attempts[0]).toMatchObject({ attemptNumber: 1, status: "SENT", provider: "stub" });
      // Accepted, never "delivered": the audit trail reports the provider's answer only.
      expect(JSON.stringify(detail?.attempts)).not.toContain("delivered");
    });

    it("returns null for another school's notification", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      const row = await attendanceIntent(beta);
      expect(await getNotificationDetailForContext(alpha.adminContext, row.id)).toBeNull();
    });

    it("returns null for an id that does not exist", async () => {
      const fixture = await buildSchool();
      expect(await getNotificationDetailForContext(fixture.adminContext, crypto.randomUUID())).toBeNull();
    });

    it("surfaces a cancellation reason and the audit event that explains it", async () => {
      const fixture = await buildSchool();
      const row = await attendanceIntent(fixture);
      await fixture.db.update(studentGuardians).set({ receivesSms: false }).where(and(
        eq(studentGuardians.schoolId, fixture.school.id), eq(studentGuardians.guardianId, fixture.guardian.id),
      ));
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider: stubProvider(), schoolId: fixture.school.id });

      const detail = await getNotificationDetailForContext(fixture.adminContext, row.id);
      expect(detail?.notification.cancelReason).toBe("CONSENT_WITHDRAWN");
      expect(detail?.attempts).toHaveLength(0);
      expect(detail?.auditEvents.some((event) => event.action === "NOTIFICATION_CANCELLED")).toBe(true);
    });

    it("links a re-send to its original and lists the original's re-sends", async () => {
      const fixture = await buildSchool();
      const original = await attendanceIntent(fixture);
      const [child] = await fixture.db.insert(notificationOutbox).values({
        schoolId: fixture.school.id,
        eventType: original.eventType,
        attendanceRecordId: original.attendanceRecordId,
        guardianId: original.guardianId,
        recipientMobile: original.recipientMobile,
        message: original.message,
        policyDecision: true,
        idempotencyKey: `resend:${original.id}:1:${original.guardianId}`,
        resendOfId: original.id,
        status: "PENDING",
      }).returning();

      const childDetail = await getNotificationDetailForContext(fixture.adminContext, child.id);
      expect(childDetail?.original?.id).toBe(original.id);

      const parentDetail = await getNotificationDetailForContext(fixture.adminContext, original.id);
      expect(parentDetail?.resends.map((row) => row.id)).toEqual([child.id]);
    });
  });

  describe("filter options", () => {
    it("offers only the school's own classes and students", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();

      expect((await listNotificationClassroomsForContext(alpha.adminContext)).map((row) => row.id)).toEqual([alpha.classroom.id]);
      expect((await listNotificationStudentsForContext(alpha.adminContext)).map((row) => row.id)).toEqual([alpha.student.id]);
      // Narrowing by another school's class yields nothing, because the class id is applied
      // under the reader's own school id.
      expect(await listNotificationStudentsForContext(alpha.adminContext, beta.classroom.id)).toHaveLength(0);
    });
  });
});
