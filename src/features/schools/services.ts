import "server-only";

import { and, asc, count, desc, eq, ilike, ne, or, sql } from "drizzle-orm";

import { fieldConflictFromConstraint } from "@/lib/actions/conflict";
import { writeAuditEvent } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { UNIQUE_VIOLATION, postgresErrorCode, postgresErrorDetail } from "@/lib/db/errors";
import { normalizeIranianMobile, isValidIranianMobile } from "@/lib/mobile";
import {
  schoolMemberships,
  schoolSettings,
  schools,
  teacherProfiles,
  teacherRegistrations,
  users,
} from "@/lib/db/schema";

import { assertSchoolStatusTransition, type SchoolStatus } from "./policy";
import { assertNotPlatformAdmin } from "@/features/platform-admins/policy";
import {
  addSchoolMembershipSchema,
  createSchoolSchema,
  setSchoolMembershipStatusSchema,
  setSchoolStatusSchema,
  updateSchoolIdentitySchema,
  type AddSchoolMembershipInput,
  type CreateSchoolInput,
  type SetSchoolMembershipStatusInput,
  type SetSchoolStatusInput,
  type UpdateSchoolIdentityInput,
} from "./schema";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * A slug derived from the platform code, made unique.
 *
 * `schools.slug` predates this phase and is still required and unique: it is the demo
 * seed's stable natural key. Platform-created schools need one too, and deriving it
 * from the code keeps the two from telling different stories. A collision is resolved
 * by appending a short suffix rather than by refusing, because the *code* is the
 * identity the operator chose and the slug is an internal handle — a second school
 * with the same code is refused, but its slug is not the operator's problem.
 */
function slugBase(code: string) {
  return code.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "school";
}

async function uniqueSchoolSlug(tx: Transaction, code: string) {
  const base = slugBase(code);
  const [taken] = await tx
    .select({ id: schools.id })
    .from(schools)
    .where(eq(schools.slug, base))
    .limit(1);
  if (!taken) return base;
  return `${base.slice(0, 88)}-${crypto.randomUUID().slice(0, 6)}`;
}

/**
 * The platform's unique-code refusal, attributed to the code field.
 *
 * A pre-flight read would answer about a moment that has passed by the time the insert
 * runs, so the index decides and this only names the field the operator has to change —
 * the same arrangement the catalog writes already use (ADR-044).
 */
const SCHOOL_CODE_CONSTRAINTS = {
  schools_code_unique: { field: "code", message: "A school with this code already exists." },
} as const;

function schoolConflict(error: unknown): never {
  if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
    const refusal = fieldConflictFromConstraint(postgresErrorDetail(error), SCHOOL_CODE_CONSTRAINTS);
    if (refusal) throw refusal;
    throw new Error("A school with these unique values already exists.");
  }
  throw error instanceof Error ? error : new Error("The school operation could not be completed.");
}

/**
 * Register a school.
 *
 * This is a platform operation, not a school one: no membership exists yet, so there is
 * no school role that could authorize it. The school row is created first and has no
 * owner column, which is the whole point of the phase — the first manager is connected
 * afterwards as an ordinary membership, and replacing them later changes nothing here.
 *
 * The settings row is created alongside because every school needs one and a school
 * without its settings row would make the first configuration save a second write with
 * its own failure mode.
 */
export async function createPlatformSchool(options: { headers: Headers; input: CreateSchoolInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = createSchoolSchema.parse(options.input);
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const slug = await uniqueSchoolSlug(tx, input.code);
      const [school] = await tx
        .insert(schools)
        .values({ slug, name: input.name, code: input.code, timezone: input.timezone, phone: input.phone ?? null, address: input.address ?? null })
        .returning();

      await tx.insert(schoolSettings).values({ schoolId: school.id }).onConflictDoNothing();

      await writeAuditEvent(tx, {
        schoolId: school.id,
        actorUserId: user.id,
        action: "PLATFORM_SCHOOL_CREATED",
        entityType: "SCHOOL",
        entityId: school.id,
        metadata: { name: school.name, code: school.code },
      });

      return school;
    });
  } catch (error) {
    return schoolConflict(error);
  }
}

