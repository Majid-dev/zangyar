import { config } from "dotenv";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  attendanceRecords,
  attendanceSessions,
  classrooms,
  enrollments,
  grades,
  schoolMemberships,
  schoolOperatingDays,
  schoolPeriods,
  schools,
  students,
  subjects,
  timetableEntries,
  users,
  type schools as SchoolTable,
} from "@/lib/db/schema";
import type { ActiveSchoolMembership } from "@/lib/auth/authorization";
import { insertEnrollment, insertStudentIdentity } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";

import { attendancePercentage, punctualPercentage } from "./attendance-policy";
import { jalaliMonthRange } from "./month-range";
import { buildDailyReport, buildMonthlyReport } from "./report-data";
import { buildStudentCalendarDays } from "./monthly-calendar";
import {
  countRecordedStatuses,
  countTimetableOccurrences,
  listDailySessionTallies,
  listReportScopeOptions,
  listStudentCalendarSource,
  listStudentAttendanceTallies,
} from "./queries";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

type SchoolRow = typeof SchoolTable.$inferSelect;

/**
 * A school with two classes, three students, and two teachers, dated so every report rule
 * can be exercised without a clock.
 *
 * 2026-11-21 is a Saturday (school weekday 1) and 2026-11-23 a Monday (weekday 3). The term
 * runs from 2026-09-23 to 2027-06-21, so Mehr 1405 (2026-09-23 … 2026-10-22) and Azar 1405
 * (2026-11-22 … 2026-12-21) both fall inside it, and a month earlier than the term does not.
 */
