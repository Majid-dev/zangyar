import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { eq } from "drizzle-orm";

import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  accounts,
  auditLogs,
  platformAdmins,
  globalAcademicYears,
  schoolAcademicYears,
  schoolMemberships,
  schoolSettings,
  schools,
  sessions,
  users,
} from "@/lib/db/schema";
import { FieldConflictError } from "@/lib/actions/conflict";

import { createGlobalAcademicYear, transitionGlobalAcademicYear, updateGlobalAcademicYear } from "./services";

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

async function createAccount(suffix: string, mobile: string) {
  const auth = getAuth();
  const email = `years-${suffix}-${crypto.randomUUID()}@example.com`;
  const signUp = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `Years ${suffix}`, email, password: PASSWORD }),
    }),
  );
  expect(signUp.ok).toBe(true);
  const created = (await signUp.json()) as { user: { id: string } };
  await getDb().update(users).set({ phoneNumber: mobile, phoneNumberVerified: true }).where(eq(users.id, created.user.id));
  const signIn = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    }),
  );
  expect(signIn.ok).toBe(true);
  return { userId: created.user.id, headers: new Headers({ cookie: cookieHeader(signIn) }) };
}

async function deleteAccount(userId: string) {
  const db = getDb();
  await db.delete(schoolMemberships).where(eq(schoolMemberships.userId, userId));
  await db.delete(auditLogs).where(eq(auditLogs.actorUserId, userId));
  await db.delete(platformAdmins).where(eq(platformAdmins.userId, userId));
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await db.delete(accounts).where(eq(accounts.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

describe.skipIf(!canRun)("global academic years", () => {
  let platform: { userId: string; headers: Headers };
  let schoolAdmin: { userId: string; headers: Headers };
  const createdYearIds: string[] = [];
  const createdSchoolIds: string[] = [];

  beforeAll(async () => {
    platform = await createAccount("platform", "09125550101");
    await getDb().insert(platformAdmins).values({ userId: platform.userId });

    schoolAdmin = await createAccount("admin", "09125550102");
    const [school] = await getDb().insert(schools).values({ slug: `gy-school-${crypto.randomUUID().slice(0, 8)}`, name: "مدرسه سال" }).returning({ id: schools.id });
    createdSchoolIds.push(school.id);
    await getDb().insert(schoolSettings).values({ schoolId: school.id }).onConflictDoNothing();
    await getDb().insert(schoolMemberships).values({ schoolId: school.id, userId: schoolAdmin.userId, role: "SCHOOL_ADMIN", status: "ACTIVE" });
  });

  afterAll(async () => {
    const db = getDb();
    for (const id of createdYearIds) await db.delete(globalAcademicYears).where(eq(globalAcademicYears.id, id));
    for (const id of createdSchoolIds) {
      await db.delete(auditLogs).where(eq(auditLogs.schoolId, id));
      await db.delete(schoolMemberships).where(eq(schoolMemberships.schoolId, id));
      await db.delete(schoolSettings).where(eq(schoolSettings.schoolId, id));
      await db.delete(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, id));
      await db.delete(schools).where(eq(schools.id, id));
    }
    for (const actor of [platform, schoolAdmin]) if (actor) await deleteAccount(actor.userId);
  });

  it("creates a global year independently of any school", async () => {
    const code = `G${crypto.randomUUID().slice(0, 6)}`;
    const year = await createGlobalAcademicYear({
      headers: platform.headers,
      input: { code, title: "سال آزمایشی", startDate: "2030-09-23", endDate: "2031-09-22" },
    });
    createdYearIds.push(year.id);

    expect(year.status).toBe("DRAFT");
    expect(year.publishedAt).toBeNull();
    // No school column exists on the row at all.
    expect(Object.keys(year)).not.toContain("schoolId");

    const [audit] = await getDb().select().from(auditLogs).where(eq(auditLogs.entityId, year.id));
    expect(audit?.schoolId).toBeNull();
    expect(audit?.action).toBe("GLOBAL_ACADEMIC_YEAR_CREATED");
  });

  it("refuses a duplicate code as a field conflict", async () => {
    const code = `D${crypto.randomUUID().slice(0, 6)}`;
    const first = await createGlobalAcademicYear({ headers: platform.headers, input: { code, title: "یک", startDate: "2032-09-23", endDate: "2033-09-22" } });
    createdYearIds.push(first.id);

    await expect(
      createGlobalAcademicYear({ headers: platform.headers, input: { code, title: "دو", startDate: "2040-09-23", endDate: "2041-09-22" } }),
    ).rejects.toBeInstanceOf(FieldConflictError);
  });

  it("refuses an overlapping range", async () => {
    const base = `O${crypto.randomUUID().slice(0, 6)}`;
    const first = await createGlobalAcademicYear({ headers: platform.headers, input: { code: base, title: "اول", startDate: "2034-09-23", endDate: "2035-09-22" } });
    createdYearIds.push(first.id);

    await expect(
      createGlobalAcademicYear({ headers: platform.headers, input: { code: `${base}B`, title: "دوم", startDate: "2035-09-22", endDate: "2036-09-21" } }),
    ).rejects.toThrow("Global academic year range overlaps another year.");
  });

  it("refuses a non-platform user", async () => {
    await expect(
      createGlobalAcademicYear({ headers: schoolAdmin.headers, input: { code: "NOPE", title: "بدون مجوز", startDate: "2041-09-23", endDate: "2042-09-22" } }),
    ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });

  it("freezes the dates once published but still allows a title correction", async () => {
    const code = `P${crypto.randomUUID().slice(0, 6)}`;
    const year = await createGlobalAcademicYear({ headers: platform.headers, input: { code, title: "پیش‌نویس", startDate: "2036-09-23", endDate: "2037-09-22" } });
    createdYearIds.push(year.id);

    const published = await transitionGlobalAcademicYear({ headers: platform.headers, input: { academicYearId: year.id, status: "PUBLISHED" } });
    expect(published.status).toBe("PUBLISHED");
    expect(published.publishedAt).not.toBeNull();

    await expect(
      updateGlobalAcademicYear({
        headers: platform.headers,
        input: { academicYearId: year.id, code, title: "عنوان تازه", startDate: "2036-09-01", endDate: "2037-09-22" },
      }),
    ).rejects.toThrow("Published academic year dates cannot be changed.");

    const retitled = await updateGlobalAcademicYear({
      headers: platform.headers,
      input: { academicYearId: year.id, code, title: "عنوان تازه", startDate: "2036-09-23", endDate: "2037-09-22" },
    });
    expect(retitled.title).toBe("عنوان تازه");
    expect(retitled.startDate).toBe("2036-09-23");
  });

  it("does not reopen a published year", async () => {
    const code = `R${crypto.randomUUID().slice(0, 6)}`;
    const year = await createGlobalAcademicYear({ headers: platform.headers, input: { code, title: "بازگشتی", startDate: "2038-09-23", endDate: "2039-09-22" } });
    createdYearIds.push(year.id);
    await transitionGlobalAcademicYear({ headers: platform.headers, input: { academicYearId: year.id, status: "PUBLISHED" } });

    await expect(
      transitionGlobalAcademicYear({ headers: platform.headers, input: { academicYearId: year.id, status: "DRAFT" } }),
    ).rejects.toThrow(/Invalid global academic year transition/);
  });

  it("publishing activates the year for no school", async () => {
    const code = `S${crypto.randomUUID().slice(0, 6)}`;
    const year = await createGlobalAcademicYear({ headers: platform.headers, input: { code, title: "بدون فعال‌سازی", startDate: "2043-09-23", endDate: "2044-09-22" } });
    createdYearIds.push(year.id);

    await transitionGlobalAcademicYear({ headers: platform.headers, input: { academicYearId: year.id, status: "PUBLISHED" } });

    // The school's own years are untouched: publishing created no school row and changed
    // no school year's status.
    const schoolRows = await getDb().select().from(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, createdSchoolIds[0]));
    expect(schoolRows).toHaveLength(0);
  });
});