/** Change a school's identity. The id, and so the school, is unchanged by any of it. */
export async function updatePlatformSchoolIdentity(options: { headers: Headers; input: UpdateSchoolIdentityInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = updateSchoolIdentitySchema.parse(options.input);
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(schools).where(eq(schools.id, input.schoolId)).limit(1);
      if (!existing) throw new Error("School not found.");

      const [school] = await tx
        .update(schools)
        .set({
          name: input.name,
          code: input.code,
          timezone: input.timezone,
          phone: input.phone ?? null,
          address: input.address ?? null,
          updatedAt: new Date(),
        })
        .where(eq(schools.id, existing.id))
        .returning();

      await writeAuditEvent(tx, {
        schoolId: school.id,
        actorUserId: user.id,
        action: "PLATFORM_SCHOOL_UPDATED",
        entityType: "SCHOOL",
        entityId: school.id,
        metadata: {
          before: { name: existing.name, code: existing.code, timezone: existing.timezone },
          after: { name: school.name, code: school.code, timezone: school.timezone },
        },
      });

      return school;
    });
  } catch (error) {
    return schoolConflict(error);
  }
}

/**
 * Suspend, reactivate, or archive a school.
 *
 * Only Platform Admin may decide this, because a school's lifecycle is not something one
 * of its own members can vote on. Nothing about the school's records changes: suspension
 * stops new operational writes, and archival is the end state that keeps history
 * readable. No enrollment, attendance row, or membership is touched here.
 */
export async function setPlatformSchoolStatus(options: { headers: Headers; input: SetSchoolStatusInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = setSchoolStatusSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(schools).where(eq(schools.id, input.schoolId)).limit(1);
    if (!existing) throw new Error("School not found.");

    assertSchoolStatusTransition(existing.status as SchoolStatus, input.status);

    const [school] = await tx
      .update(schools)
      .set({ status: input.status, updatedAt: new Date() })
      // Compare-and-set on the status just read, so a concurrent decision is reported
      // rather than one overwriting the other.
      .where(and(eq(schools.id, existing.id), eq(schools.status, existing.status)))
      .returning();
    if (!school) throw new Error("School status changed concurrently.");

    await writeAuditEvent(tx, {
      schoolId: school.id,
      actorUserId: user.id,
      action: "PLATFORM_SCHOOL_STATUS_CHANGED",
      entityType: "SCHOOL",
      entityId: school.id,
      metadata: { previousStatus: existing.status, status: school.status },
    });

    return school;
  });
}

/**
 * Connect an existing account to a school.
 *
 * The platform does not create accounts. A membership is a decision about a person who
 * already exists, so the account is looked up by its login identity — the normalized
 * mobile number — and a number with no account is refused with a sentence rather than
 * provisioned silently. This is also what lets one school have several managers and one
 * person several schools, and what makes replacing a manager a membership change that
 * leaves the school's identity untouched.
 */