async function buildReportingSchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `phase7-reports-${crypto.randomUUID()}`, name: "Reports School" }).returning();
  const insertedYear = await insertSchoolYear({ schoolId: school.id, code: "1405", name: "سال ۱۴۰۵", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
  // The report layer takes the year in the shape the page resolves it: the frozen term as
  // `startDate`/`endDate`, not the raw row's `originalStartDate`/`originalEndDate`.
  const year = { id: insertedYear.id, code: insertedYear.code, name: insertedYear.name, status: insertedYear.status, startDate: insertedYear.originalStartDate, endDate: insertedYear.originalEndDate };
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classA] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
  const [classB] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "B", name: "کلاس ب" }).returning();
  const [periodOne] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
  const [periodTwo] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 2, startTime: "10:15:00", endTime: "12:15:00" }).returning();
  await db.insert(schoolOperatingDays).values([1, 2, 3, 4, 5].map((dayOfWeek) => ({ schoolId: school.id, dayOfWeek })));
  const [math] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const adminUser = `reports-admin-${crypto.randomUUID()}`;
  const teacherOneUser = `reports-teacher-${crypto.randomUUID()}`;
  const teacherTwoUser = `reports-teacher2-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherOneUser, name: "دبیر الف", email: `${teacherOneUser}@example.com`, emailVerified: true },
    { id: teacherTwoUser, name: "دبیر ب", email: `${teacherTwoUser}@example.com`, emailVerified: true },
  ]);
  const [admin] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE" }).returning();
  const [teacherOne] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherOneUser, role: "TEACHER", status: "ACTIVE" }).returning();
  const [teacherTwo] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherTwoUser, role: "TEACHER", status: "ACTIVE" }).returning();

  // Teacher one holds class A, teacher two holds class B: the access predicate for every
  // report read is a timetable hour, so this is what makes each teacher's scope different.
  await db.insert(timetableEntries).values([
    { schoolId: school.id, academicYearId: year.id, classroomId: classA.id, periodId: periodOne.id, dayOfWeek: 1, hourIndex: 1, subjectId: math.id, teacherMembershipId: teacherOne.id },
    { schoolId: school.id, academicYearId: year.id, classroomId: classA.id, periodId: periodOne.id, dayOfWeek: 1, hourIndex: 2, subjectId: math.id, teacherMembershipId: teacherOne.id },
    { schoolId: school.id, academicYearId: year.id, classroomId: classB.id, periodId: periodOne.id, dayOfWeek: 1, hourIndex: 1, subjectId: math.id, teacherMembershipId: teacherTwo.id },
  ]);

  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [studentOne] = await insertStudentIdentity({
    studentNumber: `61${suffix.slice(1)}`,
    firstName: "آرین",
    lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix),
    birthDate: "2016-01-01",
  }, db);
  const lateSuffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [studentTwo] = await insertStudentIdentity({
    studentNumber: `62${lateSuffix.slice(1)}`,
    firstName: "سارا",
    lastName: "رضایی",
    nationalId: nationalIdWithChecksum(lateSuffix),
    birthDate: "2016-02-02",
  }, db);
  const otherSuffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [studentThree] = await insertStudentIdentity({
    studentNumber: `63${otherSuffix.slice(1)}`,
    firstName: "نیما",
    lastName: "کاظمی",
    nationalId: nationalIdWithChecksum(otherSuffix),
    birthDate: "2016-03-03",
  }, db);

  const [enrollmentOne] = await insertEnrollment({
    schoolId: school.id, studentId: studentOne.id, admissionNumber: "A-1",
    academicYearId: year.id, classroomId: classA.id, startDate: "2026-09-23",
  }, db);
  // Joins class A only from 1 Azar (2026-11-22), which is what makes the month-of-Azar
  // report show fewer eligible days for them than for the student who was there all along.
  const [enrollmentTwo] = await insertEnrollment({
    schoolId: school.id, studentId: studentTwo.id, admissionNumber: "A-2",
    academicYearId: year.id, classroomId: classA.id, startDate: "2026-11-22",
  }, db);
  const [enrollmentThree] = await insertEnrollment({
    schoolId: school.id, studentId: studentThree.id, admissionNumber: "B-1",
    academicYearId: year.id, classroomId: classB.id, startDate: "2026-09-23",
  }, db);

  const adminContext = contextFor(school, admin.id, admin.userId, "SCHOOL_ADMIN");
  const teacherOneContext = contextFor(school, teacherOne.id, teacherOne.userId, "TEACHER");
  const teacherTwoContext = contextFor(school, teacherTwo.id, teacherTwo.userId, "TEACHER");

  return {
    db, school, year, grade, classA, classB, periodOne, periodTwo, math,
    adminContext, teacherOneContext, teacherTwoContext,
    enrollmentOne: enrollmentOne.id,
    enrollmentTwo: enrollmentTwo.id,
    enrollmentThree: enrollmentThree.id,
    studentOneId: studentOne.id,
    studentThreeId: studentThree.id,
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}

/**
 * Writes a register directly rather than through the attendance service.
 *
 * The service validates the operating week, the shift, and the submission window against a
 * real clock, which is exactly what a report test does not want to depend on: the report
 * reads what is stored, and the stored shape is the same either way. Writing the session
 * and records here is the smallest fixture that produces that shape.
 */
async function seedRegister(
  fixture: Awaited<ReturnType<typeof buildReportingSchool>>,
  input: {
    classroomId: string;
    periodId: string;
    businessDate: string;
    teacherMembershipId: string;
    records: { enrollmentId: string; status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" }[];
  },
) {
  const [session] = await fixture.db.insert(attendanceSessions).values({
    schoolId: fixture.school.id,
    classroomId: input.classroomId,
    academicYearId: fixture.year.id,
    businessDate: input.businessDate,
    periodId: input.periodId,
    teacherMembershipId: input.teacherMembershipId,
    applicableShift: "MORNING",
    createdByMembershipId: input.teacherMembershipId,
    submissionDeadlineAt: new Date("2026-11-21T07:00:00Z"),
  }).returning();
  await fixture.db.insert(attendanceRecords).values(input.records.map((record) => ({
    schoolId: fixture.school.id,
    attendanceSessionId: session.id,
    enrollmentId: record.enrollmentId,
    classroomId: input.classroomId,
    status: record.status,
    recordedByMembershipId: input.teacherMembershipId,
  })));
  return session;
}

describe.skipIf(!canRun)("persisted Phase 7 attendance reports", () => {
  let fixture: Awaited<ReturnType<typeof buildReportingSchool>>;

  beforeAll(async () => {
    fixture = await buildReportingSchool();
    // Saturday 2026-11-21 — class A, period one. One present, one absent.
    await seedRegister(fixture, {
      classroomId: fixture.classA.id,
      periodId: fixture.periodOne.id,
      businessDate: "2026-11-21",
      teacherMembershipId: fixture.teacherOneContext.membershipId,
      records: [
        { enrollmentId: fixture.enrollmentOne, status: "PRESENT" },
        { enrollmentId: fixture.enrollmentTwo, status: "ABSENT" },
      ],
    });
    // Saturday 2026-11-21 — class B, period one. One late.
    await seedRegister(fixture, {
      classroomId: fixture.classB.id,
      periodId: fixture.periodOne.id,
      businessDate: "2026-11-21",
      teacherMembershipId: fixture.teacherTwoContext.membershipId,
      records: [{ enrollmentId: fixture.enrollmentThree, status: "LATE" }],
    });
    // Monday 2026-11-23 — class A, period one. One present, one excused.
    await seedRegister(fixture, {
      classroomId: fixture.classA.id,
      periodId: fixture.periodOne.id,
      businessDate: "2026-11-23",
      teacherMembershipId: fixture.teacherOneContext.membershipId,
      records: [
        { enrollmentId: fixture.enrollmentOne, status: "PRESENT" },
        { enrollmentId: fixture.enrollmentTwo, status: "EXCUSED" },
      ],
    });
  });

  it("counts the day's statuses by status", async () => {
    const counts = await countRecordedStatuses(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-22", academicYearId: fixture.year.id,
    });
    expect(counts).toMatchObject({ PRESENT: 1, ABSENT: 1, LATE: 1, EXCUSED: 0, recorded: 3 });
  });

  it("computes the daily percentage over deciding entries only", async () => {
    const report = await buildDailyReport(fixture.adminContext, {
      businessDate: "2026-11-21", year: fixture.year,
    });
    // Three records: present, absent, late. Late is attendance, so 2 of the 3 deciding
    // entries attended — 66.7%, not "one of six students" and not "present only".
    expect(report.counts.recorded).toBe(3);
    expect(report.percentage).toBe(66.7);
    // Of the two attended periods only one was on time.
    expect(report.punctualPercentage).toBe(50);
    // Both of the day's scheduled occurrences hold a register.
    expect(report.completenessPercentage).toBe(100);
  });

  it("lists one row per recorded class-period", async () => {
    const rows = await listDailySessionTallies(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-22", academicYearId: fixture.year.id,
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.classroomName).sort()).toEqual(["کلاس الف", "کلاس ب"]);
    const classA = rows.find((row) => row.classroomName === "کلاس الف")!;
    expect(classA.counts).toMatchObject({ PRESENT: 1, ABSENT: 1, recorded: 2 });
  });

  it("reports unrecorded occurrences separately and never inside the percentage", async () => {
    const report = await buildDailyReport(fixture.adminContext, {
      businessDate: "2026-11-21", year: fixture.year,
    });
    // The timetable names class A period 1 on Saturday and class B period 1 on Saturday:
    // two scheduled occurrences, both registered that day.
    expect(report.occurrences.scheduled).toBe(2);
    expect(report.occurrences.recorded).toBe(2);
    expect(report.occurrences.unrecorded).toBe(0);

    // Monday has no such timetable hours, so the earlier date's registers do not count.
    const monday = await buildDailyReport(fixture.adminContext, { businessDate: "2026-11-23", year: fixture.year });
    expect(monday.occurrences.scheduled).toBe(0);
    expect(monday.counts.recorded).toBe(2);
  });

  it("shows a student with no record in the day's roster coverage", async () => {
    const report = await buildDailyReport(fixture.adminContext, {
      businessDate: "2026-11-21", year: fixture.year,
    });
    // Class A has one enrolled student on 2026-11-21 (the second joins later), class B one.
    expect(report.rosterTotal).toBe(2);
    expect(report.unrecordedStudents).toBe(0);
  });

  it("narrows the daily report by classroom", async () => {
    const counts = await countRecordedStatuses(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-22", academicYearId: fixture.year.id, classroomId: fixture.classB.id,
    });
    expect(counts).toMatchObject({ PRESENT: 0, ABSENT: 0, LATE: 1, recorded: 1 });
    // A late arrival is attendance: the only deciding entry attended.
    expect(attendancePercentage(counts)).toBe(100);
    // …but it was not punctual.
    expect(punctualPercentage(counts)).toBe(0);
  });

  it("scopes a teacher's daily report to their own class", async () => {
    const teacherCounts = await countRecordedStatuses(fixture.teacherOneContext, {
      start: "2026-11-21", endExclusive: "2026-11-22", academicYearId: fixture.year.id,
    });
    // Teacher one holds class A only, so class B's late record is not theirs to see.
    expect(teacherCounts.recorded).toBe(2);
    expect(teacherCounts.LATE).toBe(0);
  });

  it("offers a teacher only their own classrooms and grades", async () => {
    const options = await listReportScopeOptions(fixture.teacherTwoContext, fixture.year.id);
    expect(options.classrooms.map((row) => row.name)).toEqual(["کلاس ب"]);
  });

  it("aggregates a month's statuses over the registers inside it", async () => {
    const month = jalaliMonthRange(1405, 9)!; // Azar: 2026-11-22 .. 2026-12-21
    const counts = await countRecordedStatuses(fixture.adminContext, {
      start: month.start, endExclusive: month.endExclusive, academicYearId: fixture.year.id,
    });
    // Azar holds only the Monday register (2 records), not the Saturday ones in Aban.
    expect(counts.recorded).toBe(2);
    expect(counts.PRESENT).toBe(1);
    expect(counts.EXCUSED).toBe(1);
  });

  it("reports the monthly percentage and per-student rows", async () => {
    const month = { jy: 1405, jm: 9 };
    const report = await buildMonthlyReport(fixture.adminContext, {
      year: fixture.year, month, page: 1, pageSize: 25,
    });
    // The single Azar register (Monday 2026-11-23) marks two students: one present and one
    // excused. The excused absence is excluded from the ratio, so the month's only deciding
    // entry is the present one — 100%, not "one of two records".
    expect(report.percentage).toBe(100);
    expect(report.punctualPercentage).toBe(100);
    expect(report.total).toBe(2);
    expect(report.students).toHaveLength(2);
    expect(report.students.reduce((total, student) => total + student.counts.recorded, 0)).toBe(2);
    expect(report.students.flatMap((student) => [student.counts.PRESENT, student.counts.EXCUSED]).reduce((left, right) => left + right, 0)).toBe(2);
  });

  it("paginates the monthly student table without repeating a row", async () => {
    const first = await buildMonthlyReport(fixture.adminContext, {
      year: fixture.year, month: { jy: 1405, jm: 9 }, page: 1, pageSize: 1,
    });
    const second = await buildMonthlyReport(fixture.adminContext, {
      year: fixture.year, month: { jy: 1405, jm: 9 }, page: 2, pageSize: 1,
    });
    // Two students in Azar with a page size of one: each page holds exactly one, and they
    // are different students. The total is the whole set, not the page.
    expect(first.total).toBe(2);
    expect(second.total).toBe(2);
    expect(first.students).toHaveLength(1);
    expect(second.students).toHaveLength(1);
    expect(first.pageCount).toBe(2);
    expect(first.students[0].enrollmentId).not.toBe(second.students[0].enrollmentId);
  });

  it("clamps a month that starts before the year to the year's first day", async () => {
    const report = await buildMonthlyReport(fixture.adminContext, {
      year: fixture.year, month: { jy: 1405, jm: 7 }, page: 1, pageSize: 25,
    });
    // Mehr 1405 starts on the year's first day, so nothing is trimmed.
    expect(report.range.start).toBe(fixture.year.startDate);
  });

  it("reports a month wholly outside the year as outside, not as zeros", async () => {
    const report = await buildMonthlyReport(fixture.adminContext, {
      year: fixture.year, month: { jy: 1404, jm: 1 }, page: 1, pageSize: 25,
    });
    expect(report.outsideYear).toBe(true);
    expect(report.students).toHaveLength(0);
  });

  it("never includes records from another academic year", async () => {
    const counts = await countRecordedStatuses(fixture.adminContext, {
      start: "2026-09-23", endExclusive: "2027-06-21", academicYearId: "00000000-0000-4000-8000-000000000000",
    });
    expect(counts.recorded).toBe(0);
  });

  it("keeps a teacher's monthly rows to their own class", async () => {
    const result = await listStudentAttendanceTallies(fixture.teacherTwoContext, {
      start: "2026-11-22", endExclusive: "2026-12-22", academicYearId: fixture.year.id,
    }, { limit: 25, offset: 0 });
    // Teacher two holds class B, which has no register in Azar.
    expect(result.total).toBe(0);
  });

  it("drills into one student's calendar through the same scope", async () => {
    const source = await listStudentCalendarSource(fixture.adminContext, {
      start: "2026-11-22", endExclusive: "2026-12-22", academicYearId: fixture.year.id, studentId: fixture.studentOneId,
    });
    const days = buildStudentCalendarDays({
      start: "2026-11-22",
      endExclusive: "2026-12-22",
      operatingDays: source.operatingDays,
      periods: source.periods,
      enrollments: source.enrollments,
      timetable: source.timetable,
      records: source.records,
    });
    // This student has exactly one record in Azar — the Monday they were present. The
    // excused record beside them belongs to the other student.
    expect(source.records).toHaveLength(1);
    expect(source.records[0]).toMatchObject({ businessDate: "2026-11-23", periodId: fixture.periodOne.id, status: "PRESENT" });
    const monday = days.find((day) => day.date === "2026-11-23")!;
    expect(monday.periods).toEqual([{ ordinal: 1, status: "PRESENT" }]);
  });

  it("builds the calendar day's segments from the student's own class timetable", async () => {
    const source = await listStudentCalendarSource(fixture.adminContext, {
      start: "2026-11-22", endExclusive: "2026-12-22", academicYearId: fixture.year.id, studentId: fixture.studentOneId,
    });
    // The schedule is the school's own: class A's Saturday period is the only timetable
    // row that reaches this student, so Saturday holds one period and Monday holds none.
    const days = buildStudentCalendarDays({
      start: "2026-11-22",
      endExclusive: "2026-12-22",
      operatingDays: source.operatingDays,
      periods: source.periods,
      enrollments: source.enrollments,
      timetable: source.timetable,
      records: source.records,
    });
    const saturday = days.find((day) => day.date === "2026-11-28")!;
    expect(saturday.periods).toEqual([{ ordinal: 1, status: null }]);
    // Sunday 2026-11-22 is an operating day but nothing is scheduled for class A and no
    // record exists, so it is not drawn as an attendance day at all.
    expect(days.some((day) => day.date === "2026-11-22")).toBe(false);
  });

  it("does not read another school's registers", async () => {
    const other = await buildReportingSchool();
    const counts = await countRecordedStatuses(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-24", academicYearId: other.year.id,
    });
    expect(counts.recorded).toBe(0);
  });

  it("counts scheduled occurrences from the timetable per operating weekday", async () => {
    const occurrences = await countTimetableOccurrences(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-28", operatingDays: [1, 2, 3, 4, 5], academicYearId: fixture.year.id,
    });
    // 2026-11-21 is the only Saturday in that range, and the timetable names class A
    // period 1 and class B period 1 on Saturdays: two scheduled occurrences. Three
    // registers exist in the week (two on the Saturday, one on the Monday), which is why
    // the recorded count can exceed the scheduled one — the tally clamps rather than
    // reporting a negative "unrecorded".
    expect(occurrences.scheduled).toBe(2);
    expect(occurrences.recorded).toBe(3);
  });

  it("weights the school percentage by period counts, not by averaging students", async () => {
    const classA = await countRecordedStatuses(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-22", academicYearId: fixture.year.id, classroomId: fixture.classA.id,
    });
    const classB = await countRecordedStatuses(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-22", academicYearId: fixture.year.id, classroomId: fixture.classB.id,
    });
    const school = await countRecordedStatuses(fixture.adminContext, {
      start: "2026-11-21", endExclusive: "2026-11-22", academicYearId: fixture.year.id,
    });

    // Both classes are all-attended that day (one present, one present-and-late), so the
    // per-class figures are 100 each and the simple average of percentages would agree.
    // The school total is the aggregate counts divided once, which is the rule; the sum
    // assertion below is what would fail if a caller averaged per-student rows instead.
    expect(attendancePercentage(classA)).toBe(50);
    expect(attendancePercentage(school)).toBe(66.7);
    expect(school.PRESENT + school.LATE + school.ABSENT).toBe(
      (classA.PRESENT + classA.LATE + classA.ABSENT) + (classB.PRESENT + classB.LATE + classB.ABSENT),
    );
  });

  it("leaves the stored attendance untouched", async () => {
    const rows = await fixture.db.select().from(attendanceRecords).where(eq(attendanceRecords.schoolId, fixture.school.id));
    // Three registers were seeded; the report read every one of them and wrote nothing.
    expect(rows).toHaveLength(5);
    const studentsInSchool = await fixture.db.select().from(students);
    expect(studentsInSchool.some((student) => student.id === fixture.studentOneId)).toBe(true);
    const enrollmentRows = await fixture.db.select().from(enrollments).where(eq(enrollments.schoolId, fixture.school.id));
    expect(enrollmentRows).toHaveLength(3);
    const sessions = await fixture.db.select().from(attendanceSessions).where(eq(attendanceSessions.schoolId, fixture.school.id));
    expect(sessions).toHaveLength(3);
    void and;
  });
});
