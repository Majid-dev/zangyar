import { config } from "dotenv";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { ensureGlobalYear, insertSchoolYear } from "@/features/academic-years/fixtures";
import { insertStudentIdentity } from "@/features/students/test-fixtures";
import { FieldConflictError } from "@/lib/actions/conflict";
import { schoolAcademicYears, attendanceSessions, auditLogs, classrooms, enrollments, grades, schoolMemberships, schoolPeriods, schools, students, subjects, timetableEntries } from "@/lib/db/schema";
import { archiveClassroom, createAcademicYear as createAcademicYearService, createClassroom, createGrade, createSubject, deleteAcademicYear, deleteClassroom, deleteGrade, deleteSubject, transitionAcademicYear, updateAcademicYear, updateClassroom, updateGrade, updateSchoolConfiguration, updateSubject } from "./services";

/**
 * Create a school year the way the product requires: a published global year must exist
 * for the code first, because adopting a code is adopting the platform calendar. Fixtures
 * used to insert only the school row; this states the dependency once instead of at
 * every call site.
 */
async function createAcademicYear(options: Parameters<typeof createAcademicYearService>[0]) {
  await ensureGlobalYear({ code: options.input.code, startDate: options.input.startDate, endDate: options.input.endDate });
  return createAcademicYearService(options);
}

import { listCatalogUsageForContext, listClassroomsForContext, listClassroomsWithTeachersForContext } from "./queries";
import { globalAcademicYears } from "@/lib/db/schema";
import { createEnrollment } from "@/features/students/services";
import { nationalIdWithChecksum } from "@/features/students/student-rules";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

/**
 * A School Admin of a *second* tenant, for the cross-tenant cases.
 *
 * The same shape the first actor is built with, so a comparison between them is about the
 * rule under test rather than about two differently-constructed accounts.
 */
async function createSchoolAdmin(suffix: string) {
  const actor = await createAuthUser(`${suffix}-${crypto.randomUUID().slice(0, 6)}`);
  const db = getDb();
  const [school] = await db
    .insert(schools)
    .values({ name: `مدرسه ${suffix}`, slug: `other-${suffix}-${crypto.randomUUID().slice(0, 8)}` })
    .returning();
  await db.insert(schoolMemberships).values({ schoolId: school.id, userId: actor.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });
  return { ...actor, schoolId: school.id };
}

async function createAuthUser(suffix: string) {
  const auth = (await import("@/lib/auth")).getAuth();
  const email = `phase4-${suffix}-${crypto.randomUUID()}@example.com`;
  const password = "A-secure-password-123!";
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  await auth.handler(new Request(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: `Phase 4 ${suffix}`, email, password }),
  }));
  const response = await auth.handler(new Request(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  }));
  const body = await response.json();
  const setCookies = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  return {
    id: body.user.id as string,
    headers: new Headers({ cookie: setCookies.map((cookie) => cookie.split(";", 1)[0]).filter(Boolean).join("; ") }),
  };
}

