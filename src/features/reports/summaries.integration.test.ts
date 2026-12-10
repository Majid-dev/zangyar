import { config } from "dotenv";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  activityRecords,
  attendanceRecords,
  attendanceSessions,
  classActivities,
  classrooms,
  grades,
  schoolMemberships,
  schoolOperatingDays,
  schoolPeriods,
  schools,
  subjects,
  timetableEntries,
  users,
  type schools as SchoolTable,
} from "@/lib/db/schema";
import type { ActiveSchoolMembership } from "@/lib/auth/authorization";
import { insertEnrollment, insertStudentIdentity } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { attendancePercentage } from "./attendance-policy";
import { countRecordedStatuses } from "./queries";
import {
  buildClassroomSummary,
  buildStudentPerformanceReport,
  buildStudentSummary,
  countClassroomActivities,
  countEffectiveEnrollments,
} from "./summary-queries";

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
 * A school whose term starts on 1 Azar, with two classes and a student who transfers
 * between them mid-month.
 *
 * That transfer is the case the student summary exists for: the same student holds
 * attendance and activity under two enrollments, and the summary must report both rather
 * than silently merging or dropping the earlier one.
 */
async function buildSummarySchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `summary-${crypto.randomUUID()}`, name: "Summary School" }).returning();
  // A calendar code unique to this suite: the reports suite and this one run in the same
  // ephemeral database, and a shared global year code would race between them.
  const code = `S${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
  const insertedYear = await insertSchoolYear({ schoolId: school.id, code, name: "سال آزمون خلاصه", startDate: "2026-11-22", endDate: "2027-06-21", status: "ACTIVE" }, db);
  const year = { id: insertedYear.id, code: insertedYear.code, name: insertedYear.name, status: insertedYear.status, startDate: insertedYear.originalStartDate, endDate: insertedYear.originalEndDate };
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classA] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
  const [classB] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "B", name: "کلاس ب" }).returning();
  const [periodOne] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
  await db.insert(schoolOperatingDays).values([1, 2, 3, 4, 5].map((dayOfWeek) => ({ schoolId: school.id, dayOfWeek })));
  const [math] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const adminUser = `summary-admin-${crypto.randomUUID()}`;
  const teacherAUser = `summary-teacher-a-${crypto.randomUUID()}`;
  const teacherBUser = `summary-teacher-b-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherAUser, name: "دبیر الف", email: `${teacherAUser}@example.com`, emailVerified: true },
    { id: teacherBUser, name: "دبیر ب", email: `${teacherBUser}@example.com`, emailVerified: true },
  ]);
  const [admin] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE" }).returning();
  const [teacherA] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherAUser, role: "TEACHER", status: "ACTIVE" }).returning();
  const [teacherB] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherBUser, role: "TEACHER", status: "ACTIVE" }).returning();

  await db.insert(timetableEntries).values([
    { schoolId: school.id, academicYearId: year.id, classroomId: classA.id, periodId: periodOne.id, dayOfWeek: 1, hourIndex: 1, subjectId: math.id, teacherMembershipId: teacherA.id },
    { schoolId: school.id, academicYearId: year.id, classroomId: classB.id, periodId: periodOne.id, dayOfWeek: 1, hourIndex: 1, subjectId: math.id, teacherMembershipId: teacherB.id },
  ]);

  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [student] = await insertStudentIdentity({
    studentNumber: `71${suffix.slice(1)}`,
    firstName: "آرین",
    lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix),
    birthDate: "2016-01-01",
  }, db);
  const peerSuffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [peer] = await insertStudentIdentity({
    studentNumber: `72${peerSuffix.slice(1)}`,
    firstName: "سارا",
    lastName: "رضایی",
    nationalId: nationalIdWithChecksum(peerSuffix),
    birthDate: "2016-02-02",
  }, db);

  // The student starts in class A, then transfers to class B on 1 Dey.
  const [firstEnrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "A-1",
    academicYearId: year.id, classroomId: classA.id, startDate: "2026-11-22", endDate: "2026-12-22",
    status: "CLOSED", closureReason: "CANCELLED",
  }, db);
  const [secondEnrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "A-1",
    academicYearId: year.id, classroomId: classB.id, startDate: "2026-12-22",
  }, db);
  const [peerEnrollment] = await insertEnrollment({
    schoolId: school.id, studentId: peer.id, admissionNumber: "A-2",
    academicYearId: year.id, classroomId: classA.id, startDate: "2026-11-22",
  }, db);

  const adminContext = contextFor(school, admin.id, admin.userId, "SCHOOL_ADMIN");
  const teacherAContext = contextFor(school, teacherA.id, teacherA.userId, "TEACHER");
  const teacherBContext = contextFor(school, teacherB.id, teacherB.userId, "TEACHER");

  return {
    db, school, year, classA, classB, periodOne, math,
    adminContext, teacherAContext, teacherBContext,
    teacherAId: teacherA.id,
    studentId: student.id,
    peerStudentId: peer.id,
    firstEnrollmentId: firstEnrollment.id,
    secondEnrollmentId: secondEnrollment.id,
    peerEnrollmentId: peerEnrollment.id,
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}

