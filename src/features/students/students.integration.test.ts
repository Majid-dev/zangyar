import { config } from "dotenv";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import { insertEnrollment, insertStudentIdentity } from "./test-fixtures";
import { auditLogs, classrooms, enrollments, grades, schoolMemberships, schools, students, studentGuardians } from "@/lib/db/schema";
import { closeEnrollment, createGuardian, createStudent, linkGuardian, transferEnrollment } from "./services";
import { nationalIdWithChecksum } from "./student-rules";

config({ path: ".env.local" });
const canRun = Boolean(process.env.DATABASE_URL && process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_URL && process.env.RUN_DB_INTEGRATION_TESTS === "1");

async function createAuthUser(suffix: string) {
  const auth = (await import("@/lib/auth")).getAuth();
  const email = `phase5-${suffix}-${crypto.randomUUID()}@example.com`;
  const password = "A-secure-password-123!";
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  await auth.handler(new Request(`${baseUrl}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `Phase 5 ${suffix}`, email, password }) }));
  const response = await auth.handler(new Request(`${baseUrl}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) }));
  const body = await response.json();
  const responseHeaders = response.headers as Headers & { getSetCookie?: () => string[] };
  const cookies = responseHeaders.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  return { id: body.user.id as string, headers: new Headers({ cookie: cookies.map((cookie) => cookie.split(";", 1)[0]).filter(Boolean).join("; ") }) };
}

