import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  accounts,
  auditLogs,
  classActivities,
  classrooms,
  teacherWeeklyHourRequirements,
  timetableEntries,
  grades,
  globalAcademicYears,
  schoolAcademicYears,
  schoolMemberships,
  schoolSettings,
  schools,
  sessions,
  users,
} from "@/lib/db/schema";

import { adoptPublishedAcademicYears, createAcademicYear, transitionAcademicYear, updateAcademicYear } from "@/features/academics/services";
import { listAcademicYearsForContext } from "@/features/academics/queries";
import { requireSchoolAccess } from "@/lib/auth/authorization";
import { ensureGlobalYear } from "@/features/academic-years/fixtures";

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

type Actor = { userId: string; headers: Headers; schoolId: string };

async function createSchoolAdmin(suffix: string): Promise<Actor> {
  const auth = getAuth();
  const email = `say-${suffix}-${crypto.randomUUID()}@example.com`;
  const signUp = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `SAY ${suffix}`, email, password: PASSWORD }),
    }),
  );
  expect(signUp.ok).toBe(true);
  const created = (await signUp.json()) as { user: { id: string } };

  const signIn = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    }),
  );
  expect(signIn.ok).toBe(true);

  const db = getDb();
  const [school] = await db.insert(schools).values({ slug: `say-${suffix}-${crypto.randomUUID().slice(0, 8)}`, name: `مدرسه ${suffix}` }).returning({ id: schools.id });
  await db.insert(schoolSettings).values({ schoolId: school.id }).onConflictDoNothing();
  await db.insert(schoolMemberships).values({ schoolId: school.id, userId: created.user.id, role: "SCHOOL_ADMIN", status: "ACTIVE" });

  return { userId: created.user.id, headers: new Headers({ cookie: cookieHeader(signIn) }), schoolId: school.id };
}

async function deleteActor(actor: Actor) {
  const db = getDb();
  // The membership is referenced by audits and by the school-year activities the suite
  // may have created; clear those before the membership itself.
  await db.delete(auditLogs).where(eq(auditLogs.schoolId, actor.schoolId));
  await db.delete(classActivities).where(eq(classActivities.schoolId, actor.schoolId));
  await db.delete(timetableEntries).where(eq(timetableEntries.schoolId, actor.schoolId));
  await db.delete(teacherWeeklyHourRequirements).where(eq(teacherWeeklyHourRequirements.schoolId, actor.schoolId));
  await db.delete(classrooms).where(eq(classrooms.schoolId, actor.schoolId));
  await db.delete(grades).where(eq(grades.schoolId, actor.schoolId));
  await db.delete(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, actor.schoolId));
  await db.delete(schoolMemberships).where(eq(schoolMemberships.schoolId, actor.schoolId));
  await db.delete(schoolSettings).where(eq(schoolSettings.schoolId, actor.schoolId));
  await db.delete(schools).where(eq(schools.id, actor.schoolId));
  await db.delete(accounts).where(eq(accounts.userId, actor.userId));
  await db.delete(sessions).where(eq(sessions.userId, actor.userId));
  await db.delete(users).where(eq(users.id, actor.userId));
}

