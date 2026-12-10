import { config } from "dotenv";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  activityRecords,
  auditLogs,
  classrooms,
  grades,
  notificationOutbox,
  schoolMemberships,
  schoolPeriods,
  schoolSettings,
  schools,
  subjects,
  teacherWeeklyHourRequirements,
  timetableEntries,
  users,
  type schools as SchoolTable,
} from "@/lib/db/schema";
import type { ActiveSchoolMembership } from "@/lib/auth/authorization";
import { insertEnrollment, insertStudentIdentity } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";

import { getActivityForContext, getActivityNotificationSettingForContext, listActivitiesForContext, listActivityClassroomsForContext, listActivityOutcomeStudentsForContext } from "./queries";
import {
  createClassActivityForContext,
  setActivityNotificationEnabledForContext,
  setClassActivityArchivedForContext,
  updateClassActivityForContext,
} from "./services";
import { recordActivityOutcomesForContext, removeActivityOutcomeForContext } from "./outcome-services";
import type { CreateClassActivityInput } from "./schema";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

type SchoolRow = typeof SchoolTable.$inferSelect;

/**
 * A school with one year, one class, two teachers, and one admin.
 *
 * Rows rather than services: the suite is about the activity rules, and building a school
 * through five other services would fail for reasons unrelated to what is measured. The
 * contexts assembled here are the shape `requireSchoolAccess` returns, so the tenant, role,
 * and membership the rules read are the real ones.
 */
