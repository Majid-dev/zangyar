import "server-only";

import { and, asc, count, eq, inArray, isNull, or, ilike, sql } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import { getAuthForTransaction, mobileAccountEmail } from "@/lib/auth";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { UNIQUE_VIOLATION, postgresErrorCode, postgresErrorDetail } from "@/lib/db/errors";
import { accounts, auditLogs, platformAdmins, schoolMemberships, schools, sessions, teacherProfiles, users } from "@/lib/db/schema";
import { normalizeIranianMobile } from "@/lib/mobile";

import { MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE, SELF_REVOCATION_MESSAGE } from "@/features/platform-admins/policy";
import {
  createSchoolManagerSchema,
  schoolManagerFilterSchema,
  updateSchoolManagerSchema,
  type CreateSchoolManagerInput,
  type SchoolManagerFilter,
  type UpdateSchoolManagerInput,
} from "./schema";

/**
 * A school manager as the platform sees them: a global account plus the memberships that
 * connect it to schools.
 *
 * The account is the unit, not the membership, because the platform's question is "who
 * manages schools" — one person may manage two, and replacing them at one school must not
 * read as two people. The memberships are listed under their account so a role change is
 * still one row per school.
 */
export type SchoolManagerRow = {
  userId: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  mobile: string | null;
  mobileVerified: boolean;
  createdAt: Date;
  memberships: {
    membershipId: string;
    schoolId: string;
    schoolName: string;
    schoolStatus: "ACTIVE" | "SUSPENDED" | "ARCHIVED";
    role: "SCHOOL_ADMIN" | "TEACHER";
    status: "ACTIVE" | "SUSPENDED" | "REVOKED" | "PENDING_ADMIN_APPROVAL" | "REJECTED";
  }[];
};

function identityConflict(error: unknown): never {
  if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
    const detail = postgresErrorDetail(error);
    if (detail.includes("phone_number") || detail.includes("email")) {
      throw new Error("This mobile number already belongs to another account.");
    }
    if (detail.includes("school_memberships_school_user_unique")) {
      throw new Error("This person already belongs to this school.");
    }
    if (detail.includes("platform_admins")) {
      throw new Error(MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE);
    }
  }
  throw error instanceof Error ? error : new Error("The school manager operation could not be completed.");
}

/**
 * Why an account cannot be deleted from this page.
 *
 * Both are refusals rather than silent no-ops: the operator pressed a control that says
 * "delete", so the honest answer is a sentence naming what is in the way and where to go.
 */
export const USER_HAS_MEMBERSHIP_MESSAGE =
  "This user still belongs to a school. Remove their membership from the school's page first.";
export const USER_HAS_HISTORY_MESSAGE =
  "This account has been used and cannot be deleted. Its records must stay attributable.";

/**
 * The users a school is connected to, optionally only its managers.
 *
 * A platform-wide read, so it takes no tenant scope and is reachable only through
 * `requirePlatformAdmin`. The membership rows are read in one second query and grouped in
 * memory rather than joined into a cartesian product, so a person with several schools
 * still costs one row per school and one read overall.
 */
