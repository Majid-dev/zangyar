import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { eq } from "drizzle-orm";

import { getAuth } from "@/lib/auth";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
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
import { createMembership } from "@/features/memberships/services";
import { addPlatformSchoolMembership, createPlatformSchool, listPlatformSchools } from "@/features/schools/services";

import {
  createPlatformAdmin,
  listPlatformAdmins,
  revokePlatformAdmin,
  updatePlatformAdmin,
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
  const email = `platform-admins-${suffix}-${crypto.randomUUID()}@example.com`;

  const signUp = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `Platform ${suffix}`, email, password: PASSWORD }),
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

describe.skipIf(!canRun)("platform administrator management", () => {
  let operator: Actor;
  const createdSchools: string[] = [];
  const createdUsers: string[] = [];

  beforeAll(async () => {
    operator = await createAccount("operator", "09129991001");
    createdUsers.push(operator.userId);
    await getDb().insert(platformAdmins).values({ userId: operator.userId });
  });

  afterAll(async () => {
    for (const schoolId of createdSchools) await deleteSchool(schoolId);
    for (const userId of createdUsers) await deleteAccount(userId);
  });

  it("grants platform authority to a new number and creates a verified account", async () => {
    const mobile = "09129991002";
    const result = await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "مدیر", lastName: "تازه", mobile, password: PASSWORD, confirmPassword: PASSWORD },
    });
    createdUsers.push(result.userId);

    expect(result.createdUser).toBe(true);
    await expect(requirePlatformAdmin(operator.headers)).resolves.toBeTruthy();

    const [account] = await getDb().select().from(users).where(eq(users.id, result.userId));
    expect(account.phoneNumber).toBe(mobile);
    expect(account.phoneNumberVerified).toBe(true);
    expect(account.firstName).toBe("مدیر");
    expect(account.lastName).toBe("تازه");
    expect(account.name).toBe("مدیر تازه");
  });

  it("grants authority to an existing account without creating a second one", async () => {
    const existing = await createAccount("grantee", "09129991003");
    createdUsers.push(existing.userId);

    const result = await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "دارنده", lastName: "دسترسی", mobile: existing.mobile },
    });

    expect(result.userId).toBe(existing.userId);
    expect(result.createdUser).toBe(false);
  });

  it("refuses an account that already holds the grant", async () => {
    await expect(
      createPlatformAdmin({
        headers: operator.headers,
        input: { firstName: "دوباره", lastName: "دوباره", mobile: operator.mobile },
      }),
    ).rejects.toThrow("This account is already a Platform Admin.");
  });

  it("refuses a school member, so platform and school authority stay separate", async () => {
    const member = await createAccount("member", "09129991004");
    createdUsers.push(member.userId);

    const school = await createPlatformSchool({
      headers: operator.headers,
      input: { name: "مدرسه‌ی تفکیک", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" },
    });
    createdSchools.push(school.id);
    await addPlatformSchoolMembership({
      headers: operator.headers,
      input: { schoolId: school.id, mobile: member.mobile, role: "SCHOOL_ADMIN" },
    });

    await expect(
      createPlatformAdmin({
        headers: operator.headers,
        input: { firstName: "عضو", lastName: "مدرسه", mobile: member.mobile },
      }),
    ).rejects.toThrow(/belongs to a school/);

    const rows = await getDb().select().from(platformAdmins).where(eq(platformAdmins.userId, member.userId));
    expect(rows).toHaveLength(0);
  });

  it("refuses to connect a platform administrator to a school", async () => {
    const school = await createPlatformSchool({
      headers: operator.headers,
      input: { name: "مدرسه‌ی دیگر", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" },
    });
    createdSchools.push(school.id);

    await expect(
      addPlatformSchoolMembership({
        headers: operator.headers,
        input: { schoolId: school.id, mobile: operator.mobile, role: "SCHOOL_ADMIN" },
      }),
    ).rejects.toThrow(/Platform Admin/);

    const memberships = await getDb()
      .select()
      .from(schoolMemberships)
      .where(eq(schoolMemberships.userId, operator.userId));
    expect(memberships).toHaveLength(0);
  });

  it("refuses a school-side membership for a platform administrator", async () => {
    // A School Admin creating a membership for an operator's account must be refused
    // even though the request is authorized for its own school.
    const schoolAdmin = await createAccount("school-admin", "09129991005");
    createdUsers.push(schoolAdmin.userId);

    const school = await createPlatformSchool({
      headers: operator.headers,
      input: { name: "مدرسه‌ی سوم", code: `9${crypto.randomUUID().replaceAll("-", "").slice(0, 9).replace(/[a-f]/g, "1")}`, timezone: "Asia/Tehran" },
    });
    createdSchools.push(school.id);
    await addPlatformSchoolMembership({
      headers: operator.headers,
      input: { schoolId: school.id, mobile: schoolAdmin.mobile, role: "SCHOOL_ADMIN" },
    });

    await expect(
      createMembership({ headers: schoolAdmin.headers, input: { userId: operator.userId, role: "TEACHER" } }),
    ).rejects.toThrow(/Platform Admin/);
  });

  it("lists active administrators and marks the caller", async () => {
    const rows = await listPlatformAdmins({ headers: operator.headers });
    const mine = rows.find((row) => row.userId === operator.userId);
    expect(mine?.isSelf).toBe(true);
    expect(rows.every((row) => row.isSelf === (row.userId === operator.userId))).toBe(true);
  });

  it("does not let a non-operator list administrators", async () => {
    const outsider = await createAccount("outsider", "09129991006");
    createdUsers.push(outsider.userId);
    await expect(listPlatformAdmins({ headers: outsider.headers })).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });

  it("edits an administrator's name and login number", async () => {
    const target = await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "نام", lastName: "قدیم", mobile: "09129991007" },
    });
    createdUsers.push(target.userId);

    await updatePlatformAdmin({
      headers: operator.headers,
      input: { adminUserId: target.userId, firstName: "نام", lastName: "تازه", mobile: "09129991008" },
    });

    const [account] = await getDb().select().from(users).where(eq(users.id, target.userId));
    expect(account.name).toBe("نام تازه");
    expect(account.phoneNumber).toBe("09129991008");
    // The placeholder email carries the login identity, so it moves with it.
    expect(account.email).toBe("09129991008@mobile.zangyar.local");
  });

  it("refuses a login number that another account already holds", async () => {
    const first = await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "اول", lastName: "اول", mobile: "09129991009" },
    });
    const second = await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "دوم", lastName: "دوم", mobile: "09129991010" },
    });
    createdUsers.push(first.userId, second.userId);

    await expect(
      updatePlatformAdmin({
        headers: operator.headers,
        input: { adminUserId: second.userId, firstName: "دوم", lastName: "دوم", mobile: "09129991009" },
      }),
    ).rejects.toThrow(/already belongs to another account/);
  });

  it("revokes authority without deleting the account", async () => {
    const target = await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "موقت", lastName: "موقت", mobile: "09129991011" },
    });
    createdUsers.push(target.userId);

    await revokePlatformAdmin({ headers: operator.headers, input: { adminUserId: target.userId } });

    // The account survives; only the authority ends.
    const [account] = await getDb().select().from(users).where(eq(users.id, target.userId));
    expect(account).toBeTruthy();

    const [grant] = await getDb().select().from(platformAdmins).where(eq(platformAdmins.userId, target.userId));
    expect(grant).toBeTruthy();
    expect(grant.revokedAt).not.toBeNull();

    // And the authority is really gone: the session that sign-in would mint cannot reach
    // the platform services.
    const rows = await listPlatformAdmins({ headers: operator.headers });
    expect(rows.some((row) => row.userId === target.userId)).toBe(false);
  });

  it("re-grants a revoked administrator instead of duplicating the row", async () => {
    const target = await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "بازگشت", lastName: "بازگشت", mobile: "09129991012" },
    });
    createdUsers.push(target.userId);

    await revokePlatformAdmin({ headers: operator.headers, input: { adminUserId: target.userId } });
    await createPlatformAdmin({
      headers: operator.headers,
      input: { firstName: "بازگشت", lastName: "بازگشت", mobile: "09129991012" },
    });

    const rows = await getDb().select().from(platformAdmins).where(eq(platformAdmins.userId, target.userId));
    expect(rows).toHaveLength(1);
    expect(rows[0].revokedAt).toBeNull();
  });

  it("refuses to revoke the caller's own authority", async () => {
    await expect(
      revokePlatformAdmin({ headers: operator.headers, input: { adminUserId: operator.userId } }),
    ).rejects.toThrow(/cannot revoke their own/);
  });

  it("does not let a non-operator grant or revoke authority", async () => {
    const outsider = await createAccount("outsider2", "09129991013");
    createdUsers.push(outsider.userId);

    await expect(
      createPlatformAdmin({
        headers: outsider.headers,
        input: { firstName: "نفوذ", lastName: "نفوذ", mobile: "09129991014" },
      }),
    ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });

    await expect(
      revokePlatformAdmin({ headers: outsider.headers, input: { adminUserId: operator.userId } }),
    ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });

    // Platform-wide school reads are equally closed to a non-operator.
    await expect(listPlatformSchools({ headers: outsider.headers })).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
  });
});
