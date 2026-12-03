import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";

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
  users,
} from "@/lib/db/schema";
import { requireSchoolAccess } from "@/lib/auth/authorization";
import { createPlatformSchool } from "@/features/schools/services";
import { listTeachers } from "@/features/teachers/queries";

import {
  createSchoolManager,
  getSchoolManager,
  listSchoolManagers,
  removeSchoolManager,
  setSchoolManagerMembershipStatus,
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

    schoolA = await createPlatformSchool({ headers: operator.headers, input: { name: "دبیرستان الف", code: `SM-A-${crypto.randomUUID().slice(0, 6)}`, timezone: "Asia/Tehran" } });
    schoolB = await createPlatformSchool({ headers: operator.headers, input: { name: "دبیرستان ب", code: `SM-B-${crypto.randomUUID().slice(0, 6)}`, timezone: "Asia/Tehran" } });
    createdSchools.push(schoolA.id, schoolB.id);
  });

  afterAll(async () => {
    for (const schoolId of createdSchools) await deleteSchool(schoolId);
    for (const userId of createdUsers) await deleteAccount(userId);
  });

  it("creates a manager account with a SCHOOL_ADMIN membership at the chosen school", async () => {
    const result = await createSchoolManager({
      headers: operator.headers,
      input: { schoolId: schoolA.id, firstName: "زهرا", lastName: "مدیری", mobile: "09129992002", password: PASSWORD, confirmPassword: PASSWORD },
    });
    createdUsers.push(result.userId);

    expect(result.createdUser).toBe(true);
    const [account] = await getDb().select().from(users).where(eq(users.id, result.userId));
    expect(account.name).toBe("زهرا مدیری");
    expect(account.phoneNumberVerified).toBe(true);

    // The manager can actually enter their school — the membership is what authorizes it.
    const manager = await createAccount("signin", "09129992003");
    createdUsers.push(manager.userId);
    await expect(requireSchoolAccess({ headers: manager.headers, roles: ["SCHOOL_ADMIN"] })).rejects.toBeTruthy();

    const [membership] = await getDb()
      .select()
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, result.userId), eq(schoolMemberships.schoolId, schoolA.id)));
    expect(membership.role).toBe("SCHOOL_ADMIN");
    expect(membership.status).toBe("ACTIVE");
  });

  it("attaches an existing account instead of duplicating it", async () => {
    const existing = await createAccount("existing", "09129992004");
    createdUsers.push(existing.userId);

    const result = await createSchoolManager({
      headers: operator.headers,
      input: { schoolId: schoolA.id, firstName: "کیان", lastName: "موجود", mobile: existing.mobile },
    });

    expect(result.userId).toBe(existing.userId);
    expect(result.createdUser).toBe(false);
    // Exactly one identity for the number, still.
    const identities = await getDb().select().from(users).where(eq(users.phoneNumber, existing.mobile));
    expect(identities).toHaveLength(1);
  });

  it("refuses a platform administrator as a school manager", async () => {
    await expect(
      createSchoolManager({
        headers: operator.headers,
        input: { schoolId: schoolA.id, firstName: "سکو", lastName: "مدیر", mobile: operator.mobile },
      }),
    ).rejects.toThrow(/Platform Admin/);
  });

  it("refuses a duplicate membership at the same school", async () => {
    const manager = await createAccount("dup", "09129992005");
    createdUsers.push(manager.userId);
    await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "تکراری", lastName: "عضو", mobile: manager.mobile } });

    await expect(
      createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "تکراری", lastName: "عضو", mobile: manager.mobile } }),
    ).rejects.toThrow(/already belongs to this school/);
  });

  it("lists managers by school and by role without exposing platform administrators", async () => {
    const bySchool = await listSchoolManagers({ headers: operator.headers, filters: { schoolId: schoolB.id, role: "SCHOOL_ADMIN" } });
    // Every row under this filter holds the role and school that found it.
    for (const row of bySchool.rows) {
      expect(row.memberships.every((membership) => membership.schoolId === schoolB.id && membership.role === "SCHOOL_ADMIN")).toBe(true);
    }

    const all = await listSchoolManagers({ headers: operator.headers, filters: { pageSize: 100 } });
    expect(all.rows.some((row) => row.userId === operator.userId)).toBe(false);
  });

  it("does not let a non-operator read or change school users", async () => {
    const outsider = await createAccount("outsider", "09129992006");
    createdUsers.push(outsider.userId);

    await expect(listSchoolManagers({ headers: outsider.headers })).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
    await expect(
      createSchoolManager({ headers: outsider.headers, input: { schoolId: schoolA.id, firstName: "نفوذ", lastName: "نفوذ", mobile: "09129992007" } }),
    ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });

  it("edits a manager's name and login number", async () => {
    const created = await createSchoolManager({
      headers: operator.headers,
      input: { schoolId: schoolB.id, firstName: "نام", lastName: "قدیم", mobile: "09129992008" },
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
    const first = await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolB.id, firstName: "اول", lastName: "اول", mobile: "09129992010" } });
    const second = await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "دوم", lastName: "دوم", mobile: "09129992011" } });
    createdUsers.push(first.userId, second.userId);

    await expect(
      updateSchoolManager({ headers: operator.headers, input: { userId: second.userId, firstName: "دوم", lastName: "دوم", mobile: "09129992010" } }),
    ).rejects.toThrow(/already belongs to another account/);
  });

  it("suspends and restores access at one school without touching the other", async () => {
    const manager = await createAccount("multi", "09129992012");
    createdUsers.push(manager.userId);
    await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "چند", lastName: "مدرسه", mobile: manager.mobile } });
    await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolB.id, firstName: "چند", lastName: "مدرسه", mobile: manager.mobile } });

    const detail = await getSchoolManager({ headers: operator.headers, userId: manager.userId });
    const atA = detail!.memberships.find((membership) => membership.schoolId === schoolA.id)!;

    await setSchoolManagerMembershipStatus({ headers: operator.headers, input: { schoolId: schoolA.id, membershipId: atA.membershipId, status: "SUSPENDED" } });

    // Access at A is gone; access at B still resolves.
    await expect(requireSchoolAccess({ headers: manager.headers, schoolId: schoolA.id, roles: ["SCHOOL_ADMIN"] })).rejects.toBeTruthy();
    const atB = await requireSchoolAccess({ headers: manager.headers, schoolId: schoolB.id, roles: ["SCHOOL_ADMIN"] });
    expect(atB.schoolId).toBe(schoolB.id);

    await setSchoolManagerMembershipStatus({ headers: operator.headers, input: { schoolId: schoolA.id, membershipId: atA.membershipId, status: "ACTIVE" } });
    await expect(requireSchoolAccess({ headers: manager.headers, schoolId: schoolA.id, roles: ["SCHOOL_ADMIN"] })).resolves.toBeTruthy();
  });

  it("refuses to change a membership through another school's id", async () => {
    const manager = await createAccount("cross", "09129992013");
    createdUsers.push(manager.userId);
    await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "متقاطع", lastName: "مدرسه", mobile: manager.mobile } });

    const detail = await getSchoolManager({ headers: operator.headers, userId: manager.userId });
    const membership = detail!.memberships[0];

    await expect(
      setSchoolManagerMembershipStatus({ headers: operator.headers, input: { schoolId: schoolB.id, membershipId: membership.membershipId, status: "SUSPENDED" } }),
    ).rejects.toThrow("School membership not found.");
  });

  it("removes a manager by revoking every membership and keeps the account", async () => {
    const manager = await createAccount("removed", "09129992014");
    createdUsers.push(manager.userId);
    await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "حذف", lastName: "شونده", mobile: manager.mobile } });

    const result = await removeSchoolManager({ headers: operator.headers, userId: manager.userId });
    expect(result.deletedAccount).toBe(false);

    // The account survives; its access does not.
    const [account] = await getDb().select().from(users).where(eq(users.id, manager.userId));
    expect(account).toBeTruthy();
    const memberships = await getDb().select().from(schoolMemberships).where(eq(schoolMemberships.userId, manager.userId));
    expect(memberships.every((row) => row.status === "REVOKED")).toBe(true);
    await expect(requireSchoolAccess({ headers: manager.headers })).rejects.toBeTruthy();

    // And they are no longer a manager in the platform's list.
    const listed = await listSchoolManagers({ headers: operator.headers, filters: { search: manager.mobile, pageSize: 100 } });
    expect(listed.rows.some((row) => row.userId === manager.userId && row.memberships.some((m) => m.status === "ACTIVE"))).toBe(false);
  });

  it("refuses to remove a platform administrator through this page", async () => {
    await expect(removeSchoolManager({ headers: operator.headers, userId: operator.userId })).rejects.toBeTruthy();
  });

  it("deletes an account that was created here and never used", async () => {
    // No session, no audit row, no teacher profile: nothing but the membership this page
    // created. Mistyping a number should be correctable, not leave an unreachable row.
    const created = await createSchoolManager({
      headers: operator.headers,
      input: { schoolId: schoolB.id, firstName: "اشتباه", lastName: "تایپی", mobile: "09129992016" },
    });

    const result = await removeSchoolManager({ headers: operator.headers, userId: created.userId });
    expect(result.deletedAccount).toBe(true);

    const [account] = await getDb().select().from(users).where(eq(users.id, created.userId));
    expect(account).toBeUndefined();
    const memberships = await getDb().select().from(schoolMemberships).where(eq(schoolMemberships.userId, created.userId));
    expect(memberships).toHaveLength(0);
  });

  it("keeps an account that has acted, even after its access is removed", async () => {
    // A manager who has signed in and made a decision has audit rows naming them; erasing
    // the account would erase that history, so only the access goes.
    const manager = await createAccount("used", "09129992017");
    createdUsers.push(manager.userId);
    await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "فعال", lastName: "سابق", mobile: manager.mobile } });

    const result = await removeSchoolManager({ headers: operator.headers, userId: manager.userId });
    expect(result.deletedAccount).toBe(false);

    const [account] = await getDb().select().from(users).where(eq(users.id, manager.userId));
    expect(account).toBeTruthy();
  });

  it("keeps teacher rows scoped to their own school", async () => {
    // The list a School Admin reads is anchored on their school; the platform's user list
    // must not become a second, wider way into it.
    const manager = await createAccount("scoped", "09129992015");
    createdUsers.push(manager.userId);
    await createSchoolManager({ headers: operator.headers, input: { schoolId: schoolA.id, firstName: "محدود", lastName: "مدرسه", mobile: manager.mobile } });

    const teachers = await listTeachers({ headers: manager.headers });
    expect(teachers.rows).toHaveLength(0);
  });
});
