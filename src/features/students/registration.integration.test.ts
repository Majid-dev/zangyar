import { config } from "dotenv";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import { insertEnrollment, insertStudentIdentity } from "./test-fixtures";
import { schoolAcademicYears, classrooms, enrollments, grades, guardians, schoolMemberships, schools, studentGuardians, students } from "@/lib/db/schema";
import { createAndLinkGuardian, createEnrollment, lookupStudentForRegistration, registerStudent, registerStudentWithLookup, resolveRegistrationIdentity } from "./services";
import { nationalIdWithChecksum } from "./student-rules";
import { listStudentsForContext } from "./queries";

config({ path: ".env.local" });
const canRun = Boolean(process.env.DATABASE_URL && process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_URL && process.env.RUN_DB_INTEGRATION_TESTS === "1");

/**
 * Persisted coverage for the guided registration workflow.
 * Uses a real authenticated session because registration goes through the same
 * tenant-authorized service boundary the Server Action calls.
 */
async function createAuthUser(suffix: string) {
  const auth = (await import("@/lib/auth")).getAuth();
  const email = `reg-${suffix}-${crypto.randomUUID()}@example.com`;
  const password = "A-secure-password-123!";
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  await auth.handler(new Request(`${baseUrl}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `Reg ${suffix}`, email, password }) }));
  const response = await auth.handler(new Request(`${baseUrl}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) }));
  const body = await response.json();
  const responseHeaders = response.headers as Headers & { getSetCookie?: () => string[] };
  const cookies = responseHeaders.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  return { id: body.user.id as string, headers: new Headers({ cookie: cookies.map((cookie) => cookie.split(";", 1)[0]).filter(Boolean).join("; ") }) };
}