describe.skipIf(!canRun)("persisted Phase 5 student management", () => {
  let admin: { id: string; headers: Headers };
  let schoolA: string;
  let schoolB: string;
  let yearA: string;
  let classroomA: string;
  let classroomB: string;
  let identityStudent: string;
  let yearB: string;
  let classroomB2: string;
  let studentA: string;
  let guardianA: string;

  beforeAll(async () => {
    admin = await createAuthUser("admin");
    const db = getDb();
    schoolA = (await db.insert(schools).values({ slug: `phase5-a-${crypto.randomUUID()}`, name: "Phase 5 A" }).returning({ id: schools.id }))[0].id;
    schoolB = (await db.insert(schools).values({ slug: `phase5-b-${crypto.randomUUID()}`, name: "Phase 5 B" }).returning({ id: schools.id }))[0].id;
    await db.insert(schoolMemberships).values({ schoolId: schoolA, userId: admin.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });
    yearA = (await insertSchoolYear({ schoolId: schoolA, code: "1405", name: "سال ۱۴۰۵", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db)).id;
    const grade = (await db.insert(grades).values({ schoolId: schoolA, code: "G1", name: "Grade", sortOrder: 1 }).returning({ id: grades.id }))[0].id;
    classroomA = (await db.insert(classrooms).values({ schoolId: schoolA, academicYearId: yearA, gradeId: grade, code: "A", name: "Class A" }).returning({ id: classrooms.id }))[0].id;
    classroomB = (await db.insert(classrooms).values({ schoolId: schoolA, academicYearId: yearA, gradeId: grade, code: "B", name: "Class B" }).returning({ id: classrooms.id }))[0].id;
    // School B needs its own year and class so a foreign student can be enrolled there.
    yearB = (await insertSchoolYear({ schoolId: schoolB, code: "1405", name: "سال ۱۴۰۵", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db)).id;
    const gradeB = (await db.insert(grades).values({ schoolId: schoolB, code: "G1", name: "Grade B", sortOrder: 1 }).returning({ id: grades.id }))[0].id;
    classroomB2 = (await db.insert(classrooms).values({ schoolId: schoolB, academicYearId: yearB, gradeId: gradeB, code: "A", name: "Class B2" }).returning({ id: classrooms.id }))[0].id;
  });

  it("creates a global student identity and a school-local guardian record", async () => {
    identityStudent = (await createStudent({ headers: admin.headers, input: { studentNumber: " ۱۲۳۴۵۶۷۸ ", firstName: "آرین", lastName: "احمدی", nationalId: nationalIdWithChecksum("123456789"), birthDate: "2015-04-11" } })).id;
    guardianA = (await createGuardian({ headers: admin.headers, input: { firstName: "مریم", lastName: "احمدی", normalizedMobile: "۰۹۱۲۱۲۳۴۵۶۷" } })).id;
    // The person carries no school: which school they attend is the enrollment's fact.
    const [identity] = await getDb().select().from(students).where(eq(students.id, identityStudent));
    expect(identity.studentNumber).toBe("12345678");
    expect(identity).not.toHaveProperty("schoolId");
    // The guardian link is proven tenant-safe through an enrollment, so the person must
    // be enrolled here before the link is allowed. A dedicated student keeps this test's
    // timeline independent of the transfer test's.
    studentA = (await insertStudentIdentity({ studentNumber: "55555555", firstName: "لینک", lastName: "ولی", nationalId: nationalIdWithChecksum("555555555"), birthDate: "2016-05-05" }))[0].id;
  });

  it("links one primary guardian and audits the operation", async () => {
    // The guardian link is proven tenant-safe through an enrollment, so the person must
    // be enrolled at this school first.
    await insertEnrollment({ schoolId: schoolA, studentId: studentA, admissionNumber: "G-2", academicYearId: yearA, classroomId: classroomA, startDate: "2026-09-23", endDate: null });
    await linkGuardian({ headers: admin.headers, input: { studentId: studentA, guardianId: guardianA, relationshipType: "مادر", isPrimary: true, receivesSms: true, isEmergency: true } });
    const [relationship] = await getDb().select().from(studentGuardians).where(and(eq(studentGuardians.schoolId, schoolA), eq(studentGuardians.studentId, studentA)));
    expect(relationship.isPrimary).toBe(true);
    const events = await getDb().select({ action: auditLogs.action }).from(auditLogs).where(eq(auditLogs.entityId, `${studentA}:${guardianA}`));
    expect(events.map((event) => event.action)).toContain("STUDENT_GUARDIAN_LINKED");
  });

  it("enrolls and transfers without overlapping effective ranges", async () => {
    // `studentA` was enrolled for the guardian link; transferring from that row is the
    // realistic path and avoids a second overlapping enrollment.
    const [initial] = await getDb().select().from(enrollments).where(and(eq(enrollments.schoolId, schoolA), eq(enrollments.studentId, studentA), eq(enrollments.status, "ACTIVE")));
    const next = await transferEnrollment({ headers: admin.headers, input: { enrollmentId: initial.id, classroomId: classroomB, startDate: "2027-01-01", endDate: null } });
    expect(next.classroomId).toBe(classroomB);
    const history = await getDb().select().from(enrollments).where(and(eq(enrollments.schoolId, schoolA), eq(enrollments.studentId, studentA)));
    expect(history).toHaveLength(2);
    expect(history.some((enrollment) => enrollment.endDate === "2027-01-01")).toBe(true);
  });

  it("closes one enrollment with a reason without touching its history or another enrollment", async () => {
    const db = getDb();
    const history = await db.select().from(enrollments).where(and(eq(enrollments.schoolId, schoolA), eq(enrollments.studentId, studentA)));
    const current = history.find((row) => row.status === "ACTIVE")!;
    const terminal = history.find((row) => row.status !== "ACTIVE");
    const terminalBefore = { status: terminal?.status, closureReason: terminal?.closureReason, endDate: terminal?.endDate };

    const closed = await closeEnrollment({ headers: admin.headers, input: { enrollmentId: current.id, endDate: "2027-03-01", closureReason: "DROPPED_OUT" } });
    expect(closed.status).toBe("CLOSED");
    expect(closed.closureReason).toBe("DROPPED_OUT");

    // Closing is one-way: the same row cannot be closed again, and there is no reopening.
    await expect(closeEnrollment({ headers: admin.headers, input: { enrollmentId: current.id, endDate: "2027-03-02", closureReason: "TRANSFERRED" } })).rejects.toThrow(/already closed/i);

    // The already-closed enrollment is not rewritten by the other row's decision.
    const [terminalAfter] = await db.select().from(enrollments).where(eq(enrollments.id, terminal!.id));
    expect({ status: terminalAfter.status, closureReason: terminalAfter.closureReason, endDate: terminalAfter.endDate }).toEqual(terminalBefore);
  });

  it("rejects a cross-tenant guardian link", async () => {
    const [otherStudent] = await insertStudentIdentity({ studentNumber: "123456799", firstName: "Other", lastName: "Student", nationalId: nationalIdWithChecksum("987654321"), birthDate: "2014-02-02" });
    // The other school has enrolled them; this school has not, so the link is refused.
    await insertEnrollment({ schoolId: schoolB, studentId: otherStudent.id, admissionNumber: "B-1", academicYearId: yearB, classroomId: classroomB2, startDate: "2026-09-23" });
    await expect(linkGuardian({ headers: admin.headers, input: { studentId: otherStudent.id, guardianId: guardianA, relationshipType: "مادر", isPrimary: true, receivesSms: false, isEmergency: false } })).rejects.toThrow("not found");
  });
});
