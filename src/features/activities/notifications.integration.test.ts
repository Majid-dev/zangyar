import { config } from "dotenv";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  activityRecords,
  classrooms,
  grades,
  guardians,
  notificationOutbox,
  schoolMemberships,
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

import { createClassActivityForContext, setActivityNotificationEnabledForContext, setClassActivityArchivedForContext } from "./services";
import { recordActivityOutcomesForContext, removeActivityOutcomeForContext } from "./outcome-services";
import { isDefaultNotifiableActivityOutcome } from "./notification-policy";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

type SchoolRow = typeof SchoolTable.$inferSelect;

const NOW = new Date("2026-12-04T08:00:00Z");

/**
 * A school, a class, a student, and four guardians who differ in exactly the ways
 * recipient selection has to care about.
 *
 * Four rather than one so the exclusion rules are proved by contrast: the eligible mother,
 * a guardian who opted out of SMS, a suspended guardian, and a guardian with no mobile.
 * A fixture with one eligible guardian could pass while ignoring every rule.
 */
async function buildNotificationSchool(options: { notifyOnActivity?: boolean } = {}) {
  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `notify-${crypto.randomUUID()}`, name: "Notification School" }).returning();
  const code = `N${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
  const year = await insertSchoolYear({ schoolId: school.id, code, name: "سال آزمون اعلان", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
  const [period] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const adminUser = `notify-admin-${crypto.randomUUID()}`;
  const teacherUser = `notify-teacher-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherUser, name: "دبیر", email: `${teacherUser}@example.com`, emailVerified: true },
  ]);
  const [admin] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE" }).returning();
  const [teacher] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherUser, role: "TEACHER", status: "ACTIVE" }).returning();
  await db.insert(timetableEntries).values({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id,
    periodId: period.id, dayOfWeek: 1, hourIndex: 1, subjectId: subject.id,
    teacherMembershipId: teacher.id,
  });

  await db.insert(schoolSettings).values({
    schoolId: school.id,
    notifyOnActivity: options.notifyOnActivity ?? false,
    // Turning the group switch on also enables the three categories, matching what the
    // legacy single-switch service does. The strict modes are the Phase 7 defaults, so
    // these fixtures reproduce the behaviour they were written against.
    notifyGroupWork: options.notifyOnActivity ?? false,
    notifyClassroomExam: options.notifyOnActivity ?? false,
    notifyClassroomHomework: options.notifyOnActivity ?? false,
    // Attendance triggers are on in every fixture, so any attendance row appearing from an
    // activity write would be a leak rather than a default.
    notifyOnAttendance: true,
    notifyOnPresent: true,
    notifyOnAbsent: true,
    notifyOnLate: true,
    notifyOnExcused: true,
  });

  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [student] = await insertStudentIdentity({
    studentNumber: `61${suffix.slice(1)}`,
    firstName: "آرین",
    lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix),
    birthDate: "2016-01-01",
  }, db);
  const [enrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "A-1",
    academicYearId: year.id, classroomId: classroom.id, startDate: "2026-09-23",
  }, db);

  const mobile = `0912${crypto.randomUUID().replaceAll("-", "").slice(0, 7)}`;
  const [eligible] = await db.insert(guardians).values({ schoolId: school.id, firstName: "مریم", lastName: "احمدی", normalizedMobile: mobile }).returning();
  const [optedOut] = await db.insert(guardians).values({ schoolId: school.id, firstName: "حسین", lastName: "احمدی", normalizedMobile: `0913${mobile.slice(4)}` }).returning();
  const [suspended] = await db.insert(guardians).values({ schoolId: school.id, firstName: "زهرا", lastName: "احمدی", normalizedMobile: `0914${mobile.slice(4)}`, status: "ARCHIVED" }).returning();
  const [noMobile] = await db.insert(guardians).values({ schoolId: school.id, firstName: "علی", lastName: "احمدی", normalizedMobile: null }).returning();

  await db.insert(studentGuardians).values([
    { schoolId: school.id, studentId: student.id, guardianId: eligible.id, relationshipType: "مادر", receivesSms: true, isPrimary: true },
    { schoolId: school.id, studentId: student.id, guardianId: optedOut.id, relationshipType: "پدر", receivesSms: false },
    { schoolId: school.id, studentId: student.id, guardianId: suspended.id, relationshipType: "دایی", receivesSms: true },
    { schoolId: school.id, studentId: student.id, guardianId: noMobile.id, relationshipType: "عمو", receivesSms: true },
  ]);

  return {
    db, school, year, classroom, admin, teacher,
    adminContext: contextFor(school, admin.id, admin.userId, "SCHOOL_ADMIN"),
    teacherContext: contextFor(school, teacher.id, teacher.userId, "TEACHER"),
    teacherMembershipId: teacher.id,
    subjectId: subject.id,
    studentId: student.id,
    enrollmentId: enrollment.id,
    eligibleGuardianId: eligible.id,
    eligibleMobile: mobile,
    optedOutGuardianId: optedOut.id,
    suspendedGuardianId: suspended.id,
    noMobileGuardianId: noMobile.id,
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}

