import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, desc, eq, inArray } from "drizzle-orm";

import type { ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  schoolAcademicYears,
  accounts,
  auditLogs,
  platformAdmins,
  schoolMemberships,
  schoolSettings,
  schools,
  sessions,
  teacherProfiles,
  teacherRegistrations,
  teacherWeeklyHourRequirements,
  users,
} from "@/lib/db/schema";
import { getOtpConfig } from "@/lib/otp/config";
import { listTeachersForContext, getTeacherForContext } from "./queries";
import { teacherListFilterSchema } from "./schema";
import {
  completeTeacherRegistration,
  deleteRegistration,
  registerTeacherMobile,
  registerTeacherMobiles,
  requestTeacherRegistrationCode,
  setTeacherStatus,
  setTeacherWeeklyHours,
  updateRegistrationMobile,
  updateTeacher,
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
const FIXED_CODE = getOtpConfig().fixedCode;

function cookieHeader(response: Response) {
  const responseHeaders = response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = responseHeaders.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  return setCookies.map((value) => value.split(";", 1)[0]).filter(Boolean).join("; ");
}

type Actor = { userId: string; headers: Headers; schoolId: string; membershipId: string };

async function createSchoolAdmin(suffix: string): Promise<Actor> {
  const auth = getAuth();
  const db = getDb();
  const email = `teachers-${suffix}-${crypto.randomUUID()}@example.com`;

  const signUp = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `Admin ${suffix}`, email, password: PASSWORD }),
    }),
  );
  expect(signUp.ok).toBe(true);

  const signIn = await auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    }),
  );
  expect(signIn.ok).toBe(true);
  const body = (await signIn.json()) as { user: { id: string } };

  const [school] = await db
    .insert(schools)
    .values({ slug: `teachers-${suffix}-${crypto.randomUUID().slice(0, 8)}`, name: `School ${suffix}`, status: "ACTIVE" })
    .returning({ id: schools.id });
  await db.insert(schoolSettings).values({ schoolId: school.id }).onConflictDoNothing();
  const [membership] = await db
    .insert(schoolMemberships)
    .values({ schoolId: school.id, userId: body.user.id, role: "SCHOOL_ADMIN", status: "ACTIVE" })
    .returning({ id: schoolMemberships.id });
  // Approval records the teacher's mandatory hours, and hours belong to a year, so
  // every admin's school needs an active one to approve anybody at all.
  await insertSchoolYear({
    schoolId: school.id,
    code: "1405",
    name: "سال تحصیلی ۱۴۰۵",
    startDate: "2026-09-23",
    endDate: "2027-06-21",
    status: "ACTIVE",
  }, db);

  return {
    userId: body.user.id,
    headers: new Headers({ cookie: cookieHeader(signIn) }),
    schoolId: school.id,
    membershipId: membership.id,
  };
}

function asContext(actor: Actor): ActiveSchoolMembership {
  return {
    membershipId: actor.membershipId,
    schoolId: actor.schoolId,
    userId: actor.userId,
    role: "SCHOOL_ADMIN",
    school: { id: actor.schoolId } as ActiveSchoolMembership["school"],
  };
}

/** Registers a number and completes registration, returning the ids involved. */
async function registerAndClaim(actor: Actor, mobile: string, name = { firstName: "زهرا", lastName: "محمدی" }) {
  const registered = await registerTeacherMobile({ headers: actor.headers, input: { mobile } });
  await requestTeacherRegistrationCode({ input: { mobile } });
  const completed = await completeTeacherRegistration({
    input: { mobile, code: FIXED_CODE, password: PASSWORD, confirmPassword: PASSWORD, ...name },
  });
  return { registrationId: registered.registrationId, userId: completed.userId };
}

async function userIdFor(mobile: string) {
  const [user] = await getDb().select({ id: users.id }).from(users).where(eq(users.phoneNumber, mobile));
  return user?.id ?? null;
}

async function deleteSchool(schoolId: string) {
  const db = getDb();
  await db.delete(teacherRegistrations).where(eq(teacherRegistrations.schoolId, schoolId));
  await db.delete(teacherProfiles).where(eq(teacherProfiles.schoolId, schoolId));
  // Hours reference the membership with a restrictive delete, so they go first.
  await db.delete(teacherWeeklyHourRequirements).where(eq(teacherWeeklyHourRequirements.schoolId, schoolId));
  await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolId));
  await db.delete(schoolMemberships).where(eq(schoolMemberships.schoolId, schoolId));
  await db.delete(schoolSettings).where(eq(schoolSettings.schoolId, schoolId));
  await db.delete(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, schoolId));
  await db.delete(schools).where(eq(schools.id, schoolId));
}

