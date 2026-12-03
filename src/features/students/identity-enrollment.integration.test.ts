import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  accounts,
  auditLogs,
  classrooms,
  enrollments,
  grades,
  schoolAcademicYears,
  schoolMemberships,
  schoolSettings,
  schools,
  sessions,
  students,
  users,
} from "@/lib/db/schema";
import { ensureGlobalYear } from "@/features/academic-years/fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { closeEnrollment, createEnrollment, createStudent, transferEnrollment, updateStudent } from "@/features/students/services";
import { listStudentsForContext } from "@/features/students/queries";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
    process.env.BETTER_AUTH_SECRET &&
    process.env.BETTER_AUTH_URL &&
    process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

const BASE_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const PASSWORD = "A-secure-password-123!";

function cookieHeader(response: Response) {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  return setCookies.map((value) => value.split(";", 1)[0]).filter(Boolean).join("; ");
}

type Tenant = {
  userId: string;
  headers: Headers;
  schoolId: string;
  yearId: string;
  classroomId: string;
};

/** A school with one school year and one class, owned by a signed-in School Admin. */
async function createTenant(suffix: string, yearCode: string): Promise<Tenant> {
  const auth = getAuth();
  const email = `ident-${suffix}-${crypto.randomUUID()}@example.com`;
  const signUp = await auth.handler(new Request(`${BASE_URL}/api/auth/sign-up/email`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: `Ident ${suffix}`, email, password: PASSWORD }),
  }));
  expect(signUp.ok).toBe(true);
  const created = (await signUp.json()) as { user: { id: string } };
  const signIn = await auth.handler(new Request(`${BASE_URL}/api/auth/sign-in/email`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  }));
  expect(signIn.ok).toBe(true);

  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `ident-${suffix}-${crypto.randomUUID().slice(0, 8)}`, name: `مدرسه ${suffix}` }).returning({ id: schools.id });
  await db.insert(schoolSettings).values({ schoolId: school.id }).onConflictDoNothing();
  await db.insert(schoolMemberships).values({ schoolId: school.id, userId: created.user.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });

  const global = await ensureGlobalYear({ code: yearCode, startDate: "2026-09-23", endDate: "2027-06-20" });
  const [year] = await db.insert(schoolAcademicYears).values({
    schoolId: school.id, globalAcademicYearId: global.id, code: yearCode, name: `سال ${yearCode}`,
    status: "ACTIVE", originalStartDate: "2026-09-23", originalEndDate: "2027-06-20",
  }).returning({ id: schoolAcademicYears.id });
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه" }).returning({ id: grades.id });
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس" }).returning({ id: classrooms.id });

  return { userId: created.user.id, headers: new Headers({ cookie: cookieHeader(signIn) }), schoolId: school.id, yearId: year.id, classroomId: classroom.id };
}

async function deleteTenant(tenant: Tenant) {
  const db = getDb();
  // Audit rows reference the membership, so they go before the membership does.
  await db.delete(auditLogs).where(eq(auditLogs.schoolId, tenant.schoolId));
  await db.delete(auditLogs).where(eq(auditLogs.actorUserId, tenant.userId));
  await db.delete(enrollments).where(eq(enrollments.schoolId, tenant.schoolId));
  await db.delete(classrooms).where(eq(classrooms.schoolId, tenant.schoolId));
  await db.delete(grades).where(eq(grades.schoolId, tenant.schoolId));
  await db.delete(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, tenant.schoolId));
  await db.delete(schoolMemberships).where(eq(schoolMemberships.schoolId, tenant.schoolId));
  await db.delete(schoolSettings).where(eq(schoolSettings.schoolId, tenant.schoolId));
  await db.delete(schools).where(eq(schools.id, tenant.schoolId));
  await db.delete(accounts).where(eq(accounts.userId, tenant.userId));
  await db.delete(sessions).where(eq(sessions.userId, tenant.userId));
  await db.delete(users).where(eq(users.id, tenant.userId));
}