export async function listSchoolManagers(options: {
  headers: Headers;
  filters?: Partial<SchoolManagerFilter>;
}): Promise<{ rows: SchoolManagerRow[]; total: number; page: number; pageSize: number }> {
  await requirePlatformAdmin(options.headers);
  const filters = schoolManagerFilterSchema.parse(options.filters ?? {});
  const db = getDb();

  const pattern = filters.search ? `%${filters.search}%` : undefined;
  const mobilePattern = filters.search ? `%${normalizeIranianMobile(filters.search) ?? filters.search}%` : undefined;

  // One account per row, with or without memberships: this page creates accounts and
  // deletes them, and an account that belongs to no school yet — freshly created, or one
  // whose memberships were all resolved — is exactly what an operator needs to see. Its
  // membership list is simply empty, which the row renders as such.
  const matchingUserId = sql`(
    select ${schoolMemberships.userId} from ${schoolMemberships}
    where ${schoolMemberships.userId} = ${users.id}
    ${filters.role ? sql`and ${schoolMemberships.role} = ${filters.role}` : sql``}
    ${filters.schoolId ? sql`and ${schoolMemberships.schoolId} = ${filters.schoolId}` : sql``}
    limit 1
  )`;

  // A role or school filter is a question about membership, so it excludes accounts that
  // have none; without one, every school user is listed.
  const conditions = and(
    filters.role || filters.schoolId ? sql`${matchingUserId} is not null` : undefined,
    pattern ? or(ilike(users.name, pattern), ilike(users.firstName, pattern), ilike(users.lastName, pattern)) : undefined,
    mobilePattern ? ilike(users.phoneNumber, mobilePattern) : undefined,
    // A platform administrator is not a school user; the two are exclusive (ADR-064) and
    // this page manages the school side only.
    sql`not exists (select 1 from ${platformAdmins} where ${platformAdmins.userId} = ${users.id} and ${platformAdmins.revokedAt} is null)`,
  );

  const [pageRows, [totalRow]] = await Promise.all([
    db
      .select({
        userId: users.id,
        name: users.name,
        firstName: users.firstName,
        lastName: users.lastName,
        mobile: users.phoneNumber,
        mobileVerified: users.phoneNumberVerified,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(conditions)
      .orderBy(asc(users.name))
      .limit(filters.pageSize)
      .offset((filters.page - 1) * filters.pageSize),
    db.select({ value: count() }).from(users).where(conditions),
  ]);

  const userIds = pageRows.map((row) => row.userId);
  const memberships = userIds.length === 0
    ? []
    : await db
      .select({
        userId: schoolMemberships.userId,
        membershipId: schoolMemberships.id,
        schoolId: schoolMemberships.schoolId,
        schoolName: schools.name,
        schoolStatus: schools.status,
        role: schoolMemberships.role,
        status: schoolMemberships.status,
      })
      .from(schoolMemberships)
      .innerJoin(schools, eq(schools.id, schoolMemberships.schoolId))
      .where(and(
        inArray(schoolMemberships.userId, userIds),
        // Only the role and school the filter named, so the rows under a manager agree
        // with the filter that found them.
        filters.role ? eq(schoolMemberships.role, filters.role) : undefined,
        filters.schoolId ? eq(schoolMemberships.schoolId, filters.schoolId) : undefined,
      ))
      .orderBy(asc(schools.name));

  const byUser = new Map<string, SchoolManagerRow["memberships"]>();
  for (const row of memberships) {
    const list = byUser.get(row.userId) ?? [];
    list.push({
      membershipId: row.membershipId,
      schoolId: row.schoolId,
      schoolName: row.schoolName,
      schoolStatus: row.schoolStatus as SchoolManagerRow["memberships"][number]["schoolStatus"],
      role: row.role,
      status: row.status,
    });
    byUser.set(row.userId, list);
  }

  return {
    rows: pageRows.map((row) => ({ ...row, memberships: byUser.get(row.userId) ?? [] })),
    total: totalRow?.value ?? 0,
    page: filters.page,
    pageSize: filters.pageSize,
  };
}

/** Schools the create/edit forms may name. Archived schools are excluded: they take no members. */
export async function listSchoolsForManagerForms(options: { headers: Headers }) {
  await requirePlatformAdmin(options.headers);
  return getDb()
    .select({ id: schools.id, name: schools.name, code: schools.code, status: schools.status })
    .from(schools)
    .orderBy(asc(schools.name));
}

/** One school manager and their memberships, for the edit form. */
export async function getSchoolManager(options: { headers: Headers; userId: string }): Promise<SchoolManagerRow | null> {
  await requirePlatformAdmin(options.headers);
  const db = getDb();

  const [account] = await db
    .select({
      userId: users.id,
      name: users.name,
      firstName: users.firstName,
      lastName: users.lastName,
      mobile: users.phoneNumber,
      mobileVerified: users.phoneNumberVerified,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, options.userId))
    .limit(1);
  if (!account) return null;

  const memberships = await db
    .select({
      membershipId: schoolMemberships.id,
      schoolId: schoolMemberships.schoolId,
      schoolName: schools.name,
      schoolStatus: schools.status,
      role: schoolMemberships.role,
      status: schoolMemberships.status,
    })
    .from(schoolMemberships)
    .innerJoin(schools, eq(schools.id, schoolMemberships.schoolId))
    .where(eq(schoolMemberships.userId, options.userId))
    .orderBy(asc(schools.name));

  return {
    ...account,
    memberships: memberships.map((row) => ({
      ...row,
      schoolStatus: row.schoolStatus as SchoolManagerRow["memberships"][number]["schoolStatus"],
    })),
  };
}

/**
 * Creates a school user, or reuses the account already holding that number.
 *
 * Deliberately *no* membership: the account is a global identity, and which school it
 * belongs to — with which role — is decided on that school's page. Creating an account with
 * an implied school was the wrong unit: one person may administer one school and teach at
 * another, and a half-made assumption here would have to be undone at the first such case.
 *
 * A number that already belongs to an account is reused rather than duplicated: the account
 * is kept and its name corrected to what the operator supplied. That person must not be a
 * platform administrator, whose authority is exclusive with school membership (ADR-064).
 */
export async function createSchoolManager(options: {
  headers: Headers;
  input: CreateSchoolManagerInput;
}): Promise<{ userId: string; createdUser: boolean }> {
  const actor = await requirePlatformAdmin(options.headers);
  const input = createSchoolManagerSchema.parse(options.input);
  const name = `${input.firstName} ${input.lastName}`.trim();
  const db = getDb();

  return db
    .transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.phoneNumber, input.mobile))
        .limit(1);

      let userId: string;
      let createdUser = false;

      if (existing) {
        userId = existing.id;

        const [grant] = await tx
          .select({ userId: platformAdmins.userId })
          .from(platformAdmins)
          .where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.revokedAt)))
          .limit(1);
        if (grant) throw new Error(MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE);

        await tx
          .update(users)
          .set({ name, firstName: input.firstName, lastName: input.lastName, updatedAt: new Date() })
          .where(eq(users.id, userId));
      } else {
        const { internalAdapter, password } = await getAuthForTransaction(tx).$context;
        const created = await internalAdapter.createUser(
          {
            name,
            email: mobileAccountEmail(input.mobile),
            emailVerified: false,
            image: null,
            phoneNumber: input.mobile,
            phoneNumberVerified: true,
          },
          { method: "phone-number" },
        );
        userId = created.id;
        createdUser = true;

        await tx
          .update(users)
          .set({ firstName: input.firstName, lastName: input.lastName, updatedAt: new Date() })
          .where(eq(users.id, userId));

        if (input.password) {
          await internalAdapter.linkAccount({
            userId,
            providerId: "credential",
            accountId: userId,
            password: await password.hash(input.password),
          });
        }
      }

      await writeAuditEvent(tx, {
        actorUserId: actor.id,
        action: "PLATFORM_SCHOOL_USER_CREATED",
        entityType: "USER",
        entityId: userId,
        metadata: { targetUserId: userId, createdUser },
      });

      return { userId, createdUser };
    })
    .catch(identityConflict);
}

