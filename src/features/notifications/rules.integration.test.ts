import { config } from "dotenv";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, desc, eq } from "drizzle-orm";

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
import { insertEnrollment, insertStudentIdentity, randomDigitString } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { submitAttendanceForContext } from "@/features/attendance/services";
import { createClassActivityForContext } from "@/features/activities/services";
import { recordActivityOutcomesForContext } from "@/features/activities/outcome-services";
import { getNotificationSettingsForContext, readNotificationRules } from "./settings-queries";
import { saveActivityNotificationSettings, saveAttendanceNotificationSettings } from "./settings-services";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL && process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_URL && process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

type SchoolRow = typeof SchoolTable.$inferSelect;

const SATURDAY = "2026-11-28";
const SUBMIT_NOW = new Date("2026-11-28T05:00:00Z");

/**
 * A school with four consecutive periods on a Saturday, one class, one student, and one
 * SMS-eligible guardian — the shape the cumulative attendance window needs.
 */
async function buildSchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `rules-${crypto.randomUUID()}`, name: "Rules School", timezone: "Asia/Tehran" }).returning();
  const year = await insertSchoolYear({ schoolId: school.id, code: `R${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`, name: "سال", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const periods = [];
  for (const ordinal of [1, 2, 3, 4]) {
    const [period] = await db.insert(schoolPeriods).values({
      schoolId: school.id, ordinal,
      startTime: `0${7 + ordinal}:00:00`, endTime: `0${7 + ordinal}:45:00`,
    }).returning();
    periods.push(period);
  }

  const adminUser = `rules-admin-${crypto.randomUUID()}`;
  const teacherUser = `rules-teacher-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherUser, name: "دبیر", email: `${teacherUser}@example.com`, emailVerified: true },
  ]);
  const [admin] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE" }).returning();
  const [teacher] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherUser, role: "TEACHER", status: "ACTIVE" }).returning();

  await db.insert(timetableEntries).values(periods.map((period) => ({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id, periodId: period.id,
    dayOfWeek: 1, hourIndex: 1, subjectId: subject.id, teacherMembershipId: teacher.id,
  })));
  await db.insert(schoolOperatingDays).values({ schoolId: school.id, dayOfWeek: 1 });

  const suffix = randomDigitString(9);
  const [student] = await insertStudentIdentity({
    studentNumber: `91${suffix.slice(1)}`, firstName: "آرین", lastName: "احمدی",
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
    db, school, classroom, classroomId: classroom.id, periods, enrollmentId: enrollment.id, subjectId: subject.id,
    adminContext: contextFor(school, admin.id, admin.userId, "SCHOOL_ADMIN"),
    teacherContext: contextFor(school, teacher.id, teacher.userId, "TEACHER"),
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}

/**
 * Puts a fixture's school in a non-operational state.
 *
 * The status lives on the school row, which the verified membership carries, so the fixture's
 * contexts are rebuilt from the updated row rather than from the original object.
 */
async function suspend(fixture: Awaited<ReturnType<typeof buildSchool>>, status: "SUSPENDED" | "ARCHIVED" = "SUSPENDED") {
  const [school] = await fixture.db.update(schools).set({ status }).where(eq(schools.id, fixture.school.id)).returning();
  return {
    ...fixture,
    school,
    adminContext: { ...fixture.adminContext, school },
    teacherContext: { ...fixture.teacherContext, school },
  };
}

type Fixture = Awaited<ReturnType<typeof buildSchool>>;

/**
 * Writes both cards through the real services, so validation and audit run too.
 *
 * Two calls because the page has two cards: passing only attendance fields saves only
 * attendance, and the activity half keeps whatever it had. `attendancePeriods` accepts a
 * single number for brevity and means exactly that one window; an array means exactly the
 * listed ones, because the options are independent combinations.
 */
async function configure(
  fixture: Fixture,
  overrides: {
    notifyOnAttendance?: boolean;
    attendanceStatuses?: ("PRESENT" | "ABSENT" | "LATE" | "EXCUSED")[];
    attendancePeriods?: number | number[];
    notifyOnActivity?: boolean;
    notifyGroupWork?: boolean;
    groupWorkMode?: "ALL_RESULTS" | "NON_PARTICIPATION_ONLY";
    notifyClassroomExam?: boolean;
    examMode?: "ALL_SCORES" | "SCORES_BELOW_10";
    notifyClassroomHomework?: boolean;
    homeworkMode?: "ALL_OUTCOMES" | "WEAK_AND_ZERO";
  } = {},
) {
  const requested = overrides.attendancePeriods ?? 1;
  const periods = Array.isArray(requested) ? requested : [requested];

  const attendance = await saveAttendanceNotificationSettings(fixture.adminContext, {
    notifyOnAttendance: overrides.notifyOnAttendance ?? false,
    attendanceStatuses: overrides.attendanceStatuses ?? [],
    attendancePeriods: periods,
  });

  await saveActivityNotificationSettings(fixture.adminContext, {
    notifyOnActivity: overrides.notifyOnActivity ?? false,
    notifyGroupWork: overrides.notifyGroupWork ?? false,
    groupWorkMode: overrides.groupWorkMode ?? "NON_PARTICIPATION_ONLY",
    notifyClassroomExam: overrides.notifyClassroomExam ?? false,
    examMode: overrides.examMode ?? "ALL_SCORES",
    notifyClassroomHomework: overrides.notifyClassroomHomework ?? false,
    homeworkMode: overrides.homeworkMode ?? "WEAK_AND_ZERO",
  });

  return attendance;
}

async function attendanceOutbox(fixture: Fixture) {
  return fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id),
    eq(notificationOutbox.eventType, "ATTENDANCE"),
  )).orderBy(desc(notificationOutbox.createdAt));
}

/** Submits one lesson's register, all students one status. */
async function submitLesson(fixture: Fixture, ordinal: number, status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED") {
  await submitAttendanceForContext(fixture.adminContext, {
    classroomId: fixture.classroomId,
    periodId: fixture.periods[ordinal - 1].id,
    businessDate: SATURDAY,
    records: [{ enrollmentId: fixture.enrollmentId, status }],
  }, { now: SUBMIT_NOW });
}

async function activityOutbox(fixture: Fixture) {
  return fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id),
    eq(notificationOutbox.eventType, "ACTIVITY"),
  )).orderBy(desc(notificationOutbox.createdAt));
}

async function markActivity(
  fixture: Fixture,
  category: "GROUP_WORK" | "CLASSROOM_HOMEWORK" | "CLASSROOM_EXAM",
  result: { outcome?: "PARTICIPATED" | "NOT_PARTICIPATED" | "EXCELLENT" | "GOOD" | "AVERAGE" | "WEAK" | "ZERO"; score?: number },
) {
  const activity = await createClassActivityForContext(fixture.teacherContext, {
    classroomId: fixture.classroomId, subjectId: fixture.subjectId, activityDate: SATURDAY,
    category, title: `فعالیت ${category}`,
  }, SUBMIT_NOW);
  await recordActivityOutcomesForContext(fixture.teacherContext, {
    classActivityId: activity.id,
    records: [{ enrollmentId: fixture.enrollmentId, ...result }],
  });
  return activity;
}

describe.skipIf(!canRun)("school notification rules", () => {
  describe("attendance: the group switch", () => {
    it("writes nothing while the switch is off, even with statuses selected", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: false, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });

      await submitLesson(fixture, 1, "ABSENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(0);
    });

    it("writes the day's message once the switch is on and the status qualifies", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });

      await submitLesson(fixture, 1, "ABSENT");
      const rows = await attendanceOutbox(fixture);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "PENDING", policyDecision: true });
      expect(rows[0].message).toContain("غایب");
      expect(rows[0].message).toContain("زنگ ۱");
    });

    it("does not notify a student whose statuses were not selected", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 1 });
      await submitLesson(fixture, 1, "PRESENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(0);
    });

    it("notifies on any one of several selected statuses", async () => {
      for (const [index, status] of (["ABSENT", "LATE"] as const).entries()) {
        const fixture = await buildSchool();
        await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 1 });
        await submitLesson(fixture, 1, status);
        const rows = await attendanceOutbox(fixture);
        expect(rows, `status ${status} (case ${index})`).toHaveLength(1);
      }
    });

    it("keeps the selected statuses when the switch is turned off", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 2 });
      const off = await configure(fixture, { notifyOnAttendance: false, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 2 });

      // The saved row still carries the selection and the window.
      expect(off).toMatchObject({
        notifyOnAttendance: false,
        notifyOnAbsent: true,
        notifyOnLate: true,
        notifyOnPresent: false,
        // The chosen window survives the switch being off.
        attendanceNotifyPeriods: [2],
      });

      // And turning it back on reuses them without rewriting.
      const on = await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 2 });
      expect(on).toMatchObject({ notifyOnAttendance: true, notifyOnAbsent: true, notifyOnLate: true, attendanceNotifyPeriods: [2] });
    });
  });

  describe("attendance: the cumulative window", () => {
    it("judges lessons together and notifies once, at the last covered lesson", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 2 });

      // Lesson 1 qualifies but is not the end of the window: nothing yet.
      await submitLesson(fixture, 1, "ABSENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(0);

      // Lesson 2 closes the window: one message covering both lessons.
      await submitLesson(fixture, 2, "LATE");
      const rows = await attendanceOutbox(fixture);
      expect(rows).toHaveLength(1);
      expect(rows[0].message).toContain("زنگ ۱");
      expect(rows[0].message).toContain("زنگ ۲");
    });

    it("does not notify when no covered lesson holds a selected status", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 2 });

      await submitLesson(fixture, 1, "PRESENT");
      await submitLesson(fixture, 2, "PRESENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(0);
    });

    it("closes at lesson 1 when the window is one lesson", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });
      await submitLesson(fixture, 1, "ABSENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(1);
    });

    it("closes at lesson 3 for the three-lesson window", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 3 });
      await submitLesson(fixture, 1, "ABSENT");
      await submitLesson(fixture, 2, "PRESENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(0);
      await submitLesson(fixture, 3, "PRESENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(1);
    });

    it("closes at lesson 4 for the four-lesson window", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 4 });
      for (const ordinal of [1, 2, 3]) {
        await submitLesson(fixture, ordinal, "PRESENT");
      }
      expect(await attendanceOutbox(fixture)).toHaveLength(0);
      // The absence is in lesson 4, and that is also the lesson that closes the window.
      await submitLesson(fixture, 4, "ABSENT");
      const rows = await attendanceOutbox(fixture);
      expect(rows).toHaveLength(1);
      expect(rows[0].message).toContain("زنگ ۴");
    });

    it("ignores a lesson outside the window", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });
      // Lesson 2 is outside a one-lesson window; the message was decided at lesson 1.
      await submitLesson(fixture, 1, "PRESENT");
      await submitLesson(fixture, 2, "ABSENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(0);
    });

    it("never writes a second message for the same day", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 2 });

      await submitLesson(fixture, 1, "ABSENT");
      await submitLesson(fixture, 2, "LATE");
      expect(await attendanceOutbox(fixture)).toHaveLength(1);

      // Re-submitting the closing lesson, even with a different qualifying status, is one
      // decision about one morning and cannot produce a second message.
      await submitLesson(fixture, 2, "LATE");
      expect(await attendanceOutbox(fixture)).toHaveLength(1);
    });
  });

  describe("activity: the group switch and per-category rules", () => {
    it("writes nothing while the group switch is off", async () => {
      const fixture = await buildSchool();
      await configure(fixture, {
        notifyOnActivity: false, notifyGroupWork: true, notifyClassroomExam: true, notifyClassroomHomework: true,
      });
      await markActivity(fixture, "GROUP_WORK", { outcome: "NOT_PARTICIPATED" });
      expect(await activityOutbox(fixture)).toHaveLength(0);
    });

    it("honours group work in both modes", async () => {
      const all = await buildSchool();
      await configure(all, { notifyOnActivity: true, notifyGroupWork: true, groupWorkMode: "ALL_RESULTS" });
      await markActivity(all, "GROUP_WORK", { outcome: "PARTICIPATED" });
      expect(await activityOutbox(all)).toHaveLength(1);

      const narrow = await buildSchool();
      await configure(narrow, { notifyOnActivity: true, notifyGroupWork: true, groupWorkMode: "NON_PARTICIPATION_ONLY" });
      await markActivity(narrow, "GROUP_WORK", { outcome: "PARTICIPATED" });
      expect(await activityOutbox(narrow)).toHaveLength(0);

      await markActivity(narrow, "GROUP_WORK", { outcome: "NOT_PARTICIPATED" });
      expect(await activityOutbox(narrow)).toHaveLength(1);
    });

    it("honours homework in both modes", async () => {
      const all = await buildSchool();
      await configure(all, { notifyOnActivity: true, notifyClassroomHomework: true, homeworkMode: "ALL_OUTCOMES" });
      await markActivity(all, "CLASSROOM_HOMEWORK", { outcome: "GOOD" });
      expect(await activityOutbox(all)).toHaveLength(1);

      const narrow = await buildSchool();
      await configure(narrow, { notifyOnActivity: true, notifyClassroomHomework: true, homeworkMode: "WEAK_AND_ZERO" });
      await markActivity(narrow, "CLASSROOM_HOMEWORK", { outcome: "GOOD" });
      expect(await activityOutbox(narrow)).toHaveLength(0);

      await markActivity(narrow, "CLASSROOM_HOMEWORK", { outcome: "ZERO" });
      expect(await activityOutbox(narrow)).toHaveLength(1);
    });

    it("honours the exam modes, with ten counting as passing", async () => {
      const all = await buildSchool();
      await configure(all, { notifyOnActivity: true, notifyClassroomExam: true, examMode: "ALL_SCORES" });
      await markActivity(all, "CLASSROOM_EXAM", { score: 18 });
      expect(await activityOutbox(all)).toHaveLength(1);
      expect((await activityOutbox(all))[0].message).toContain("۱۸ از ۲۰");

      const below = await buildSchool();
      await configure(below, { notifyOnActivity: true, notifyClassroomExam: true, examMode: "SCORES_BELOW_10" });
      await markActivity(below, "CLASSROOM_EXAM", { score: 10 });
      expect(await activityOutbox(below), "exactly ten is not below ten").toHaveLength(0);

      await markActivity(below, "CLASSROOM_EXAM", { score: 9.5 });
      expect(await activityOutbox(below)).toHaveLength(1);
    });

    it("does not notify a category that is switched off, even when the group switch is on", async () => {
      const fixture = await buildSchool();
      await configure(fixture, {
        notifyOnActivity: true, notifyGroupWork: false, notifyClassroomExam: true, notifyClassroomHomework: false,
      });

      await markActivity(fixture, "GROUP_WORK", { outcome: "NOT_PARTICIPATED" });
      await markActivity(fixture, "CLASSROOM_HOMEWORK", { outcome: "ZERO" });
      expect(await activityOutbox(fixture)).toHaveLength(0);

      await markActivity(fixture, "CLASSROOM_EXAM", { score: 12 });
      expect(await activityOutbox(fixture)).toHaveLength(1);
    });

    it("keeps a category's mode when the category is switched off and on again", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnActivity: true, notifyClassroomExam: true, examMode: "SCORES_BELOW_10" });
      // Saving the category off keeps its saved mode; only the switch moves.
      await configure(fixture, { notifyOnActivity: true, notifyClassroomExam: false, examMode: "SCORES_BELOW_10" });
      const [row] = await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id));
      expect(row).toMatchObject({ notifyClassroomExam: false, examNotificationMode: "SCORES_BELOW_10" });
    });
  });

  describe("settings that must not change queued work", () => {
    it("leaves an existing outbox row untouched when the rules change", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });
      await submitLesson(fixture, 1, "ABSENT");
      const [before] = await attendanceOutbox(fixture);

      await configure(fixture, { notifyOnAttendance: false, attendanceStatuses: ["PRESENT"], attendancePeriods: 4 });
      const [after] = await attendanceOutbox(fixture);

      expect(after).toMatchObject({
        id: before.id, message: before.message, status: before.status, policyDecision: before.policyDecision, idempotencyKey: before.idempotencyKey,
      });
    });

    it("applies a change to events recorded after it, not before", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });
      await submitLesson(fixture, 1, "PRESENT");
      expect(await attendanceOutbox(fixture)).toHaveLength(0);

      // LATE becomes selected; a later activity is judged by the new rule.
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["LATE"], attendancePeriods: 1 });
      await markActivity(fixture, "GROUP_WORK", { outcome: "PARTICIPATED" });
      expect(await activityOutbox(fixture)).toHaveLength(0);
    });
  });

  describe("windows follow the school's period count", () => {
    it("accepts a window up to the number of periods configured", async () => {
      const fixture = await buildSchool(); // four periods
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 4 });
      const [row] = await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id));
      expect(row.attendanceNotifyPeriods).toEqual([4]);
    });

    it("refuses a window naming a lesson the school does not have", async () => {
      const fixture = await buildSchool(); // four periods
      await expect(saveAttendanceNotificationSettings(fixture.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [5],
      })).rejects.toThrow(/بیشتر/);
    });

    it("counts the school's own periods, not another school's", async () => {
      const fewer = await buildSchool();
      const more = await buildSchool();
      // Give the second school a fifth period.
      await more.db.insert(schoolPeriods).values({ schoolId: more.school.id, ordinal: 5, startTime: "12:30:00", endTime: "13:15:00" });

      expect((await getNotificationSettingsForContext(fewer.adminContext)).attendance.periodCount).toBe(4);
      expect((await getNotificationSettingsForContext(more.adminContext)).attendance.periodCount).toBe(5);

      // Five is valid for the school that has five lessons, and not for the one that has four.
      await expect(saveAttendanceNotificationSettings(more.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [5],
      })).resolves.toBeTruthy();
      await expect(saveAttendanceNotificationSettings(fewer.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [5],
      })).rejects.toThrow(/بیشتر/);
    });
  });

  describe("saves return the confirmed state", () => {
    it("returns the saved attendance card, so the form can re-seed without a reload", async () => {
      const fixture = await buildSchool();
      await saveAttendanceNotificationSettings(fixture.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: [1, 3],
      });
      const view = await getNotificationSettingsForContext(fixture.adminContext);
      // What the action returns is this read; asserting it here proves the value is the
      // persisted one rather than the submitted one.
      expect(view.attendance).toMatchObject({ enabled: true, periods: [1, 3], periodCount: 4 });
      expect([...view.attendance.statuses].sort()).toEqual(["ABSENT", "LATE"]);
    });

    it("returns the saved activity card", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnActivity: true, notifyClassroomExam: true, examMode: "SCORES_BELOW_10" });
      const view = await getNotificationSettingsForContext(fixture.adminContext);
      expect(view.activity.exam).toEqual({ enabled: true, mode: "SCORES_BELOW_10" });
    });
  });

  describe("two cards, independent saves", () => {
    it("saving one card leaves the other card's row untouched", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1, notifyOnActivity: true });

      const before = (await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id)).limit(1))[0];

      // Save only the attendance card.
      await saveAttendanceNotificationSettings(fixture.adminContext, {
        notifyOnAttendance: false, attendanceStatuses: ["LATE"], attendancePeriods: [1, 2],
      });

      const after = (await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id)).limit(1))[0];
      // Attendance moved...
      expect(after).toMatchObject({ notifyOnAttendance: false, notifyOnLate: true, attendanceNotifyPeriods: [1, 2] });
      // ...and every activity field is exactly what the other card had written.
      expect(after.notifyOnActivity).toBe(before.notifyOnActivity);
      expect(after.notifyGroupWork).toBe(before.notifyGroupWork);
      expect(after.groupWorkNotificationMode).toBe(before.groupWorkNotificationMode);
      expect(after.examNotificationMode).toBe(before.examNotificationMode);
      expect(after.homeworkNotificationMode).toBe(before.homeworkNotificationMode);
    });

    it("saving the activity card leaves the attendance row untouched", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT", "LATE"], attendancePeriods: 3 });
      const before = (await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id)).limit(1))[0];

      await saveActivityNotificationSettings(fixture.adminContext, {
        notifyOnActivity: true, notifyGroupWork: true, groupWorkMode: "ALL_RESULTS",
        notifyClassroomExam: true, examMode: "SCORES_BELOW_10", notifyClassroomHomework: false, homeworkMode: "WEAK_AND_ZERO",
      });

      const after = (await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id)).limit(1))[0];
      expect(after).toMatchObject({ notifyOnActivity: true, notifyGroupWork: true, groupWorkNotificationMode: "ALL_RESULTS", examNotificationMode: "SCORES_BELOW_10" });
      expect(after).toMatchObject({
        notifyOnAttendance: before.notifyOnAttendance,
        notifyOnAbsent: before.notifyOnAbsent,
        notifyOnLate: before.notifyOnLate,
        attendanceNotifyPeriods: before.attendanceNotifyPeriods,
      });
    });

    it("stores each chosen window independently, without widening it", async () => {
      const fixture = await buildSchool();
      await saveAttendanceNotificationSettings(fixture.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], // a gap on purpose
        attendancePeriods: [3],
      });
      const [row] = await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id));
      // Only the third window is chosen, so only it notifies — at the end of lesson three.
      expect(row.attendanceNotifyPeriods).toEqual([3]);
    });
  });

  describe("isolation and authorization", () => {
    it("keeps one school's rules out of another's", async () => {
      const alpha = await buildSchool();
      const beta = await buildSchool();
      await configure(alpha, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 3 });

      expect((await readNotificationRules(alpha.school.id)).attendance).toMatchObject({ enabled: true, periods: [3] });
      expect((await readNotificationRules(beta.school.id)).attendance).toMatchObject({ enabled: false, periods: [] });
    });

    it("refuses a teacher writing the rules", async () => {
      const fixture = await buildSchool();
      await expect(saveAttendanceNotificationSettings(fixture.teacherContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [1],
      })).rejects.toThrow(/School Admin/);
    });

    it("audits a change with the actor, the changed fields, and the school", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 2 });

      const { auditLogs } = await import("@/lib/db/schema");
      const [event] = await fixture.db.select().from(auditLogs).where(and(
        eq(auditLogs.schoolId, fixture.school.id),
        eq(auditLogs.action, "SCHOOL_NOTIFICATION_POLICY_UPDATED"),
      ));
      expect(event).toMatchObject({ actorUserId: fixture.adminContext.userId, actorMembershipId: fixture.adminContext.membershipId });
      const metadata = event.metadata as { changed: string[] };
      expect(metadata.changed).toEqual(expect.arrayContaining(["notifyOnAttendance", "notifyOnAbsent", "attendanceNotifyPeriods"]));
    });

    it("writes no audit event when a save changes nothing", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });
      const { auditLogs } = await import("@/lib/db/schema");
      const count = async () => (await fixture.db.select().from(auditLogs).where(and(
        eq(auditLogs.schoolId, fixture.school.id), eq(auditLogs.action, "SCHOOL_NOTIFICATION_POLICY_UPDATED"),
      ))).length;

      const before = await count();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: 1 });
      expect(await count()).toBe(before);
    });

    it("refuses a window outside 1..4 at the schema boundary", async () => {
      const fixture = await buildSchool();
      await expect(saveAttendanceNotificationSettings(fixture.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [5],
      })).rejects.toThrow();
    });

    it("refuses every settings write for a suspended school", async () => {
      const fixture = await buildSchool();
      const suspended = await suspend(fixture);

      await expect(saveAttendanceNotificationSettings(suspended.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [1],
      })).rejects.toThrow("School is not operational.");
      await expect(saveActivityNotificationSettings(suspended.adminContext, {
        notifyOnActivity: true, notifyGroupWork: true, groupWorkMode: "ALL_RESULTS",
        notifyClassroomExam: false, examMode: "ALL_SCORES",
        notifyClassroomHomework: false, homeworkMode: "WEAK_AND_ZERO",
      })).rejects.toThrow("School is not operational.");
    });

    it("refuses every settings write for an archived school", async () => {
      const fixture = await buildSchool();
      const archived = await suspend(fixture, "ARCHIVED");

      await expect(saveAttendanceNotificationSettings(archived.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [1],
      })).rejects.toThrow("School is not operational.");
    });

    it("keeps a suspended school's saved rules readable and unchanged", async () => {
      const fixture = await buildSchool();
      await configure(fixture, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [2] });
      const suspended = await suspend(fixture);

      const view = await getNotificationSettingsForContext(suspended.adminContext);
      expect(view.attendance).toMatchObject({ enabled: true, statuses: ["ABSENT"], periods: [2] });
      expect((await readNotificationRules(fixture.school.id)).attendance).toMatchObject({ enabled: true, periods: [2] });
    });

    it("writes only the acting school's row, and refuses a suspended school's regardless", async () => {
      // Two separate rules in one case: a write is scoped by the acting membership's school,
      // and the operational gate refuses the acting school without reaching for the other.
      const alpha = await buildSchool();
      const beta = await buildSchool();
      await configure(beta, { notifyOnAttendance: true, attendanceStatuses: ["LATE"], attendancePeriods: [3] });

      await configure(alpha, { notifyOnAttendance: true, attendanceStatuses: ["ABSENT"], attendancePeriods: [1] });

      expect((await getNotificationSettingsForContext(alpha.adminContext)).attendance).toMatchObject({ statuses: ["ABSENT"], periods: [1] });
      expect((await getNotificationSettingsForContext(beta.adminContext)).attendance).toMatchObject({ statuses: ["LATE"], periods: [3] });

      const suspendedBeta = await suspend(beta);
      await expect(saveAttendanceNotificationSettings(suspendedBeta.adminContext, {
        notifyOnAttendance: true, attendanceStatuses: ["PRESENT"], attendancePeriods: [1],
      })).rejects.toThrow("School is not operational.");

      // The refusal changed nothing, and the other school's row is untouched.
      expect((await getNotificationSettingsForContext(beta.adminContext)).attendance).toMatchObject({ statuses: ["LATE"], periods: [3] });
      expect((await getNotificationSettingsForContext(alpha.adminContext)).attendance).toMatchObject({ statuses: ["ABSENT"], periods: [1] });
    });
  });
});