export async function addPlatformSchoolMembership(options: { headers: Headers; input: AddSchoolMembershipInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = addSchoolMembershipSchema.parse(options.input);
  const mobile = normalizeIranianMobile(input.mobile);
  if (!mobile || !isValidIranianMobile(mobile)) throw new Error("The mobile number is not a valid Iranian mobile number.");
  const db = getDb();

  return db.transaction(async (tx) => {
    const [school] = await tx.select({ id: schools.id }).from(schools).where(eq(schools.id, input.schoolId)).limit(1);
    if (!school) throw new Error("School not found.");

    const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.phoneNumber, mobile)).limit(1);
    if (!account) throw new Error("No account exists for this mobile number.");

    // Platform authority and school membership are exclusive (ADR-003, ADR-064): an
    // operator administers schools from outside and cannot be a member of one.
    await assertNotPlatformAdmin(tx, account.id);

    const [existing] = await tx
      .select({ id: schoolMemberships.id })
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.schoolId, school.id), eq(schoolMemberships.userId, account.id)))
      .limit(1);
    if (existing) throw new Error("This person already belongs to this school.");

    // A teacher's roster row is anchored on a registration, not on the membership, so a
    // teacher added here needs one or they are invisible to every teacher surface. It is
    // written CLAIMED against this membership: the account already exists and its number is
    // already the person's login identity, so there is nothing left for them to register.
    // The name comes from their own profile at whichever school they registered at, and from
    // the account when this is their first school.
    const [membership] = await tx
      .insert(schoolMemberships)
      .values({ schoolId: school.id, userId: account.id, role: input.role, status: "ACTIVE" })
      .returning();

    if (input.role === "TEACHER") {
      const [accountRow] = await tx
        .select({ name: users.name, firstName: users.firstName, lastName: users.lastName })
        .from(users)
        .where(eq(users.id, account.id))
        .limit(1);

      const [existingProfile] = await tx
        .select({ firstName: teacherProfiles.firstName, lastName: teacherProfiles.lastName, personnelCode: teacherProfiles.personnelCode })
        .from(teacherProfiles)
        .innerJoin(schoolMemberships, eq(schoolMemberships.id, teacherProfiles.membershipId))
        .where(and(eq(schoolMemberships.userId, account.id), eq(schoolMemberships.role, "TEACHER")))
        .limit(1);

      const firstName = existingProfile?.firstName ?? accountRow?.firstName ?? accountRow?.name ?? "";
      const lastName = existingProfile?.lastName ?? accountRow?.lastName ?? "";

      await tx.insert(teacherProfiles).values({
        schoolId: school.id,
        membershipId: membership.id,
        firstName: firstName || accountRow?.name || "دبیر",
        lastName,
        personnelCode: existingProfile?.personnelCode ?? null,
      });

      // A live authorization for this number at this school may already exist (the school
      // invited it before the platform added the membership); claim it instead of writing a
      // second one, which the partial unique index would refuse.
      const [existingRegistration] = await tx
        .select({ id: teacherRegistrations.id })
        .from(teacherRegistrations)
        .where(and(
          eq(teacherRegistrations.schoolId, school.id),
          eq(teacherRegistrations.phoneNumber, mobile),
          ne(teacherRegistrations.status, "REVOKED"),
        ))
        .limit(1);

      if (existingRegistration) {
        await tx
          .update(teacherRegistrations)
          .set({ status: "CLAIMED", membershipId: membership.id, claimedAt: new Date(), updatedAt: new Date() })
          .where(eq(teacherRegistrations.id, existingRegistration.id));
      } else {
        await tx.insert(teacherRegistrations).values({
          schoolId: school.id,
          phoneNumber: mobile,
          status: "CLAIMED",
          membershipId: membership.id,
          claimedAt: new Date(),
          createdByUserId: user.id,
        });
      }
    }

    await writeAuditEvent(tx, {
      schoolId: school.id,
      actorUserId: user.id,
      action: "PLATFORM_MEMBERSHIP_CREATED",
      entityType: "SCHOOL_MEMBERSHIP",
      entityId: membership.id,
      metadata: { role: membership.role, targetUserId: membership.userId },
    });

    return membership;
  });
}

/**
 * Change a membership's access from the platform.
 *
 * Scoped by school as well as by membership, so an id from another school is refused
 * rather than reached — the same invariant the school-side service keeps, restated here
 * because this is a second writer to the same table.
 */
