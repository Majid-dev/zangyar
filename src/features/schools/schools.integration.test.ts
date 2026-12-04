import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

import { getAuth } from "@/lib/auth";
import { requirePlatformAdmin, requireSchoolAccess } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import {
  accounts,
  schoolAcademicYears,
  auditLogs,
  platformAdmins,
  schoolMemberships,
  schoolSettings,
  schools,
  sessions,
  users,
} from "@/lib/db/schema";
import { FieldConflictError } from "@/lib/actions/conflict";

import {
  addPlatformSchoolMembership,
  createPlatformSchool,
  listPlatformSchools,
  setPlatformSchoolMembershipStatus,
  setPlatformSchoolStatus,
  updatePlatformSchoolIdentity,
} from "./services";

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

type Actor = { userId: string; mobile: string; headers: Headers };

/** An ordinary account, with a mobile login identity, created through Better Auth. */
async function createAccount(suffix: string, mobile: string): Promise<Actor> {
  const auth = getAuth();
  const email = `schools-${suffix}-${crypto.randomUUID()}@example.com`;

  const signUp = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `Platform ${suffix}`, email, password: PASSWORD }),
    }),
  );
  expect(signUp.ok).toBe(true);
  const created = (await signUp.json()) as { user: { id: string } };

  // The account is reachable by its mobile number, which is the login identity the
  // platform membership form uses.
  await getDb().update(users).set({ phoneNumber: mobile, phoneNumberVerified: true }).where(eq(users.id, created.user.id));

  const signIn = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    }),
  );
  expect(signIn.ok).toBe(true);

  return { userId: created.user.id, mobile, headers: new Headers({ cookie: cookieHeader(signIn) }) };
}

async function grantPlatformAdmin(userId: string) {
  await getDb().insert(platformAdmins).values({ userId });
}

async function deleteAccount(userId: string) {
  const db = getDb();
  // Memberships restrict the account's delete, so they go first. The suite creates
  // cards across several schools, so this clears by user rather than by school.
  await db.delete(schoolMemberships).where(eq(schoolMemberships.userId, userId));
  await db.delete(auditLogs).where(eq(auditLogs.actorUserId, userId));
  await db.delete(platformAdmins).where(eq(platformAdmins.userId, userId));
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await db.delete(accounts).where(eq(accounts.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

async function deleteSchool(schoolId: string) {
  const db = getDb();
  await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolId));
  await db.delete(schoolMemberships).where(eq(schoolMemberships.schoolId, schoolId));
  await db.delete(schoolSettings).where(eq(schoolSettings.schoolId, schoolId));
  await db.delete(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, schoolId));
  await db.delete(schools).where(eq(schools.id, schoolId));
}

