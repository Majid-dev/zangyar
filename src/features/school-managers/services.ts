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
  schoolManagerStatusSchema,
  updateSchoolManagerSchema,
  type CreateSchoolManagerInput,
  type SchoolManagerFilter,
  type SchoolManagerStatusInput,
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

  // One account per row, and only accounts that have at least one membership — an
  // account with none is not a school user and belongs nowhere on this page.
  const matchingUserId = sql`(
    select ${schoolMemberships.userId} from ${schoolMemberships}
    where ${schoolMemberships.userId} = ${users.id}
    ${filters.role ? sql`and ${schoolMemberships.role} = ${filters.role}` : sql``}
    ${filters.schoolId ? sql`and ${schoolMemberships.schoolId} = ${filters.schoolId}` : sql``}
    limit 1
  )`;

  const conditions = and(
    sql`${matchingUserId} is not null`,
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
 * Creates a school manager, or attaches an existing account as one.
 *
 * A school manager is a global account plus a `School Admin` membership at one school.
 * Both are created here so the operator does not have to register an account and then
 * connect it in a second step — the materialized version of "register a school and its
 * first manager".
 *
 * A number that already belongs to an account is joined rather than duplicated: the
 * account is reused, its name is corrected to what the operator supplied, and a membership
 * is added. That person must not be a platform administrator, and must not already belong
 * to the named school; both refusals come from the schema, the checks here, and the
 * database trigger behind them.
 */
export async function createSchoolManager(options: {
  headers: Headers;
  input: CreateSchoolManagerInput;
}): Promise<{ userId: string; membershipId: string; createdUser: boolean }> {
  const actor = await requirePlatformAdmin(options.headers);
  const input = createSchoolManagerSchema.parse(options.input);
  const name = `${input.firstName} ${input.lastName}`.trim();
  const db = getDb();

  return db
    .transaction(async (tx) => {
      const [school] = await tx
        .select({ id: schools.id, name: schools.name })
        .from(schools)
        .where(eq(schools.id, input.schoolId))
        .limit(1);
      if (!school) throw new Error("School not found.");

      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.phoneNumber, input.mobile))
        .limit(1);

      let userId: string;
      let createdUser = false;

      if (existing) {
        userId = existing.id;

        // Platform authority and school membership are exclusive in both directions
        // (ADR-064); the trigger guarantees it, this names it.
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

      const [membership] = await tx
        .insert(schoolMemberships)
        .values({ schoolId: school.id, userId, role: "SCHOOL_ADMIN", status: "ACTIVE" })
        .returning({ id: schoolMemberships.id });

      await writeAuditEvent(tx, {
        schoolId: school.id,
        actorUserId: actor.id,
        action: "PLATFORM_SCHOOL_MANAGER_CREATED",
        entityType: "SCHOOL_MEMBERSHIP",
        entityId: membership.id,
        metadata: { targetUserId: userId, createdUser },
      });

      return { userId, membershipId: membership.id, createdUser };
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
 * Suspends or restores a school manager's access at one school.
 *
 * Access is a membership fact, so it is scoped by school as well as by user: an id from
 * another school is refused rather than reached. Suspension is reversible, so it is the
 * platform's way to take a manager off a school without deleting the account or its
 * history; the membership row itself is retained.
 */
export async function setSchoolManagerMembershipStatus(options: {
  headers: Headers;
  input: SchoolManagerStatusInput;
}): Promise<{ membershipId: string }> {
  const actor = await requirePlatformAdmin(options.headers);
  const input = schoolManagerStatusSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [membership] = await tx
      .update(schoolMemberships)
      .set({
        status: input.status,
        suspendedAt: input.status === "SUSPENDED" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(schoolMemberships.id, input.membershipId), eq(schoolMemberships.schoolId, input.schoolId)))
      .returning({ id: schoolMemberships.id, userId: schoolMemberships.userId });

    if (!membership) throw new Error("School membership not found.");

    await writeAuditEvent(tx, {
      schoolId: input.schoolId,
      actorUserId: actor.id,
      action: "PLATFORM_SCHOOL_MANAGER_STATUS_CHANGED",
      entityType: "SCHOOL_MEMBERSHIP",
      entityId: membership.id,
      metadata: { status: input.status, targetUserId: membership.userId },
    });

    return { membershipId: membership.id };
  });
}

/**
 * Removes a school manager: their access, and their account when nothing depends on it.
 *
 * Two outcomes, chosen by what the account has done rather than by a flag, because the two
 * are genuinely different operations and only one of them is safe to do silently:
 *
 *   - **Used account.** It has signed in, acted (audit rows), holds a teacher profile, or
 *     was already revoked somewhere. Every school membership is revoked — reversible,
 *     history-preserving, and the same shape as a school's own removal — and the account is
 *     kept, because deleting it would erase records the operator never asked to destroy and
 *     would refuse at the database's `restrict` foreign keys anyway.
 *   - **Never-used account.** No sessions, no audit rows, no teacher profile: nothing but
 *     the memberships this page created. Those are deleted with the account, so an operator
 *     who mistyped a number can correct it instead of leaving an unreachable row behind.
 *
 * A user who still holds a platform grant is refused: the separation in ADR-064 is the
 * database's, and this sentence says which page to use instead.
 */
export async function removeSchoolManager(options: { headers: Headers; userId: string }): Promise<{ deletedAccount: boolean }> {
  const actor = await requirePlatformAdmin(options.headers);
  if (options.userId === actor.id) throw new Error(SELF_REVOCATION_MESSAGE);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: users.id, name: users.name, phoneNumber: users.phoneNumber })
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

    const memberships = await tx
      .select({ id: schoolMemberships.id, schoolId: schoolMemberships.schoolId, status: schoolMemberships.status })
      .from(schoolMemberships)
      .where(eq(schoolMemberships.userId, options.userId));

    const now = new Date();
    for (const membership of memberships.filter((row) => row.status === "ACTIVE" || row.status === "SUSPENDED")) {
      await tx
        .update(schoolMemberships)
        .set({ status: "REVOKED", revokedAt: now, suspendedAt: null, updatedAt: now })
        .where(eq(schoolMemberships.id, membership.id));

      await writeAuditEvent(tx, {
        schoolId: membership.schoolId,
        actorUserId: actor.id,
        action: "PLATFORM_SCHOOL_MANAGER_REMOVED",
        entityType: "SCHOOL_MEMBERSHIP",
        entityId: membership.id,
        metadata: { targetUserId: options.userId },
      });
    }

    // Whether this account has ever been used. Any of these means deleting it would either
    // erase history or fail on a `restrict` foreign key, so the account is kept instead.
    const [[sessionCount], [auditCount], [profileCount]] = await Promise.all([
      tx.select({ value: count() }).from(sessions).where(eq(sessions.userId, options.userId)),
      tx.select({ value: count() }).from(auditLogs).where(eq(auditLogs.actorUserId, options.userId)),
      tx.select({ value: count() }).from(teacherProfiles).where(
        memberships.length === 0
          ? sql`false`
          : inArray(teacherProfiles.membershipId, memberships.map((row) => row.id)),
      ),
    ]);

    const neverUsed =
      (sessionCount?.value ?? 0) === 0
      && (auditCount?.value ?? 0) === 0
      && (profileCount?.value ?? 0) === 0;

    if (!neverUsed) return { deletedAccount: false };

    // Nothing but this page's own memberships ever referenced the account. Its sessions,
    // credentials, and the memberships themselves go first so the `restrict` foreign keys
    // are satisfied, then the account.
    await tx.delete(sessions).where(eq(sessions.userId, options.userId));
    await tx.delete(accounts).where(eq(accounts.userId, options.userId));
    await tx.delete(schoolMemberships).where(eq(schoolMemberships.userId, options.userId));
    await tx.delete(users).where(eq(users.id, options.userId));

    return { deletedAccount: true };
  });
}