describe.skipIf(!canRun)("school academic year relationship and lifecycle", () => {
  let schoolA: Actor;
  let schoolB: Actor;
  const codes: string[] = [];

  beforeAll(async () => {
    schoolA = await createSchoolAdmin("a");
    schoolB = await createSchoolAdmin("b");
  });

  afterAll(async () => {
    for (const actor of [schoolA, schoolB]) if (actor) await deleteActor(actor);
    // Global years created for this suite, after every referencing school year is gone.
    for (const code of codes) await getDb().delete(globalAcademicYears).where(eq(globalAcademicYears.code, code));
  });

  it("lets two schools participate in one global year independently", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(code);
    const range = { code, startDate: "2062-09-23", endDate: "2063-06-20" };
    await ensureGlobalYear(range);

    const a = await createAcademicYear({ headers: schoolA.headers, input: { ...range, name: "سال مشترک A" } });
    const b = await createAcademicYear({ headers: schoolB.headers, input: { ...range, name: "سال مشترک B" } });

    expect(a.globalAcademicYearId).toBe(b.globalAcademicYearId);
    expect(a.id).not.toBe(b.id);
    // Both begin unactivated: adopting the calendar is not activating the year.
    expect(a.status).toBe("NOT_ACTIVATED");
    expect(b.status).toBe("NOT_ACTIVATED");
  });

  it("refuses a second participation in the same global year for one school", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(code);
    const range = { code, startDate: "2064-09-23", endDate: "2065-06-20" };
    await ensureGlobalYear(range);
    await createAcademicYear({ headers: schoolA.headers, input: { ...range, name: "یک" } });

    await expect(
      createAcademicYear({ headers: schoolA.headers, input: { ...range, name: "دو", startDate: "2064-09-23", endDate: "2065-06-20" } }),
    ).rejects.toThrow(/already used in this school|overlaps/);
  });

  it("moves one school's lifecycle without touching the other school's row", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(code);
    const range = { code, startDate: "2066-09-23", endDate: "2067-06-20" };
    await ensureGlobalYear(range);

    const a = await createAcademicYear({ headers: schoolA.headers, input: { ...range, name: "سال A" } });
    const b = await createAcademicYear({ headers: schoolB.headers, input: { ...range, name: "سال B" } });

    await transitionAcademicYear({ headers: schoolA.headers, input: { academicYearId: a.id, status: "ACTIVE" } });
    await transitionAcademicYear({ headers: schoolA.headers, input: { academicYearId: a.id, status: "REGISTRATION_CLOSED" } });

    const [rowA] = await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, a.id));
    const [rowB] = await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, b.id));

    expect(rowA.status).toBe("REGISTRATION_CLOSED");
    expect(rowA.registrationClosedAt).not.toBeNull();
    // The other school is untouched by A's decisions.
    expect(rowB.status).toBe("NOT_ACTIVATED");
    expect(rowB.registrationClosedAt).toBeNull();
  });

  it("keeps a school's recorded term when the global calendar is corrected", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(code);
    const original = { code, startDate: "2068-09-23", endDate: "2069-06-20" };
    const global = await ensureGlobalYear(original);

    const year = await createAcademicYear({ headers: schoolA.headers, input: { ...original, name: "سال ثابت" } });
    const [before] = await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, year.id));
    expect(before.originalStartDate).toBe("2068-09-23");
    expect(before.originalEndDate).toBe("2069-06-20");

    // Correct the platform calendar directly, as a platform-side correction would.
    await getDb().update(globalAcademicYears).set({ startDate: "2068-09-25" }).where(eq(globalAcademicYears.id, global.id));

    const [after] = await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, year.id));
    expect(after.originalStartDate).toBe("2068-09-23");
    expect(after.originalEndDate).toBe("2069-06-20");
    // The school's live snapshot is what every date rule reads, so nothing moved.
    expect(after.globalAcademicYearId).toBe(before.globalAcademicYearId);
  });

  it("does not let a school adopt an unpublished global year", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(code);
    await getDb().insert(globalAcademicYears).values({
      code,
      title: `پیش‌نویس ${code}`,
      startDate: "2070-09-23",
      endDate: "2071-06-20",
      status: "DRAFT",
    });

    await expect(
      createAcademicYear({ headers: schoolA.headers, input: { code, name: "سال پیش‌نویس", startDate: "2070-09-23", endDate: "2071-06-20" } }),
    ).rejects.toThrow("This global academic year is not published yet.");
  });

  it("refuses to adopt a code with no global year at all", async () => {
    await expect(
      createAcademicYear({ headers: schoolA.headers, input: { code: "99999999", name: "بدون سال جهانی", startDate: "2072-09-23", endDate: "2073-06-20" } }),
    ).rejects.toThrow("No global academic year matches this code.");
  });

  it("keeps tenant isolation on the year's own writes", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(code);
    const range = { code, startDate: "2074-09-23", endDate: "2075-06-20" };
    await ensureGlobalYear(range);
    const mine = await createAcademicYear({ headers: schoolA.headers, input: { ...range, name: "سال من" } });

    // Editing is refused for every caller now (the term is the calendar's, ADR-067), and
    // the transition still scopes by the caller's verified school, so B finds no row under
    // it for A's id. Neither path can reach another tenant's year.
    await expect(
      updateAcademicYear({ headers: schoolB.headers, input: { academicYearId: mine.id, code, name: "دستبرد", startDate: "2074-09-23", endDate: "2075-06-20" } }),
    ).rejects.toThrow("A school academic year is defined by the platform calendar and cannot be edited here.");
    await expect(
      transitionAcademicYear({ headers: schoolB.headers, input: { academicYearId: mine.id, status: "ACTIVE" } }),
    ).rejects.toThrow("Academic year not found.");

    const [row] = await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, mine.id));
    expect(row.name).toBe("سال من");
    expect(row.status).toBe("NOT_ACTIVATED");
  });

  it("adopts every published global year once, and never a draft", async () => {
    const published = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    const draft = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(published, draft);
    await ensureGlobalYear({ code: published, startDate: "2082-09-23", endDate: "2083-06-20" });
    await getDb().insert(globalAcademicYears).values({
      code: draft, title: "پیش‌نویس", startDate: "2084-09-23", endDate: "2085-06-20", status: "DRAFT",
    });

    // The school has no years yet, so every published one is new to it.
    const first = await adoptPublishedAcademicYears({ headers: schoolA.headers });
    expect(first.adopted).toBeGreaterThan(0);

    // Running it again adds nothing — the unique participation index decides, and the
    // insert is written to defer to it.
    const second = await adoptPublishedAcademicYears({ headers: schoolA.headers });
    expect(second.adopted).toBe(0);

    const adoptedCodes = (await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, schoolA.schoolId))).map((row) => row.code);
    expect(adoptedCodes).toContain(published);
    expect(adoptedCodes).not.toContain(draft);
  });

  it("refuses an ended year to every school, while keeping the years it already holds", async () => {
    const past = `PAST-${crypto.randomUUID().slice(0, 6)}`;
    const current = `CUR-${crypto.randomUUID().slice(0, 6)}`;
    codes.push(past, current);
    // A term that ended long ago, and one that is still running.
    await ensureGlobalYear({ code: past, startDate: "2019-09-23", endDate: "2020-06-20" });
    await ensureGlobalYear({ code: current, startDate: "2026-09-23", endDate: "2027-09-22" });

    // A yearless school cannot take up the ended term, and adoption skips it.
    const fresh = await createSchoolAdmin("fresh");
    try {
      await expect(
        createAcademicYear({ headers: fresh.headers, input: { code: past, name: "سال گذشته", startDate: "2019-09-23", endDate: "2020-06-20" } }),
      ).rejects.toThrow("An academic year that has already ended cannot be added to a school.");

      const added = await adoptPublishedAcademicYears({ headers: fresh.headers });
      expect(added.adopted).toBeGreaterThan(0);
      const adoptedCodes = (await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, fresh.schoolId))).map((row) => row.code);
      expect(adoptedCodes).toContain(current);
      expect(adoptedCodes).not.toContain(past);

      // The restriction is not conditional on being new: a school that already holds years
      // is refused the ended term too.
      await createSchoolAdmin("settled").then(async (settledActor) => {
        try {
          await createAcademicYear({ headers: settledActor.headers, input: { code: current, name: "سال جاری", startDate: "2026-09-23", endDate: "2027-09-22" } });
          await expect(
            createAcademicYear({ headers: settledActor.headers, input: { code: past, name: "سال گذشته", startDate: "2019-09-23", endDate: "2020-06-20" } }),
          ).rejects.toThrow("An academic year that has already ended cannot be added to a school.");
        } finally {
          await deleteActor(settledActor);
        }
      });
    } finally {
      await deleteActor(fresh);
    }
  });

  it("keeps an already-held ended year in the list untouched", async () => {
    const code = `HELD-${crypto.randomUUID().slice(0, 6)}`;
    codes.push(code);
    // A term that has already ended, adopted directly so the fixture bypasses the rule the
    // way an existing row predating it does.
    const global = await ensureGlobalYear({ code, startDate: "2018-09-23", endDate: "2019-06-20" });
    const [held] = await getDb().insert(schoolAcademicYears).values({
      schoolId: schoolA.schoolId,
      globalAcademicYearId: global.id,
      code,
      name: "سال گذشته‌ی مدرسه",
      status: "CLOSED",
      originalStartDate: "2018-09-23",
      originalEndDate: "2019-06-20",
    }).returning();

    // Still in the school's own years, still readable, and never rewritten by the rule.
    const rows = await listAcademicYearsForContext(await requireSchoolAccess({ headers: schoolA.headers }));
    expect(rows.map((row) => row.id)).toContain(held.id);
    const [after] = await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.id, held.id));
    expect(after.status).toBe("CLOSED");
    expect(after.originalEndDate).toBe("2019-06-20");
  });

  it("keeps dependent classrooms attached to the same school year", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    codes.push(code);
    const range = { code, startDate: "2076-09-23", endDate: "2077-06-20" };
    await ensureGlobalYear(range);
    const year = await createAcademicYear({ headers: schoolA.headers, input: { ...range, name: "سال وابستگی" } });

    const db = getDb();
    const [grade] = await db.insert(grades).values({ schoolId: schoolA.schoolId, code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, name: "پایه" }).returning();
    const [room] = await db.insert(classrooms).values({ schoolId: schoolA.schoolId, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس" }).returning();

    const [joined] = await db
      .select({ classroomId: classrooms.id, yearId: schoolAcademicYears.id, globalId: schoolAcademicYears.globalAcademicYearId })
      .from(classrooms)
      .innerJoin(schoolAcademicYears, and(
        eq(schoolAcademicYears.id, classrooms.academicYearId),
        eq(schoolAcademicYears.schoolId, classrooms.schoolId),
      ))
      .where(eq(classrooms.id, room.id));
    expect(joined.yearId).toBe(year.id);
    expect(joined.globalId).toBe(year.globalAcademicYearId);
  });
});