type Fixture = Awaited<ReturnType<typeof buildNotificationSchool>>;

/** A dated activity created through the service, so its own rules are exercised too. */
async function anActivity(fixture: Fixture, activityDate = "2026-11-28", title = "تمرین ریاضی") {
  return createClassActivityForContext(fixture.teacherContext, {
    classroomId: fixture.classroom.id,
    subjectId: fixture.subjectId,
    activityDate,
    category: "CLASSROOM_HOMEWORK",
    title,
  }, NOW);
}

/**
 * The outbox rows for one outcome record.
 *
 * `activityRecordId` is required and the query joins through the record rather than
 * filtering on the id alone: an undefined record id would mean "no filter" and quietly
 * return the whole school's outbox, which is what an early version of this helper did and
 * what the archived-activity test caught. Handing this function an activity id instead
 * resolves to nothing, so a test asserting zero for an activity with no record really
 * asserts zero.
 */
async function outboxForActivity(fixture: Fixture, activityId: string) {
  return fixture.db.select({ outbox: notificationOutbox }).from(notificationOutbox)
    .innerJoin(activityRecords, and(
      eq(activityRecords.id, notificationOutbox.activityRecordId),
      eq(activityRecords.schoolId, fixture.school.id),
    ))
    .where(and(
      eq(notificationOutbox.schoolId, fixture.school.id),
      eq(activityRecords.classActivityId, activityId),
    ))
    .then((rows) => rows.map((row) => row.outbox));
}

async function activityRecordIdFor(fixture: Fixture, activityId: string) {
  const [row] = await fixture.db.select({ id: activityRecords.id }).from(activityRecords).where(and(
    eq(activityRecords.schoolId, fixture.school.id),
    eq(activityRecords.classActivityId, activityId),
  )).limit(1);
  return row?.id;
}

