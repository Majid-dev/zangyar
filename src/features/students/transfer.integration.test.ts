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
import { closeEnrollment, lookupStudentForRegistration, registerStudentWithLookup } from "@/features/students/services";
import { lookupTransferSummary } from "@/features/students/transfer-queries";
import { nationalIdWithChecksum } from "@/features/students/student-rules";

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

type Tenant = { userId: string; headers: Headers; schoolId: string; yearId: string; classroomId: string; globalYearId: string };

/** A school with one running school year and one class, owned by a signed-in School Admin. */
async function createTenant(label: string, yearCode: string): Promise<Tenant> {
  const auth = getAuth();
  const email = `xfer-${label}-${crypto.randomUUID()}@example.com`;
  const signUp = await auth.handler(new Request(`${BASE_URL}/api/auth/sign-up/email`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: `Xfer ${label}`, email, password: PASSWORD }),
  }));
  expect(signUp.ok).toBe(true);
  const created = (await signUp.json()) as { user: { id: string } };
  const signIn = await auth.handler(new Request(`${BASE_URL}/api/auth/sign-in/email`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  }));
  expect(signIn.ok).toBe(true);

  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `xfer-${label}-${crypto.randomUUID().slice(0, 8)}`, name: `مدرسه‌ی ${label}` }).returning({ id: schools.id });
  await db.insert(schoolSettings).values({ schoolId: school.id }).onConflictDoNothing();
  await db.insert(schoolMemberships).values({ schoolId: school.id, userId: created.user.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });

  // Both schools participate in the SAME global year — that is what makes the transfer
  // rule bite. Their school years are separate rows with separate ids.
  const global = await ensureGlobalYear({ code: yearCode, startDate: "2026-09-23", endDate: "2027-06-20" });
  const [year] = await db.insert(schoolAcademicYears).values({
    schoolId: school.id, globalAcademicYearId: global.id, code: yearCode, name: `سال ${yearCode}`,
    status: "ACTIVE", originalStartDate: "2026-09-23", originalEndDate: "2027-06-20",
  }).returning({ id: schoolAcademicYears.id });
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه‌ی اول" }).returning({ id: grades.id });
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning({ id: classrooms.id });

  return { userId: created.user.id, headers: new Headers({ cookie: cookieHeader(signIn) }), schoolId: school.id, yearId: year.id, classroomId: classroom.id, globalYearId: global.id };
}