describe.skipIf(!canRun)("platform school lifecycle", () => {
  let platform: Actor;
  let outsider: Actor;
  let secondManager: Actor;
  const createdSchoolIds: string[] = [];

  beforeAll(async () => {
    platform = await createAccount("admin", "09125550001");
    await grantPlatformAdmin(platform.userId);
    outsider = await createAccount("outsider", "09125550002");
    secondManager = await createAccount("manager", "09125550003");
  });

  afterAll(async () => {
    for (const schoolId of createdSchoolIds) await deleteSchool(schoolId);
    for (const actor of [platform, outsider, secondManager]) {
      if (actor) await deleteAccount(actor.userId);
    }
  });

  it("creates a school with its own identity and no owner column", async () => {
    const school = await createPlatformSchool({
      headers: platform.headers,
      input: { name: "دبیرستان حکمت", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" },
    });
    createdSchoolIds.push(school.id);

    expect(school.id).toBeTruthy();
    expect(school.code).toMatch(/^\d+$/);
    expect(school.status).toBe("ACTIVE");
    // The row names no user at all: the school exists before and independently of
    // any manager.
    expect(Object.keys(school)).not.toContain("ownerId");
    expect(Object.keys(school)).not.toContain("managerId");

    const [settings] = await getDb().select().from(schoolSettings).where(eq(schoolSettings.schoolId, school.id));
    expect(settings).toBeTruthy();

    const [audit] = await getDb()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, school.id), eq(auditLogs.action, "PLATFORM_SCHOOL_CREATED")));
    expect(audit?.actorUserId).toBe(platform.userId);
  });

  it("refuses a duplicate platform code as a field conflict", async () => {
    const code = `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`;
    const first = await createPlatformSchool({ headers: platform.headers, input: { name: "اول", code, timezone: "Asia/Tehran" } });
    createdSchoolIds.push(first.id);

    await expect(
      createPlatformSchool({ headers: platform.headers, input: { name: "دوم", code, timezone: "Asia/Tehran" } }),
    ).rejects.toBeInstanceOf(FieldConflictError);
  });

  it("refuses a non-platform user", async () => {
    await expect(requirePlatformAdmin(outsider.headers)).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
    await expect(
      createPlatformSchool({ headers: outsider.headers, input: { name: "بدون مجوز", code: "9991", timezone: "Asia/Tehran" } }),
    ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });

  it("supports several managers, and replacing one leaves the school's identity unchanged", async () => {
    const school = await createPlatformSchool({
      headers: platform.headers,
      input: { name: "مدرسه چندمدیره", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" },
    });
    createdSchoolIds.push(school.id);

    const primary = await addPlatformSchoolMembership({
      headers: platform.headers,
      input: { schoolId: school.id, mobile: secondManager.mobile, role: "SCHOOL_ADMIN" },
    });
    const newcomer = await createAccount("replacement", `0912${Math.floor(1000000 + Math.random() * 8999999)}`);
    const replacement = await addPlatformSchoolMembership({
      headers: platform.headers,
      input: { schoolId: school.id, mobile: newcomer.mobile, role: "SCHOOL_ADMIN" },
    });

    const managers = await getDb()
      .select({ id: schoolMemberships.id })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.schoolId, school.id), eq(schoolMemberships.role, "SCHOOL_ADMIN")));
    expect(managers.length).toBeGreaterThanOrEqual(2);

    // Replace: revoke the original manager. The school row is untouched.
    await setPlatformSchoolMembershipStatus({
      headers: platform.headers,
      input: { schoolId: school.id, membershipId: primary.id, status: "REVOKED" },
    });

    const [still] = await getDb().select().from(schools).where(eq(schools.id, school.id));
    expect(still.id).toBe(school.id);
    expect(still.code).toBe(school.code);
    expect(still.status).toBe(school.status);

    // The replacement can enter the school under its own membership.
    const context = await requireSchoolAccess({ headers: newcomer.headers, roles: ["SCHOOL_ADMIN"] });
    expect(context.schoolId).toBe(school.id);
    expect(replacement.role).toBe("SCHOOL_ADMIN");

    await deleteAccount(newcomer.userId);
  });

  it("lets one user belong to two schools without merging their data", async () => {
    const first = await createPlatformSchool({ headers: platform.headers, input: { name: "شعبه یک", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    const second = await createPlatformSchool({ headers: platform.headers, input: { name: "شعبه دو", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    createdSchoolIds.push(first.id, second.id);

    await addPlatformSchoolMembership({ headers: platform.headers, input: { schoolId: first.id, mobile: secondManager.mobile, role: "SCHOOL_ADMIN" } });
    await addPlatformSchoolMembership({ headers: platform.headers, input: { schoolId: second.id, mobile: secondManager.mobile, role: "SCHOOL_ADMIN" } });

    const memberships = await getDb()
      .select({ schoolId: schoolMemberships.schoolId })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.userId, secondManager.userId));
    const schoolIds = memberships.map((row) => row.schoolId);
    expect(schoolIds).toContain(first.id);
    expect(schoolIds).toContain(second.id);

    // Each context is scoped to exactly the one school it names.
    const one = await requireSchoolAccess({ headers: secondManager.headers, schoolId: first.id, roles: ["SCHOOL_ADMIN"] });
    const two = await requireSchoolAccess({ headers: secondManager.headers, schoolId: second.id, roles: ["SCHOOL_ADMIN"] });
    expect(one.schoolId).toBe(first.id);
    expect(two.schoolId).toBe(second.id);
  });

  it("refuses to add a membership for an unknown mobile", async () => {
    const school = await createPlatformSchool({ headers: platform.headers, input: { name: "بی‌عضو", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    createdSchoolIds.push(school.id);

    await expect(
      addPlatformSchoolMembership({ headers: platform.headers, input: { schoolId: school.id, mobile: "09129999999", role: "TEACHER" } }),
    ).rejects.toThrow("No account exists for this mobile number.");
  });

  it("suspends a school, making it read-only while keeping its data and history readable", async () => {
    const school = await createPlatformSchool({ headers: platform.headers, input: { name: "مدرسه تعلیقی", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    createdSchoolIds.push(school.id);
    // A dedicated manager, so the request resolves only this school. A person who
    // belongs to several would have their preview school picked by the resolver,
    // which is the correct behaviour and not what this case is about.
    const suspendedManager = await createAccount("suspended", `0912${Math.floor(1000000 + Math.random() * 8999999)}`);
    await addPlatformSchoolMembership({ headers: platform.headers, input: { schoolId: school.id, mobile: suspendedManager.mobile, role: "SCHOOL_ADMIN" } });

    await setPlatformSchoolStatus({ headers: platform.headers, input: { schoolId: school.id, status: "SUSPENDED" } });
    const [suspended] = await getDb().select().from(schools).where(eq(schools.id, school.id));
    expect(suspended.status).toBe("SUSPENDED");

    // Reads still resolve: a suspended school's people may still sign in and read
    // their own school. The school is named explicitly because this manager belongs
    // to several schools by now.
    const readable = await requireSchoolAccess({ headers: suspendedManager.headers, schoolId: school.id, roles: ["SCHOOL_ADMIN"] });
    expect(readable.schoolId).toBe(school.id);
    expect(readable.school.status).toBe("SUSPENDED");

    // Writes are refused by the operational gate. The academic-year service is the
    // representative write path here.
    const { createAcademicYear } = await import("@/features/academics/services");
    await expect(
      createAcademicYear({
        headers: suspendedManager.headers,
        input: { code: "1406", name: "سال", startDate: "2027-09-23", endDate: "2028-06-21" },
      }),
    ).rejects.toThrow("School is not operational.");

    // No membership, enrollment, or history was touched by the suspension.
    const members = await getDb().select({ id: schoolMemberships.id }).from(schoolMemberships).where(eq(schoolMemberships.schoolId, school.id));
    expect(members.length).toBe(1);

    // Reactivation is allowed; archival is the end state.
    await setPlatformSchoolStatus({ headers: platform.headers, input: { schoolId: school.id, status: "ACTIVE" } });
    await setPlatformSchoolStatus({ headers: platform.headers, input: { schoolId: school.id, status: "ARCHIVED" } });
    await expect(
      setPlatformSchoolStatus({ headers: platform.headers, input: { schoolId: school.id, status: "ACTIVE" } }),
    ).rejects.toThrow(/Invalid school status transition/);

    await deleteAccount(suspendedManager.userId);
  });

  it("does not let a school admin reach platform administration", async () => {
    const school = await createPlatformSchool({ headers: platform.headers, input: { name: "مدرسه مستقل", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    createdSchoolIds.push(school.id);
    await addPlatformSchoolMembership({ headers: platform.headers, input: { schoolId: school.id, mobile: secondManager.mobile, role: "SCHOOL_ADMIN" } });

    // A School Admin of one school may not suspend another school, nor its own.
    await expect(
      setPlatformSchoolStatus({ headers: secondManager.headers, input: { schoolId: school.id, status: "SUSPENDED" } }),
    ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });

  it("updates identity without changing the school's id or its memberships", async () => {
    const school = await createPlatformSchool({ headers: platform.headers, input: { name: "نام قدیم", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    createdSchoolIds.push(school.id);
    const membership = await addPlatformSchoolMembership({ headers: platform.headers, input: { schoolId: school.id, mobile: secondManager.mobile, role: "SCHOOL_ADMIN" } });

    const updated = await updatePlatformSchoolIdentity({
      headers: platform.headers,
      input: { schoolId: school.id, name: "نام تازه", code: school.code, timezone: "Asia/Tehran", phone: null, address: null },
    });
    expect(updated.id).toBe(school.id);
    expect(updated.name).toBe("نام تازه");

    const [same] = await getDb().select().from(schoolMemberships).where(eq(schoolMemberships.id, membership.id));
    expect(same.schoolId).toBe(school.id);
  });

  it("lists schools for Platform Admin only", async () => {
    const rows = await listPlatformSchools({ headers: platform.headers });
    expect(rows.length).toBeGreaterThan(0);
    await expect(listPlatformSchools({ headers: outsider.headers })).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });
});
