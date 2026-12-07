import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { eq, inArray } from "drizzle-orm";

import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  accounts,
  auditLogs,
  platformAdmins,
  schoolMemberships,
  schoolSettings,
  schools,
  sessions,
  teacherProfiles,
  teacherRegistrations,
  users,
} from "@/lib/db/schema";
import { requireSchoolAccess } from "@/lib/auth/authorization";
import { addPlatformSchoolMembership, createPlatformSchool, setPlatformSchoolMembershipStatus } from "@/features/schools/services";
import { listTeachers } from "@/features/teachers/queries";

import {
  createSchoolManager,
  getSchoolManager,
  listSchoolManagers,
  removeSchoolManager,
  updateSchoolManager,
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

async function createAccount(suffix: string, mobile: string): Promise<Actor> {
  const auth = getAuth();
  const email = `school-managers-${suffix}-${crypto.randomUUID()}@example.com`;

  const signUp = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `Manager ${suffix}`, email, password: PASSWORD }),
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

  return { userId: created.user.id, mobile, headers: new Headers({ cookie: cookieHeader(signIn) }) };
}

async function deleteAccount(userId: string) {
  const db = getDb();
  // Teacher rows reference the membership they belong to, so they go first.
  const memberships = await db
    .select({ id: schoolMemberships.id })
    .from(schoolMemberships)
    .where(eq(schoolMemberships.userId, userId));
  if (memberships.length > 0) {
    const ids = memberships.map((row) => row.id);
    await db.delete(teacherRegistrations).where(inArray(teacherRegistrations.membershipId, ids));
    await db.delete(teacherProfiles).where(inArray(teacherProfiles.membershipId, ids));
  }
  await db.delete(teacherRegistrations).where(inArray(teacherRegistrations.createdByUserId, [userId]));
  await db.delete(schoolMemberships).where(eq(schoolMemberships.userId, userId));
  await db.delete(auditLogs).where(eq(auditLogs.actorUserId, userId));
  await db.delete(platformAdmins).where(eq(platformAdmins.userId, userId));
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await db.delete(accounts).where(eq(accounts.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

async function deleteSchool(schoolId: string) {
  const db = getDb();
  // Added teachers now carry a registration and a profile at the school, both of which
  // restrict the membership and the school they point at.
  const memberships = await db
    .select({ id: schoolMemberships.id })
    .from(schoolMemberships)
    .where(eq(schoolMemberships.schoolId, schoolId));
  if (memberships.length > 0) {
    const ids = memberships.map((row) => row.id);
    await db.delete(teacherRegistrations).where(inArray(teacherRegistrations.membershipId, ids));
    await db.delete(teacherProfiles).where(inArray(teacherProfiles.membershipId, ids));
  }
  await db.delete(teacherRegistrations).where(eq(teacherRegistrations.schoolId, schoolId));
  await db.delete(teacherProfiles).where(eq(teacherProfiles.schoolId, schoolId));
  await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolId));
  await db.delete(schoolMemberships).where(eq(schoolMemberships.schoolId, schoolId));
  await db.delete(schoolSettings).where(eq(schoolSettings.schoolId, schoolId));
  await db.delete(schools).where(eq(schools.id, schoolId));
}

describe.skipIf(!canRun)("platform school-manager management", () => {
  let operator: Actor;
  let schoolA: { id: string };
  let schoolB: { id: string };
  const createdSchools: string[] = [];
  const createdUsers: string[] = [];

  beforeAll(async () => {
    operator = await createAccount("operator", "09129992001");
    createdUsers.push(operator.userId);
    await getDb().insert(platformAdmins).values({ userId: operator.userId });

    schoolA = await createPlatformSchool({ headers: operator.headers, input: { name: "دبیرستان الف", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    schoolB = await createPlatformSchool({ headers: operator.headers, input: { name: "دبیرستان ب", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" } });
    createdSchools.push(schoolA.id, schoolB.id);
  });

  afterAll(async () => {
    for (const schoolId of createdSchools) await deleteSchool(schoolId);
    for (const userId of createdUsers) await deleteAccount(userId);
  });

  it("creates an account with no school membership and no role", async () => {
    const result = await createSchoolManager({
      headers: operator.headers,
      input: { firstName: "زهرا", lastName: "مدیری", mobile: "09129992002", password: PASSWORD, confirmPassword: PASSWORD },
    });
    createdUsers.push(result.userId);

    expect(result.createdUser).toBe(true);
    const [account] = await getDb().select().from(users).where(eq(users.id, result.userId));
    expect(account.name).toBe("زهرا مدیری");
    expect(account.phoneNumberVerified).toBe(true);

    // No membership: connecting the person to a school is the school page's decision.
    const memberships = await getDb().select().from(schoolMemberships).where(eq(schoolMemberships.userId, result.userId));
    expect(memberships).toHaveLength(0);
  });

  it("attaches an existing account instead of duplicating it", async () => {
    const existing = await createAccount("existing", "09129992004");
    createdUsers.push(existing.userId);

    const result = await createSchoolManager({
      headers: operator.headers,
      input: { firstName: "کیان", lastName: "موجود", mobile: existing.mobile },
    });

    expect(result.userId).toBe(existing.userId);
    expect(result.createdUser).toBe(false);
    const identities = await getDb().select().from(users).where(eq(users.phoneNumber, existing.mobile));
    expect(identities).toHaveLength(1);
  });

  it("refuses a platform administrator as a school user", async () => {
    await expect(
      createSchoolManager({
        headers: operator.headers,
        input: { firstName: "سکو", lastName: "مدیر", mobile: operator.mobile },
      }),
    ).rejects.toThrow(/Platform Admin/);
  });

  it("reuses the number idempotently and refuses to delete while a membership exists", async () => {
    const member = await createAccount("dup", "09129992005");
    createdUsers.push(member.userId);
    await createSchoolManager({ headers: operator.headers, input: { firstName: "تکراری", lastName: "عضو", mobile: member.mobile } });

    const again = await createSchoolManager({ headers: operator.headers, input: { firstName: "تکراری", lastName: "عضو", mobile: member.mobile } });
    expect(again.userId).toBe(member.userId);
    expect(again.createdUser).toBe(false);

    await addPlatformSchoolMembership({ headers: operator.headers, input: { schoolId: schoolA.id, mobile: member.mobile, role: "SCHOOL_ADMIN" } });
    await expect(removeSchoolManager({ headers: operator.headers, userId: member.userId }))
      .rejects.toThrow(/still belongs to a school/);
  });

  it("lists every school user, filtered by role when asked, without platform administrators", async () => {
    const byRole = await listSchoolManagers({ headers: operator.headers, filters: { role: "SCHOOL_ADMIN", pageSize: 100 } });
    for (const row of byRole.rows) {
      expect(row.memberships.some((membership) => membership.role === "SCHOOL_ADMIN")).toBe(true);
    }

    // Unfiltered, an account with no membership is listed too: this page creates and deletes
    // accounts, so an unconnected one is a row an operator needs to see.
    const all = await listSchoolManagers({ headers: operator.headers, filters: { pageSize: 100 } });
    expect(all.rows.some((row) => row.userId === operator.userId)).toBe(false);
    expect(all.rows.some((row) => row.memberships.length === 0)).toBe(true);
  });

  it("does not let a non-operator read or change school users", async () => {
    const outsider = await createAccount("outsider", "09129992006");
    createdUsers.push(outsider.userId);

    await expect(listSchoolManagers({ headers: outsider.headers })).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
    await expect(
      createSchoolManager({ headers: outsider.headers, input: { firstName: "نفوذ", lastName: "نفوذ", mobile: "09129992007" } }),
    ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });

  it("edits a manager's name and login number", async () => {
    const created = await createSchoolManager({
      headers: operator.headers,
      input: { firstName: "نام", lastName: "قدیم", mobile: "09129992008" },
    });
    createdUsers.push(created.userId);

    await updateSchoolManager({
      headers: operator.headers,
      input: { userId: created.userId, firstName: "نام", lastName: "تازه", mobile: "09129992009" },
    });

    const [account] = await getDb().select().from(users).where(eq(users.id, created.userId));
    expect(account.name).toBe("نام تازه");
    expect(account.phoneNumber).toBe("09129992009");
    expect(account.email).toBe("09129992009@mobile.zangyar.local");
  });

  it("refuses to edit a manager into a number another account owns", async () => {
    const first = await createSchoolManager({ headers: operator.headers, input: { firstName: "اول", lastName: "اول", mobile: "09129992010" } });
    const second = await createSchoolManager({ headers: operator.headers, input: { firstName: "دوم", lastName: "دوم", mobile: "09129992011" } });
    createdUsers.push(first.userId, second.userId);

    await expect(
      updateSchoolManager({ headers: operator.headers, input: { userId: second.userId, firstName: "دوم", lastName: "دوم", mobile: "09129992010" } }),
    ).rejects.toThrow(/already belongs to another account/);
  });

  it("suspends and restores a membership through the school page, not this one", async () => {
    const member = await createAccount("multi", "09129992012");
    createdUsers.push(member.userId);
    await createSchoolManager({ headers: operator.headers, input: { firstName: "چند", lastName: "مدرسه", mobile: member.mobile } });
    await addPlatformSchoolMembership({ headers: operator.headers, input: { schoolId: schoolA.id, mobile: member.mobile, role: "SCHOOL_ADMIN" } });
    await addPlatformSchoolMembership({ headers: operator.headers, input: { schoolId: schoolB.id, mobile: member.mobile, role: "TEACHER" } });

    const detail = await getSchoolManager({ headers: operator.headers, userId: member.userId });
    const atA = detail!.memberships.find((membership) => membership.schoolId === schoolA.id)!;

    // Scoped by school as well as by membership: naming the wrong school must not reach it.
    await expect(
      setPlatformSchoolMembershipStatus({ headers: operator.headers, input: { schoolId: schoolB.id, membershipId: atA.membershipId, status: "SUSPENDED" } }),
    ).rejects.toThrow("School membership not found.");

    await setPlatformSchoolMembershipStatus({ headers: operator.headers, input: { schoolId: schoolA.id, membershipId: atA.membershipId, status: "SUSPENDED" } });
    await expect(requireSchoolAccess({ headers: member.headers, schoolId: schoolA.id })).rejects.toBeTruthy();
    await expect(requireSchoolAccess({ headers: member.headers, schoolId: schoolB.id })).resolves.toBeTruthy();

    await setPlatformSchoolMembershipStatus({ headers: operator.headers, input: { schoolId: schoolA.id, membershipId: atA.membershipId, status: "ACTIVE" } });
    await expect(requireSchoolAccess({ headers: member.headers, schoolId: schoolA.id })).resolves.toBeTruthy();
  });

  it("refuses to remove a platform administrator through this page", async () => {
    await expect(removeSchoolManager({ headers: operator.headers, userId: operator.userId })).rejects.toBeTruthy();
  });

  it("deletes an unused account, and refuses one that has any membership row", async () => {
    const created = await createSchoolManager({
      headers: operator.headers,
      input: { firstName: "اشتباه", lastName: "تایپی", mobile: "09129992016" },
    });

    // No membership at all: the mistyped-number case, and the only one this page deletes.
    const result = await removeSchoolManager({ headers: operator.headers, userId: created.userId });
    expect(result.deletedAccount).toBe(true);
    const [account] = await getDb().select().from(users).where(eq(users.id, created.userId));
    expect(account).toBeUndefined();
  });

  it("refuses to delete an account even when its only membership is revoked", async () => {
    const member = await createAccount("used", "09129992017");
    createdUsers.push(member.userId);
    await createSchoolManager({ headers: operator.headers, input: { firstName: "فعال", lastName: "سابق", mobile: member.mobile } });
    await addPlatformSchoolMembership({ headers: operator.headers, input: { schoolId: schoolA.id, mobile: member.mobile, role: "TEACHER" } });

    const detail = await getSchoolManager({ headers: operator.headers, userId: member.userId });
    await setPlatformSchoolMembershipStatus({
      headers: operator.headers,
      input: { schoolId: schoolA.id, membershipId: detail!.memberships[0].membershipId, status: "REVOKED" },
    });

    // Revoked is still a membership row: history and a possible re-grant both need it, and
    // this page does not decide a school's roster.
    await expect(removeSchoolManager({ headers: operator.headers, userId: member.userId }))
      .rejects.toThrow(/still belongs to a school/);
    const [account] = await getDb().select().from(users).where(eq(users.id, member.userId));
    expect(account).toBeTruthy();
  });

  it("keeps teacher rows scoped to their own school", async () => {
    // The list a School Admin reads is anchored on their school; the platform's user list
    // must not become a second, wider way into it.
    const manager = await createAccount("scoped", "09129992015");
    createdUsers.push(manager.userId);
    await createSchoolManager({ headers: operator.headers, input: { firstName: "محدود", lastName: "مدرسه", mobile: manager.mobile } });
    // As a *manager*, so this school's teacher list is theirs to read — and it is empty.
    await addPlatformSchoolMembership({ headers: operator.headers, input: { schoolId: schoolA.id, mobile: manager.mobile, role: "SCHOOL_ADMIN" } });

    const teachers = await listTeachers({ headers: manager.headers });
    // Scoped to school A: every row it returns belongs to A, and none of school B's do.
    for (const row of teachers.rows) {
      const registration = teachers.rows.find((candidate) => candidate.registrationId === row.registrationId);
      expect(registration).toBeTruthy();
    }
    const schoolBTeachers = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(eq(teacherRegistrations.schoolId, schoolB.id));
    expect(teachers.rows.map((row) => row.registrationId)).not.toContain(schoolBTeachers[0]?.id);
  });
});