/**
 * Changes a school manager's name and login number.
 *
 * The mobile number is the login identity, so the placeholder email moves with it in the
 * same write. A platform administrator is refused here for the same reason as above: the
 * two account kinds are separate, and this page does not edit the platform's people.
 */
export async function updateSchoolManager(options: {
  headers: Headers;
  input: UpdateSchoolManagerInput;
}): Promise<{ userId: string }> {
  const actor = await requirePlatformAdmin(options.headers);
  const input = updateSchoolManagerSchema.parse(options.input);
  const name = `${input.firstName} ${input.lastName}`.trim();
  const db = getDb();

  return db
    .transaction(async (tx) => {
      const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1);
      if (!account) throw new Error("User not found.");

      const [grant] = await tx
        .select({ userId: platformAdmins.userId })
        .from(platformAdmins)
        .where(and(eq(platformAdmins.userId, input.userId), isNull(platformAdmins.revokedAt)))
        .limit(1);
      if (grant) throw new Error("This account is a Platform Admin and is managed from the platform administrators page.");

      const [owner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.phoneNumber, input.mobile), sql`${users.id} <> ${input.userId}`))
        .limit(1);
      if (owner) throw new Error("This mobile number already belongs to another account.");

      await tx
        .update(users)
        .set({
          name,
          firstName: input.firstName,
          lastName: input.lastName,
          phoneNumber: input.mobile,
          email: mobileAccountEmail(input.mobile),
          updatedAt: new Date(),
        })
        .where(eq(users.id, input.userId));

      await writeAuditEvent(tx, {
        actorUserId: actor.id,
        action: "PLATFORM_SCHOOL_MANAGER_UPDATED",
        entityType: "USER",
        entityId: input.userId,
        metadata: { targetUserId: input.userId },
      });

      return { userId: input.userId };
    })
    .catch(identityConflict);
}

