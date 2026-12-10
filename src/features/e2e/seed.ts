import "server-only";

import { sql } from "drizzle-orm";

import { getAuth, mobileAccountEmail } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import { insertEnrollment, insertStudentIdentity } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { schoolDayOfWeek } from "@/features/scheduling/week";
import { getSchoolBusinessDate } from "@/lib/date";
import {
  classrooms,
  grades,
  guardians,
  schoolMemberships,
  schoolOperatingDays,
  schoolPeriods,
  schoolSettings,
  schools,
  studentGuardians,
  subjects,
  teacherProfiles,
  teacherWeeklyHourRequirements,
  timetableEntries,
  users,
} from "@/lib/db/schema";

/**
 * The end-to-end fixture.
 *
 * This is a *fixture*, not a feature: it prepares the smallest school the browser
 * scenarios need and then stops. Business rules are reused rather than restated — the
 * academic-year link comes from `insertSchoolYear`, students and enrollments from the
 * same helpers the persisted suites use, and accounts from Better Auth's own adapter
 * so the seeded passwords are hashed by the code that verifies them.
 *
 * Two deliberate departures from "fully deterministic":
 *
 * - **The academic year spans today.** A teacher may only submit today's register, so a
 *   hard-coded term would make the attendance scenarios fail whenever the clock left it.
 * - **The period brackets now.** The window is the bell plus the school's grace period,
 *   so the only way to guarantee an open register at test time is to place the bell
 *   around the current school-local minute.
 *
 * Everything else — the mobiles, the student numbers, the school and class names — is
 * fixed. The passwords are not: they are generated per run by `scripts/test-e2e.mjs` and
 * arrive through the environment (`e2eCredentials`), so no credential is written down.
 */

export const E2E = {
  schoolSlug: "e2e-school",
  schoolName: "مدرسه آزمایشی ای‌توای",
  managerMobile: "09121110001",
  teacherMobile: "09121110002",
  // Credentials belong to the throwaway e2e database only, so they are derived from this
  // run's secrets rather than written down: a fixed string here is a string that ends up in
  // a repository, a scanner alert, and a habit. `e2eCredentials()` is the one source both
  // the seeder and the browser suite read.
  managerName: "مدیر آزمایشی",
  teacherName: "دبیر آزمایشی",
  /** The student marked absent, which is what makes a notification qualify. */
  absentStudentNumber: "500000001",
  students: [
    { number: "500000001", firstName: "آرین", lastName: "احمدی", nationalId: "500000001", guardianMobile: "09121110011" },
    { number: "500000002", firstName: "سارا", lastName: "رضایی", nationalId: "500000002", guardianMobile: "09121110012" },
    { number: "500000003", firstName: "نیما", lastName: "کریمی", nationalId: "500000003", guardianMobile: "09121110013" },
  ],
} as const;

/**
 * The fixture accounts' passwords.
 *
 * Deliberately not literals. They are handed from the seeding process to the browser
 * suite through the environment, so the pair never exists in a file git records — a
 * hardcoded credential is flagged by every scanner, and copying it into a repository
 * teaches the wrong habit even when the account is disposable.
 *
 * No default: a run that has not set them fails rather than silently falling back to a
 * known password.
 */
export function e2eCredentials(env: NodeJS.ProcessEnv = process.env) {
  const manager = env.E2E_MANAGER_PASSWORD;
  const teacher = env.E2E_TEACHER_PASSWORD;
  if (!manager || !teacher) {
    throw new Error(
      "E2E_MANAGER_PASSWORD and E2E_TEACHER_PASSWORD are required. `scripts/test-e2e.mjs` generates them; " +
        "a hand-run seed must set them.",
    );
  }
  return { manager, teacher };
}

export type E2eSeed = {
  schoolId: string;
  classroomId: string;
  periodId: string;
  gradeId: string;
  businessDate: string;
  teacherMembershipId: string;
  studentIds: Record<string, string>;
};