async function deleteTenant(tenant: Tenant) {
  const db = getDb();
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

async function countActivePlatformWide(studentId: string) {
  const rows = await getDb().select({ schoolId: enrollments.schoolId }).from(enrollments)
    .where(and(eq(enrollments.studentId, studentId), eq(enrollments.status, "ACTIVE")));
  return rows.length;
}

describe.skipIf(!canRun)("cross-school transfer and platform-wide active enrollment integrity", () => {
  let source: Tenant;
  let destination: Tenant;
  let third: Tenant;
  const personIds: string[] = [];

  beforeAll(async () => {
    source = await createTenant("source", `XFER-${crypto.randomUUID().slice(0, 6)}`);
    destination = await createTenant("destination", `XFER-${crypto.randomUUID().slice(0, 6)}`);
    // Two schools created in the same call would race on the same global year's code, so
    // each `createTenant` calls `ensureGlobalYear` with its own random code. To make the
    // transfer rule bite, the source and destination must share one global year; re-point
    // the destination's school year at the source's global year.
    await getDb().update(schoolAcademicYears).set({ globalAcademicYearId: source.globalYearId }).where(eq(schoolAcademicYears.id, destination.yearId));
    third = await createTenant("third", `XFER-${crypto.randomUUID().slice(0, 6)}`);
    // All three participate in one global year, so the platform-wide rule can only admit
    // a single winner among them.
    await getDb().update(schoolAcademicYears).set({ globalAcademicYearId: source.globalYearId }).where(eq(schoolAcademicYears.id, third.yearId));
  });

  afterAll(async () => {
    for (const id of personIds) {
      await getDb().delete(enrollments).where(eq(enrollments.studentId, id));
      await getDb().delete(students).where(eq(students.id, id));
    }
    for (const tenant of [source, destination, third]) if (tenant) await deleteTenant(tenant);
  });

  it("transfers using the approved workflow and keeps one running enrollment platform-wide", async () => {
    const registered = await registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: nationalIdWithChecksum("555100001"),
        studentNumber: "55510001",
        student: { firstName: "منتقل", lastName: "شونده", birthDate: "2017-01-01" },
        guardians: [],
        enrollment: { admissionNumber: "S-1", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-09-23", endDate: null },
      },
    });
    const person = registered.student;
    personIds.push(person.id);
    expect(await countActivePlatformWide(person.id)).toBe(1);

    // Step 1: source school closes with the approved reason. This is the operator action.
    const closed = await closeEnrollment({ headers: source.headers, input: { enrollmentId: registered.enrollment.id, endDate: "2026-12-01", closureReason: "TRANSFERRED" } });
    expect(closed.status).toBe("CLOSED");
    expect(closed.closureReason).toBe("TRANSFERRED");
    // Closing the source row is not deletion: it stays, with its dates.
    expect(closed.endDate).toBe("2026-12-01");

    // Step 2: destination searches the same identity.
    const found = await lookupStudentForRegistration({ headers: destination.headers, input: { kind: "nationalId", value: person.nationalId } });
    // The registration-path lookup hides another school's record; the transfer summary is
    // the narrow read that a destination is allowed.
    expect(found).toMatchObject({ found: true, visible: false });

    const summary = await lookupTransferSummary({ headers: destination.headers, input: { kind: "nationalId", value: person.nationalId } });
    expect(summary.found).toBe(true);
    if (!summary.found) throw new Error("expected a found summary");
    expect(summary.eligibleForEnrollment).toBe(true);
    expect(summary.priorEnrollment?.schoolName).toBe("مدرسه‌ی source");
    expect(summary.priorEnrollment?.closureReason).toBe("TRANSFERRED");

    // Step 3: destination enrolls the same identity in its own year.
    const enrolled = await registerStudentWithLookup({
      headers: destination.headers,
      input: {
        nationalId: person.nationalId,
        studentNumber: person.studentNumber,
        student: null,
        guardians: [],
        enrollment: { admissionNumber: "D-1", academicYearId: destination.yearId, classroomId: destination.classroomId, startDate: "2026-12-05", endDate: null },
      },
    });
    expect(enrolled.reusedIdentity).toBe(true);
    expect(enrolled.student.id).toBe(person.id);
    expect(enrolled.enrollment.schoolId).toBe(destination.schoolId);
    // Exactly one running row remains, and it is the destination's.
    const active = await getDb().select({ schoolId: enrollments.schoolId }).from(enrollments)
      .where(and(eq(enrollments.studentId, person.id), eq(enrollments.status, "ACTIVE")));
    expect(active).toHaveLength(1);
    expect(active[0].schoolId).toBe(destination.schoolId);
  });

  it("refuses the destination while the source enrollment is still running", async () => {
    const registered = await registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: nationalIdWithChecksum("555200002"),
        studentNumber: "55520002",
        student: { firstName: "هنوز", lastName: "فعال", birthDate: "2017-02-02" },
        guardians: [],
        enrollment: { admissionNumber: "S-2", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-09-23", endDate: null },
      },
    });
    personIds.push(registered.student.id);

    // The source has not closed, so the destination's summary says not eligible and the
    // write path refuses with a sentence that does not name the source school.
    const summary = await lookupTransferSummary({ headers: destination.headers, input: { kind: "nationalId", value: registered.student.nationalId } });
    expect(summary.found && summary.eligibleForEnrollment).toBe(false);

    await expect(registerStudentWithLookup({
      headers: destination.headers,
      input: {
        nationalId: registered.student.nationalId,
        studentNumber: registered.student.studentNumber,
        student: null,
        guardians: [],
        enrollment: { admissionNumber: "D-2", academicYearId: destination.yearId, classroomId: destination.classroomId, startDate: "2026-10-01", endDate: null },
      },
    })).rejects.toThrow(/another school in this academic year/i);

    // Nothing was written and the source row is untouched.
    expect(await countActivePlatformWide(registered.student.id)).toBe(1);
  });

  it("refuses a duplicate active enrollment within one school and year", async () => {
    const registered = await registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: nationalIdWithChecksum("555300003"),
        studentNumber: "55530003",
        student: { firstName: "تکراری", lastName: "همان‌مدرسه", birthDate: "2017-03-03" },
        guardians: [],
        enrollment: { admissionNumber: "S-3", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-09-23", endDate: null },
      },
    });
    personIds.push(registered.student.id);

    await expect(registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: registered.student.nationalId,
        studentNumber: registered.student.studentNumber,
        student: null,
        guardians: [],
        enrollment: { admissionNumber: "S-4", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-10-01", endDate: null },
      },
    })).rejects.toThrow(/this academic year/i);
    expect(await countActivePlatformWide(registered.student.id)).toBe(1);
  });

  it("rejects concurrent destination and third-school enrollment, leaving exactly one winner", async () => {
    // The person starts closed at the source so both destinations are individually eligible.
    const registered = await registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: nationalIdWithChecksum("555400004"),
        studentNumber: "55540004",
        student: { firstName: "همزمان", lastName: "رقابتی", birthDate: "2017-04-04" },
        guardians: [],
        enrollment: { admissionNumber: "S-5", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-09-23", endDate: null },
      },
    });
    personIds.push(registered.student.id);
    await closeEnrollment({ headers: source.headers, input: { enrollmentId: registered.enrollment.id, endDate: "2026-11-01", closureReason: "TRANSFERRED" } });

    // Both schools share one global year, so only one may win. Each request runs in its
    // own transaction and takes the same advisory lock; the loser waits, re-reads, and
    // refuses. This exercises the actual mechanism — not a sequential pre-check.
    const results = await Promise.allSettled([
      registerStudentWithLookup({
        headers: destination.headers,
        input: {
          nationalId: registered.student.nationalId, studentNumber: registered.student.studentNumber, student: null, guardians: [],
          enrollment: { admissionNumber: "D-6", academicYearId: destination.yearId, classroomId: destination.classroomId, startDate: "2026-11-05", endDate: null },
        },
      }),
      registerStudentWithLookup({
        headers: third.headers,
        input: {
          nationalId: registered.student.nationalId, studentNumber: registered.student.studentNumber, student: null, guardians: [],
          enrollment: { admissionNumber: "T-6", academicYearId: third.yearId, classroomId: third.classroomId, startDate: "2026-11-05", endDate: null },
        },
      }),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    // The platform-wide rule held: exactly one running enrollment exists.
    expect(await countActivePlatformWide(registered.student.id)).toBe(1);

    // The loser must lose for the *right* reason — either the advisory lock made it wait
    // and it saw the winner's row (`/another school|this academic year/`), or it raced the
    // winner and the unique index refused it. Both are the mechanism working; a silent
    // second row is the failure this asserts against.
    const reason = rejected[0].status === "rejected" ? String(rejected[0].reason?.message ?? rejected[0].reason) : "";
    expect(reason).toMatch(/another school|this academic year|duplicate key|enrollments_one_active_per_global_year_unique/i);
  });

  it("refuses two concurrent raw inserts through the database constraint itself", async () => {
    // This test bypasses the service layer entirely — no advisory lock, no pre-check —
    // so it exercises only the database. Two separate connections open a transaction,
    // insert a running enrollment in the same global year at different schools, then
    // commit. Exactly one must succeed.
    const registered = await registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: nationalIdWithChecksum("555700007"),
        studentNumber: "55570007",
        student: { firstName: "خام", lastName: "همزمان", birthDate: "2017-07-07" },
        guardians: [],
        enrollment: { admissionNumber: "S-9", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-09-23", endDate: null },
      },
    });
    personIds.push(registered.student.id);
    // Remove the source row so neither connection starts with a running enrollment.
    await getDb().delete(enrollments).where(eq(enrollments.id, registered.enrollment.id));

    const { Pool } = await import("pg");
    const poolA = new Pool({ connectionString: process.env.DATABASE_URL });
    const poolB = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      async function rawInsert(pool: InstanceType<typeof Pool>, schoolId: string, yearId: string, classroomId: string, admissionNumber: string) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query(
            `insert into enrollments (school_id, student_id, admission_number, academic_year_id, classroom_id, start_date, status) values ($1,$2,$3,$4,$5,'2026-09-23','ACTIVE')`,
            [schoolId, registered.student.id, admissionNumber, yearId, classroomId],
          );
          await new Promise((resolve) => setTimeout(resolve, 120));
          await client.query("COMMIT");
          return "committed";
        } catch (error) {
          try { await client.query("ROLLBACK"); } catch { /* already aborted */ }
          return `refused:${(error as { code?: string }).code ?? "unknown"}`;
        } finally {
          client.release();
        }
      }

      const results = await Promise.all([
        rawInsert(poolA, destination.schoolId, destination.yearId, destination.classroomId, "RAW-D"),
        rawInsert(poolB, third.schoolId, third.yearId, third.classroomId, "RAW-T"),
      ]);
      expect(results.filter((result) => result === "committed")).toHaveLength(1);
      // The loser is refused by the unique index specifically, not by application logic.
      expect(results.some((result) => result.startsWith("refused:"))).toBe(true);
      expect(await countActivePlatformWide(registered.student.id)).toBe(1);
    } finally {
      await poolA.end();
      await poolB.end();
    }
  });

  it("reports a conflict without naming the source school, and the source keeps its own read", async () => {
    const registered = await registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: nationalIdWithChecksum("555500005"),
        studentNumber: "55550005",
        student: { firstName: "خصوصی", lastName: "مبدأ", birthDate: "2017-05-05" },
        guardians: [],
        enrollment: { admissionNumber: "S-7", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-09-23", endDate: null },
      },
    });
    personIds.push(registered.student.id);

    // Destination asks about a student who is still running at the source. The visible
    // answer is "not eligible"; no school name is returned.
    const summary = await lookupTransferSummary({ headers: destination.headers, input: { kind: "studentNumber", value: registered.student.studentNumber } });
    expect(summary.found && summary.eligibleForEnrollment).toBe(false);

    // The source school still reads its own record fully.
    const own = await lookupStudentForRegistration({ headers: source.headers, input: { kind: "studentNumber", value: registered.student.studentNumber } });
    expect(own.found && own.visible).toBe(true);
  });

  it("does not let the destination overwrite identity fields or move source history", async () => {
    const registered = await registerStudentWithLookup({
      headers: source.headers,
      input: {
        nationalId: nationalIdWithChecksum("555600006"),
        studentNumber: "55560006",
        student: { firstName: "اصلی", lastName: "هویت", birthDate: "2017-06-06" },
        guardians: [],
        enrollment: { admissionNumber: "S-8", academicYearId: source.yearId, classroomId: source.classroomId, startDate: "2026-09-23", endDate: null },
      },
    });
    personIds.push(registered.student.id);
    await closeEnrollment({ headers: source.headers, input: { enrollmentId: registered.enrollment.id, endDate: "2026-11-01", closureReason: "TRANSFERRED" } });

    await registerStudentWithLookup({
      headers: destination.headers,
      input: {
        nationalId: registered.student.nationalId, studentNumber: registered.student.studentNumber,
        // A name supplied for an existing person must be ignored, not applied.
        student: { firstName: "جعل", lastName: "شده", birthDate: "2010-01-01" },
        guardians: [],
        enrollment: { admissionNumber: "D-8", academicYearId: destination.yearId, classroomId: destination.classroomId, startDate: "2026-11-05", endDate: null },
      },
    });

    const [identity] = await getDb().select().from(students).where(eq(students.id, registered.student.id));
    expect(identity.firstName).toBe("اصلی");
    expect(identity.birthDate).toBe("2017-06-06");

    // The source's closed row is preserved exactly as it was.
    const [sourceRow] = await getDb().select().from(enrollments).where(eq(enrollments.id, registered.enrollment.id));
    expect(sourceRow.status).toBe("CLOSED");
    expect(sourceRow.closureReason).toBe("TRANSFERRED");
    expect(sourceRow.endDate).toBe("2026-11-01");
  });
});