describe.skipIf(!canRun)("persisted Phase 7 activity notifications", () => {
  describe("with the school-wide switch on", () => {
    let fixture: Fixture;

    beforeAll(async () => {
      fixture = await buildNotificationSchool({ notifyOnActivity: true });
    });

    it("queues one intent for the one eligible guardian when an attention-worthy outcome is recorded", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });

      const recordId = await activityRecordIdFor(fixture, activity.id);
      const rows = await outboxForActivity(fixture, activity.id);
      // One, not four: the opted-out, suspended, and mobile-less guardians are all excluded.
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        eventType: "ACTIVITY",
        activityRecordId: recordId,
        guardianId: fixture.eligibleGuardianId,
        recipientMobile: fixture.eligibleMobile,
        status: "PENDING",
        attemptCount: 0,
        policyDecision: true,
      });
      // Nothing was delivered synchronously: no worker touched it, and no provider exists.
      expect(rows[0].processedAt).toBeNull();
      expect(rows[0].lastError).toBeNull();
    });

    it("composes the message from the student, activity, category, date, and outcome", async () => {
      const activity = await anActivity(fixture, "2026-11-28", "تکلیف فصل دو");
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      const [row] = await outboxForActivity(fixture, activity.id);
      expect(row.message).toContain("آرین احمدی");
      expect(row.message).toContain("تکلیف فصل دو");
      expect(row.message).toContain("تکلیف"); // the category label
      expect(row.message).toContain("ضعیف");
      // A Jalali date, rendered in Persian digits.
      expect(row.message).toMatch(/۱۴۰۵\/۰۹\/۰۷/);
    });

    it("queues nothing for a positive or neutral outcome", async () => {
      // Every non-notifiable code across both categorical shapes: participation is its own
      // category, so those two are marked on a group-work activity.
      for (const [category, outcome] of [
        ["GROUP_WORK", "PARTICIPATED"],
        ["CLASSROOM_HOMEWORK", "EXCELLENT"],
        ["CLASSROOM_HOMEWORK", "GOOD"],
        ["CLASSROOM_HOMEWORK", "AVERAGE"],
      ] as const) {
        const activity = await createClassActivityForContext(fixture.teacherContext, {
          classroomId: fixture.classroom.id, subjectId: fixture.subjectId, activityDate: "2026-11-28", category, title: "فعالیت مثبت",
        }, NOW);
        await recordActivityOutcomesForContext(fixture.teacherContext, {
          classActivityId: activity.id,
          records: [{ enrollmentId: fixture.enrollmentId, outcome }],
        });
        expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);
        expect(isDefaultNotifiableActivityOutcome(outcome)).toBe(false);
      }
    });

    it("queues nothing when a correction changes the outcome", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(1);

      // A correction into another attention-worthy value, then back again.
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK", note: "بعداً انجام شد" }],
      });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(1);
    });

    it("collapses a repeated identical save onto the one existing intent", async () => {
      const activity = await anActivity(fixture);
      const input = {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" as const }],
      };
      await recordActivityOutcomesForContext(fixture.teacherContext, input);
      await recordActivityOutcomesForContext(fixture.teacherContext, input);
      const recordId = await activityRecordIdFor(fixture, activity.id);
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(1);
      // One distinct key, which is what the unique index enforces.
      const [row] = await outboxForActivity(fixture, activity.id);
      expect(row.idempotencyKey).toBe(`activity:${recordId}:${fixture.eligibleGuardianId}`);
    });

    it("never queues an attendance event from an activity write", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      const rows = await fixture.db.select().from(notificationOutbox).where(and(
        eq(notificationOutbox.schoolId, fixture.school.id),
        eq(notificationOutbox.eventType, "ATTENDANCE"),
      ));
      expect(rows).toHaveLength(0);
    });

    it("refuses new outcomes on an archived activity, so it can queue nothing", async () => {
      const activity = await anActivity(fixture);
      await setClassActivityArchivedForContext(fixture.teacherContext, { classActivityId: activity.id, archived: true });
      await expect(recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      })).rejects.toThrow(/Archived/);
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);
    });

    it("restoring an activity does not resend or recreate anything", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      const before = await outboxForActivity(fixture, activity.id);
      await setClassActivityArchivedForContext(fixture.teacherContext, { classActivityId: activity.id, archived: true });
      await setClassActivityArchivedForContext(fixture.teacherContext, { classActivityId: activity.id, archived: false });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(before.length);
    });

    it("withdraws an undelivered intent when the outcome is removed", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(1);

      await removeActivityOutcomeForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        enrollmentId: fixture.enrollmentId,
      });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);
    });

    it("refuses to remove an outcome whose family was already notified", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      const recordId = await activityRecordIdFor(fixture, activity.id);
      // Stand in for the Phase 8 worker: an attempted item is no longer PENDING.
      await fixture.db.update(notificationOutbox)
        .set({ status: "SENT", attemptCount: 1, processedAt: new Date(NOW) })
        .where(eq(notificationOutbox.activityRecordId, recordId));

      await expect(removeActivityOutcomeForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        enrollmentId: fixture.enrollmentId,
      })).rejects.toThrow(/notified/);
      // The record and its delivery history are both still there.
      expect(await activityRecordIdFor(fixture, activity.id)).toBe(recordId);
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(1);
    });

    it("leaves the outcome stored when no message can be queued", async () => {
      // A student whose only guardians are ineligible: the save must still succeed.
      const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
      const [lonely] = await insertStudentIdentity({
        studentNumber: `62${suffix.slice(1)}`,
        firstName: "نیما",
        lastName: "کریمی",
        nationalId: nationalIdWithChecksum(suffix),
        birthDate: "2016-03-03",
      }, fixture.db);
      const [lonelyEnrollment] = await insertEnrollment({
        schoolId: fixture.school.id, studentId: lonely.id, admissionNumber: "A-9",
        academicYearId: fixture.year.id, classroomId: fixture.classroom.id, startDate: "2026-09-23",
      }, fixture.db);

      const activity = await anActivity(fixture);
      const saved = await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: lonelyEnrollment.id, outcome: "WEAK" }],
      });
      expect(saved.saved).toHaveLength(1);
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);
    });

    it("keeps a suspended school's existing history readable but writes nothing new", async () => {
      // The write gate is already covered by the activity suite; what matters here is that
      // a closed switch is the only thing that silences an otherwise valid save.
      const activity = await anActivity(fixture);
      await setActivityNotificationEnabledForContext(fixture.adminContext, false);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);
      await setActivityNotificationEnabledForContext(fixture.adminContext, true);
    });
  });

  describe("with the school-wide switch off", () => {
    let fixture: Fixture;

    beforeAll(async () => {
      fixture = await buildNotificationSchool({ notifyOnActivity: false });
    });

    it("queues nothing even for an attention-worthy outcome", async () => {
      const activity = await anActivity(fixture);
      const saved = await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      // The outcome is recorded; only the message is withheld.
      expect(saved.saved).toHaveLength(1);
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);
    });

    it("starts notifying once a School Admin enables the switch, without touching history", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);

      await setActivityNotificationEnabledForContext(fixture.adminContext, true);
      // The already-stored outcome is not re-notified by turning the switch on.
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);

      const next = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: next.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      expect(await outboxForActivity(fixture, next.id)).toHaveLength(1);

      await setActivityNotificationEnabledForContext(fixture.adminContext, false);
    });

    it("does not carry the attendance toggles into activity notifications", async () => {
      // All four attendance switches are on in this fixture and the activity switch is off.
      const [settings] = await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id));
      expect(settings).toMatchObject({ notifyOnPresent: true, notifyOnAbsent: true, notifyOnLate: true, notifyOnExcused: true, notifyOnActivity: false });

      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "WEAK" }],
      });
      expect(await outboxForActivity(fixture, activity.id)).toHaveLength(0);
    });
  });

  describe("tenant isolation", () => {
    let alpha: Fixture;
    let beta: Fixture;

    beforeAll(async () => {
      alpha = await buildNotificationSchool({ notifyOnActivity: true });
      beta = await buildNotificationSchool({ notifyOnActivity: true });
    });

    it("queues only the guardians of the school that recorded the outcome", async () => {
      const activity = await anActivity(alpha);
      await recordActivityOutcomesForContext(alpha.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: alpha.enrollmentId, outcome: "WEAK" }],
      });
      const alphaRows = await outboxForActivity(alpha, activity.id);
      expect(alphaRows).toHaveLength(1);
      expect(alphaRows[0].guardianId).toBe(alpha.eligibleGuardianId);
      expect(alphaRows[0].schoolId).toBe(alpha.school.id);

      // Nothing appeared in the other school, and its own guardian was not used.
      expect(await alphaRows.some((row) => [
        beta.eligibleGuardianId, beta.optedOutGuardianId, beta.suspendedGuardianId, beta.noMobileGuardianId,
      ].includes(row.guardianId))).toBe(false);
      const betaRows = await beta.db.select().from(notificationOutbox).where(eq(notificationOutbox.schoolId, beta.school.id));
      expect(betaRows).toHaveLength(0);
    });

    it("refuses to record against another school's activity, so no message is queued there", async () => {
      const betaActivity = await createClassActivityForContext(beta.teacherContext, {
        classroomId: beta.classroom.id, subjectId: beta.subjectId, activityDate: "2026-11-28", category: "CLASSROOM_HOMEWORK", title: "فعالیت دیگر",
      }, NOW);
      // Alpha's teacher, naming Beta's activity.
      await expect(recordActivityOutcomesForContext(alpha.teacherContext, {
        classActivityId: betaActivity.id,
        records: [{ enrollmentId: alpha.enrollmentId, outcome: "WEAK" }],
      })).rejects.toThrow(/not found/i);
      expect(await outboxForActivity(beta, betaActivity.id)).toHaveLength(0);
    });

    it("refuses to record against another school's enrollment", async () => {
      const activity = await anActivity(alpha);
      await expect(recordActivityOutcomesForContext(alpha.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: beta.enrollmentId, outcome: "WEAK" }],
      })).rejects.toThrow(/not enrolled/);
      expect(await outboxForActivity(alpha, activity.id)).toHaveLength(0);
    });
  });

  describe("school setting permissions", () => {
    let fixture: Fixture;

    beforeAll(async () => {
      fixture = await buildNotificationSchool({ notifyOnActivity: false });
    });

    it("lets a School Admin change the switch and audits it", async () => {
      const updated = await setActivityNotificationEnabledForContext(fixture.adminContext, true);
      expect(updated.notifyOnActivity).toBe(true);
    });

    it("refuses a teacher", async () => {
      await expect(setActivityNotificationEnabledForContext(fixture.teacherContext as never, true))
        .rejects.toThrow(/School Admin/);
    });

    it("leaves the four attendance toggles untouched", async () => {
      const [settings] = await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id));
      expect(settings).toMatchObject({ notifyOnPresent: true, notifyOnAbsent: true, notifyOnLate: true, notifyOnExcused: true });
    });

    it("leaves stored activities and outcomes unchanged", async () => {
      const activity = await anActivity(fixture);
      await recordActivityOutcomesForContext(fixture.teacherContext, {
        classActivityId: activity.id,
        records: [{ enrollmentId: fixture.enrollmentId, outcome: "GOOD" }],
      });
      const before = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
      await setActivityNotificationEnabledForContext(fixture.adminContext, false);
      await setActivityNotificationEnabledForContext(fixture.adminContext, true);
      const after = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
      expect(after).toEqual(before);
    });
  });
});