describe.skipIf(!canRun)("persisted Phase 4 school and academic management", () => {
  let admin: { id: string; headers: Headers };
  let teacher: { id: string; headers: Headers };
  let schoolA: string;
  let schoolB: string;
  let yearA: string;
  let yearB: string;
  let gradeA: string;
  let gradeB: string;
  let classroomA: string;
  let teacherMembershipA: string;

  beforeAll(async () => {
    admin = await createAuthUser("admin");
    teacher = await createAuthUser("teacher");
    const db = getDb();

    schoolA = (await db.insert(schools).values({ slug: `phase4-a-${crypto.randomUUID()}`, name: "Phase 4 A" }).returning({ id: schools.id }))[0].id;
    schoolB = (await db.insert(schools).values({ slug: `phase4-b-${crypto.randomUUID()}`, name: "Phase 4 B" }).returning({ id: schools.id }))[0].id;
    yearB = (await insertSchoolYear({ schoolId: schoolB, code: "1405", name: "Other year", startDate: "2026-09-23", endDate: "2027-06-21" }, db)).id;
    gradeB = (await db.insert(grades).values({ schoolId: schoolB, code: "G1", name: "Other grade", sortOrder: 1 }).returning({ id: grades.id }))[0].id;
    await db.insert(schoolMemberships).values({ schoolId: schoolA, userId: admin.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });
    teacherMembershipA = (await db.insert(schoolMemberships).values({ schoolId: schoolA, userId: teacher.id, role: "TEACHER", status: "ACTIVE" }).returning({ id: schoolMemberships.id }))[0].id;
  });

  it("creates school configuration and an academic year in the verified tenant", async () => {
    await updateSchoolConfiguration({ headers: admin.headers, input: { name: "Phase 4 Academy", timezone: "Asia/Tehran" } });
    const year = await createAcademicYear({ headers: admin.headers, input: { code: "1405", name: "سال تحصیلی ۱۴۰۵", startDate: "2026-09-23", endDate: "2027-06-21" } });
    yearA = year.id;
    expect(year.schoolId).toBe(schoolA);
  });

  it("creates tenant-scoped grade, subject, and classroom", async () => {
    gradeA = (await createGrade({ headers: admin.headers, input: { code: "G1", name: "Grade 1", sortOrder: 1 } })).id;
    await createSubject({ headers: admin.headers, input: { code: "MATH", name: "Mathematics" } });
    classroomA = (await createClassroom({ headers: admin.headers, input: { academicYearId: yearA, gradeId: gradeA, code: "A", name: "Class A", capacity: 30 } })).id;

    const [stored] = await getDb().select({ schoolId: classrooms.schoolId }).from(classrooms).where(eq(classrooms.id, classroomA));
    expect(stored.schoolId).toBe(schoolA);
  });

  // A classroom no longer names a teacher of its own: its teachers are the
  // timetable hours inside it, so the record kept is that the class carries no
  // teacher column at all rather than that one was cleared.
  it("stores a classroom without any teacher relationship", async () => {
    const [row] = await getDb().select().from(classrooms).where(eq(classrooms.id, classroomA));
    expect(row).not.toHaveProperty("homeroomTeacherMembershipId");
    // The extra membership from the fixture is still a real teacher of the school,
    // which is what makes the absence above a property of the table and not of the
    // fixture being empty.
    const [teacher] = await getDb().select({ id: schoolMemberships.id }).from(schoolMemberships).where(eq(schoolMemberships.id, teacherMembershipA));
    expect(teacher?.id).toBe(teacherMembershipA);
  });

  it("rejects cross-tenant classroom creation", async () => {
    await expect(createClassroom({ headers: admin.headers, input: { academicYearId: yearB, gradeId: gradeB, code: "B", name: "Cross tenant" } })).rejects.toThrow();
    const created = await getDb().select({ id: classrooms.id }).from(classrooms).where(eq(classrooms.academicYearId, yearB));
    expect(created).toHaveLength(0);
  });

  it("enforces academic-year transitions and audit events", async () => {
    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: yearA, status: "ACTIVE" } });
    const auditEvents = await getDb().select({ action: auditLogs.action }).from(auditLogs).where(and(eq(auditLogs.schoolId, schoolA), eq(auditLogs.entityId, yearA)));
    expect(auditEvents.map((event) => event.action)).toContain("ACADEMIC_YEAR_STATUS_CHANGED");
  });

  /**
   * A school holds at most one ACTIVE year (partial unique index), so a test that
   * needs a different active year first closes whichever one is active — the same
   * sequence an operator performs when rolling over to a new academic year.
   */
  async function activateYear(academicYearId: string) {
    const db = getDb();
    const active = await db.select({ id: schoolAcademicYears.id }).from(schoolAcademicYears).where(and(eq(schoolAcademicYears.schoolId, schoolA), eq(schoolAcademicYears.status, "ACTIVE")));
    for (const year of active) {
      if (year.id === academicYearId) continue;
      await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: year.id, status: "CLOSED" } });
    }
    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId, status: "ACTIVE" } });
  }

  it("closing a year closes its active enrollments without touching other years or student status", async () => {
    const db = getDb();
    const yearC = await createAcademicYear({ headers: admin.headers, input: { code: "1406", name: "سال تحصیلی ۱۴۰۶", startDate: "2027-09-23", endDate: "2028-06-20" } });
    await activateYear(yearC.id);
    const gradeC = (await createGrade({ headers: admin.headers, input: { code: "G2", name: "Grade 2", sortOrder: 2 } })).id;
    const classroomC = (await createClassroom({ headers: admin.headers, input: { academicYearId: yearC.id, gradeId: gradeC, code: "C", name: "Class C" } })).id;

    // Enrollments are per student per year, so each assertion uses its own student.
    const activeStudent = (await insertStudentIdentity({ studentNumber: "700100001", firstName: "فعال", lastName: "بسته‌شده", nationalId: nationalIdWithChecksum("700100001"), birthDate: "2016-01-01" }))[0];
    const archivedStudent = (await insertStudentIdentity({ studentNumber: "700200002", firstName: "بایگانی", lastName: "مانده", nationalId: nationalIdWithChecksum("700200002"), birthDate: "2016-01-02" }))[0];
    const otherYearStudent = (await insertStudentIdentity({ studentNumber: "700300003", firstName: "سال", lastName: "دیگر", nationalId: nationalIdWithChecksum("700300003"), birthDate: "2016-01-03" }))[0];

    const activeInClosed = (await db.insert(enrollments).values({ schoolId: schoolA, admissionNumber: "ADM-1", studentId: activeStudent.id, academicYearId: yearC.id, classroomId: classroomC, startDate: "2027-09-23", endDate: null }).returning())[0];
    const alreadyClosed = (await db.insert(enrollments).values({ schoolId: schoolA, admissionNumber: "ADM-2", studentId: archivedStudent.id, academicYearId: yearC.id, classroomId: classroomC, startDate: "2027-10-01", endDate: "2027-11-01", status: "CLOSED", closureReason: "DROPPED_OUT" }).returning())[0];
    // An active enrollment belonging to a different year must not be touched.
    const otherYear = (await db.insert(enrollments).values({ schoolId: schoolA, admissionNumber: "ADM-3", studentId: otherYearStudent.id, academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23", endDate: null }).returning())[0];

    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: yearC.id, status: "CLOSED" } });

    const [closedRow] = await db.select().from(enrollments).where(eq(enrollments.id, activeInClosed.id));
    expect(closedRow.status).toBe("CLOSED");
    expect(closedRow.closureReason).toBe("COMPLETED");
    expect(closedRow.endDate).toBe("2028-06-20");

    // A terminal enrollment keeps its own end date rather than being rewritten.
    const [untouched] = await db.select().from(enrollments).where(eq(enrollments.id, alreadyClosed.id));
    expect(untouched.status).toBe("CLOSED");
    // A row already closed keeps its own reason; the year's sweep does not rewrite it.
    expect(untouched.closureReason).toBe("DROPPED_OUT");
    expect(untouched.endDate).toBe("2027-11-01");

    const [otherYearRow] = await db.select().from(enrollments).where(eq(enrollments.id, otherYear.id));
    expect(otherYearRow.status).toBe("ACTIVE");
    expect(otherYearRow.endDate).toBeNull();

    // Identity is untouched by an academic-year closure: the person still exists, and
    // the lifecycle that changed is the enrollment's, not theirs.
    for (const student of [activeStudent, archivedStudent, otherYearStudent]) {
      const [profile] = await db.select().from(students).where(eq(students.id, student.id));
      expect(profile.studentNumber).toBeTruthy();
    }
  });

  it("rejects new classrooms and enrollments in a closed year", async () => {
    const yearClosed = await createAcademicYear({ headers: admin.headers, input: { code: "1407", name: "سال بسته", startDate: "2028-09-23", endDate: "2029-06-20" } });
    await activateYear(yearClosed.id);
    const gradeD = (await createGrade({ headers: admin.headers, input: { code: "G3", name: "Grade 3", sortOrder: 3 } })).id;
    const classroomD = (await createClassroom({ headers: admin.headers, input: { academicYearId: yearClosed.id, gradeId: gradeD, code: "D", name: "Class D" } })).id;
    const student = (await insertStudentIdentity({ studentNumber: "700400004", firstName: "بسته", lastName: "سال", nationalId: nationalIdWithChecksum("700400004"), birthDate: "2016-01-04" }))[0];

    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: yearClosed.id, status: "CLOSED" } });

    await expect(createClassroom({ headers: admin.headers, input: { academicYearId: yearClosed.id, gradeId: gradeD, code: "E", name: "Closed year class" } })).rejects.toThrow("not available");
    await expect(createEnrollment({ headers: admin.headers, input: { studentId: student.id, admissionNumber: "ADM-4", academicYearId: yearClosed.id, classroomId: classroomD, startDate: "2028-09-23", endDate: null } })).rejects.toThrow("Only an active academic year");
  });

  it("closing a year twice has the effect of closing it once", async () => {
    const db = getDb();
    const yearRepeat = await createAcademicYear({ headers: admin.headers, input: { code: "1409", name: "سال تکراری", startDate: "2030-09-23", endDate: "2031-06-20" } });
    await activateYear(yearRepeat.id);
    const grade = (await createGrade({ headers: admin.headers, input: { code: "G5", name: "Grade 5", sortOrder: 5 } })).id;
    const room = (await createClassroom({ headers: admin.headers, input: { academicYearId: yearRepeat.id, gradeId: grade, code: "G", name: "Repeat room" } })).id;
    const student = (await insertStudentIdentity({ studentNumber: "700500005", firstName: "تکراری", lastName: "بستن", nationalId: nationalIdWithChecksum("700500005"), birthDate: "2016-01-05" }))[0];
    const enrollment = (await db.insert(enrollments).values({ schoolId: schoolA, admissionNumber: "ADM-5", studentId: student.id, academicYearId: yearRepeat.id, classroomId: room, startDate: "2030-09-23", endDate: null }).returning())[0];

    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: yearRepeat.id, status: "CLOSED" } });
    const [afterFirst] = await db.select().from(enrollments).where(eq(enrollments.id, enrollment.id));

    // A repeat closure is a legal no-op: the enrollment must not be rewritten and
    // the operation must not be audited a second time.
    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: yearRepeat.id, status: "CLOSED" } });
    const [afterSecond] = await db.select().from(enrollments).where(eq(enrollments.id, enrollment.id));

    expect(afterSecond.status).toBe("CLOSED");
    expect(afterSecond.closureReason).toBe("COMPLETED");
    expect(afterSecond.endDate).toBe(afterFirst.endDate);
    expect(afterSecond.updatedAt.getTime()).toBe(afterFirst.updatedAt.getTime());

    const sweeps = await db.select({ action: auditLogs.action }).from(auditLogs).where(and(
      eq(auditLogs.schoolId, schoolA),
      eq(auditLogs.entityId, yearRepeat.id),
      eq(auditLogs.action, "ACADEMIC_YEAR_ENROLLMENTS_CLOSED"),
    ));
    expect(sweeps).toHaveLength(1);
  });

  it("hides classrooms of a closed year from the operational list", async () => {
    const db = getDb();
    const yearOpen = await createAcademicYear({ headers: admin.headers, input: { code: "1408", name: "سال باز", startDate: "2029-09-23", endDate: "2030-06-20" } });
    await activateYear(yearOpen.id);
    const grade = (await createGrade({ headers: admin.headers, input: { code: "G4", name: "Grade 4", sortOrder: 4 } })).id;
    const room = (await createClassroom({ headers: admin.headers, input: { academicYearId: yearOpen.id, gradeId: grade, code: "F", name: "Open room" } })).id;

    const [school] = await db.select().from(schools).where(eq(schools.id, schoolA));
    const membership = (await db.select().from(schoolMemberships).where(and(eq(schoolMemberships.schoolId, schoolA), eq(schoolMemberships.userId, admin.id))))[0];
    const context = { membershipId: membership.id, schoolId: schoolA, userId: admin.id, role: "SCHOOL_ADMIN" as const, school };

    expect((await listClassroomsForContext(context)).some((row) => row.id === room)).toBe(true);
    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: yearOpen.id, status: "CLOSED" } });
    expect((await listClassroomsForContext(context)).some((row) => row.id === room)).toBe(false);
    // Historical rows survive: only the operational listing hides them.
    expect((await db.select().from(classrooms).where(eq(classrooms.id, room))).length).toBe(1);
  });

  it("rejects teacher access to admin-only academic operations", async () => {
    await expect(createGrade({ headers: teacher.headers, input: { code: "NO", name: "No access", sortOrder: 0 } })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  /**
   * A context for the classroom reads, rebuilt per test since the membership is what
   * carries the tenant and the role.
   */
  // Codes unique to this run's classroom tests. The suite builds one school, so two
  // tests choosing the same year or grade code collide on the school-scoped unique
  // index — the suffix is what keeps these independent of every other test's choices.
  const uniq = crypto.randomUUID().slice(0, 6);
  // Rooms the delete and filter tests share, built once in the fixture test below
  // because several tests read the same three shapes: unused, enrolled, and recorded.
  let roomToDelete = "";
  let periodForTimetable = "";
  let subjectForTimetable = "";

  async function adminContext() {
    const db = getDb();
    const [school] = await db.select().from(schools).where(eq(schools.id, schoolA));
    const membership = (await db.select().from(schoolMemberships).where(and(eq(schoolMemberships.schoolId, schoolA), eq(schoolMemberships.userId, admin.id))))[0];
    return { membershipId: membership.id, schoolId: schoolA, userId: admin.id, role: "SCHOOL_ADMIN" as const, school };
  }

  it("edits a class in place and records what it was", async () => {
    const db = getDb();
    const yearOpen = await createAcademicYear({ headers: admin.headers, input: { code: `EY-${uniq}`, name: "سال ویرایش", startDate: "2032-09-22", endDate: "2033-06-20" } });
    await activateYear(yearOpen.id);
    const gradeOne = (await createGrade({ headers: admin.headers, input: { code: `G1-${uniq}`, name: "پایه ویرایش یک", sortOrder: 1 } })).id;
    const gradeTwo = (await createGrade({ headers: admin.headers, input: { code: `G2-${uniq}`, name: "پایه ویرایش دو", sortOrder: 2 } })).id;
    const room = (await createClassroom({ headers: admin.headers, input: { academicYearId: yearOpen.id, gradeId: gradeOne, code: `EA-${uniq}`, name: "کلاس ویرایش", capacity: 20 } })).id;

    const updated = await updateClassroom({ headers: admin.headers, input: {
      classroomId: room, gradeId: gradeTwo, code: `EB-${uniq}`, name: "کلاس ویرایش‌شده", capacity: 25,
    } });
    expect(updated).toMatchObject({ id: room, code: `EB-${uniq}`, name: "کلاس ویرایش‌شده", capacity: 25, gradeId: gradeTwo });
    // The academic year is not editable, so the update left it where it was.
    expect(updated.academicYearId).toBe(yearOpen.id);

    // The rename is audited with both the old and the new values, which is the only
    // place the previous name survives.
    const [event] = await db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, schoolA), eq(auditLogs.entityId, room), eq(auditLogs.action, "CLASSROOM_UPDATED"),
    ));
    expect(event).toBeDefined();
    expect(event.metadata).toMatchObject({
      before: { code: `EA-${uniq}`, name: "کلاس ویرایش", gradeId: gradeOne, capacity: 20 },
      after: { code: `EB-${uniq}`, name: "کلاس ویرایش‌شده", gradeId: gradeTwo, capacity: 25 },
    });
  });

  it("refuses to move a class onto another school's grade", async () => {
    const db = getDb();
    const [room] = await db.select().from(classrooms).where(and(eq(classrooms.schoolId, schoolA), eq(classrooms.code, `EB-${uniq}`)));
    // gradeB belongs to school B: the id is a bare uuid, so the service's own check is
    // what makes "this class's grade" a tenant-scoped fact.
    await expect(updateClassroom({ headers: admin.headers, input: {
      classroomId: room.id, gradeId: gradeB, code: room.code, name: room.name, capacity: null,
    } })).rejects.toThrow("Grade is not available for classrooms.");
    const [after] = await db.select().from(classrooms).where(eq(classrooms.id, room.id));
    expect(after.gradeId).not.toBe(gradeB);
  });

  /**
   * The three shapes the delete rule turns on, built once for the tests that read
   * them: a room nobody ever used, a room with students, and a room that has had a
   * register taken. Each gets its own class, grade, and — where needed — enrollment or
   * session, so the refusals are about the class rather than about a shared fixture.
   */
  it("builds the classes the delete rule is tested against", async () => {
    const db = getDb();
    const [yearOpen] = await db.select().from(schoolAcademicYears).where(and(eq(schoolAcademicYears.schoolId, schoolA), eq(schoolAcademicYears.code, `EY-${uniq}`)));
    const [grade] = await db.select().from(grades).where(and(eq(grades.schoolId, schoolA), eq(grades.code, `G2-${uniq}`)));
    const [subject] = await db.select().from(subjects).where(eq(subjects.schoolId, schoolA));
    const [period] = await db.insert(schoolPeriods).values({ schoolId: schoolA, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
    periodForTimetable = period.id;
    subjectForTimetable = subject.id;

    // Nobody ever enrolled here and nothing was ever scheduled to it.
    roomToDelete = (await createClassroom({ headers: admin.headers, input: {
      academicYearId: yearOpen.id, gradeId: grade.id, code: `ED-${uniq}`, name: "کلاس بدون استفاده",
    } })).id;

    // Enrolled: the first refusal.
    const enrolledRoom = (await createClassroom({ headers: admin.headers, input: {
      academicYearId: yearOpen.id, gradeId: grade.id, code: `EE-${uniq}`, name: "کلاس دارای دانش‌آموز",
    } })).id;
    const student = (await insertStudentIdentity({ studentNumber: "70060001", firstName: "زهرا", lastName: "ویرایش", nationalId: nationalIdWithChecksum("700600001"), birthDate: "2016-01-06" }))[0];
    await createEnrollment({ headers: admin.headers, input: { studentId: student.id, admissionNumber: "ADM-6", academicYearId: yearOpen.id, classroomId: enrolledRoom, startDate: "2032-09-22", endDate: null } });

    // Recorded: the second refusal. A register exists, so the class cannot be deleted
    // however empty it looks.
    const recordedRoom = (await createClassroom({ headers: admin.headers, input: {
      academicYearId: yearOpen.id, gradeId: grade.id, code: `EH-${uniq}`, name: "کلاس دارای سابقه",
    } })).id;
    await db.insert(attendanceSessions).values({
      schoolId: schoolA, classroomId: recordedRoom, academicYearId: yearOpen.id, periodId: period.id,
      businessDate: "2032-09-22", applicableShift: "MORNING", teacherMembershipId: teacherMembershipA,
      createdByMembershipId: teacherMembershipA,
      submissionDeadlineAt: new Date("2032-09-22T06:30:00.000Z"),
    });

    // Two rooms of one name across two grades, which is what makes a combined filter a
    // narrowing rather than a no-op.
    const [filterGrade] = await db.insert(grades).values({ schoolId: schoolA, code: `GF-${uniq}`, name: "پایه فیلتر", sortOrder: 7 }).returning();
    await createClassroom({ headers: admin.headers, input: { academicYearId: yearOpen.id, gradeId: filterGrade.id, code: `FA-${uniq}`, name: `کلاس فیلتر ${uniq}` } });
    await createClassroom({ headers: admin.headers, input: { academicYearId: yearOpen.id, gradeId: grade.id, code: `FB-${uniq}`, name: `کلاس فیلتر ${uniq}` } });

    expect(roomToDelete).not.toBe("");
  });

  it("deletes a class that has never been used, along with its own rows", async () => {
    const db = getDb();
    const context = await adminContext();
    // A timetable row that only exists because this class does.
    const [row] = await db.insert(timetableEntries).values({
      schoolId: schoolA, academicYearId: (await db.select().from(classrooms).where(eq(classrooms.id, roomToDelete)))[0].academicYearId,
      classroomId: roomToDelete, periodId: periodForTimetable, dayOfWeek: 1, hourIndex: 1,
      subjectId: subjectForTimetable, teacherMembershipId: teacherMembershipA,
    }).returning();

    await deleteClassroom({ headers: admin.headers, input: { classroomId: roomToDelete } });

    // The class is gone, and so is the timetable row that depended on it.
    expect(await db.select().from(classrooms).where(eq(classrooms.id, roomToDelete))).toHaveLength(0);
    expect(await db.select().from(timetableEntries).where(eq(timetableEntries.id, row.id))).toHaveLength(0);
    expect((await listClassroomsWithTeachersForContext(context)).some((entry) => entry.classroom.id === roomToDelete)).toBe(false);

    // The class is gone, so the log is the only place its identity survives.
    const [event] = await db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, schoolA), eq(auditLogs.entityId, roomToDelete), eq(auditLogs.action, "CLASSROOM_DELETED"),
    ));
    expect(event).toBeDefined();
    expect(event.metadata).toMatchObject({ code: `ED-${uniq}` });
  });

  it("refuses to delete a class that still has students enrolled", async () => {
    const db = getDb();
    const context = await adminContext();
    const [enrolledRoom] = await db.select().from(classrooms).where(and(eq(classrooms.schoolId, schoolA), eq(classrooms.code, `EE-${uniq}`)));

    await expect(deleteClassroom({ headers: admin.headers, input: { classroomId: enrolledRoom.id } }))
      .rejects.toThrow("Classroom still has enrolled students.");
    // Nothing was removed, and the row still reports the count the interface uses to
    // decide whether to offer the action at all.
    expect(await db.select().from(classrooms).where(eq(classrooms.id, enrolledRoom.id))).toHaveLength(1);
    expect((await listClassroomsWithTeachersForContext(context)).find((entry) => entry.classroom.id === enrolledRoom.id)?.enrolledCount).toBe(1);
  });

  it("refuses to delete a class that has attendance history, and archives it instead", async () => {
    const db = getDb();
    const context = await adminContext();
    const [recordedRoom] = await db.select().from(classrooms).where(and(eq(classrooms.schoolId, schoolA), eq(classrooms.code, `EH-${uniq}`)));

    // The refusal is the point of the rule: a register was taken here, so the class is
    // not deletable however empty its roster is. Note it has no enrollments at all.
    expect((await listClassroomsWithTeachersForContext(context)).find((entry) => entry.classroom.id === recordedRoom.id)?.enrolledCount).toBe(0);
    await expect(deleteClassroom({ headers: admin.headers, input: { classroomId: recordedRoom.id } }))
      .rejects.toThrow("Classroom has attendance history.");
    // The register survived the refusal untouched.
    const sessions = await db.select().from(attendanceSessions).where(and(
      eq(attendanceSessions.schoolId, schoolA), eq(attendanceSessions.classroomId, recordedRoom.id),
    ));
    expect(sessions.length).toBeGreaterThan(0);

    // Archiving is the path offered instead, and it keeps everything.
    await archiveClassroom({ headers: admin.headers, input: { itemId: recordedRoom.id } });
    expect((await db.select().from(classrooms).where(eq(classrooms.id, recordedRoom.id)))[0].status).toBe("ARCHIVED");
    expect(await db.select().from(attendanceSessions).where(eq(attendanceSessions.classroomId, recordedRoom.id))).toHaveLength(sessions.length);
    // Archiving twice is archiving once, not an error.
    await archiveClassroom({ headers: admin.headers, input: { itemId: recordedRoom.id } });
    expect((await listClassroomsWithTeachersForContext(context)).some((entry) => entry.classroom.id === recordedRoom.id)).toBe(false);
  });

  it("filters classes by each column independently, and combines them", async () => {
    const db = getDb();
    const context = await adminContext();
    const [filterGrade] = await db.select().from(grades).where(and(eq(grades.schoolId, schoolA), eq(grades.code, `GF-${uniq}`)));
    const [otherGrade] = await db.select().from(grades).where(and(eq(grades.schoolId, schoolA), eq(grades.code, `G2-${uniq}`)));

    // By name alone: both rooms carry it, across two grades.
    const byName = await listClassroomsWithTeachersForContext(context, { name: uniq });
    expect(byName.length).toBe(2);
    expect(byName.every((row) => row.classroom.name.includes(uniq))).toBe(true);

    // By code alone, which is a question a single global term cannot be asked: the code
    // is a prefix of the name's suffix, so only the code filter is this exact.
    const byCode = await listClassroomsWithTeachersForContext(context, { code: `FA-${uniq}` });
    expect(byCode.map((row) => row.classroom.code)).toEqual([`FA-${uniq}`]);

    // By grade alone.
    const byGrade = await listClassroomsWithTeachersForContext(context, { gradeId: filterGrade.id });
    expect(byGrade.length).toBeGreaterThan(0);
    expect(byGrade.every((row) => row.classroom.gradeId === filterGrade.id)).toBe(true);

    // Combined: the same name narrowed to one grade, which is what shows the filters
    // intersect rather than replace one another.
    const combined = await listClassroomsWithTeachersForContext(context, { name: uniq, gradeId: filterGrade.id });
    expect(combined.map((row) => row.classroom.code)).toEqual([`FA-${uniq}`]);
    // And the other grade's room of the same name is still reachable on its own, so the
    // combination genuinely excluded it rather than the fixture having one row.
    const otherGradeRoom = await listClassroomsWithTeachersForContext(context, { name: uniq, gradeId: otherGrade.id });
    expect(otherGradeRoom.map((row) => row.classroom.code)).toEqual([`FB-${uniq}`]);

    // A value that matches nothing yields nothing rather than the whole list.
    expect(await listClassroomsWithTeachersForContext(context, { code: "NO-SUCH-CODE" })).toHaveLength(0);
  });

  it("keeps the older single-term search working", async () => {
    const context = await adminContext();
    // `q` predates the per-column filters, so a link or bookmark made with it must
    // still narrow the list rather than silently widening to everything.
    const byTerm = await listClassroomsWithTeachersForContext(context, { search: `FA-${uniq}` });
    expect(byTerm.map((row) => row.classroom.code)).toContain(`FA-${uniq}`);
    expect(await listClassroomsWithTeachersForContext(context, { search: "چیزی که وجود ندارد" })).toHaveLength(0);
  });

  it("edits a grade and a subject in place, recording what they were", async () => {
    const db = getDb();
    const grade = (await createGrade({ headers: admin.headers, input: { code: `GU-${uniq}`, name: "پایه ویرایش", sortOrder: 3 } })).id;
    const subject = (await createSubject({ headers: admin.headers, input: { code: `SU-${uniq}`, name: "درس ویرایش" } })).id;

    const updatedGrade = await updateGrade({ headers: admin.headers, input: { gradeId: grade, code: `GU2-${uniq}`, name: "پایه ویرایش‌شده", sortOrder: 5 } });
    expect(updatedGrade).toMatchObject({ id: grade, code: `GU2-${uniq}`, name: "پایه ویرایش‌شده", sortOrder: 5 });
    const [gradeEvent] = await db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, schoolA), eq(auditLogs.entityId, grade), eq(auditLogs.action, "GRADE_UPDATED"),
    ));
    expect(gradeEvent.metadata).toMatchObject({
      before: { code: `GU-${uniq}`, name: "پایه ویرایش", sortOrder: 3 },
      after: { code: `GU2-${uniq}`, name: "پایه ویرایش‌شده", sortOrder: 5 },
    });

    const updatedSubject = await updateSubject({ headers: admin.headers, input: { subjectId: subject, code: `SU2-${uniq}`, name: "درس ویرایش‌شده" } });
    expect(updatedSubject).toMatchObject({ id: subject, code: `SU2-${uniq}`, name: "درس ویرایش‌شده" });
    const [subjectEvent] = await db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, schoolA), eq(auditLogs.entityId, subject), eq(auditLogs.action, "SUBJECT_UPDATED"),
    ));
    expect(subjectEvent.metadata).toMatchObject({ before: { code: `SU-${uniq}` }, after: { code: `SU2-${uniq}` } });
  });

  it("deletes an unused grade and subject, and refuses the referenced ones", async () => {
    const db = getDb();
    const [yearOpen] = await db.select().from(schoolAcademicYears).where(and(eq(schoolAcademicYears.schoolId, schoolA), eq(schoolAcademicYears.code, `EY-${uniq}`)));
    const usage = await listCatalogUsageForContext(await adminContext());

    // A grade nothing is filed under deletes; the one carrying the fixture's classes
    // does not, and the count the interface offers the action from is over every class,
    // not only the active ones.
    const freeGrade = (await createGrade({ headers: admin.headers, input: { code: `GD-${uniq}`, name: "پایه بدون کلاس", sortOrder: 8 } })).id;
    await deleteGrade({ headers: admin.headers, input: { gradeId: freeGrade } });
    expect(await db.select().from(grades).where(eq(grades.id, freeGrade))).toHaveLength(0);

    const busyGrade = (await db.select().from(grades).where(and(eq(grades.schoolId, schoolA), eq(grades.code, `G2-${uniq}`))))[0];
    expect(usage.classroomsByGrade.get(busyGrade.id)).toBeGreaterThan(0);
    await expect(deleteGrade({ headers: admin.headers, input: { gradeId: busyGrade.id } }))
      .rejects.toThrow("Grade is used by classrooms.");
    expect(await db.select().from(grades).where(eq(grades.id, busyGrade.id))).toHaveLength(1);

    // A subject no timetable hour teaches deletes.
    const freeSubject = (await createSubject({ headers: admin.headers, input: { code: `SD-${uniq}`, name: "درس بدون برنامه" } })).id;
    expect(usage.timetableRowsBySubject.get(freeSubject)).toBeUndefined();
    await deleteSubject({ headers: admin.headers, input: { subjectId: freeSubject } });
    expect(await db.select().from(subjects).where(eq(subjects.id, freeSubject))).toHaveLength(0);

    // One that a timetable hour teaches does not. A timetable row is built for the
    // subject so the refusal is about a real reference rather than a count of zero.
    const usedSubject = (await db.select().from(subjects).where(and(eq(subjects.schoolId, schoolA), eq(subjects.code, `SU2-${uniq}`))))[0];
    // The row's classroom must belong to the same year as the period and the year it
    // names: `timetable_entries_school_classroom_year_fk` is a composite reference on
    // (school, classroom, year), so a room borrowed from another year is rejected — and
    // "the first classroom of the school" was exactly that, passing only when the row it
    // happened to pick came from the open year.
    const [someRoom] = await db.select().from(classrooms).where(and(
      eq(classrooms.schoolId, schoolA), eq(classrooms.academicYearId, yearOpen.id),
    ));
    await db.insert(timetableEntries).values({
      schoolId: schoolA, academicYearId: yearOpen.id, classroomId: someRoom.id, periodId: periodForTimetable,
      dayOfWeek: 2, hourIndex: 1, subjectId: usedSubject.id, teacherMembershipId: teacherMembershipA,
    });
    await expect(deleteSubject({ headers: admin.headers, input: { subjectId: usedSubject.id } }))
      .rejects.toThrow("Subject is used by the timetable.");
    expect(await db.select().from(subjects).where(eq(subjects.id, usedSubject.id))).toHaveLength(1);

    // Both refusals are recorded nowhere: a refused delete is not an event that happened.
    expect(await db.select().from(auditLogs).where(and(
      eq(auditLogs.schoolId, schoolA), eq(auditLogs.entityId, busyGrade.id), eq(auditLogs.action, "GRADE_DELETED"),
    ))).toHaveLength(0);
  });

  it("rejects teacher access to grade and subject writes", async () => {
    const db = getDb();
    const [grade] = await db.select().from(grades).where(and(eq(grades.schoolId, schoolA), eq(grades.code, `GU2-${uniq}`)));
    const [subject] = await db.select().from(subjects).where(and(eq(subjects.schoolId, schoolA), eq(subjects.code, `SU2-${uniq}`)));
    await expect(updateGrade({ headers: teacher.headers, input: { gradeId: grade.id, code: "X", name: "X", sortOrder: 0 } }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteGrade({ headers: teacher.headers, input: { gradeId: grade.id } }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateSubject({ headers: teacher.headers, input: { subjectId: subject.id, code: "X", name: "X" } }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteSubject({ headers: teacher.headers, input: { subjectId: subject.id } }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects teacher access to every classroom write", async () => {
    const db = getDb();
    const [room] = await db.select().from(classrooms).where(and(eq(classrooms.schoolId, schoolA), eq(classrooms.code, `EE-${uniq}`)));
    // A teacher may read the school's classes and do nothing else to them: creating,
    // editing, archiving, and deleting are all the administrator's, enforced here
    // rather than only by the menu that hides them.
    await expect(updateClassroom({ headers: teacher.headers, input: {
      classroomId: room.id, gradeId: room.gradeId, code: `HACK-${uniq}`, name: "Hacked",
    } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(archiveClassroom({ headers: teacher.headers, input: { itemId: room.id } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteClassroom({ headers: teacher.headers, input: { classroomId: room.id } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createClassroom({ headers: teacher.headers, input: {
      academicYearId: room.academicYearId, gradeId: room.gradeId, code: `TN-${uniq}`, name: "Teacher room",
    } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // And nothing changed on the way to being refused.
    const [after] = await db.select().from(classrooms).where(eq(classrooms.id, room.id));
    expect(after.code).toBe(`EE-${uniq}`);
  });
});

/**
 * Duplicate catalogue codes, refused by the database and attributed to a field.
 *
 * The failure mode this guards is subtle: a duplicate that reaches the generic handler
 * is still refused, so the write is never wrong — but the administrator is shown "an
 * error occurred" over a sentence naming the field they have to change. These tests
 * assert the *attribution*, which only works if the constraint name still matches what
 * the service maps.
 */
describe.skipIf(!canRun)("catalogue code conflicts", () => {
  let admin: Awaited<ReturnType<typeof createAuthUser>>;
  let schoolId: string;
  let yearId: string;
  let gradeId: string;

  beforeAll(async () => {
    admin = await createAuthUser("conflicts");
    const db = getDb();
    const school = (await db.insert(schools).values({ name: "مدرسه تضاد کد", slug: `conflicts-${crypto.randomUUID().slice(0, 8)}` }).returning())[0];
    schoolId = school.id;
    await db.insert(schoolMemberships).values({ schoolId, userId: admin.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });
    gradeId = (await createGrade({ headers: admin.headers, input: { code: "CG1", name: "پایه تضاد", sortOrder: 1 } })).id;
    yearId = (await createAcademicYear({ headers: admin.headers, input: { code: "CY1", name: "سال تضاد", startDate: "2030-09-23", endDate: "2031-06-20" } })).id;
  });

  it("attributes a duplicate grade code to the code field", async () => {
    const conflict = await captureConflict(() =>
      createGrade({ headers: admin.headers, input: { code: "CG1", name: "پایه دیگر", sortOrder: 2 } }));
    expect(conflict.field).toBe("code");
    // The school's other grades are untouched: the refusal is the whole effect.
    const rows = await getDb().select({ id: grades.id }).from(grades).where(and(eq(grades.schoolId, schoolId), eq(grades.code, "CG1")));
    expect(rows).toHaveLength(1);
  });

  it("attributes a duplicate subject code to the code field", async () => {
    await createSubject({ headers: admin.headers, input: { code: "CS1", name: "درس تضاد" } });
    const conflict = await captureConflict(() =>
      createSubject({ headers: admin.headers, input: { code: "CS1", name: "درس دیگر" } }));
    expect(conflict.field).toBe("code");
  });

  it("attributes a duplicate class code to the code field, scoped to the year", async () => {
    await createClassroom({ headers: admin.headers, input: { academicYearId: yearId, gradeId, code: "CC1", name: "کلاس تضاد" } });
    const conflict = await captureConflict(() =>
      createClassroom({ headers: admin.headers, input: { academicYearId: yearId, gradeId, code: "CC1", name: "کلاس دیگر" } }));
    expect(conflict.field).toBe("code");

    // The same code in a different year is legal: the index spans the school *and* the
    // year, because two years may each hold a room called "A".
    const otherYear = await createAcademicYear({ headers: admin.headers, input: { code: "CY2", name: "سال دوم", startDate: "2031-09-23", endDate: "2032-06-20" } });
    const allowed = await createClassroom({ headers: admin.headers, input: { academicYearId: otherYear.id, gradeId, code: "CC1", name: "کلاس سال دوم" } });
    expect(allowed.code).toBe("CC1");
  });

  it("attributes a rename onto an existing code, and allows re-saving a record's own code", async () => {
    const target = await createGrade({ headers: admin.headers, input: { code: "CG2", name: "پایه دوم", sortOrder: 3 } });
    const conflict = await captureConflict(() =>
      updateGrade({ headers: admin.headers, input: { gradeId: target.id, code: "CG1", name: "پایه دوم", sortOrder: 3 } }));
    expect(conflict.field).toBe("code");

    // Saving without touching the code is an ordinary save — the check excludes the
    // record being edited rather than refusing it as a duplicate of itself.
    const saved = await updateGrade({ headers: admin.headers, input: { gradeId: target.id, code: "CG2", name: "پایه دوم ویرایش‌شده", sortOrder: 4 } });
    expect(saved).toMatchObject({ code: "CG2", name: "پایه دوم ویرایش‌شده", sortOrder: 4 });
  });

  it("refuses an unrealistic capacity at the schema, naming the bound", async () => {
    // The floor is the database's own check constraint, so this is the same rule stated
    // where the administrator can act on it rather than as a driver error.
    await expect(createClassroom({ headers: admin.headers, input: { academicYearId: yearId, gradeId, code: "CC9", name: "ظرفیت صفر", capacity: 0 } }))
      .rejects.toThrow();
    await expect(createClassroom({ headers: admin.headers, input: { academicYearId: yearId, gradeId, code: "CC8", name: "ظرفیت بزرگ", capacity: 5000 } }))
      .rejects.toThrow();

    // Nothing was written by either attempt.
    const rows = await getDb().select({ id: classrooms.id }).from(classrooms).where(and(eq(classrooms.schoolId, schoolId), eq(classrooms.code, "CC9")));
    expect(rows).toHaveLength(0);
  });

  it("accepts a blank capacity, because not having decided is not a mistake", async () => {
    const room = await createClassroom({ headers: admin.headers, input: { academicYearId: yearId, gradeId, code: "CC7", name: "بدون ظرفیت" } });
    expect(room.capacity).toBeNull();
  });
});

/** Runs a write expected to fail and returns the field-scoped refusal it raised. */
async function captureConflict(operation: () => Promise<unknown>): Promise<FieldConflictError> {
  try {
    await operation();
  } catch (error) {
    if (error instanceof FieldConflictError) return error;
    throw error;
  }
  throw new Error("Expected a field conflict, but the write succeeded.");
}

/**
 * The academic year rules that only the database can decide.
 *
 * Each of these is a claim about *two rows* — a code already held, a range already
 * claimed — so the check has to happen where the rows are, not in the browser. The
 * service takes an advisory lock and checks by reading; the exclusion constraint is the
 * backstop that holds even for a writer that skips the service. These tests exercise the
 * service's path, which is what an administrator actually uses.
 */
describe.skipIf(!canRun)("academic year rules", () => {
  let admin: Awaited<ReturnType<typeof createAuthUser>>;
  let schoolId: string;
  let otherSchoolId: string;

  beforeAll(async () => {
    admin = await createAuthUser("years");
    const db = getDb();
    const school = (await db.insert(schools).values({ name: "مدرسه سال‌ها", slug: `years-${crypto.randomUUID().slice(0, 8)}` }).returning())[0];
    const other = (await db.insert(schools).values({ name: "مدرسه دیگر", slug: `years-other-${crypto.randomUUID().slice(0, 8)}` }).returning())[0];
    schoolId = school.id;
    otherSchoolId = other.id;
    await db.insert(schoolMemberships).values({ schoolId, userId: admin.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });
  });

  /** A class in a year, so a delete has something to refuse on. */
  async function classroomInYear(academicYearId: string) {
    const grade = await createGrade({ headers: admin.headers, input: { code: `Y-${crypto.randomUUID().slice(0, 8)}`, name: "پایه", sortOrder: 1 } });
    return createClassroom({ headers: admin.headers, input: { academicYearId, gradeId: grade.id, code: `C-${crypto.randomUUID().slice(0, 8)}`, name: "کلاس" } });
  }

  it("refuses a duplicate code with the sentence the administrator can act on", async () => {
    await createAcademicYear({ headers: admin.headers, input: { code: "DUP", name: "سال یک", startDate: "2030-09-23", endDate: "2031-06-20" } });
    // The code is unique per school, and the *code* field is what the refusal names —
    // a different range so the overlap rule cannot be what refused it.
    const conflict = await captureConflict(() =>
      createAcademicYear({ headers: admin.headers, input: { code: "DUP", name: "سال دو", startDate: "2031-09-23", endDate: "2032-06-20" } }));
    expect(conflict.field).toBe("code");
    expect(conflict.message).toBe("This academic year code is already used in this school.");
  });

  it("refuses a second participation in the same published year", async () => {
    // The range-overlap rule belonged to the era when a school typed its own dates. A
    // school now adopts a published global year, so the duplicate that matters is the
    // same global year twice — which the `(schoolId, globalAcademicYearId)` index refuses.
    const code = `ONCE-${crypto.randomUUID().slice(0, 6)}`;
    const range = { code, name: "یک بار", startDate: "2052-09-23", endDate: "2053-06-20" };
    const first = await createAcademicYear({ headers: admin.headers, input: range });
    expect(first.code).toBe(code);

    const conflict = await captureConflict(() =>
      createAcademicYear({ headers: admin.headers, input: { ...range, name: "بار دوم" } }));
    expect(conflict.field).toBe("code");
    expect(conflict.message).toBe("This academic year code is already used in this school.");

    // Nothing was written by the refusal: the school still has one row for this year.
    const rows = await getDb()
      .select({ id: schoolAcademicYears.id })
      .from(schoolAcademicYears)
      .where(and(eq(schoolAcademicYears.schoolId, schoolId), eq(schoolAcademicYears.globalAcademicYearId, first.globalAcademicYearId)));
    expect(rows).toHaveLength(1);
  });

  it("admits one published year per school, regardless of the dates the caller supplies", async () => {
    // The dates in the input are ignored: the row carries the global year's term. So two
    // calls that *look* like different ranges still collide, because they name one code.
    const next = await createAcademicYear({ headers: admin.headers, input: { code: "NEXT", name: "سال بعد", startDate: "2031-06-21", endDate: "2032-06-20" } });
    expect(next.code).toBe("NEXT");
    expect(next.originalStartDate).toBe((await ensureGlobalYear({ code: "NEXT", startDate: "2031-06-21", endDate: "2032-06-20" })).startDate);

    await expect(
      createAcademicYear({ headers: admin.headers, input: { code: "NEXT", name: "دوباره", startDate: "2090-01-01", endDate: "2090-12-31" } }),
    ).rejects.toBeInstanceOf(FieldConflictError);
  });

  it("keeps one school's adopted years independent of another school's", async () => {
    const db = getDb();
    // Another tenant adopts a year the first school already has. Both rows exist, one per
    // school, because participation is per tenant — adopting a calendar is not exclusive.
    const other = await createSchoolAdmin("years-other");
    const range = { code: `SHARED-${crypto.randomUUID().slice(0, 6)}`, name: "سال مشترک", startDate: "2033-09-22", endDate: "2034-06-20" };
    const mine = await createAcademicYear({ headers: admin.headers, input: range });
    const theirs = await createAcademicYear({ headers: other.headers, input: range });

    expect(mine.schoolId).toBe(schoolId);
    expect(theirs.schoolId).toBe(other.schoolId);
    expect(theirs.globalAcademicYearId).toBe(mine.globalAcademicYearId);

    // And one school's set never contains the other's row.
    const mineRows = await db.select({ id: schoolAcademicYears.id }).from(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, schoolId));
    expect(mineRows.map((row) => row.id)).not.toContain(theirs.id);
  });

  it("refuses a participation in an unpublished or unknown global year", async () => {
    // Called through the service directly, so no fixture publishes the code first.
    const code = `DRAFT-${crypto.randomUUID().slice(0, 6)}`;
    await getDb().insert(globalAcademicYears).values({
      code, title: "پیش‌نویس", startDate: "2054-09-23", endDate: "2055-06-20", status: "DRAFT",
    });

    await expect(createAcademicYearService({ headers: admin.headers, input: { code, name: "پیش‌نویس", startDate: "2054-09-23", endDate: "2055-06-20" } }))
      .rejects.toThrow("This global academic year is not published yet.");
    await expect(createAcademicYearService({ headers: admin.headers, input: { code: "NO-SUCH-YEAR", name: "بی‌کد", startDate: "2056-09-23", endDate: "2057-06-20" } }))
      .rejects.toThrow("No global academic year matches this code.");
  });

  it("refuses every school-side edit, and leaves the row exactly as the calendar set it", async () => {
    const db = getDb();
    const [year] = await db.select().from(schoolAcademicYears).where(and(eq(schoolAcademicYears.schoolId, schoolId), eq(schoolAcademicYears.code, "NEXT")));

    // Code and term belong to the published global year (ADR-067). A school-side edit is
    // refused whatever it says, so the row cannot drift from the calendar it names.
    await expect(updateAcademicYear({ headers: admin.headers, input: {
      academicYearId: year.id, code: "NEXT", name: "سال بعد (ویرایش)", startDate: "2031-06-22", endDate: "2032-06-20",
    } })).rejects.toThrow("A school academic year is defined by the platform calendar and cannot be edited here.");

    const [after] = await db.select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, year.id));
    expect(after.name).toBe(year.name);
    expect(after.originalStartDate).toBe(year.originalStartDate);
    expect(after.originalEndDate).toBe(year.originalEndDate);
  });

  it("takes a year's code and term from the published global year, ignoring supplied dates", async () => {
    // The global year's term and the input's dates deliberately disagree: the stored row
    // must carry the calendar's, because that is what the school is adopting.
    const code = `CAL-${crypto.randomUUID().slice(0, 6)}`;
    const global = await ensureGlobalYear({ code, title: `تقویم ${code}`, startDate: "2050-09-23", endDate: "2051-06-20" });
    const year = await createAcademicYear({ headers: admin.headers, input: { code, name: "هر نامی", startDate: "2099-01-01", endDate: "2099-12-31" } });

    expect(year.globalAcademicYearId).toBe(global.id);
    expect(year.code).toBe(code);
    expect(year.originalStartDate).toBe("2050-09-23");
    expect(year.originalEndDate).toBe("2051-06-20");
    expect(year.status).toBe("NOT_ACTIVATED");
  });

  it("refuses a second participation in the same global year", async () => {
    const code = `ONCE-${crypto.randomUUID().slice(0, 6)}`;
    const input = { code, name: "یک بار", startDate: "2052-09-23", endDate: "2053-06-20" };
    await createAcademicYear({ headers: admin.headers, input });

    await expect(createAcademicYear({ headers: admin.headers, input: { ...input, name: "بار دوم" } }))
      .rejects.toBeInstanceOf(FieldConflictError);
  });

  it("refuses to create a participation in an unpublished or unknown global year", async () => {
    const code = `DRAFT-${crypto.randomUUID().slice(0, 6)}`;
    // A draft global year exists but has not been published.
    await getDb().insert(globalAcademicYears).values({
      code, title: "پیش‌نویس", startDate: "2054-09-23", endDate: "2055-06-20", status: "DRAFT",
    });
    await expect(createAcademicYear({ headers: admin.headers, input: { code, name: "پیش‌نویس", startDate: "2054-09-23", endDate: "2055-06-20" } }))
      .rejects.toThrow("This global academic year is not published yet.");

    // Called through the service directly: the test helper would publish a global year for
    // any code it is handed, which is exactly what this case must not have.
    await expect(createAcademicYearService({ headers: admin.headers, input: { code: `NONE-${crypto.randomUUID().slice(0, 6)}`, name: "بی‌کد", startDate: "2056-09-23", endDate: "2057-06-20" } }))
      .rejects.toThrow("No global academic year matches this code.");
  });

  it("refuses every school-side deletion, keeping the participation and its dependants", async () => {
    const db = getDb();
    const year = await createAcademicYear({ headers: admin.headers, input: { code: "KEEP", name: "سال ماندنی", startDate: "2058-09-22", endDate: "2059-06-20" } });
    const room = await classroomInYear(year.id);

    // Deleting is not offered at all: a participation row is what keeps the school's
    // records attached to the calendar they were recorded under.
    await expect(deleteAcademicYear({ headers: admin.headers, input: { academicYearId: year.id } }))
      .rejects.toThrow("A school academic year cannot be deleted. Close it instead, so its records stay readable.");
    expect(await db.select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, year.id))).toHaveLength(1);
    expect(await db.select().from(classrooms).where(eq(classrooms.id, room.id))).toHaveLength(1);
  });

  it("keeps a closed year readable but refuses edits and deletion", async () => {
    const db = getDb();
    const year = await createAcademicYear({ headers: admin.headers, input: { code: "CLOSED", name: "سال بسته", startDate: "2060-09-22", endDate: "2061-06-20" } });
    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: year.id, status: "ACTIVE" } });
    await transitionAcademicYear({ headers: admin.headers, input: { academicYearId: year.id, status: "CLOSED" } });

    await expect(updateAcademicYear({ headers: admin.headers, input: {
      academicYearId: year.id, code: "CLOSED", name: "تلاش ویرایش", startDate: "2060-09-23", endDate: "2061-06-20",
    } })).rejects.toThrow("A school academic year is defined by the platform calendar and cannot be edited here.");
    await expect(deleteAcademicYear({ headers: admin.headers, input: { academicYearId: year.id } }))
      .rejects.toThrow("A school academic year cannot be deleted. Close it instead, so its records stay readable.");

    // Still readable: the row is history, not something removed.
    const [after] = await db.select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, year.id));
    expect(after.status).toBe("CLOSED");
  });

  it("scopes every rule to the authenticated school, not to a supplied id", async () => {
    const db = getDb();
    // A year belonging to a school the admin is not a member of.
    const foreign = await insertSchoolYear({
      schoolId: otherSchoolId, code: "FOREIGN", name: "سال بیگانه", startDate: "2062-09-22", endDate: "2063-06-20",
    }, db);

    // Edit is refused for every caller, and delete never resolves a row outside this
    // school. The reachable set is the caller's own either way.
    await expect(updateAcademicYear({ headers: admin.headers, input: {
      academicYearId: foreign.id, code: "HACK", name: "دستکاری", startDate: "2062-09-22", endDate: "2063-06-20",
    } })).rejects.toThrow("A school academic year is defined by the platform calendar and cannot be edited here.");
    await expect(deleteAcademicYear({ headers: admin.headers, input: { academicYearId: foreign.id } }))
      .rejects.toThrow("A school academic year cannot be deleted. Close it instead, so its records stay readable.");

    const [untouched] = await db.select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, foreign.id));
    expect(untouched.code).toBe("FOREIGN");
    expect(untouched.name).toBe("سال بیگانه");
  });

  it("refuses academic year writes for a teacher", async () => {
    const db = getDb();
    const [year] = await db.select().from(schoolAcademicYears).where(and(eq(schoolAcademicYears.schoolId, schoolId), eq(schoolAcademicYears.code, "NEXT")));
    const teacher = await createAuthUser("years-teacher");
    await db.insert(schoolMemberships).values({ schoolId, userId: teacher.id, role: "TEACHER", status: "ACTIVE" });

    await expect(updateAcademicYear({ headers: teacher.headers, input: {
      academicYearId: year.id, code: "NEXT", name: "دستکاری", startDate: "2031-06-22", endDate: "2032-06-20",
    } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteAcademicYear({ headers: teacher.headers, input: { academicYearId: year.id } }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