/** Persian wall-clock `HH:MM:SS` in the school's zone, offset by whole minutes. */
function schoolClock(date: Date, offsetMinutes: number) {
  const shifted = new Date(date.getTime() + offsetMinutes * 60_000);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(shifted);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${read("hour")}:${read("minute")}:${read("second")}`;
}

/** The wall clock as minutes since midnight, so a window can be clamped before it is formatted. */
function schoolMinutes(date: Date, offsetMinutes: number) {
  const [hours, minutes] = schoolClock(date, offsetMinutes).split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * The register's time window, clamped to a single day.
 *
 * A period must satisfy `start_time < end_time` — the schema says so — so a run late enough in
 * the evening cannot use "an hour ago to two hours ahead": at 22:31 Tehran that would be
 * `21:31` to `00:31`, which is a valid wall clock and an invalid interval. The window is
 * therefore anchored to end at the latest minute of the day and slid back far enough to contain
 * the current time, which keeps the register open and the constraint satisfied at any hour.
 * `shortcut: a register opened after 23:00 is only minutes long; the tests need it open, not
 * realistic, so this is acceptable until a scenario depends on the window's length.`
 */
function periodWindow(now: Date) {
  const startOffset = -60;
  const endOffset = 120;
  const endMinute = schoolMinutes(now, endOffset);
  // `schoolMinutes` reads the wall clock, which wraps at midnight, so a `00:35` end is not
  // "35 minutes into the day" for comparison purposes — it is tomorrow. The requested end has
  // wrapped when it is behind the current minute *and* the offset was positive.
  const wrapped = endMinute < schoolMinutes(now, 0) && endOffset > 0;
  if (!wrapped) {
    return { startTime: schoolClock(now, startOffset), endTime: schoolClock(now, endOffset) };
  }

  const latest = schoolMinutes(now, 0);
  const start = Math.max(0, latest - (endOffset - startOffset));
  const format = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;
  // End at the last second of the day rather than a minute past now: the register must stay
  // open long enough for the suite to submit, and `23:59:59` is always after the current
  // minute while still satisfying `start_time < end_time`.
  return { startTime: format(start), endTime: "23:59:59" };
}

/**
 * Empties every table in `public`, keeping the migration history in `drizzle`.
 *
 * A truncate rather than a delete ordering: it is one statement, it cannot fail on a
 * foreign key, and "the fixture is the whole database" is a far simpler contract than
 * "the fixture is added to whatever survived the last run". The suite is a single worker
 * against a dedicated database, so nothing else is using it.
 */
export async function resetDatabase() {
  const db = getDb();
  const rows = await db.execute<{ tablename: string }>(sql`
    select tablename from pg_tables where schemaname = 'public'
  `);
  const tables = rows.rows.map((row) => row.tablename);
  if (tables.length === 0) return;
  const quoted = tables.map((table) => `"${table.replaceAll('"', '""')}"`).join(", ");
  await db.execute(sql.raw(`truncate table ${quoted} restart identity cascade`));
}

/** A Better Auth account with a password, resolved by its mobile login identity. */
async function upsertAccount(input: { name: string; mobile: string; password: string }) {
  const auth = getAuth();
  const context = await auth.$context;
  const email = mobileAccountEmail(input.mobile);

  const [existing] = await getDb().select({ id: users.id }).from(users).where(sql`${users.phoneNumber} = ${input.mobile}`).limit(1);
  if (existing) return existing.id;

  const created = await context.internalAdapter.createUser(
    {
      name: input.name,
      email,
      emailVerified: false,
      image: null,
      phoneNumber: input.mobile,
      phoneNumberVerified: true,
    },
    { method: "phone-number" },
  );
  await context.internalAdapter.linkAccount({
    userId: created.id,
    providerId: "credential",
    accountId: created.id,
    password: await context.password.hash(input.password),
  });
  return created.id;
}

export async function seedE2eDatabase(now = new Date()): Promise<E2eSeed> {
  const db = getDb();
  await resetDatabase();

  const businessDate = getSchoolBusinessDate("Asia/Tehran", now);
  // The term has to contain today, because the teacher is held to it.
  const startDate = new Date(now.getTime() - 60 * 86_400_000).toISOString().slice(0, 10);
  const endDate = new Date(now.getTime() + 240 * 86_400_000).toISOString().slice(0, 10);

  const [school] = await db.insert(schools).values({
    slug: E2E.schoolSlug, code: E2E.schoolSlug, name: E2E.schoolName, status: "ACTIVE", timezone: "Asia/Tehran",
  }).returning();

  const year = await insertSchoolYear({ schoolId: school.id, code: "E2E", name: "سال آزمایشی", startDate, endDate, status: "ACTIVE" }, db);

  await db.insert(schoolSettings).values({
    schoolId: school.id,
    // Attendance notifications on, absence the only selected status, and one window
    // closing on lesson one — so a register with one absence produces exactly one intent,
    // which is what Scenario D asserts.
    notifyOnAttendance: true,
    notifyOnAbsent: true,
    attendanceNotifyPeriods: [1],
    shiftType: "MORNING",
  });

  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({
    schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف",
  }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const dayOfWeek = schoolDayOfWeek(businessDate);
  await db.insert(schoolOperatingDays).values({ schoolId: school.id, dayOfWeek });
  const window = periodWindow(now);
  const [period] = await db.insert(schoolPeriods).values({
    schoolId: school.id, ordinal: 1, startTime: window.startTime, endTime: window.endTime,
  }).returning();

  const credentials = e2eCredentials();
  const managerId = await upsertAccount({ name: E2E.managerName, mobile: E2E.managerMobile, password: credentials.manager });
  const teacherId = await upsertAccount({ name: E2E.teacherName, mobile: E2E.teacherMobile, password: credentials.teacher });

  await db.insert(schoolMemberships).values({ schoolId: school.id, userId: managerId, role: "SCHOOL_ADMIN", status: "ACTIVE" });
  const [teacherMembership] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherId, role: "TEACHER", status: "ACTIVE" }).returning();
  await db.insert(teacherProfiles).values({
    schoolId: school.id, membershipId: teacherMembership.id, firstName: "دبیر", lastName: "آزمایشی",
  });

  // The mandatory-hours figure is a scheduling rule, not decoration: a teacher without
  // one cannot hold a timetable hour.
  await db.insert(teacherWeeklyHourRequirements).values({
    schoolId: school.id, academicYearId: year.id, teacherMembershipId: teacherMembership.id, requiredWeeklyHours: 4,
  });
  await db.insert(timetableEntries).values({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id, periodId: period.id,
    dayOfWeek, hourIndex: 1, subjectId: subject.id, teacherMembershipId: teacherMembership.id,
  });

  const studentIds: Record<string, string> = {};
  for (const [index, student] of E2E.students.entries()) {
    const [person] = await insertStudentIdentity({
      studentNumber: student.number,
      firstName: student.firstName,
      lastName: student.lastName,
      nationalId: nationalIdWithChecksum(student.nationalId),
      birthDate: "2016-01-01",
    }, db);
    await insertEnrollment({
      schoolId: school.id,
      studentId: person.id,
      admissionNumber: `E2E-${index + 1}`,
      academicYearId: year.id,
      classroomId: classroom.id,
      startDate,
    }, db);

    const [guardian] = await db.insert(guardians).values({
      schoolId: school.id, firstName: student.firstName, lastName: student.lastName, normalizedMobile: student.guardianMobile,
    }).returning();
    await db.insert(studentGuardians).values({
      schoolId: school.id, studentId: person.id, guardianId: guardian.id,
      relationshipType: "مادر", receivesSms: true, isPrimary: true,
    });
    studentIds[student.number] = person.id;
  }

  return {
    schoolId: school.id,
    classroomId: classroom.id,
    periodId: period.id,
    gradeId: grade.id,
    businessDate,
    teacherMembershipId: teacherMembership.id,
    studentIds,
  };
}