describe.skipIf(!canRun)("persisted student registration workflow", () => {
  let admin: { id: string; headers: Headers };
  let schoolId: string;
  let otherSchoolId: string;
  let yearA: string;
  let yearB: string;
  let classroomA: string;
  let classroomOtherSchool: string;
  let otherYearId: string;
  let roomB: string;

  beforeAll(async () => {
    admin = await createAuthUser("admin");
    const db = getDb();
    const [school] = await db.insert(schools).values({ slug: `reg-${crypto.randomUUID()}`, name: "Registration School" }).returning();
    const [otherSchool] = await db.insert(schools).values({ slug: `reg-other-${crypto.randomUUID()}`, name: "Other School" }).returning();
    await db.insert(schoolMemberships).values({ schoolId: school.id, userId: admin.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });
    const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول" }).returning();
    const [otherGrade] = await db.insert(grades).values({ schoolId: otherSchool.id, code: "G1", name: "پایه اول" }).returning();
    const rowA = await insertSchoolYear({ schoolId: school.id, code: "1405", name: "سال ۱۴۰۵", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
    const rowB = await insertSchoolYear({ schoolId: school.id, code: "1406", name: "سال ۱۴۰۶", startDate: "2027-09-23", endDate: "2028-06-20", status: "NOT_ACTIVATED" }, db);
    const otherYear = await insertSchoolYear({ schoolId: otherSchool.id, code: "1405", name: "سال ۱۴۰۵", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
    const [roomA] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: rowA.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
    const [roomNext] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: rowB.id, gradeId: grade.id, code: "A2", name: "کلاس ۱۴۰۶" }).returning();
    const [otherRoom] = await db.insert(classrooms).values({ schoolId: otherSchool.id, academicYearId: otherYear.id, gradeId: otherGrade.id, code: "A", name: "کلاس دیگر" }).returning();
    schoolId = school.id;
    otherSchoolId = otherSchool.id;
    yearA = rowA.id;
    yearB = rowB.id;
    classroomA = roomA.id;
    roomB = roomNext.id;
    classroomOtherSchool = otherRoom.id;
    otherYearId = otherYear.id;
  });

  it("registers a profile with two guardians and an enrollment in one transaction", async () => {
    const result = await registerStudent({
      headers: admin.headers,
      input: {
        student: { studentNumber: "۱۰۰۱۲۰۰۱", firstName: "آرین", lastName: "احمدی", nationalId: nationalIdWithChecksum("100120001"), birthDate: "2018-04-11" },
        guardians: [
          { firstName: "مریم", lastName: "احمدی", normalizedMobile: "09120000001", email: null, relationshipType: "مادر", isPrimary: true, receivesSms: true, isEmergency: false },
          { firstName: "حسن", lastName: "احمدی", normalizedMobile: "09120000002", email: "hasan@example.com", relationshipType: "پدر", isPrimary: false, receivesSms: false, isEmergency: true },
        ],
        enrollment: { admissionNumber: "A-1001", academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23", endDate: null },
      },
    });

    expect(result.student.studentNumber).toBe("10012001");
    expect(result.enrollment?.admissionNumber).toBe("A-1001");
    expect(result.guardians).toHaveLength(2);
    expect(result.enrollment?.classroomId).toBe(classroomA);

    const stored = await getDb().select().from(studentGuardians).where(and(eq(studentGuardians.schoolId, schoolId), eq(studentGuardians.studentId, result.student.id)));
    expect(stored).toHaveLength(2);
    expect(stored.filter((row) => row.isPrimary)).toHaveLength(1);
    const [emailGuardian] = await getDb().select().from(guardians).where(and(eq(guardians.schoolId, schoolId), eq(guardians.normalizedMobile, "09120000002")));
    expect(emailGuardian.email).toBe("hasan@example.com");
  });

  it("reuses an existing guardian record for a sibling instead of duplicating it", async () => {
    const before = await getDb().select().from(guardians).where(and(eq(guardians.schoolId, schoolId), eq(guardians.normalizedMobile, "09120000001")));
    expect(before).toHaveLength(1);

    const sibling = await registerStudent({
      headers: admin.headers,
      input: {
        student: { studentNumber: "۱۰۰۲۰۰۰۲", firstName: "سارا", lastName: "احمدی", nationalId: nationalIdWithChecksum("100200002"), birthDate: "2019-05-05" },
        guardians: [{ firstName: "نام", lastName: "متفاوت", normalizedMobile: "09120000001", email: null, relationshipType: "مادر", isPrimary: true, receivesSms: true, isEmergency: false }],
        enrollment: null,
      },
    });

    const after = await getDb().select().from(guardians).where(and(eq(guardians.schoolId, schoolId), eq(guardians.normalizedMobile, "09120000001")));
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
    // Sibling reuses the contact and does not overwrite the stored name.
    expect(after[0].firstName).toBe("مریم");

    const link = await getDb().select().from(studentGuardians).where(and(eq(studentGuardians.schoolId, schoolId), eq(studentGuardians.studentId, sibling.student.id)));
    expect(link).toHaveLength(1);
    expect(link[0].guardianId).toBe(before[0].id);
  });

  it("prevents a duplicate active enrollment in the same academic year", async () => {
    // Identity is global; the admission number the assertion is about lives on the
    // enrollment, and the person is found by their student number.
    const [existing] = await getDb().select().from(students).where(eq(students.studentNumber, "10012001"));
    await expect(createEnrollment({ headers: admin.headers, input: { studentId: existing.id, admissionNumber: "A-1002", academicYearId: yearA, classroomId: classroomA, startDate: "2026-10-01", endDate: null } })).rejects.toThrow(/overlap/i);
  });

  it("rejects an enrollment into another tenant's classroom", async () => {
    // Identity is global; the admission number the assertion is about lives on the
    // enrollment, and the person is found by their student number.
    const [existing] = await getDb().select().from(students).where(eq(students.studentNumber, "10012001"));
    await expect(createEnrollment({ headers: admin.headers, input: { studentId: existing.id, admissionNumber: "A-1003", academicYearId: yearA, classroomId: classroomOtherSchool, startDate: "2026-09-23", endDate: null } })).rejects.toThrow();
  });

  it("links a newly created guardian from the profile panel, reusing a known mobile", async () => {
    const [student] = await insertStudentIdentity({ studentNumber: "100300003", firstName: "نیما", lastName: "کریمی", nationalId: nationalIdWithChecksum("100300003"), birthDate: "2017-03-03" });
    await insertEnrollment({ schoolId, studentId: student.id, admissionNumber: "N-1", academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23" });
    const linked = await createAndLinkGuardian({
      headers: admin.headers,
      input: { studentId: student.id, firstName: "زهرا", lastName: "کریمی", normalizedMobile: "09120000009", email: null, relationshipType: "مادر", isPrimary: true, receivesSms: true, isEmergency: false },
    });
    expect(linked.guardian.normalizedMobile).toBe("09120000009");

    const reused = await createAndLinkGuardian({
      headers: admin.headers,
      input: { studentId: student.id, firstName: "زهرا", lastName: "کریمی", normalizedMobile: "۰۹۱۲۰۰۰۰۰۰۹", email: null, relationshipType: "سرپرست", isPrimary: false, receivesSms: true, isEmergency: false },
    });
    expect(reused.guardian.id).toBe(linked.guardian.id);
  });

  it("enrolls an existing student into a later academic year without duplicating the profile", async () => {
    // Identity is global; the admission number the assertion is about lives on the
    // enrollment, and the person is found by their student number.
    const [existing] = await getDb().select().from(students).where(eq(students.studentNumber, "10012001"));
    const profilesBefore = await getDb().select().from(students);

    // A school may hold only one ACTIVE year, so the new year is opened the way
    // an operator would: close the current year, then activate the next one.
    await getDb().update(schoolAcademicYears).set({ status: "CLOSED" }).where(and(eq(schoolAcademicYears.schoolId, schoolId), eq(schoolAcademicYears.id, yearA)));
    await getDb().update(schoolAcademicYears).set({ status: "ACTIVE" }).where(and(eq(schoolAcademicYears.schoolId, schoolId), eq(schoolAcademicYears.id, yearB)));

    await createEnrollment({ headers: admin.headers, input: { studentId: existing.id, admissionNumber: "A-1004", academicYearId: yearB, classroomId: roomB, startDate: "2027-09-23", endDate: null } });

    const rows = await getDb().select().from(enrollments).where(and(eq(enrollments.schoolId, schoolId), eq(enrollments.studentId, existing.id)));
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.academicYearId)).size).toBe(2);
    // One profile, two enrollments: enrollment history lives apart from identity.
    const profilesAfter = await getDb().select().from(students);
    expect(profilesAfter).toHaveLength(profilesBefore.length);
  });

  it("filters student list by independent columns without leaking another tenant", async () => {
    const [foreign] = await insertStudentIdentity({ studentNumber: "900100001", firstName: "بیگانه", lastName: "خارجی", nationalId: nationalIdWithChecksum("900100001"), birthDate: "2016-06-06" });
    await insertEnrollment({ schoolId: otherSchoolId, studentId: foreign.id, admissionNumber: "X-1", academicYearId: otherYearId, classroomId: classroomOtherSchool, startDate: "2026-09-23" });
    const [school] = await getDb().select().from(schools).where(eq(schools.id, schoolId));
    const membership = (await getDb().select().from(schoolMemberships).where(and(eq(schoolMemberships.schoolId, schoolId), eq(schoolMemberships.userId, admin.id))))[0];
    const context = { membershipId: membership.id, schoolId, userId: admin.id, role: "SCHOOL_ADMIN" as const, school };
    // The list shows the student's *effective* enrollment — the running row with the
    // latest start date — so the admission filter must be given that row's number. The
    // earlier year-rollover tests left two active rows, and hard-coding either number
    // would make this assertion depend on their order rather than on the filter it is
    // testing.
    const [filteredStudent] = await getDb().select().from(students).where(eq(students.studentNumber, "10012001"));
    const [effective] = await getDb().select({ admissionNumber: enrollments.admissionNumber }).from(enrollments)
      .where(and(eq(enrollments.schoolId, schoolId), eq(enrollments.studentId, filteredStudent.id), eq(enrollments.status, "ACTIVE")))
      .orderBy(desc(enrollments.startDate))
      .limit(1);
    const filtered = await listStudentsForContext(context, { name: "آرین", admission: effective.admissionNumber, guardian: "مریم", sort: "name", dir: "asc", unenrolled: false, page: 1, pageSize: 25 });
    expect(filtered.rows.some((row) => row.id === filteredStudent.id && row.admissionNumber === effective.admissionNumber)).toBe(true);
    expect(filtered.rows.some((row) => row.id === foreign.id)).toBe(false);
  });

  it("registers a brand-new identity through the lookup-first workflow", async () => {
    const result = await registerStudentWithLookup({
      headers: admin.headers,
      input: {
        nationalId: nationalIdWithChecksum("300300003"),
        studentNumber: "۳۰۰۳۰۰۰۳",
        student: { firstName: "لیلا", lastName: "موسوی", birthDate: "2017-03-03" },
        guardians: [],
        enrollment: { admissionNumber: "L-1", academicYearId: yearB, classroomId: roomB, startDate: "2027-09-23", endDate: null },
      },
    });
    expect(result.reusedIdentity).toBe(false);
    expect(result.student.studentNumber).toBe("30030003");
    expect(result.enrollment.schoolId).toBe(schoolId);
    expect(result.enrollment.status).toBe("ACTIVE");

    const identities = await getDb().select().from(students).where(eq(students.studentNumber, "30030003"));
    expect(identities).toHaveLength(1);
  });

  it("reuses the same identity for a second school year instead of creating another", async () => {
    const [existing] = await getDb().select().from(students).where(eq(students.studentNumber, "30030003"));
    // The school must open the later year before an enrollment in it is allowed.
    await getDb().update(schoolAcademicYears).set({ status: "CLOSED" }).where(and(eq(schoolAcademicYears.schoolId, schoolId), eq(schoolAcademicYears.id, yearB)));
    await getDb().update(schoolAcademicYears).set({ status: "ACTIVE" }).where(and(eq(schoolAcademicYears.schoolId, schoolId), eq(schoolAcademicYears.id, yearA)));

    const result = await registerStudentWithLookup({
      headers: admin.headers,
      input: {
        nationalId: existing.nationalId,
        studentNumber: existing.studentNumber,
        // No identity payload: this person already exists.
        student: null,
        guardians: [],
        enrollment: { admissionNumber: "L-2", academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23", endDate: null },
      },
    });
    expect(result.reusedIdentity).toBe(true);
    expect(result.student.id).toBe(existing.id);

    const identities = await getDb().select().from(students).where(eq(students.studentNumber, "30030003"));
    expect(identities).toHaveLength(1);
    const rows = await getDb().select().from(enrollments).where(and(eq(enrollments.schoolId, schoolId), eq(enrollments.studentId, existing.id)));
    expect(rows).toHaveLength(2);
  });

  it("resolves both identifiers and refuses a pair that names two different people", async () => {
    const [one] = await insertStudentIdentity({ studentNumber: "700700007", firstName: "یک", lastName: "اول", nationalId: nationalIdWithChecksum("700700007"), birthDate: "2016-01-01" });
    const [two] = await insertStudentIdentity({ studentNumber: "700800008", firstName: "دو", lastName: "دوم", nationalId: nationalIdWithChecksum("700800008"), birthDate: "2016-01-02" });

    // Each identifier exists, but on a different person: this is the conflict.
    const resolution = await resolveRegistrationIdentity({ headers: admin.headers, input: { nationalId: two.nationalId, studentNumber: one.studentNumber } });
    expect(resolution.kind).toBe("conflict");

    await insertEnrollment({ schoolId, studentId: one.id, admissionNumber: "C-1", academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23" });

    // The write path refuses the same pair and creates nothing.
    await expect(registerStudentWithLookup({
      headers: admin.headers,
      input: {
        nationalId: two.nationalId,
        studentNumber: one.studentNumber,
        student: { firstName: "ادغام", lastName: "نشده", birthDate: "2016-01-03" },
        guardians: [],
        enrollment: { admissionNumber: "C-2", academicYearId: yearA, classroomId: classroomA, startDate: "2026-10-01", endDate: null },
      },
    })).rejects.toThrow(/different students/i);

    // Neither identity was renamed, and no third one was created.
    expect((await getDb().select().from(students).where(eq(students.id, one.id)))[0].firstName).toBe("یک");
    expect((await getDb().select().from(students).where(eq(students.id, two.id)))[0].firstName).toBe("دو");
    expect(await getDb().select().from(students).where(eq(students.firstName, "ادغام"))).toHaveLength(0);
  });

  it("answers a lookup for another school's student without exposing the record", async () => {
    const [foreign] = await insertStudentIdentity({ studentNumber: "800800008", firstName: "بیگانه", lastName: "نامرئی", nationalId: nationalIdWithChecksum("800800008"), birthDate: "2016-02-02" });
    await insertEnrollment({ schoolId: otherSchoolId, studentId: foreign.id, admissionNumber: "F-1", academicYearId: otherYearId, classroomId: classroomOtherSchool, startDate: "2026-09-23" });

    const byNationalId = await lookupStudentForRegistration({ headers: admin.headers, input: { kind: "nationalId", value: foreign.nationalId } });
    expect(byNationalId).toMatchObject({ found: true, visible: false });
    expect("student" in byNationalId).toBe(false);

    const byStudentNumber = await lookupStudentForRegistration({ headers: admin.headers, input: { kind: "studentNumber", value: foreign.studentNumber } });
    expect(byStudentNumber).toMatchObject({ found: true, visible: false });
  });

  it("returns a known person's identity and history to the school that enrolled them", async () => {
    const [own] = await insertStudentIdentity({ studentNumber: "800900009", firstName: "خودی", lastName: "دیدنی", nationalId: nationalIdWithChecksum("800900009"), birthDate: "2016-02-03" });
    await insertEnrollment({ schoolId, studentId: own.id, admissionNumber: "O-1", academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23" });

    const result = await lookupStudentForRegistration({ headers: admin.headers, input: { kind: "nationalId", value: own.nationalId } });
    expect(result.found).toBe(true);
    if (!result.found || !result.visible) throw new Error("expected a visible result");
    expect(result.student.id).toBe(own.id);
    expect(result.enrollments.some((enrollment) => enrollment.admissionNumber === "O-1")).toBe(true);
  });

  it("prevents a duplicate active enrollment in the same school year through the workflow", async () => {
    const [dup] = await insertStudentIdentity({ studentNumber: "801000010", firstName: "تکراری", lastName: "سال", nationalId: nationalIdWithChecksum("801000010"), birthDate: "2016-02-04" });
    await insertEnrollment({ schoolId, studentId: dup.id, admissionNumber: "D-1", academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23" });

    await expect(registerStudentWithLookup({
      headers: admin.headers,
      input: {
        nationalId: dup.nationalId,
        studentNumber: dup.studentNumber,
        student: null,
        guardians: [],
        enrollment: { admissionNumber: "D-2", academicYearId: yearA, classroomId: classroomA, startDate: "2026-10-01", endDate: null },
      },
    })).rejects.toThrow(/active enrollment in this academic year/i);
  });

  it("refuses to attach an enrollment to a person another school is still running", async () => {
    const [theirs] = await insertStudentIdentity({ studentNumber: "801100011", firstName: "مدرسه", lastName: "دیگر", nationalId: nationalIdWithChecksum("801100011"), birthDate: "2016-02-05" });
    await insertEnrollment({ schoolId: otherSchoolId, studentId: theirs.id, admissionNumber: "T-1", academicYearId: otherYearId, classroomId: classroomOtherSchool, startDate: "2026-09-23" });

    await expect(registerStudentWithLookup({
      headers: admin.headers,
      input: {
        nationalId: theirs.nationalId,
        studentNumber: theirs.studentNumber,
        student: null,
        guardians: [],
        enrollment: { admissionNumber: "T-2", academicYearId: yearA, classroomId: classroomA, startDate: "2026-10-01", endDate: null },
      },
    // Since Phase 8 the refusal names the platform-wide rule rather than the tenancy
    // helper: the person is found, and the reason is a running enrollment elsewhere.
    })).rejects.toThrow(/another school in this academic year/i);

    // No cross-school enrollment was written.
    const rows = await getDb().select().from(enrollments).where(and(eq(enrollments.schoolId, schoolId), eq(enrollments.studentId, theirs.id)));
    expect(rows).toHaveLength(0);
  });

  it("rejects registration from an account without school membership", async () => {
    const outsider = await createAuthUser("outsider");
    await expect(registerStudent({
      headers: outsider.headers,
      input: { student: { studentNumber: "200100001", firstName: "بدون", lastName: "دسترسی", nationalId: nationalIdWithChecksum("200100001"), birthDate: "2015-01-01" }, guardians: [], enrollment: null },
    })).rejects.toThrow();
  });
});