async function buildSchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `phase7-${crypto.randomUUID()}`, name: "Phase 7 School" }).returning();
  const year = await insertSchoolYear({ schoolId: school.id, code: "1405", name: "سال فعال", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس اول" }).returning();
  const [period] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const adminUser = `phase7-admin-${crypto.randomUUID()}`;
  const teacherUser = `phase7-teacher-${crypto.randomUUID()}`;
  const otherTeacherUser = `phase7-other-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر مدرسه", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherUser, name: "دبیر اول", email: `${teacherUser}@example.com`, emailVerified: true },
    { id: otherTeacherUser, name: "دبیر دوم", email: `${otherTeacherUser}@example.com`, emailVerified: true },
  ]);
  const [adminMembership] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE" }).returning();
  const [teacherMembership] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherUser, role: "TEACHER", status: "ACTIVE" }).returning();
  const [otherTeacherMembership] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: otherTeacherUser, role: "TEACHER", status: "ACTIVE" }).returning();
  await db.insert(teacherWeeklyHourRequirements).values([
    { schoolId: school.id, academicYearId: year.id, teacherMembershipId: teacherMembership.id, requiredWeeklyHours: 4 },
    { schoolId: school.id, academicYearId: year.id, teacherMembershipId: otherTeacherMembership.id, requiredWeeklyHours: 4 },
  ]);
  // A timetable hour is what grants a teacher the class; this is the fixture saying "this
  // teacher teaches this class" in the product's own terms.
  await db.insert(timetableEntries).values({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id,
    periodId: period.id, dayOfWeek: 1, hourIndex: 1, subjectId: subject.id,
    teacherMembershipId: teacherMembership.id,
  });

  return {
    db,
    school,
    year,
    classroom,
    admin: contextFor(school, adminMembership.id, adminMembership.userId, "SCHOOL_ADMIN"),
    teacher: contextFor(school, teacherMembership.id, teacherMembership.userId, "TEACHER"),
    otherTeacher: contextFor(school, otherTeacherMembership.id, otherTeacherMembership.userId, "TEACHER"),
    teacherMembershipId: teacherMembership.id,
    adminMembershipId: adminMembership.id,
    subjectId: subject.id,
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}


/**
 * Two identities enrolled in the fixture's class, the second from a later date.
 *
 * The first is effective from the year's start, so it is on the roster for every date the
 * suites use. The second starts after them, which is what makes "a student who had not yet
 * joined the class" a real case rather than a hypothetical one.
 */
async function enrollStudents(fixture: Awaited<ReturnType<typeof buildSchool>>) {
  const db = fixture.db;
  // Both identifiers are platform-unique, and the suite builds several schools, so they
  // are derived from a random suffix rather than fixed — a fixed national ID passes on the
  // first school and collides on the next.
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [early] = await insertStudentIdentity({
    studentNumber: `77${suffix.slice(1)}`,
    firstName: "آرین",
    lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix),
    birthDate: "2016-01-01",
  }, db);
  const [earlyEnrollment] = await insertEnrollment({
    schoolId: fixture.school.id,
    studentId: early.id,
    admissionNumber: "A-1",
    academicYearId: fixture.year.id,
    classroomId: fixture.classroom.id,
    startDate: "2026-09-23",
  }, db);

  const lateSuffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [late] = await insertStudentIdentity({
    studentNumber: `78${lateSuffix.slice(1)}`,
    firstName: "سارا",
    lastName: "رضایی",
    nationalId: nationalIdWithChecksum(lateSuffix),
    birthDate: "2016-02-02",
  }, db);
  const [lateEnrollment] = await insertEnrollment({
    schoolId: fixture.school.id,
    studentId: late.id,
    admissionNumber: "A-2",
    academicYearId: fixture.year.id,
    classroomId: fixture.classroom.id,
    startDate: "2026-12-10",
  }, db);

  return { earlyId: early.id, earlyEnrollmentId: earlyEnrollment.id, lateId: late.id, lateEnrollmentId: lateEnrollment.id };
}

/** A create payload with the fields the form supplies; nothing about school, year, or author. */
function activityInput(classroomId: string, subjectId: string, activityDate: string, title = "تمرین کلاسی"): CreateClassActivityInput {
  return { classroomId, subjectId, activityDate, category: "CLASSROOM_HOMEWORK", title };
}

describe.skipIf(!canRun)("persisted Phase 7 classroom activities", () => {
  let fixture: Awaited<ReturnType<typeof buildSchool>>;
  const NOW = new Date("2026-12-04T08:00:00Z");

  beforeAll(async () => {
    fixture = await buildSchool();
  });

  it("derives the school, year, and creator from the classroom and context", async () => {
    const created = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-21"), NOW);
    expect(created.schoolId).toBe(fixture.school.id);
    expect(created.academicYearId).toBe(fixture.year.id);
    expect(created.createdByMembershipId).toBe(fixture.teacherMembershipId);
    expect(created.status).toBe("ACTIVE");
  });

  it("refuses a future date, and accepts an earlier one inside the year", async () => {
    await expect(createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-12-20"), NOW))
      .rejects.toThrow(/آینده/);
    const past = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-10-01"), NOW);
    expect(past.activityDate).toBe("2026-10-01");
  });

  it("refuses a date outside the academic year's frozen term", async () => {
    await expect(createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-09-01"), NOW))
      .rejects.toThrow(/سال تحصیلی/);
  });

  it("refuses a teacher writing in a class their timetable does not reach", async () => {
    await expect(createClassActivityForContext(fixture.otherTeacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-21"), NOW))
      .rejects.toThrow();
  });

  it("lets a teacher write in a class they teach, attributed to them", async () => {
    const created = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-22"), NOW);
    expect(created.createdByMembershipId).toBe(fixture.teacherMembershipId);
  });

  it("lists the school's activities, and a teacher's list only their classes'", async () => {
    const adminRows = await listActivitiesForContext(fixture.admin);
    expect(adminRows.length).toBeGreaterThan(0);
    expect(adminRows.every((row) => row.academicYearId === fixture.year.id)).toBe(true);
    // The second teacher teaches no hour in this class, so no activity is theirs to see.
    expect(await listActivitiesForContext(fixture.otherTeacher)).toHaveLength(0);
  });

  it("keeps a teacher's activities private to that teacher within the same class", async () => {
    // A school of its own, because this test grants a second teacher an hour in the same
    // class — state the shared fixture's other assertions are written against.
    const scoped = await buildSchool();
    const [colleague] = await scoped.db.select({ id: schoolMemberships.id, userId: schoolMemberships.userId })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.schoolId, scoped.school.id), eq(schoolMemberships.role, "TEACHER")));
    const colleagueRow = (await scoped.db.select({ id: schoolMemberships.id, userId: schoolMemberships.userId })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.schoolId, scoped.school.id)))
      .find((row) => row.id !== scoped.teacherMembershipId)!;
    expect(colleague ?? colleagueRow).toBeTruthy();

    // Give the colleague an hour in the *same* class, so reach is equal and authorship is
    // the only thing that can separate them.
    // A slot the fixture's own teacher does not hold: `(school, class, day, period, hour)`
    // is unique, so the colleague needs a different hour rather than the same one.
    const [period] = await scoped.db.select({ id: schoolPeriods.id }).from(schoolPeriods)
      .where(eq(schoolPeriods.schoolId, scoped.school.id)).orderBy(asc(schoolPeriods.ordinal)).limit(1);
    await scoped.db.insert(timetableEntries).values({
      schoolId: scoped.school.id, academicYearId: scoped.year.id, classroomId: scoped.classroom.id,
      periodId: period.id, dayOfWeek: 3, hourIndex: 1,
      subjectId: scoped.subjectId, teacherMembershipId: colleagueRow.id,
    });
    const colleagueContext = contextFor(scoped.school, colleagueRow.id, colleagueRow.userId, "TEACHER");

    const mine = await createClassActivityForContext(scoped.teacher,
      activityInput(scoped.classroom.id, scoped.subjectId, "2026-11-19"), NOW);

    // The colleague reaches the class — the classroom picker offers it — and still sees
    // none of this teacher's records.
    expect((await listActivityClassroomsForContext(colleagueContext)).map((row) => row.id))
      .toContain(scoped.classroom.id);
    expect((await listActivitiesForContext(colleagueContext)).map((row) => row.id)).not.toContain(mine.id);
    await expect(getActivityForContext(colleagueContext, mine.id)).rejects.toThrow(/not found/i);
    // The write path refuses too, and for the same reason: the record does not resolve.
    await expect(recordActivityOutcomesForContext(colleagueContext, {
      classActivityId: mine.id,
      records: [{ enrollmentId: "66666666-6666-4666-8666-666666666666", outcome: "GOOD" }],
    })).rejects.toThrow(/not found/i);
    // The author still sees it.
    expect((await listActivitiesForContext(scoped.teacher)).map((row) => row.id)).toContain(mine.id);
  });

  it("does not read another school's activity", async () => {
    const other = await buildSchool();
    const created = await createClassActivityForContext(other.teacher, activityInput(other.classroom.id, other.subjectId, "2026-11-21"), NOW);
    await expect(getActivityForContext(fixture.admin, created.id)).rejects.toThrow(/Activity not found/);
  });

  it("records the previous values when an activity is edited", async () => {
    const created = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-23"), NOW);
    const updated = await updateClassActivityForContext(fixture.teacher, {
      ...activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-23"),
      classActivityId: created.id,
      title: "عنوان اصلاح‌شده",
    }, NOW);
    expect(updated.title).toBe("عنوان اصلاح‌شده");
    const [log] = await fixture.db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, fixture.school.id),
      eq(auditLogs.entityId, created.id),
      eq(auditLogs.action, "ACTIVITY_UPDATED"),
    ));
    expect(log.metadata).toMatchObject({ previous: { title: created.title } });
  });

  it("refuses a colleague editing a teacher's activity", async () => {
    const created = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-24"), NOW);
    await expect(updateClassActivityForContext(fixture.teacher, {
      ...activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-24"),
      classActivityId: created.id,
      title: "ویرایش",
    }, NOW)).resolves.toMatchObject({ title: "ویرایش" });

    // A second teacher who shares no hour with this class cannot reach it at all; the
    // creator rule is what refuses one who could.
    await expect(updateClassActivityForContext(fixture.otherTeacher, {
      ...activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-24"),
      classActivityId: created.id,
      title: "دستکاری",
    }, NOW)).rejects.toThrow();
  });

  it("requires a lesson the teacher's own timetable assigns to the chosen class", async () => {
    // A subject the teacher teaches nowhere is not a lesson they may name.
    const [unassigned] = await fixture.db.insert(subjects)
      .values({ schoolId: fixture.school.id, code: `X${crypto.randomUUID().slice(0, 6)}`, name: "درس دیگر" })
      .returning();
    await expect(createClassActivityForContext(fixture.teacher, {
      classroomId: fixture.classroom.id, subjectId: unassigned.id,
      activityDate: "2026-11-20", category: "CLASSROOM_HOMEWORK", title: "بدون درس",
    }, NOW)).rejects.toThrow(/برنامه/);

    // The assigned one is accepted and stored.
    const created = await createClassActivityForContext(fixture.teacher, {
      classroomId: fixture.classroom.id, subjectId: fixture.subjectId,
      activityDate: "2026-11-20", category: "CLASSROOM_HOMEWORK", title: "با درس",
    }, NOW);
    expect(created.subjectId).toBe(fixture.subjectId);
  });

  it("refuses another school's subject as the lesson", async () => {
    const other = await buildSchool();
    await expect(createClassActivityForContext(fixture.teacher, {
      classroomId: fixture.classroom.id, subjectId: other.subjectId,
      activityDate: "2026-11-20", category: "CLASSROOM_HOMEWORK", title: "درس دیگر",
    }, NOW)).rejects.toThrow(/برنامه/);
  });

  it("refuses a School Admin creating, editing, archiving, or marking", async () => {
    // ADR-077: administration is read-only over activities. Every write path is refused at
    // the service, so hiding the buttons is not what enforces it.
    const existing = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-29"), NOW);

    await expect(createClassActivityForContext(fixture.admin, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-30"), NOW))
      .rejects.toThrow();
    await expect(updateClassActivityForContext(fixture.admin, {
      ...activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-29"),
      classActivityId: existing.id,
      title: "دستکاری مدیر",
    }, NOW)).rejects.toThrow();
    await expect(setClassActivityArchivedForContext(fixture.admin, { classActivityId: existing.id, archived: true }))
      .rejects.toThrow();
    // The outcome refusal is the role rule, not a missing roster: any enrollment id reaches
    // the same gate first.
    await expect(recordActivityOutcomesForContext(fixture.admin, {
      classActivityId: existing.id,
      records: [{ enrollmentId: "55555555-5555-4555-8555-555555555555", outcome: "GOOD" }],
    })).rejects.toThrow();
  });

  it("archives softly, hides it from the active list, and restores it", async () => {
    const created = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-25"), NOW);
    const archived = await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: created.id, archived: true });
    expect(archived.status).toBe("ARCHIVED");
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.archivedByMembershipId).toBe(fixture.teacherMembershipId);

    expect((await listActivitiesForContext(fixture.admin)).some((row) => row.id === created.id)).toBe(false);
    expect((await listActivitiesForContext(fixture.admin, { includeArchived: true })).some((row) => row.id === created.id)).toBe(true);

    const restored = await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: created.id, archived: false });
    expect(restored.status).toBe("ACTIVE");
    expect(restored.archivedAt).toBeNull();
    expect(restored.archivedByMembershipId).toBeNull();
  });

  it("refuses an edit to an archived activity", async () => {
    const created = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-26"), NOW);
    await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: created.id, archived: true });
    await expect(updateClassActivityForContext(fixture.teacher, {
      ...activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-26"),
      classActivityId: created.id,
      title: "ویرایش بایگانی",
    }, NOW)).rejects.toThrow(/Archived/);
  });

  it("makes a repeated archive request a no-op", async () => {
    const created = await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-27"), NOW);
    await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: created.id, archived: true });
    const again = await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: created.id, archived: true });
    expect(again.status).toBe("ARCHIVED");
  });

  it("offers only the classes the reader may reach", async () => {
    expect((await listActivityClassroomsForContext(fixture.teacher)).map((row) => row.id)).toContain(fixture.classroom.id);
    // The second teacher reaches this fixture's class nowhere; a class added by a later
    // test in the same fixture is not theirs to offer either, which is the rule that matters.
    expect((await listActivityClassroomsForContext(fixture.otherTeacher)).map((row) => row.id)).not.toContain(fixture.classroom.id);
  });

  it("keeps the activity notification switch school-scoped and independent of attendance", async () => {
    expect(await getActivityNotificationSettingForContext(fixture.admin)).toBe(false);
    await setActivityNotificationEnabledForContext(fixture.admin, true);
    const [settings] = await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id));
    expect(settings?.notifyOnActivity).toBe(true);
    // Enabling activity notifications turns no attendance toggle on.
    expect(settings?.notifyOnPresent).toBe(false);
    expect(settings?.notifyOnAbsent).toBe(false);
    expect(settings?.notifyOnLate).toBe(false);
    expect(settings?.notifyOnExcused).toBe(false);

    // Recording an activity changes nothing about the attendance policy either.
    await createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, "2026-11-28"), NOW);
    const [after] = await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id));
    expect(after?.notifyOnPresent).toBe(false);
    expect(after?.notifyOnLate).toBe(false);
    expect(after?.notifyOnExcused).toBe(false);
  });

  it("refuses the notification switch for a suspended or archived school", async () => {
    const fixture = await buildSchool();
    // The same column is written by the settings page, which already refuses a
    // non-operational school; this path must answer the same way or the rule depends on
    // which form the administrator used.
    for (const status of ["SUSPENDED", "ARCHIVED"] as const) {
      await fixture.db.update(schools).set({ status }).where(eq(schools.id, fixture.school.id));
      const held = { ...fixture.admin, school: { ...fixture.school, status } };

      await expect(setActivityNotificationEnabledForContext(held, true)).rejects.toThrow("School is not operational.");
      // No settings row is created by the refused write either.
      expect(await fixture.db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, fixture.school.id))).toHaveLength(0);
    }
  });
});
describe.skipIf(!canRun)("persisted Phase 7 activity outcomes", () => {
  let fixture: Awaited<ReturnType<typeof buildSchool>>;
  let students: Awaited<ReturnType<typeof enrollStudents>>;
  const NOW = new Date("2026-12-04T08:00:00Z");

  beforeAll(async () => {
    fixture = await buildSchool();
    students = await enrollStudents(fixture);
  });

  /** An active activity on a date both students' enrollment ranges can be tested against. */
  async function anActivity(activityDate = "2026-11-21") {
    return createClassActivityForContext(fixture.teacher, activityInput(fixture.classroom.id, fixture.subjectId, activityDate), NOW);
  }

  it("records an outcome for an eligible student and lists it on the roster", async () => {
    const activity = await anActivity();
    const result = await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD", note: "مشارکت فعال" }],
    });
    expect(result.saved).toHaveLength(1);

    const roster = await listActivityOutcomeStudentsForContext(fixture.admin, activity.id);
    const row = roster.students.find((student) => student.enrollmentId === students.earlyEnrollmentId);
    expect(row).toMatchObject({ outcome: "GOOD", note: "مشارکت فعال" });
    expect(row?.recordedByName).toBeTruthy();
    // The roster carries the student's own number, not the enrollment's admission number.
    expect(row?.studentNumber).toBeTruthy();
    expect(row).not.toHaveProperty("code");
    // An administrator reads the roster and may not write it.
    expect(roster.writable).toBe(false);
    expect((await listActivityOutcomeStudentsForContext(fixture.teacher, activity.id)).writable).toBe(true);
  });

  it("updates an existing outcome instead of creating a second one", async () => {
    const activity = await anActivity();
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "WEAK" }],
    });
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    });
    const rows = await fixture.db.select().from(activityRecords).where(and(
      eq(activityRecords.schoolId, fixture.school.id),
      eq(activityRecords.classActivityId, activity.id),
    ));
    expect(rows).toHaveLength(1);
    expect(rows[0].outcome).toBe("GOOD");
    // The original recorder survives a correction, and the editor is stamped.
    expect(rows[0].recordedByMembershipId).toBe(fixture.teacherMembershipId);
    expect(rows[0].updatedByMembershipId).toBe(fixture.teacherMembershipId);
  });

  it("writes a correction event carrying the previous value", async () => {
    const activity = await anActivity();
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    });
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "WEAK", note: "نیازمند پیگیری" }],
    });
    const logs = await fixture.db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, fixture.school.id),
      eq(auditLogs.action, "ACTIVITY_OUTCOME_CORRECTED"),
      eq(auditLogs.entityType, "ACTIVITY_RECORD"),
    ));
    const log = logs[logs.length - 1];
    expect(log).toBeTruthy();
    expect(log.metadata).toMatchObject({ previousOutcome: "GOOD", outcome: "WEAK" });
    expect(log.actorMembershipId).toBe(fixture.teacherMembershipId);
  });

  it("refuses a student who was not yet enrolled in the class on the activity's date", async () => {
    const activity = await anActivity();
    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.lateEnrollmentId, outcome: "GOOD" }],
    })).rejects.toThrow(/not enrolled/);
    // Nothing was written for the eligible student either: the whole save was refused.
    const rows = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
    expect(rows).toHaveLength(0);
  });

  it("refuses a student from another school", async () => {
    const other = await buildSchool();
    const otherStudents = await enrollStudents(other);
    const activity = await anActivity();
    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: otherStudents.earlyEnrollmentId, outcome: "GOOD" }],
    })).rejects.toThrow(/not enrolled/);
  });

  it("refuses a teacher marking a class their timetable does not reach", async () => {
    const activity = await anActivity();
    await expect(recordActivityOutcomesForContext(fixture.otherTeacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    })).rejects.toThrow();
  });

  it("lets a teacher mark a class they teach, and records them as the recorder", async () => {
    const activity = await anActivity();
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    });
    const [row] = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
    expect(row.recordedByMembershipId).toBe(fixture.teacherMembershipId);
  });

  it("refuses new and corrected outcomes on an archived activity, and keeps what was recorded", async () => {
    const activity = await anActivity();
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    });
    await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: activity.id, archived: true });

    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "WEAK" }],
    })).rejects.toThrow(/Archived/);

    const roster = await listActivityOutcomeStudentsForContext(fixture.admin, activity.id);
    expect(roster.archived).toBe(true);
    expect(roster.writable).toBe(false);
    expect(roster.students.find((student) => student.enrollmentId === students.earlyEnrollmentId)?.outcome).toBe("GOOD");
  });

  it("restores an activity without duplicating or losing its outcomes", async () => {
    const activity = await anActivity();
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "EXCELLENT" }],
    });
    await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: activity.id, archived: true });
    await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: activity.id, archived: false });

    const rows = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].outcome).toBe("EXCELLENT");
    const roster = await listActivityOutcomeStudentsForContext(fixture.admin, activity.id);
    expect(roster.writable).toBe(false);
  });

  it("records an exam score and refuses an outcome code on the same activity", async () => {
    const exam = await createClassActivityForContext(fixture.teacher, {
      classroomId: fixture.classroom.id, subjectId: fixture.subjectId, activityDate: "2026-11-30", category: "CLASSROOM_EXAM", title: "آزمون ریاضی",
    }, NOW);

    const saved = await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: exam.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, score: 17.5 }],
    });
    expect(saved.saved[0].score).toBe("17.50");
    expect(saved.saved[0].outcome).toBeNull();

    // The stored value is the half point that was chosen, not a rounded integer.
    const [row] = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, exam.id));
    expect(row.score).toBe("17.50");
    expect(row.outcome).toBeNull();

    // An outcome code is refused on a scored activity, and a missing score is refused too.
    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: exam.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    })).rejects.toThrow(/نمره/);
    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: exam.id,
      records: [{ enrollmentId: students.earlyEnrollmentId }],
    })).rejects.toThrow(/نمره/);
  });

  it("refuses a score off the half-point grid or outside 0–20", async () => {
    const exam = await createClassActivityForContext(fixture.teacher, {
      classroomId: fixture.classroom.id, subjectId: fixture.subjectId, activityDate: "2026-12-01", category: "CLASSROOM_EXAM", title: "آزمون دوم",
    }, NOW);
    for (const score of [-0.5, 20.5, 17.3]) {
      await expect(recordActivityOutcomesForContext(fixture.teacher, {
        classActivityId: exam.id,
        records: [{ enrollmentId: students.earlyEnrollmentId, score }],
      })).rejects.toThrow();
    }
    expect(await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, exam.id))).toHaveLength(0);
  });

  it("refuses an outcome from another category's shape", async () => {
    const homework = await anActivity();
    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: homework.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "NOT_PARTICIPATED" }],
    })).rejects.toThrow(/هم‌خوان/);
  });

  it("removes one outcome and audits the value that was removed", async () => {
    const activity = await anActivity();
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD", note: "یادداشت" }],
    });
    const [saved] = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
    await removeActivityOutcomeForContext(fixture.teacher, {
      classActivityId: activity.id,
      enrollmentId: students.earlyEnrollmentId,
    });
    const rows = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
    expect(rows).toHaveLength(0);

    const logs = await fixture.db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, fixture.school.id),
      eq(auditLogs.action, "ACTIVITY_OUTCOME_REMOVED"),
      eq(auditLogs.entityId, saved.id),
    ));
    expect(logs).toHaveLength(1);
    expect(logs[0].metadata).toMatchObject({ previousOutcome: "GOOD" });
  });

  it("refuses removing an outcome on an archived activity", async () => {
    const activity = await anActivity();
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    });
    await setClassActivityArchivedForContext(fixture.teacher, { classActivityId: activity.id, archived: true });
    await expect(removeActivityOutcomeForContext(fixture.teacher, {
      classActivityId: activity.id,
      enrollmentId: students.earlyEnrollmentId,
    })).rejects.toThrow(/Archived/);
  });

  it("refuses the same student twice in one request", async () => {
    const activity = await anActivity();
    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [
        { enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" },
        { enrollmentId: students.earlyEnrollmentId, outcome: "WEAK" },
      ],
    })).rejects.toThrow();
  });

  it("writes nothing when any row of a mixed submission is ineligible", async () => {
    const activity = await anActivity();
    await expect(recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [
        { enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" },
        { enrollmentId: students.lateEnrollmentId, outcome: "GOOD" },
      ],
    })).rejects.toThrow();
    const rows = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
    expect(rows).toHaveLength(0);
  });

  it("converges two concurrent writes for the same student on one row", async () => {
    const activity = await anActivity();
    const attempts = await Promise.allSettled([
      recordActivityOutcomesForContext(fixture.teacher, {
        classActivityId: activity.id,
        records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
      }),
      recordActivityOutcomesForContext(fixture.teacher, {
        classActivityId: activity.id,
        records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
      }),
    ]);
    // Both may succeed (the second is a correction); the rule is that one row exists.
    expect(attempts.filter((attempt) => attempt.status === "fulfilled").length).toBeGreaterThan(0);
    const rows = await fixture.db.select().from(activityRecords).where(eq(activityRecords.classActivityId, activity.id));
    expect(rows).toHaveLength(1);
  });

  it("queues no outbox item when an outcome is recorded", async () => {
    const activity = await anActivity();
    const before = await countOutbox(fixture.school.id);
    await recordActivityOutcomesForContext(fixture.teacher, {
      classActivityId: activity.id,
      records: [{ enrollmentId: students.earlyEnrollmentId, outcome: "GOOD" }],
    });
    expect(await countOutbox(fixture.school.id)).toBe(before);
  });
});

async function countOutbox(schoolId: string) {
  const rows = await getDb().select({ id: notificationOutbox.id }).from(notificationOutbox).where(eq(notificationOutbox.schoolId, schoolId));
  return rows.length;
}