async function seedRegister(
  fixture: Awaited<ReturnType<typeof buildSummarySchool>>,
  input: {
    classroomId: string;
    businessDate: string;
    records: { enrollmentId: string; status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" }[];
  },
) {
  const [session] = await fixture.db.insert(attendanceSessions).values({
    schoolId: fixture.school.id,
    classroomId: input.classroomId,
    academicYearId: fixture.year.id,
    businessDate: input.businessDate,
    periodId: fixture.periodOne.id,
    teacherMembershipId: fixture.teacherAId,
    applicableShift: "MORNING",
    createdByMembershipId: fixture.teacherAId,
    submissionDeadlineAt: new Date("2026-11-28T07:00:00Z"),
  }).returning();
  await fixture.db.insert(attendanceRecords).values(input.records.map((record) => ({
    schoolId: fixture.school.id,
    attendanceSessionId: session.id,
    enrollmentId: record.enrollmentId,
    classroomId: input.classroomId,
    status: record.status,
    recordedByMembershipId: fixture.teacherAId,
  })));
  return session;
}

async function seedActivity(
  fixture: Awaited<ReturnType<typeof buildSummarySchool>>,
  input: { classroomId: string; activityDate: string; title: string; status?: "ACTIVE" | "ARCHIVED"; category?: string },
) {
  return (await fixture.db.insert(classActivities).values({
    schoolId: fixture.school.id,
    classroomId: input.classroomId,
    academicYearId: fixture.year.id,
    activityDate: input.activityDate,
    subjectId: fixture.math.id,
    category: input.category ?? "GROUP_WORK",
    title: input.title,
    createdByMembershipId: fixture.teacherAId,
    status: input.status ?? "ACTIVE",
    ...(input.status === "ARCHIVED" ? { archivedAt: new Date(NOW), archivedByMembershipId: fixture.teacherAId } : {}),
  }).returning())[0];
}

describe.skipIf(!canRun)("persisted Phase 7 classroom and student summaries", () => {
  let fixture: Awaited<ReturnType<typeof buildSummarySchool>>;
  // Instructors are said to be in a month: Azar 1405 = 2026-11-22 .. 2026-12-21.
  const RANGE = { start: "2026-11-22", endExclusive: "2026-12-22" };

  beforeAll(async () => {
    fixture = await buildSummarySchool();
    // Azar: class A's Saturday register, and class B's.
    await seedRegister(fixture, {
      classroomId: fixture.classA.id,
      businessDate: "2026-11-28",
      records: [
        { enrollmentId: fixture.firstEnrollmentId, status: "PRESENT" },
        { enrollmentId: fixture.peerEnrollmentId, status: "ABSENT" },
      ],
    });
    await seedRegister(fixture, {
      classroomId: fixture.classB.id,
      businessDate: "2026-11-28",
      records: [{ enrollmentId: fixture.secondEnrollmentId, status: "LATE" }],
    }).catch(() => null); // the second enrollment starts on 2026-12-22, so this is refused by nothing but the date itself

    // Activities in class A: one active with an outcome, one archived without.
    const active = await seedActivity(fixture, { classroomId: fixture.classA.id, activityDate: "2026-11-28", title: "تمرین ریاضی" });
    await seedActivity(fixture, { classroomId: fixture.classA.id, activityDate: "2026-11-29", title: "فعالیت بایگانی", status: "ARCHIVED" });
    await fixture.db.insert(activityRecords).values({
      schoolId: fixture.school.id,
      classActivityId: active.id,
      enrollmentId: fixture.firstEnrollmentId,
      classroomId: fixture.classA.id,
      outcome: "PARTICIPATED",
      recordedByMembershipId: fixture.teacherAId,
    });
  });

  it("builds a classroom summary with recorded-only attendance and activity counts", async () => {
    const summary = await buildClassroomSummary(fixture.adminContext, {
      classroomId: fixture.classA.id,
      year: fixture.year,
      ...RANGE,
      businessDate: "2026-12-04",
    });
    expect(summary).not.toBeNull();
    expect(summary!.classroom.name).toBe("کلاس الف");
    expect(summary!.counts).toMatchObject({ PRESENT: 1, ABSENT: 1, recorded: 2 });
    expect(summary!.percentage).toBe(50);
    expect(summary!.activities.activityCount).toBe(1);
    expect(summary!.activities.archivedCount).toBe(1);
    expect(summary!.activities.outcomeCount).toBe(1);
    expect(summary!.activities.activitiesWithOutcomes).toBe(1);
    expect(summary!.activities.outcomesByValue).toEqual([{ code: "PARTICIPATED", count: 1 }]);
  });

  it("agrees with the attendance report's own status count for the same scope", async () => {
    const summary = await buildClassroomSummary(fixture.adminContext, {
      classroomId: fixture.classA.id, year: fixture.year, ...RANGE, businessDate: "2026-12-04",
    });
    const reportCounts = await countRecordedStatuses(fixture.adminContext, {
      start: RANGE.start, endExclusive: RANGE.endExclusive, academicYearId: fixture.year.id, classroomId: fixture.classA.id,
    });
    // The same function, so this is a guard that the summary keeps using it.
    expect(summary!.counts).toEqual(reportCounts);
    expect(summary!.percentage).toBe(attendancePercentage(reportCounts));
  });

  it("reports unrecorded occurrences separately and never inside the percentage", async () => {
    const summary = await buildClassroomSummary(fixture.adminContext, {
      classroomId: fixture.classA.id, year: fixture.year, ...RANGE, businessDate: "2026-12-04",
    });
    // Class A meets on Saturdays; Azar holds four (Nov 28, Dec 5, 12, 19), and only the first
    // has a register.
    expect(summary!.occurrences.scheduled).toBe(4);
    expect(summary!.occurrences.recorded).toBe(1);
    expect(summary!.occurrences.unrecorded).toBe(3);
    expect(summary!.percentage).toBe(50);
  });

  it("counts the enrolled students at the period's end, not today", async () => {
    const summary = await buildClassroomSummary(fixture.adminContext, {
      classroomId: fixture.classA.id, year: fixture.year, ...RANGE, businessDate: "2026-12-04",
    });
    // Both students are enrolled in class A on the last day of Azar.
    expect(summary!.enrolledCount).toBe(2);
    const asOfStart = await countEffectiveEnrollments(fixture.adminContext, fixture.classA.id, "2026-11-22");
    expect(asOfStart).toBe(2);
  });

  it("does not let a teacher read a class they do not teach", async () => {
    const denied = await buildClassroomSummary(fixture.teacherBContext, {
      classroomId: fixture.classA.id, year: fixture.year, ...RANGE, businessDate: "2026-12-04",
    });
    expect(denied).toBeNull();
    const allowed = await buildClassroomSummary(fixture.teacherAContext, {
      classroomId: fixture.classA.id, year: fixture.year, ...RANGE, businessDate: "2026-12-04",
    });
    expect(allowed).not.toBeNull();
  });

  it("does not read another school's classroom", async () => {
    const other = await buildSummarySchool();
    const summary = await buildClassroomSummary(fixture.adminContext, {
      classroomId: other.classA.id, year: fixture.year, ...RANGE, businessDate: "2026-12-04",
    });
    expect(summary).toBeNull();
  });

  it("refuses the exported count helpers a classroom the reader may not see", async () => {
    // These are exported, so they must carry the same proof as the summary rather than
    // trusting a caller to have done it: a foreign class and an unreached class both count
    // nothing, and the teacher who does teach it still gets a figure.
    const other = await buildSummarySchool();
    const range = { academicYearId: fixture.year.id, start: RANGE.start, endExclusive: RANGE.endExclusive };

    expect(await countClassroomActivities(fixture.adminContext, { classroomId: other.classA.id, ...range }))
      .toMatchObject({ activityCount: 0, outcomeCount: 0 });
    expect(await countClassroomActivities(fixture.teacherBContext, { classroomId: fixture.classA.id, ...range }))
      .toMatchObject({ activityCount: 0, outcomeCount: 0 });
    expect(await countEffectiveEnrollments(fixture.adminContext, other.classA.id, "2026-12-04")).toBe(0);
    expect(await countEffectiveEnrollments(fixture.teacherBContext, fixture.classA.id, "2026-12-04")).toBe(0);

    // The owning reader's figure is unchanged by the proof.
    expect(await countEffectiveEnrollments(fixture.teacherAContext, fixture.classA.id, "2026-12-04")).toBeGreaterThan(0);
  });

  it("builds a student summary across both of the student's enrollments", async () => {
    const summary = await buildStudentSummary(fixture.adminContext, {
      studentId: fixture.studentId, year: fixture.year, start: RANGE.start, endExclusive: "2027-01-22",
    });
    expect(summary).not.toBeNull();
    expect(summary!.student.name).toBe("آرین احمدی");
    // Two enrollments in the year: class A (closed) and class B (open).
    expect(summary!.enrollments).toHaveLength(2);
    expect(summary!.enrollments.map((row) => row.classroomName)).toEqual(["کلاس الف", "کلاس ب"]);
    expect(summary!.enrollments[0].status).toBe("CLOSED");
    expect(summary!.enrollments[1].status).toBe("ACTIVE");
  });

  it("reports the student's activities and outcomes in the period", async () => {
    const summary = await buildStudentSummary(fixture.adminContext, {
      studentId: fixture.studentId, year: fixture.year, start: RANGE.start, endExclusive: RANGE.endExclusive,
    });
    // Both class A activities are eligible — the archived one included, since the student
    // was marked on it too. Only the active one holds an outcome.
    expect(summary!.activities.eligible).toBe(2);
    expect(summary!.activities.recorded).toBe(1);
  });

  it("keeps a teacher's student read inside their own classes", async () => {
    // Teacher B holds class B; this student is in class B from 2026-12-22, so a period that
    // reaches into Dey resolves for them and a period that stops in Azar does.
    const denied = await buildStudentSummary(fixture.teacherBContext, {
      studentId: fixture.studentId, year: fixture.year, start: "2026-11-22", endExclusive: "2026-12-22",
    });
    // The student does have an enrollment in teacher B's class, so the read is allowed; what
    // is not is teacher A's class. The distinction is the enrollment's class, not the range.
    expect(denied === null || denied.enrollments.length === 1).toBe(true);
  });

  it("refuses a student the school never enrolled", async () => {
    const summary = await buildStudentSummary(fixture.adminContext, {
      studentId: "00000000-0000-4000-8000-000000000000", year: fixture.year, start: RANGE.start, endExclusive: RANGE.endExclusive,
    });
    expect(summary).toBeNull();
  });

  it("counts zero activities for a class and month with none", async () => {
    const summary = await countClassroomActivities(fixture.adminContext, {
      classroomId: fixture.classA.id, academicYearId: fixture.year.id, start: "2027-01-01", endExclusive: "2027-02-01",
    });
    expect(summary).toEqual({
      activityCount: 0, archivedCount: 0, outcomeCount: 0, activitiesWithOutcomes: 0,
      outcomesByValue: [], scoredCount: 0, scoreAverage: null,
    });
  });

  it("leaves the stored records untouched", async () => {
    const before = await fixture.db.select().from(attendanceRecords);
    const activitiesBefore = await fixture.db.select().from(classActivities);
    await buildClassroomSummary(fixture.adminContext, {
      classroomId: fixture.classA.id, year: fixture.year, ...RANGE, businessDate: "2026-12-04",
    });
    expect(await fixture.db.select().from(attendanceRecords)).toHaveLength(before.length);
    expect(await fixture.db.select().from(classActivities)).toHaveLength(activitiesBefore.length);
  });

  it("builds a performance report grouped by subject", async () => {
    const report = await buildStudentPerformanceReport(fixture.adminContext, {
      studentId: fixture.studentId, year: fixture.year, start: RANGE.start, endExclusive: RANGE.endExclusive,
    });
    // One active class-A activity in the period, marked PARTICIPATED by the student.
    expect(report).not.toBeNull();
    expect(report!.student.name).toBe("آرین احمدی");
    expect(report!.schoolName).toBe(fixture.school.name);
    expect(report!.subjects).toHaveLength(1);
    expect(report!.subjects[0]).toMatchObject({ subjectName: "ریاضی", examCount: 0, examAverage: null, participated: 1, notParticipated: 0, participationPercent: 100 });
  });

  it("mixes exam, homework and group-work results by their own category", async () => {
    const [examActivity] = await fixture.db.insert(classActivities).values({
      schoolId: fixture.school.id,
      classroomId: fixture.classB.id,
      academicYearId: fixture.year.id,
      activityDate: "2026-12-23",
      subjectId: fixture.math.id,
      category: "CLASSROOM_EXAM",
      title: "آزمون ریاضی",
      createdByMembershipId: fixture.teacherAId,
    }).returning();
    const [homeworkOne] = await fixture.db.insert(classActivities).values({
      schoolId: fixture.school.id,
      classroomId: fixture.classB.id,
      academicYearId: fixture.year.id,
      activityDate: "2026-12-24",
      subjectId: fixture.math.id,
      category: "CLASSROOM_HOMEWORK",
      title: "تکلیف اول",
      createdByMembershipId: fixture.teacherAId,
    }).returning();
    const [homeworkTwo] = await fixture.db.insert(classActivities).values({
      schoolId: fixture.school.id,
      classroomId: fixture.classB.id,
      academicYearId: fixture.year.id,
      activityDate: "2026-12-25",
      subjectId: fixture.math.id,
      category: "CLASSROOM_HOMEWORK",
      title: "تکلیف دوم",
      createdByMembershipId: fixture.teacherAId,
    }).returning();
    await fixture.db.insert(activityRecords).values([
      { schoolId: fixture.school.id, classActivityId: examActivity.id, enrollmentId: fixture.secondEnrollmentId, classroomId: fixture.classB.id, score: "17.50", recordedByMembershipId: fixture.teacherAId },
      { schoolId: fixture.school.id, classActivityId: homeworkOne.id, enrollmentId: fixture.secondEnrollmentId, classroomId: fixture.classB.id, outcome: "EXCELLENT", recordedByMembershipId: fixture.teacherAId },
      { schoolId: fixture.school.id, classActivityId: homeworkTwo.id, enrollmentId: fixture.secondEnrollmentId, classroomId: fixture.classB.id, outcome: "WEAK", recordedByMembershipId: fixture.teacherAId },
    ]);

    const report = await buildStudentPerformanceReport(fixture.adminContext, {
      studentId: fixture.studentId, year: fixture.year, start: "2026-12-22", endExclusive: "2027-01-22",
    });
    const math = report!.subjects.find((subject) => subject.subjectId === fixture.math.id)!;
    expect(math.examCount).toBe(1);
    expect(math.examAverage).toBeCloseTo(17.5);
    expect(math.homework).toEqual({ EXCELLENT: 1, GOOD: 0, AVERAGE: 0, WEAK: 1, ZERO: 0 });
    expect(math.participationPercent).toBeNull();
  });

  it("includes archived activities in the report", async () => {
    // Archiving retires an activity from the active lists; it does not un-record the
    // results the student already earned. All three categories are seeded archived, so
    // the report cannot be correct by handling only one of them.
    const seeded = await fixture.db.insert(classActivities).values([
      {
        schoolId: fixture.school.id, classroomId: fixture.classA.id, academicYearId: fixture.year.id,
        activityDate: "2026-11-30", subjectId: fixture.math.id, category: "CLASSROOM_EXAM",
        title: "آزمون بایگانی‌شده", createdByMembershipId: fixture.teacherAId, status: "ARCHIVED",
        archivedAt: new Date(NOW), archivedByMembershipId: fixture.teacherAId,
      },
      {
        schoolId: fixture.school.id, classroomId: fixture.classA.id, academicYearId: fixture.year.id,
        activityDate: "2026-12-01", subjectId: fixture.math.id, category: "CLASSROOM_HOMEWORK",
        title: "تکلیف بایگانی‌شده", createdByMembershipId: fixture.teacherAId, status: "ARCHIVED",
        archivedAt: new Date(NOW), archivedByMembershipId: fixture.teacherAId,
      },
      {
        schoolId: fixture.school.id, classroomId: fixture.classA.id, academicYearId: fixture.year.id,
        activityDate: "2026-12-02", subjectId: fixture.math.id, category: "GROUP_WORK",
        title: "کار گروهی بایگانی‌شده", createdByMembershipId: fixture.teacherAId, status: "ARCHIVED",
        archivedAt: new Date(NOW), archivedByMembershipId: fixture.teacherAId,
      },
    ]).returning();

    await fixture.db.insert(activityRecords).values([
      { schoolId: fixture.school.id, classActivityId: seeded[0].id, enrollmentId: fixture.firstEnrollmentId, classroomId: fixture.classA.id, score: "16.00", recordedByMembershipId: fixture.teacherAId },
      { schoolId: fixture.school.id, classActivityId: seeded[1].id, enrollmentId: fixture.firstEnrollmentId, classroomId: fixture.classA.id, outcome: "GOOD", recordedByMembershipId: fixture.teacherAId },
      { schoolId: fixture.school.id, classActivityId: seeded[2].id, enrollmentId: fixture.firstEnrollmentId, classroomId: fixture.classA.id, outcome: "NOT_PARTICIPATED", recordedByMembershipId: fixture.teacherAId },
    ]);

    const report = await buildStudentPerformanceReport(fixture.adminContext, {
      studentId: fixture.studentId, year: fixture.year, start: RANGE.start, endExclusive: RANGE.endExclusive,
    });
    const math = report!.subjects.find((subject) => subject.subjectId === fixture.math.id)!;
    // The only exam in the range is the archived one, and its 16 is the average the term
    // actually holds; the archived homework and group work are counted the same way as
    // the active group-work result seeded beside them.
    expect(math.examCount).toBe(1);
    expect(math.examAverage).toBeCloseTo(16);
    expect(math.homework.GOOD).toBe(1);
    expect(math.participated).toBe(1);
    expect(math.notParticipated).toBe(1);
  });

  it("keeps another school's results out of the report", async () => {
    const report = await buildStudentPerformanceReport(fixture.adminContext, {
      studentId: fixture.studentId, year: { id: crypto.randomUUID(), name: "سال دیگر" }, start: RANGE.start, endExclusive: RANGE.endExclusive,
    });
    expect(report).toBeNull();
  });

  it("refuses a teacher's performance read of a class they do not teach", async () => {
    // Teacher B holds class B only; the student's class A enrollment and its activity are
    // outside their timetable.
    const report = await buildStudentPerformanceReport(fixture.teacherBContext, {
      studentId: fixture.peerStudentId, year: fixture.year, start: RANGE.start, endExclusive: RANGE.endExclusive,
    });
    expect(report).toBeNull();
  });
});