export async function setPlatformSchoolMembershipStatus(options: { headers: Headers; input: SetSchoolMembershipStatusInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = setSchoolMembershipStatusSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [membership] = await tx
      .update(schoolMemberships)
      .set({
        status: input.status,
        suspendedAt: input.status === "SUSPENDED" ? new Date() : null,
        revokedAt: input.status === "REVOKED" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(schoolMemberships.id, input.membershipId), eq(schoolMemberships.schoolId, input.schoolId)))
      .returning();
    if (!membership) throw new Error("School membership not found.");

    await writeAuditEvent(tx, {
      schoolId: membership.schoolId,
      actorUserId: user.id,
      action: "PLATFORM_MEMBERSHIP_STATUS_CHANGED",
      entityType: "SCHOOL_MEMBERSHIP",
      entityId: membership.id,
      metadata: { status: membership.status, targetUserId: membership.userId },
    });

    return membership;
  });
}

export type PlatformSchoolRow = {
  id: string;
  code: string | null;
  name: string;
  status: SchoolStatus;
  timezone: string;
  phone: string | null;
  address: string | null;
  memberCount: number;
  createdAt: Date;
};

/**
 * Every school on the platform.
 *
 * A platform-wide read, so it takes no school scope — it is reachable only through
 * `requirePlatformAdmin`, which is the one authorization path allowed to cross tenants.
 * The count is a correlated subquery rather than a second query per row, so a long list
 * costs one statement.
 */
export async function listPlatformSchools(options: { headers: Headers; search?: string }): Promise<PlatformSchoolRow[]> {
  await requirePlatformAdmin(options.headers);
  const term = options.search?.trim();
  const pattern = term ? `%${term}%` : undefined;

  const rows = await getDb()
    .select({
      id: schools.id,
      code: schools.code,
      name: schools.name,
      status: schools.status,
      timezone: schools.timezone,
      phone: schools.phone,
      address: schools.address,
      createdAt: schools.createdAt,
      memberCount: sql<number>`(
        select count(*) from ${schoolMemberships}
        where ${schoolMemberships.schoolId} = ${schools.id}
          and ${schoolMemberships.status} = 'ACTIVE'
      )`,
    })
    .from(schools)
    .where(pattern ? or(ilike(schools.name, pattern), ilike(schools.code, pattern)) : undefined)
    .orderBy(asc(schools.name));

  return rows.map((row) => ({ ...row, status: row.status as SchoolStatus, memberCount: Number(row.memberCount) }));
}

export type PlatformSchoolMember = {
  membershipId: string;
  userId: string;
  name: string;
  mobile: string | null;
  role: "SCHOOL_ADMIN" | "TEACHER";
  status: "ACTIVE" | "SUSPENDED" | "REVOKED" | "PENDING_ADMIN_APPROVAL" | "REJECTED";
  createdAt: Date;
};

/** One school, its identity, and its memberships — the platform's detail view. */
export async function getPlatformSchool(options: { headers: Headers; schoolId: string }) {
  await requirePlatformAdmin(options.headers);

  const [[school], members] = await Promise.all([
    getDb().select().from(schools).where(eq(schools.id, options.schoolId)).limit(1),
    getDb()
      .select({
        membershipId: schoolMemberships.id,
        userId: schoolMemberships.userId,
        role: schoolMemberships.role,
        status: schoolMemberships.status,
        createdAt: schoolMemberships.createdAt,
        name: users.name,
        mobile: users.phoneNumber,
      })
      .from(schoolMemberships)
      .innerJoin(users, eq(users.id, schoolMemberships.userId))
      .where(eq(schoolMemberships.schoolId, options.schoolId))
      .orderBy(desc(schoolMemberships.createdAt)),
  ]);

  if (!school) return null;

  return {
    school,
    members: members as PlatformSchoolMember[],
  };
}

/** How many schools exist, for the platform landing page's heading. */
export async function countPlatformSchools(options: { headers: Headers }) {
  await requirePlatformAdmin(options.headers);
  const [row] = await getDb().select({ value: count() }).from(schools);
  return Number(row?.value ?? 0);
}