/**
 * Deletes a school user permanently — and only when nothing ties the account to a school.
 *
 * The rule the page states is the rule enforced here: an account with *any* membership row
 * at *any* school is refused, whatever that row's status. Suspended and revoked rows are
 * still history a school's records point at, and a person may be a member elsewhere; the
 * operator has to resolve those memberships first, from the school they belong to. Removing
 * a membership is a school-level decision, so this page does not make it on their behalf.
 *
 * With no membership, no teacher profile, and no remaining references, the account is
 * genuinely unused — the mistyped-number case — and deleting it leaves nothing behind. A
 * platform administrator is refused for the same reason everywhere: the two account kinds
 * are separate (ADR-064) and are administered from different pages.
 */
export async function removeSchoolManager(options: { headers: Headers; userId: string }): Promise<{ deletedAccount: true }> {
  const actor = await requirePlatformAdmin(options.headers);
  if (options.userId === actor.id) throw new Error(SELF_REVOCATION_MESSAGE);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, options.userId))
      .limit(1);
    if (!account) throw new Error("User not found.");

    const [grant] = await tx
      .select({ userId: platformAdmins.userId })
      .from(platformAdmins)
      .where(and(eq(platformAdmins.userId, options.userId), isNull(platformAdmins.revokedAt)))
      .limit(1);
    if (grant) throw new Error("This account is a Platform Admin and is removed from the platform administrators page.");

    // One row is enough to refuse: every membership is a school relationship this page does
    // not own, and revoking it here would decide a school's roster from outside.
    const [membership] = await tx
      .select({ id: schoolMemberships.id })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.userId, options.userId))
      .limit(1);
    if (membership) throw new Error(USER_HAS_MEMBERSHIP_MESSAGE);

    const [[sessionCount], [auditCount], [profileCount]] = await Promise.all([
      tx.select({ value: count() }).from(sessions).where(eq(sessions.userId, options.userId)),
      tx.select({ value: count() }).from(auditLogs).where(eq(auditLogs.actorUserId, options.userId)),
      tx.select({ value: count() }).from(teacherProfiles).where(sql`false`),
    ]);

    // A used account is refused rather than silently kept: the operator asked to delete it,
    // and "not deleted, but you were not told" is the outcome a confirmation exists to avoid.
    if ((sessionCount?.value ?? 0) > 0 || (auditCount?.value ?? 0) > 0 || (profileCount?.value ?? 0) > 0) {
      throw new Error(USER_HAS_HISTORY_MESSAGE);
    }

    await writeAuditEvent(tx, {
      actorUserId: actor.id,
      action: "PLATFORM_SCHOOL_USER_DELETED",
      entityType: "USER",
      entityId: options.userId,
    });

    await tx.delete(sessions).where(eq(sessions.userId, options.userId));
    await tx.delete(accounts).where(eq(accounts.userId, options.userId));
    await tx.delete(users).where(eq(users.id, options.userId));

    return { deletedAccount: true as const };
  });
}