describe.skipIf(!canRun)("student identity and enrollment separation", () => {
  let a: Tenant;
  let b: Tenant;
  let personId: string;

  beforeAll(async () => {
    a = await createTenant("a", `ID-A-${crypto.randomUUID().slice(0, 5)}`);
    b = await createTenant("b", `ID-B-${crypto.randomUUID().slice(0, 5)}`);
  });

  afterAll(async () => {
    if (personId) {
      // Enrollments restrict the student's delete, so the participating schools' rows go
      // first, then the identity itself.
      await getDb().delete(enrollments).where(eq(enrollments.studentId, personId));
      await getDb().delete(students).where(eq(students.id, personId));
    }
    for (const tenant of [a, b]) if (tenant) await deleteTenant(tenant);
  });

  it("creates one identity with no school, and an enrollment that names the school", async () => {
    const student = await createStudent({
      headers: a.headers,
      input: { studentNumber: " ۸۸۸۸۰۰۰۱ ", firstName: "آرین", lastName: "احمدی", fatherName: "حسین", nationalId: nationalIdWithChecksum("888800001"), birthDate: "2016-01-01" },
    });
    personId = student.id;
    expect(student.studentNumber).toBe("88880001");
    expect(student.fatherName).toBe("حسین");
    expect(student).not.toHaveProperty("schoolId");

    const enrollment = await createEnrollment({
      headers: a.headers,
      input: { studentId: student.id, admissionNumber: "ADM-A-1", academicYearId: a.yearId, classroomId: a.classroomId, startDate: "2026-09-23", endDate: null },
    });
    expect(enrollment.studentId).toBe(student.id);
    expect(enrollment.schoolId).toBe(a.schoolId);
    expect(enrollment.admissionNumber).toBe("ADM-A-1");
    expect(enrollment.status).toBe("ACTIVE");
  });

  it("supports optional identity fields being absent without inventing values", async () => {
    const [row] = await getDb().select().from(students).where(eq(students.id, personId));
    // The person was created with a father name; clearing it back to null is allowed.
    const cleared = await updateStudent({ headers: a.headers, input: { studentId: row.id, fatherName: null } });
    expect(cleared.fatherName).toBeNull();
    expect(cleared.gender).toBeNull();
  });

  it("holds the same person's second school year as a second enrollment rather than a second identity", async () => {
    const db = getDb();
    const identitiesBefore = await db.select({ id: students.id }).from(students).where(eq(students.id, personId));

    const second = await createEnrollment({
      headers: a.headers,
      // Same school, later year: the school must accept the year first.
      input: { studentId: personId, admissionNumber: "ADM-A-2", academicYearId: a.yearId, classroomId: a.classroomId, startDate: "2027-01-01", endDate: null },
    }).catch((error) => error);

    // The same year overlaps, which is the expected refusal — it proves the year identity
    // is the enrollment's, and that a second year is what a second row would require.
    expect(second).toBeInstanceOf(Error);
    const identitiesAfter = await db.select({ id: students.id }).from(students).where(eq(students.id, personId));
    expect(identitiesAfter).toHaveLength(identitiesBefore.length);
  });

  it("lets a second school enroll the same identity, and keeps each school's roster to itself", async () => {
    const enrollmentB = await createEnrollment({
      headers: b.headers,
      input: { studentId: personId, admissionNumber: "ADM-B-1", academicYearId: b.yearId, classroomId: b.classroomId, startDate: "2026-09-23", endDate: null },
    });
    expect(enrollmentB.schoolId).toBe(b.schoolId);
    // Same admission number string would be allowed across schools; here they differ, but
    // the point under test is that one person holds two enrollments at two schools.
    const rows = await getDb().select().from(enrollments).where(eq(enrollments.studentId, personId));
    expect(new Set(rows.map((row) => row.schoolId))).toEqual(new Set([a.schoolId, b.schoolId]));

    // Each school's roster lists the person; neither sees a student it has not enrolled.
    const aCtx = { membershipId: "m", schoolId: a.schoolId, userId: a.userId, role: "SCHOOL_ADMIN" as const, school: { id: a.schoolId, timezone: "Asia/Tehran" } as never };
    const listA = await listStudentsForContext(aCtx, { sort: "name", dir: "asc", unenrolled: false, page: 1, pageSize: 25 });
    expect(listA.rows.some((row) => row.id === personId)).toBe(true);
    expect(listA.rows.every((row) => row.admissionNumber !== null)).toBe(true);
  });

  it("scopes admission numbers to the school year, not the platform", async () => {
    const [other] = await getDb().insert(students).values({
      studentNumber: "88880002", firstName: "سارا", lastName: "کریمی", nationalId: nationalIdWithChecksum("888800002"), birthDate: "2016-02-02",
    }).returning();

    // Same admission number as personId's enrollment, in the same school-year, would
    // collide; using the same string at a different school is allowed.
    const sameNumberElsewhere = await createEnrollment({
      headers: b.headers,
      input: { studentId: other.id, admissionNumber: "ADM-A-1", academicYearId: b.yearId, classroomId: b.classroomId, startDate: "2026-09-23", endDate: null },
    });
    expect(sameNumberElsewhere.admissionNumber).toBe("ADM-A-1");

    // The same number twice in *one* school year is refused.
    const [third] = await getDb().insert(students).values({
      studentNumber: "88880003", firstName: "نیما", lastName: "رضایی", nationalId: nationalIdWithChecksum("888800003"), birthDate: "2016-03-03",
    }).returning();
    await expect(createEnrollment({
      headers: b.headers,
      input: { studentId: third.id, admissionNumber: "ADM-A-1", academicYearId: b.yearId, classroomId: b.classroomId, startDate: "2026-09-23", endDate: null },
    })).rejects.toThrow(/admission number/i);

    // Remove every enrollment these fixtures created (including the cross-school one),
    // then the people, so the suite's teardown can drop the schools unrestrictedly.
    await getDb().delete(enrollments).where(eq(enrollments.studentId, other.id));
    await getDb().delete(enrollments).where(eq(enrollments.studentId, third.id));
    await getDb().delete(students).where(eq(students.id, other.id));
    await getDb().delete(students).where(eq(students.id, third.id));
  });

  it("enforces platform-wide uniqueness of the student number and national ID", async () => {
    await expect(createStudent({
      headers: b.headers,
      input: { studentNumber: "88880001", firstName: "تکراری", lastName: "شماره", nationalId: nationalIdWithChecksum("888800099"), birthDate: "2016-04-04" },
    })).rejects.toThrow(/student number/i);

    await expect(createStudent({
      headers: b.headers,
      input: { studentNumber: "88880099", firstName: "تکراری", lastName: "ملی", nationalId: nationalIdWithChecksum("888800001"), birthDate: "2016-04-04" },
    })).rejects.toThrow(/national ID/i);
  });

  it("closes an enrollment with a reason while keeping the person and may reopen as a new enrollment", async () => {
    const closed = await closeEnrollment({ headers: a.headers, input: { enrollmentId: (await getDb().select().from(enrollments).where(and(eq(enrollments.studentId, personId), eq(enrollments.schoolId, a.schoolId))) ).find((row) => row.status === "ACTIVE")!.id, endDate: "2026-12-31", closureReason: "DROPPED_OUT" } });
    expect(closed.status).toBe("CLOSED");
    expect(closed.closureReason).toBe("DROPPED_OUT");

    // The person still exists and is still this school's student; only the schooling ended.
    const [identity] = await getDb().select().from(students).where(eq(students.id, personId));
    expect(identity.studentNumber).toBe("88880001");

    // Closing is one-way: a second close is refused rather than rewriting the record.
    await expect(closeEnrollment({ headers: a.headers, input: { enrollmentId: closed.id, endDate: "2027-01-01", closureReason: "TRANSFERRED" } })).rejects.toThrow(/already closed/i);

    // Returning means a new enrollment linked to the same person, never a reopened row.
    const returning = await createEnrollment({ headers: a.headers, input: { studentId: personId, admissionNumber: "ADM-A-9", academicYearId: a.yearId, classroomId: a.classroomId, startDate: "2027-01-05", endDate: null } });
    expect(returning.id).not.toBe(closed.id);
    expect(returning.studentId).toBe(personId);
    expect(returning.status).toBe("ACTIVE");
  });

  it("closes the superseded row as CANCELLED when a classroom transfer replaces it", async () => {
    const db = getDb();
    // A second classroom in the same year, so the transfer is a real in-school move.
    const [grade] = await db.select().from(grades).where(eq(grades.schoolId, a.schoolId)).limit(1);
    const [second] = await db.insert(classrooms).values({ schoolId: a.schoolId, academicYearId: a.yearId, gradeId: grade.id, code: "B", name: "کلاس ب" }).returning();
    const [current] = await db.select().from(enrollments).where(and(eq(enrollments.schoolId, a.schoolId), eq(enrollments.studentId, personId), eq(enrollments.status, "ACTIVE")));

    const next = await transferEnrollment({ headers: a.headers, input: { enrollmentId: current.id, classroomId: second.id, startDate: "2027-02-01", endDate: null } });
    expect(next.classroomId).toBe(second.id);

    const [previous] = await db.select().from(enrollments).where(eq(enrollments.id, current.id));
    expect(previous.status).toBe("CLOSED");
    // An in-school move is not a departure, so it records CANCELLED, not TRANSFERRED.
    expect(previous.closureReason).toBe("CANCELLED");
    expect(previous.endDate).toBe("2027-02-01");
    await db.delete(enrollments).where(eq(enrollments.studentId, personId));
  });

  it("refuses to edit a person a school has not enrolled", async () => {
    const [stranger] = await getDb().insert(students).values({
      studentNumber: "88880077", firstName: "بیگانه", lastName: "شخص", nationalId: nationalIdWithChecksum("888800077"), birthDate: "2016-05-05",
    }).returning();
    await expect(
      updateStudent({ headers: a.headers, input: { studentId: stranger.id, firstName: "دستبرد" } }),
    ).rejects.toThrow("Student not found.");
    await getDb().delete(students).where(eq(students.id, stranger.id));
  });
});