async function deleteIdentity(userId: string) {
  const db = getDb();
  await db.delete(auditLogs).where(eq(auditLogs.actorUserId, userId));
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await db.delete(accounts).where(eq(accounts.userId, userId));
  // Hours hang off the membership, which this delete also removes.
  await db.delete(teacherWeeklyHourRequirements).where(
    inArray(
      teacherWeeklyHourRequirements.teacherMembershipId,
      db.select({ id: schoolMemberships.id }).from(schoolMemberships).where(eq(schoolMemberships.userId, userId)),
    ),
  );
  await db.delete(schoolMemberships).where(eq(schoolMemberships.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

describe.skipIf(!canRun)("teacher registration", () => {
  let admin: Actor;
  let otherAdmin: Actor;

  beforeAll(async () => {
    admin = await createSchoolAdmin("primary");
    otherAdmin = await createSchoolAdmin("other");
  });

  afterAll(async () => {
    for (const actor of [admin, otherAdmin]) {
      await deleteSchool(actor.schoolId);
      await deleteIdentity(actor.userId);
    }
  });

  it("authorizes a number without creating an account", async () => {
    const result = await registerTeacherMobile({
      headers: admin.headers,
      input: { mobile: "09123330001" },
    });

    const [registration] = await getDb().select().from(teacherRegistrations).where(eq(teacherRegistrations.id, result.registrationId));
    expect(registration.phoneNumber).toBe("09123330001");
    expect(registration.status).toBe("PENDING");
    expect(registration.membershipId).toBeNull();
    // The row carries no teacher detail at all: only the number the admin is
    // entitled to assert.
    expect(registration).not.toHaveProperty("personnelCode");

    // No identity and no membership exist yet: the admin only authorized a number.
    expect(await userIdFor("09123330001")).toBeNull();
    const memberships = await getDb()
      .select({ id: schoolMemberships.id })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.schoolId, admin.schoolId));
    expect(memberships).toHaveLength(1); // the admin's own
  });

  it("normalizes a localized spelling before storing it", async () => {
    await registerTeacherMobile({ headers: admin.headers, input: { mobile: "+98 912 333 0002" } });
    const rows = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(eq(teacherRegistrations.phoneNumber, "09123330002"));
    expect(rows).toHaveLength(1);
  });

  it("refuses a duplicate live number in the same school", async () => {
    await expect(
      registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330001" } }),
    ).rejects.toThrow("This mobile number is already registered at this school.");
  });

  it("allows the same number to be authorized by a different school", async () => {
    await expect(
      registerTeacherMobile({ headers: otherAdmin.headers, input: { mobile: "09123330001" } }),
    ).resolves.toBeTruthy();
  });

  it("refuses to send a code for a number no school authorized", async () => {
    const result = await requestTeacherRegistrationCode({ input: { mobile: "09123339999" } });
    expect(result.sent).toBe(false);
  });

  it("completes registration, creating one identity pending approval", async () => {
    const registered = await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330003" } });
    expect((await requestTeacherRegistrationCode({ input: { mobile: "09123330003" } })).sent).toBe(true);

    const completed = await completeTeacherRegistration({
      input: { mobile: "09123330003", code: FIXED_CODE, firstName: "مریم", lastName: "رضایی", password: PASSWORD, confirmPassword: PASSWORD },
    });

    const db = getDb();
    const [user] = await db.select().from(users).where(eq(users.phoneNumber, "09123330003"));
    expect(user.id).toBe(completed.userId);
    expect(user.name).toBe("مریم رضایی");
    // The number was proven by the code, so it is verified.
    expect(user.phoneNumberVerified).toBe(true);

    const [membership] = await db
      .select()
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, user.id), eq(schoolMemberships.schoolId, admin.schoolId)));
    expect(membership.role).toBe("TEACHER");
    // Access is not granted by registering.
    expect(membership.status).toBe("PENDING_ADMIN_APPROVAL");

    const [profile] = await db.select().from(teacherProfiles).where(eq(teacherProfiles.membershipId, membership.id));
    expect(profile.firstName).toBe("مریم");
    expect(profile.personnelCode).toBeNull();

    const [registration] = await db.select().from(teacherRegistrations).where(eq(teacherRegistrations.id, registered.registrationId));
    expect(registration.status).toBe("CLAIMED");
    expect(registration.membershipId).toBe(membership.id);
  });

  it("stores the password hashed on the identity it created", async () => {
    const userId = (await userIdFor("09123330003"))!;
    const [credential] = await getDb()
      .select({ password: accounts.password })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "credential")));
    expect(credential.password).toBeTruthy();
    expect(credential.password).not.toBe(PASSWORD);
    expect(credential.password!.length).toBeGreaterThan(40);
  });

  it("grants no platform privilege", async () => {
    const userId = (await userIdFor("09123330003"))!;
    const rows = await getDb().select().from(platformAdmins).where(eq(platformAdmins.userId, userId));
    expect(rows).toHaveLength(0);
  });

  it("refuses registration with a wrong code and leaves nothing behind", async () => {
    await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330004" } });
    await requestTeacherRegistrationCode({ input: { mobile: "09123330004" } });

    await expect(
      completeTeacherRegistration({
        input: { mobile: "09123330004", code: "000000", firstName: "کاوه", lastName: "امیری", password: PASSWORD, confirmPassword: PASSWORD },
      }),
    ).rejects.toThrow("The verification code is invalid or has expired.");

    // A failed attempt must not create an identity.
    expect(await userIdFor("09123330004")).toBeNull();
  });

  it("refuses completion for a number with no authorization, even with a valid code", async () => {
    // A code issued for a number is not itself authorization.
    await expect(
      completeTeacherRegistration({
        input: { mobile: "09123339998", code: FIXED_CODE, firstName: "بدون", lastName: "مجوز", password: PASSWORD, confirmPassword: PASSWORD },
      }),
    ).rejects.toThrow("The verification code is invalid or has expired.");
  });

  it("creates one identity with a membership per authorizing school", async () => {
    const mobile = "09123330005";
    await registerTeacherMobile({ headers: admin.headers, input: { mobile } });
    await registerTeacherMobile({ headers: otherAdmin.headers, input: { mobile } });
    await requestTeacherRegistrationCode({ input: { mobile } });
    const completed = await completeTeacherRegistration({
      input: { mobile, code: FIXED_CODE, firstName: "سمیرا", lastName: "کوهستانی", password: PASSWORD, confirmPassword: PASSWORD },
    });

    // One identity...
    const identities = await getDb().select({ id: users.id }).from(users).where(eq(users.phoneNumber, mobile));
    expect(identities).toHaveLength(1);
    expect(identities[0].id).toBe(completed.userId);
    expect(new Set(completed.schoolNames)).toEqual(new Set(["School primary", "School other"]));

    // ...and a pending membership at each authorizing school.
    const memberships = await getDb()
      .select({ schoolId: schoolMemberships.schoolId, role: schoolMemberships.role, status: schoolMemberships.status })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.userId, completed.userId));
    expect(memberships).toHaveLength(2);
    for (const membership of memberships) {
      expect(membership.role).toBe("TEACHER");
      expect(membership.status).toBe("PENDING_ADMIN_APPROVAL");
    }
  });

  it("approves a registered teacher, granting access", async () => {
    const userId = (await userIdFor("09123330003"))!;
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));

    const result = await setTeacherStatus({ headers: admin.headers, input: { registrationId: registration.id, status: "ACTIVE", requiredWeeklyHours: 18 } });
    expect(result.decision).toBe("APPROVED");

    const [membership] = await getDb()
      .select({ status: schoolMemberships.status })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));
    expect(membership.status).toBe("ACTIVE");
  });

  it("refuses to approve an already-approved teacher", async () => {
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));

    // Approval and activation are one transition, so activating an already-active
    // teacher is the same illegal move as approving them twice.
    await expect(
      setTeacherStatus({ headers: admin.headers, input: { registrationId: registration.id, status: "ACTIVE", requiredWeeklyHours: 18 } }),
    ).rejects.toThrow("Invalid teacher status transition: ACTIVE to ACTIVE.");
  });

  it("refuses to approve a registration that has not been claimed", async () => {
    const registered = await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330006" } });
    await expect(
      setTeacherStatus({ headers: admin.headers, input: { registrationId: registered.registrationId, status: "ACTIVE", requiredWeeklyHours: 18 } }),
    ).rejects.toThrow("This teacher has not registered yet.");
  });

  it("rejects a registration without granting access", async () => {
    const { registrationId, userId } = await registerAndClaim(admin, "09123330007", { firstName: "نازنین", lastName: "احمدی" });

    const result = await setTeacherStatus({ headers: admin.headers, input: { registrationId, status: "REJECTED" } });
    expect(result.decision).toBe("REJECTED");

    const [membership] = await getDb()
      .select({ status: schoolMemberships.status })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));
    expect(membership.status).toBe("REJECTED");
  });

  it("re-admits a rejected teacher by approving them", async () => {
    const userId = (await userIdFor("09123330007"))!;
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330007")));

    // Undoing a rejection is the approval transition, not a separate workflow.
    const result = await setTeacherStatus({ headers: admin.headers, input: { registrationId: registration.id, status: "ACTIVE", requiredWeeklyHours: 18 } });
    expect(result.decision).toBe("APPROVED");

    const [membership] = await getDb()
      .select({ status: schoolMemberships.status })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));
    expect(membership.status).toBe("ACTIVE");
  });

  it("deactivates and reactivates an approved teacher", async () => {
    const userId = (await userIdFor("09123330003"))!;
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));

    const deactivated = await setTeacherStatus({ headers: admin.headers, input: { registrationId: registration.id, status: "SUSPENDED" } });
    expect(deactivated.decision).toBe("DEACTIVATED");
    let [membership] = await getDb()
      .select({ status: schoolMemberships.status, suspendedAt: schoolMemberships.suspendedAt })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));
    expect(membership.status).toBe("SUSPENDED");
    expect(membership.suspendedAt).toBeTruthy();

    // No figure is supplied: reactivation keeps the hours recorded at approval, so
    // the transition must succeed without asking for them again.
    const reactivated = await setTeacherStatus({ headers: admin.headers, input: { registrationId: registration.id, status: "ACTIVE" } });
    expect(reactivated.decision).toBe("REACTIVATED");
    [membership] = await getDb()
      .select({ status: schoolMemberships.status, suspendedAt: schoolMemberships.suspendedAt })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));
    expect(membership.status).toBe("ACTIVE");
    expect(membership.suspendedAt).toBeNull();
  });

  it("refuses a status change the transition matrix does not allow", async () => {
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));

    // An active teacher cannot be rejected: rejection is a decision about a
    // registration, and there is a separate deactivation for ending access.
    await expect(
      setTeacherStatus({ headers: admin.headers, input: { registrationId: registration.id, status: "REJECTED" } }),
    ).rejects.toThrow("Invalid teacher status transition: ACTIVE to REJECTED.");
  });

  it("records the decision on the audit trail", async () => {
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330007")));

    // Every transition writes the same action, so the interesting content is the
    // decision and the status pair it moved between.
    const events = await getDb()
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.schoolId, admin.schoolId), eq(auditLogs.action, "TEACHER_STATUS_CHANGED")));

    expect(events.map((event) => event.metadata)).toContainEqual(
      expect.objectContaining({ decision: "APPROVED", from: "REJECTED", to: "ACTIVE" }),
    );
    expect(registration.id).toBeTruthy();
  });

  it("corrects a mobile number before registration", async () => {
    const registered = await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330008" } });
    await updateRegistrationMobile({ headers: admin.headers, input: { registrationId: registered.registrationId, mobile: "09123330009" } });

    const [registration] = await getDb().select().from(teacherRegistrations).where(eq(teacherRegistrations.id, registered.registrationId));
    expect(registration.phoneNumber).toBe("09123330009");
  });

  it("refuses to correct the mobile number once registered", async () => {
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));

    await expect(
      updateRegistrationMobile({ headers: admin.headers, input: { registrationId: registration.id, mobile: "09123330111" } }),
    ).rejects.toThrow("A registered teacher's mobile number cannot be changed here.");
  });

  it("deletes an unclaimed registration but refuses once claimed", async () => {
    const db = getDb();
    const countMemberships = async () =>
      (await db.select({ id: schoolMemberships.id }).from(schoolMemberships).where(eq(schoolMemberships.schoolId, admin.schoolId))).length;
    const countProfiles = async () =>
      (await db.select({ id: teacherProfiles.id }).from(teacherProfiles).where(eq(teacherProfiles.schoolId, admin.schoolId))).length;

    const unclaimed = await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330010" } });
    const membershipsBefore = await countMemberships();
    const profilesBefore = await countProfiles();

    await deleteRegistration({ headers: admin.headers, input: { registrationId: unclaimed.registrationId } });

    // The row is gone, not flagged: the record was the admin's own assertion about
    // a number nobody had claimed.
    const remaining = await db.select({ id: teacherRegistrations.id }).from(teacherRegistrations).where(eq(teacherRegistrations.id, unclaimed.registrationId));
    expect(remaining).toHaveLength(0);

    // Nothing was orphaned or destroyed: an unclaimed row has no membership and no
    // profile, so no other teacher's rows moved either.
    expect(await countMemberships()).toBe(membershipsBefore);
    expect(await countProfiles()).toBe(profilesBefore);

    // The withdrawal is still on the audit trail, which is now the only record of
    // it — the creation event for the same id survives alongside it.
    const events = await db
      .select({ action: auditLogs.action, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.schoolId, admin.schoolId), eq(auditLogs.entityId, unclaimed.registrationId)));
    const deletion = events.find((event) => event.action === "TEACHER_REGISTRATION_DELETED");
    expect(deletion?.metadata).toMatchObject({ mobileLastFour: "0010" });
    expect(events.map((event) => event.action)).toContain("TEACHER_REGISTRATION_CREATED");

    // A deleted number can be authorized again.
    await expect(registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330010" } })).resolves.toBeTruthy();

    const [claimed] = await db
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));
    await expect(
      deleteRegistration({ headers: admin.headers, input: { registrationId: claimed.id } }),
    ).rejects.toThrow("A registered teacher cannot be deleted here. Deactivate them instead.");
  });

  it("shows a teacher added to the school through the platform's member form", async () => {
    // The reported defect: adding an existing account as a TEACHER membership wrote only the
    // membership, while every teacher surface is anchored on a registration row. The teacher
    // existed in the database and was invisible in the list.
    const mobile = "09123330120";
    const [account] = await getDb()
      .insert(users)
      .values({ id: crypto.randomUUID(), name: "مریم صادقی", firstName: "مریم", lastName: "صادقی", email: `added-${crypto.randomUUID()}@example.com`, phoneNumber: mobile, phoneNumberVerified: true })
      .returning({ id: users.id });

    // A separate operator, because a school admin cannot hold platform authority (ADR-064).
    // Signed in the way the other suites do, so `requirePlatformAdmin` sees a real session.
    const operatorMobile = "09123330121";
    const auth = getAuth();
    const operatorEmail = `operator-${crypto.randomUUID()}@example.com`;
    const signUp = await auth.handler(
      new Request(`${BASE_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "اپراتور سکو", email: operatorEmail, password: PASSWORD }),
      }),
    );
    expect(signUp.ok).toBe(true);
    const operatorCreated = (await signUp.json()) as { user: { id: string } };
    await getDb().update(users).set({ phoneNumber: operatorMobile, phoneNumberVerified: true }).where(eq(users.id, operatorCreated.user.id));
    await getDb().insert(platformAdmins).values({ userId: operatorCreated.user.id });

    const operatorSignIn = await auth.handler(
      new Request(`${BASE_URL}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: operatorEmail, password: PASSWORD }),
      }),
    );
    expect(operatorSignIn.ok).toBe(true);
    const operatorHeaders = new Headers({ cookie: cookieHeader(operatorSignIn) });

    const { addPlatformSchoolMembership } = await import("@/features/schools/services");
    await addPlatformSchoolMembership({ headers: operatorHeaders, input: { schoolId: admin.schoolId, mobile, role: "TEACHER" } });

    // One identity, not two.
    const identities = await getDb().select({ id: users.id }).from(users).where(eq(users.phoneNumber, mobile));
    expect(identities).toHaveLength(1);
    expect(identities[0].id).toBe(account.id);

    // It appears in the list, with the person's name, as an approved teacher.
    const rows = await listTeachersForContext(asContext(admin), teacherListFilterSchema.parse({ mobile, pageSize: 100 }));
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].firstName).toBe("مریم");
    expect(rows.rows[0].lastName).toBe("صادقی");
    // Access is granted by the membership; the obligation is still outstanding, which is
    // the same state an approved-but-unconfigured teacher is in.
    expect(rows.rows[0].displayStatus).toBe("AWAITING_HOURS");
    expect(rows.rows[0].membershipStatus).toBe("ACTIVE");
  });

  it("lists every authorized number and filters by status", async () => {
    const context = asContext(admin);

    const all = await listTeachersForContext(context, teacherListFilterSchema.parse({ pageSize: 100 }));
    expect(all.rows.length).toBeGreaterThan(0);
    // Every row belongs to this school.
    const schoolRegistrations = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(eq(teacherRegistrations.schoolId, admin.schoolId));
    expect(all.total).toBe(schoolRegistrations.length);

    const pending = await listTeachersForContext(context, teacherListFilterSchema.parse({ status: "PENDING_REGISTRATION", pageSize: 100 }));
    for (const row of pending.rows) expect(row.displayStatus).toBe("PENDING_REGISTRATION");
    expect(pending.rows.length).toBeGreaterThan(0);

    const active = await listTeachersForContext(context, teacherListFilterSchema.parse({ status: "ACTIVE", pageSize: 100 }));
    for (const row of active.rows) {
      expect(row.displayStatus).toBe("ACTIVE");
      expect(row.membershipStatus).toBe("ACTIVE");
    }
  });

  it("shows an unregistered row with no name and no verification state", async () => {
    const context = asContext(admin);
    const rows = await listTeachersForContext(context, teacherListFilterSchema.parse({ mobile: "09123330009", pageSize: 100 }));
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].firstName).toBeNull();
    expect(rows.rows[0].mobileVerified).toBeNull();
    expect(rows.rows[0].displayStatus).toBe("PENDING_REGISTRATION");
  });

  it("keeps an unknown account at pending registration, with no name shown", async () => {
    // The account exists but has never completed a teacher registration anywhere, so there
    // is no name the platform is entitled to show and nothing to admit directly.
    const mobile = "09123330111";
    const [existing] = await getDb()
      .insert(users)
      .values({ id: crypto.randomUUID(), name: "سارا احمدی", email: `known-${crypto.randomUUID()}@example.com`, phoneNumber: mobile, phoneNumberVerified: true })
      .returning({ id: users.id });

    const registered = await registerTeacherMobile({ headers: admin.headers, input: { mobile } });
    expect(registered.knownTeacher).toBe(false);

    const rows = await listTeachersForContext(asContext(admin), teacherListFilterSchema.parse({ mobile, pageSize: 100 }));
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].firstName).toBeNull();
    expect(rows.rows[0].displayStatus).toBe("PENDING_REGISTRATION");

    // No membership, no duplicate identity.
    const memberships = await getDb().select({ id: schoolMemberships.id }).from(schoolMemberships).where(eq(schoolMemberships.userId, existing.id));
    expect(memberships).toHaveLength(0);
    const identities = await getDb().select({ id: users.id }).from(users).where(eq(users.phoneNumber, mobile));
    expect(identities).toHaveLength(1);
  });

  it("admits an already-registered teacher directly, pending approval, without asking them to register again", async () => {
    const mobile = "09123330112";
    const [existing] = await getDb()
      .insert(users)
      .values({ id: crypto.randomUUID(), name: "بهروز کاظمی", email: `known-batch-${crypto.randomUUID()}@example.com`, phoneNumber: mobile, phoneNumberVerified: true })
      .returning({ id: users.id });

    // A completed registration at the other school: an active membership and a profile.
    const [otherMembership] = await getDb()
      .insert(schoolMemberships)
      .values({ schoolId: otherAdmin.schoolId, userId: existing.id, role: "TEACHER", status: "ACTIVE" })
      .returning({ id: schoolMemberships.id });
    await getDb().insert(teacherProfiles).values({
      schoolId: otherAdmin.schoolId,
      membershipId: otherMembership.id,
      firstName: "بهروز",
      lastName: "کاظمی",
      personnelCode: "7712",
    });

    const registered = await registerTeacherMobile({ headers: admin.headers, input: { mobile } });
    expect(registered.knownTeacher).toBe(true);

    // No second identity, and this school's own membership starts pending approval.
    const identities = await getDb().select({ id: users.id }).from(users).where(eq(users.phoneNumber, mobile));
    expect(identities).toHaveLength(1);
    const [membership] = await getDb()
      .select()
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, existing.id), eq(schoolMemberships.schoolId, admin.schoolId)));
    expect(membership.role).toBe("TEACHER");
    expect(membership.status).toBe("PENDING_ADMIN_APPROVAL");

    // Their existing membership at the other school is untouched.
    const [stillOther] = await getDb().select().from(schoolMemberships).where(eq(schoolMemberships.id, otherMembership.id));
    expect(stillOther.status).toBe("ACTIVE");

    // The list shows the name they supplied and reports pending approval, not pending
    // registration — there is nothing left for them to register.
    const rows = await listTeachersForContext(asContext(admin), teacherListFilterSchema.parse({ mobile, pageSize: 100 }));
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].firstName).toBe("بهروز");
    expect(rows.rows[0].lastName).toBe("کاظمی");
    expect(rows.rows[0].displayStatus).toBe("PENDING_ADMIN_APPROVAL");
    expect(rows.rows[0].mobileVerified).toBe(true);
  });

  it("admits a known teacher in a batch and leaves unknown numbers awaiting registration", async () => {
    const knownMobile = "09123330115";
    const [existing] = await getDb()
      .insert(users)
      .values({ id: crypto.randomUUID(), name: "نسرین اکبری", email: `known-batch2-${crypto.randomUUID()}@example.com`, phoneNumber: knownMobile, phoneNumberVerified: true })
      .returning({ id: users.id });
    const [otherMembership] = await getDb()
      .insert(schoolMemberships)
      .values({ schoolId: otherAdmin.schoolId, userId: existing.id, role: "TEACHER", status: "ACTIVE" })
      .returning({ id: schoolMemberships.id });
    await getDb().insert(teacherProfiles).values({
      schoolId: otherAdmin.schoolId,
      membershipId: otherMembership.id,
      firstName: "نسرین",
      lastName: "اکبری",
    });

    const outcome = await registerTeacherMobiles({ headers: admin.headers, input: { mobiles: `${knownMobile} 09123330116` } });
    expect(outcome.added).toHaveLength(2);
    expect(outcome.added.find((entry) => entry.mobile === knownMobile)?.admittedTeacher).toBe(true);
    expect(outcome.added.find((entry) => entry.mobile === "09123330116")?.admittedTeacher).toBe(false);

    const identities = await getDb().select({ id: users.id }).from(users).where(eq(users.phoneNumber, knownMobile));
    expect(identities).toHaveLength(1);
  });

  it("completes registration for an existing account without duplicating it or touching another school", async () => {
    // An account that already exists — it belongs to the other school as a teacher — and
    // whose number this school now authorizes. Registration must reuse that identity, add
    // a pending membership here, and leave the other school's membership as it was.
    const mobile = "09123330114";
    const auth = getAuth();
    const email = `known-teacher-${crypto.randomUUID()}@example.com`;
    const signUp = await auth.handler(
      new Request(`${BASE_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "لیلا صادقی", email, password: PASSWORD }),
      }),
    );
    expect(signUp.ok).toBe(true);
    const created = (await signUp.json()) as { user: { id: string } };
    await getDb().update(users).set({ phoneNumber: mobile, phoneNumberVerified: true }).where(eq(users.id, created.user.id));

    await getDb()
      .insert(schoolMemberships)
      .values({ schoolId: otherAdmin.schoolId, userId: created.user.id, role: "TEACHER", status: "ACTIVE" });

    await registerTeacherMobile({ headers: admin.headers, input: { mobile } });
    await requestTeacherRegistrationCode({ input: { mobile } });
    const completion = await completeTeacherRegistration({
      input: { mobile, code: FIXED_CODE, firstName: "لیلا", lastName: "صادقی", password: PASSWORD, confirmPassword: PASSWORD },
    });

    // One identity, reused rather than duplicated.
    expect(completion.userId).toBe(created.user.id);
    expect(completion.alreadyRegistered).toBe(true);
    const identities = await getDb().select({ id: users.id }).from(users).where(eq(users.phoneNumber, mobile));
    expect(identities).toHaveLength(1);

    const memberships = await getDb()
      .select({ schoolId: schoolMemberships.schoolId, status: schoolMemberships.status, role: schoolMemberships.role })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.userId, created.user.id));

    // The original school's active membership is untouched...
    const atOther = memberships.find((membership) => membership.schoolId === otherAdmin.schoolId);
    expect(atOther).toEqual({ schoolId: otherAdmin.schoolId, status: "ACTIVE", role: "TEACHER" });

    // ...and this school's is new and awaiting approval, granting no access yet.
    const atAdmin = memberships.find((membership) => membership.schoolId === admin.schoolId);
    expect(atAdmin).toEqual({ schoolId: admin.schoolId, status: "PENDING_ADMIN_APPROVAL", role: "TEACHER" });

    // Both schools see the person by name; this one still reports them as awaiting approval.
    const rows = await listTeachersForContext(asContext(admin), teacherListFilterSchema.parse({ mobile, pageSize: 100 }));
    expect(rows.rows[0].firstName).toBe("لیلا");
    expect(rows.rows[0].displayStatus).toBe("PENDING_ADMIN_APPROVAL");
  });

  it("searches by name, mobile, and personnel code", async () => {
    const context = asContext(admin);

    const byName = await listTeachersForContext(context, teacherListFilterSchema.parse({ name: "کوهستانی", pageSize: 100 }));
    expect(byName.rows.map((row) => row.phoneNumber)).toContain("09123330005");

    const byMobile = await listTeachersForContext(context, teacherListFilterSchema.parse({ mobile: "09123330009", pageSize: 100 }));
    expect(byMobile.rows).toHaveLength(1);

    await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330012" } });
    await requestTeacherRegistrationCode({ input: { mobile: "09123330012" } });
    await completeTeacherRegistration({
      // A personnel code is digits only, so a code written with a prefix reaches storage as
      // its digits — and a search for those digits is what finds the row.
      input: { mobile: "09123330012", code: FIXED_CODE, firstName: "پریسا", lastName: "شریفی", personnelCode: "۱۲۳۴۵", password: PASSWORD, confirmPassword: PASSWORD },
    });
    const byCode = await listTeachersForContext(context, teacherListFilterSchema.parse({ personnelCode: "12345", pageSize: 100 }));
    expect(byCode.rows.map((row) => row.phoneNumber)).toContain("09123330012");
  });

  it("stores the personnel code the teacher supplied on their profile, as digits", async () => {
    const userId = (await userIdFor("09123330012"))!;
    const [profile] = await getDb()
      .select({ personnelCode: teacherProfiles.personnelCode })
      .from(teacherProfiles)
      .innerJoin(schoolMemberships, eq(schoolMemberships.id, teacherProfiles.membershipId))
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));

    expect(profile.personnelCode).toBe("12345");
  });

  it("registers without a personnel code when the school issues none", async () => {
    const { registrationId, userId } = await registerAndClaim(admin, "09123330013", { firstName: "حسن", lastName: "نوری" });

    const [profile] = await getDb()
      .select({ personnelCode: teacherProfiles.personnelCode })
      .from(teacherProfiles)
      .innerJoin(schoolMemberships, eq(schoolMemberships.id, teacherProfiles.membershipId))
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));

    expect(profile.personnelCode).toBeNull();
    expect(registrationId).toBeTruthy();
  });

  it("updates the teacher's details and the account name together", async () => {
    const userId = (await userIdFor("09123330003"))!;
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));

    await updateTeacher({
      headers: admin.headers,
      // Correcting the code to an ASCII spelling: the field is digits-only, and an admin's
      // correction is normalized through the same rule as the teacher's own entry.
      input: { registrationId: registration.id, firstName: "مریم", lastName: "رضایی‌نژاد", personnelCode: "900" },
    });

    const [user] = await getDb().select({ name: users.name }).from(users).where(eq(users.id, userId));
    expect(user.name).toBe("مریم رضایی‌نژاد");
    const [profile] = await getDb()
      .select({ lastName: teacherProfiles.lastName, personnelCode: teacherProfiles.personnelCode })
      .from(teacherProfiles)
      .where(eq(teacherProfiles.membershipId, (await getDb().select({ id: schoolMemberships.id }).from(schoolMemberships).where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId))))[0].id));
    expect(profile.lastName).toBe("رضایی‌نژاد");
    expect(profile.personnelCode).toBe("900");
  });

  it("keeps registrations isolated between tenants", async () => {
    const [foreign] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(eq(teacherRegistrations.schoolId, otherAdmin.schoolId))
      .limit(1);

    // Another school's registration is invisible, and cannot be acted on.
    expect(await getTeacherForContext(asContext(admin), foreign.id)).toBeNull();
    await expect(
      setTeacherStatus({ headers: admin.headers, input: { registrationId: foreign.id, status: "ACTIVE", requiredWeeklyHours: 18 } }),
    ).rejects.toThrow("This teacher has not registered yet.");
    // Nor can it be deleted: the row is resolved through the acting admin's school.
    await expect(
      deleteRegistration({ headers: admin.headers, input: { registrationId: foreign.id } }),
    ).rejects.toThrow("Teacher registration not found.");
  });

  it("cannot insert a registration pointing at another school's membership", async () => {
    // The composite foreign key is what prevents this, not application code.
    await expect(
      getDb().insert(teacherRegistrations).values({
        schoolId: admin.schoolId,
        phoneNumber: "09123339990",
        status: "CLAIMED",
        membershipId: (await getDb().select({ id: schoolMemberships.id }).from(schoolMemberships).where(eq(schoolMemberships.schoolId, otherAdmin.schoolId)).limit(1))[0].id,
        createdByUserId: admin.userId,
      }),
    ).rejects.toThrow();
  });

  it("records the mandatory weekly hours as part of approval", async () => {
    const userId = (await userIdFor("09123330003"))!;
    const [membership] = await getDb()
      .select({ id: schoolMemberships.id })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.schoolId, admin.schoolId)));

    const [requirement] = await getDb()
      .select({ requiredWeeklyHours: teacherWeeklyHourRequirements.requiredWeeklyHours })
      .from(teacherWeeklyHourRequirements)
      .where(and(
        eq(teacherWeeklyHourRequirements.schoolId, admin.schoolId),
        eq(teacherWeeklyHourRequirements.teacherMembershipId, membership.id),
      ));
    // Approval and the obligation are one decision, so the figure the dialog asked
    // for is on file the moment the teacher is active.
    expect(requirement?.requiredWeeklyHours).toBe(18);
  });

  it("refuses approval when no hours are supplied for a teacher who has none", async () => {
    const { registrationId } = await registerAndClaim(admin, "09123330101", { firstName: "سمیرا", lastName: "کریمی" });

    await expect(
      setTeacherStatus({ headers: admin.headers, input: { registrationId, status: "ACTIVE" } }),
    ).rejects.toThrow("ساعت موظفی");

    // The membership must be untouched: a refused approval cannot half-apply.
    const [registration] = await getDb()
      .select({ membershipId: teacherRegistrations.membershipId })
      .from(teacherRegistrations)
      .where(eq(teacherRegistrations.id, registrationId));
    const [membership] = await getDb()
      .select({ status: schoolMemberships.status })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.id, registration.membershipId!));
    expect(membership.status).toBe("PENDING_ADMIN_APPROVAL");
  });

  it("reports an active teacher with no recorded hours as awaiting hours, not active", async () => {
    // A teacher approved before the hours rule existed: active, unconfigured. This
    // is the state the school is migrating out of, so it has to be visible.
    const { registrationId, userId } = await registerAndClaim(admin, "09123330102", { firstName: "مینا", lastName: "رستمی" });
    const [registration] = await getDb()
      .select({ membershipId: teacherRegistrations.membershipId })
      .from(teacherRegistrations)
      .where(eq(teacherRegistrations.id, registrationId));
    await getDb()
      .update(schoolMemberships)
      .set({ status: "ACTIVE" })
      .where(eq(schoolMemberships.id, registration.membershipId!));

    const detail = await getTeacherForContext(asContext(admin), registrationId);
    expect(detail?.membershipStatus).toBe("ACTIVE");
    expect(detail?.displayStatus).toBe("AWAITING_HOURS");
    expect(detail?.schedulable).toBe(false);

    // Setting the figure lifts the block without touching access.
    await setTeacherWeeklyHours({ headers: admin.headers, input: { registrationId, requiredWeeklyHours: 12 } });
    const updated = await getTeacherForContext(asContext(admin), registrationId);
    expect(updated?.displayStatus).toBe("ACTIVE");
    expect(updated?.schedulable).toBe(true);
    expect(updated?.requiredWeeklyHours).toBe(12);

    // Still the same membership and the same account: the edit was about a number.
    const [membership] = await getDb()
      .select({ status: schoolMemberships.status })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.id, registration.membershipId!));
    expect(membership.status).toBe("ACTIVE");
    expect(userId).toBeDefined();
  });

  it("filters by awaiting-hours and active as separate states", async () => {
    const context = asContext(admin);
    const awaiting = await listTeachersForContext(context, teacherListFilterSchema.parse({ status: "AWAITING_HOURS", pageSize: 100 }));
    const active = await listTeachersForContext(context, teacherListFilterSchema.parse({ status: "ACTIVE", pageSize: 100 }));

    // Every awaiting-hours row is active-but-unconfigured, and no row is both.
    expect(awaiting.rows.every((row) => row.membershipStatus === "ACTIVE" && !row.schedulable)).toBe(true);
    expect(active.rows.every((row) => row.membershipStatus === "ACTIVE" && row.schedulable)).toBe(true);
    const awaitingIds = new Set(awaiting.rows.map((row) => row.registrationId));
    expect(active.rows.some((row) => awaitingIds.has(row.registrationId))).toBe(false);
  });

  it("refuses to record hours for a teacher who has not registered", async () => {
    const pending = await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09123330103" } });
    await expect(
      setTeacherWeeklyHours({ headers: admin.headers, input: { registrationId: pending.registrationId, requiredWeeklyHours: 16 } }),
    ).rejects.toThrow("This teacher has not registered yet.");
  });

  it("refuses hours edits from another school's admin", async () => {
    const [registration] = await getDb()
      .select({ id: teacherRegistrations.id })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), eq(teacherRegistrations.phoneNumber, "09123330003")));

    // The registration is resolved through the acting admin's own school, so a
    // foreign admin cannot reach it even with the correct id.
    await expect(
      setTeacherWeeklyHours({ headers: otherAdmin.headers, input: { registrationId: registration.id, requiredWeeklyHours: 40 } }),
    ).rejects.toThrow("This teacher has not registered yet.");
  });
});

/**
 * Bulk authorization, which is the one path where a refusal is per-entry rather than
 * per-request.
 *
 * The claim being tested is not "valid numbers are written" — the single-number service
 * already does that — but that a batch containing junk still writes what it can, and that
 * each entry the caller dropped is reported with the reason that makes it actionable. A
 * regression here is silent: the administrator would see a success message and a smaller
 * list than they pasted.
 */
describe.skipIf(!canRun)("bulk teacher registration", () => {
  let admin: Actor;
  let otherAdmin: Actor;

  beforeAll(async () => {
    admin = await createSchoolAdmin("bulk");
    otherAdmin = await createSchoolAdmin("bulkother");
  });

  afterAll(async () => {
    for (const actor of [admin, otherAdmin]) {
      await deleteSchool(actor.schoolId);
      await deleteIdentity(actor.userId);
    }
  });

  it("writes the valid entries and reports each refusal with its reason", async () => {
    // Authorized singly first, so the batch has a genuinely already-registered number to
    // meet — one belonging to *this* school, since that is what the third check is about.
    await registerTeacherMobile({ headers: admin.headers, input: { mobile: "09124440003" } });

    const outcome = await registerTeacherMobiles({
      headers: admin.headers,
      // Two good numbers, one that is not a mobile, one repeated inside the batch, and
      // one already authorized at this school.
      input: { mobiles: "09124440001, 02123456789, 09124440001, 09124440002, 09124440003" },
    });

    expect(outcome.added.map((entry) => entry.mobile).sort()).toEqual(["09124440001", "09124440002"]);
    expect(outcome.rejected).toHaveLength(3);
    expect(outcome.rejected.map((entry) => entry.reason)).toEqual(["INVALID", "DUPLICATE_IN_BATCH", "ALREADY_REGISTERED"]);
    // Each refusal quotes what was typed, because the administrator has to find it in
    // whatever they pasted from.
    expect(outcome.rejected[0].raw).toBe("02123456789");

    // The rows really exist, rather than only being reported as added.
    const stored = await getDb()
      .select({ phoneNumber: teacherRegistrations.phoneNumber })
      .from(teacherRegistrations)
      .where(and(eq(teacherRegistrations.schoolId, admin.schoolId), inArray(teacherRegistrations.phoneNumber, ["09124440001", "09124440002"])));
    expect(stored).toHaveLength(2);
  });

  it("does not let one bad entry cost the rest of the batch", async () => {
    const outcome = await registerTeacherMobiles({
      headers: admin.headers,
      input: { mobiles: "not-a-number, 09124440010, also-not-one" },
    });
    expect(outcome.added.map((entry) => entry.mobile)).toEqual(["09124440010"]);
    expect(outcome.rejected).toHaveLength(2);
  });

  it("keeps a batch scoped to the acting school, so one school's numbers do not block another's", async () => {
    // The same number is authorized at both schools: a teacher may legitimately be on
    // two schools' lists, so `ALREADY_REGISTERED` is a statement about *this* school.
    const outcome = await registerTeacherMobiles({ headers: otherAdmin.headers, input: { mobiles: "09124440001" } });
    expect(outcome.added.map((entry) => entry.mobile)).toEqual(["09124440001"]);
    expect(outcome.rejected).toHaveLength(0);
  });

  it("records the batch on the audit trail once, with both counts", async () => {
    const outcome = await registerTeacherMobiles({ headers: admin.headers, input: { mobiles: "09124440020, bogus" } });
    expect(outcome.added).toHaveLength(1);

    const [event] = await getDb()
      .select({ action: auditLogs.action, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.schoolId, admin.schoolId), eq(auditLogs.action, "TEACHER_REGISTRATIONS_BULK_CREATED")))
      // Ordered, because several batches have written this event at this school and an
      // unordered `limit(1)` would assert against whichever row the planner returned.
      .orderBy(desc(auditLogs.occurredAt))
      .limit(1);
    expect(event.action).toBe("TEACHER_REGISTRATIONS_BULK_CREATED");
    expect(event.metadata).toMatchObject({ added: 1, rejected: 1 });
  });

  it("writes nothing when no entry survives", async () => {
    const outcome = await registerTeacherMobiles({ headers: admin.headers, input: { mobiles: "12345, abcdef" } });
    expect(outcome.added).toHaveLength(0);
    expect(outcome.rejected).toHaveLength(2);

    // Nothing was written, and no audit event claims otherwise.
    const events = await getDb()
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.schoolId, admin.schoolId), eq(auditLogs.action, "TEACHER_REGISTRATIONS_BULK_CREATED")));
    // The three earlier batches each wrote one; this one must not have added a fourth.
    expect(events).toHaveLength(3);
  });

  it("refuses a batch from an account with no school-admin access", async () => {
    const unauthenticated = new Headers();
    await expect(
      registerTeacherMobiles({ headers: unauthenticated, input: { mobiles: "09124440099" } }),
    ).rejects.toThrow();
  });
});
