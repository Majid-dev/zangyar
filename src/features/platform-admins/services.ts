import "server-only";

import { and, asc, eq, isNull, ne } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import { getAuthForTransaction, mobileAccountEmail } from "@/lib/auth";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { UNIQUE_VIOLATION, postgresErrorCode, postgresErrorDetail } from "@/lib/db/errors";
import { platformAdmins, users } from "@/lib/db/schema";

import {
  assertNoActiveSchoolMembership,
  SELF_REVOCATION_MESSAGE,
} from "./policy";
import {
  createPlatformAdminSchema,
  revokePlatformAdminSchema,
  updatePlatformAdminSchema,
  type CreatePlatformAdminInput,
  type RevokePlatformAdminInput,
  type UpdatePlatformAdminInput,
} from "./schema";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Maps a duplicate-identity refusal onto the sentence the form shows under the field. */
function identityConflict(error: unknown): never {
  if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
    const detail = postgresErrorDetail(error);
    if (detail.includes("phone_number")) throw new Error("This mobile number already belongs to another account.");
    if (detail.includes("email")) throw new Error("This mobile number already belongs to another account.");
    if (detail.includes("platform_admin")) throw new Error("This account is already a Platform Admin.");
  }
  throw error instanceof Error ? error : new Error("The platform administrator operation could not be completed.");
}

export type PlatformAdminRow = {
  userId: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  mobile: string | null;
  grantedAt: Date;
  /** True for the account making the request, so the UI never offers self-removal. */
  isSelf: boolean;
};

/**
 * Every active platform administrator.
 *
 * A platform-wide read with no tenant scope: reachable only through
 * `requirePlatformAdmin`, which is the one authorization path allowed to cross tenants.
 * The actor is passed in rather than re-resolved so the row knows whether it is the
 * caller — the flag drives the UI disabling self-removal, never an authorization rule.
 */
export async function listPlatformAdmins(options: {
  headers: Headers;
}): Promise<PlatformAdminRow[]> {
  const actor = await requirePlatformAdmin(options.headers);

  const rows = await getDb()
    .select({
      userId: platformAdmins.userId,
      name: users.name,
      firstName: users.firstName,
      lastName: users.lastName,
      mobile: users.phoneNumber,
      grantedAt: platformAdmins.grantedAt,
    })
    .from(platformAdmins)
    .innerJoin(users, eq(users.id, platformAdmins.userId))
    .where(isNull(platformAdmins.revokedAt))
    .orderBy(asc(platformAdmins.grantedAt));

  return rows.map((row) => ({ ...row, isSelf: row.userId === actor.id }));
}

/**
 * Grants platform authority, creating the account when the number has none.
 *
 * Two shapes, one operation:
 *
 *   - the number already belongs to an account — that person is granted authority,
 *     and their name is left alone unless the operator supplies one, which is why the
 *     name fields are read as the operator's statement only for a new account;
 *   - the number is new — an account is created here with a verified phone number,
 *     because the operator has established who the person is, and an optional password.
 *
 * Either way the account must not belong to a school. The check runs inside the
 * transaction and the database trigger enforces it last.
 */
export async function createPlatformAdmin(options: {
  headers: Headers;
  input: CreatePlatformAdminInput;
}): Promise<{ userId: string; createdUser: boolean }> {
  const actor = await requirePlatformAdmin(options.headers);
  const input = createPlatformAdminSchema.parse(options.input);
  const name = `${input.firstName} ${input.lastName}`.trim();
  const db = getDb();

  return db
    .transaction(async (tx) => {
      const { internalAdapter, password } = await getAuthForTransaction(tx).$context;

      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.phoneNumber, input.mobile))
        .limit(1);

      let userId: string;
      let createdUser = false;

      if (existing) {
        userId = existing.id;

        // An existing grant is reported as such rather than silently re-granted, so an
        // operator who mistypes a number that is already an administrator learns it.
        const [grant] = await tx
          .select({ revokedAt: platformAdmins.revokedAt })
          .from(platformAdmins)
          .where(eq(platformAdmins.userId, userId))
          .limit(1);

        if (grant && grant.revokedAt === null) {
          throw new Error("This account is already a Platform Admin.");
        }

        await tx.update(users).set({ name, firstName: input.firstName, lastName: input.lastName, updatedAt: new Date() }).where(eq(users.id, userId));
      } else {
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

        // Better Auth stores a single `name`; the pair is a ZangYar column and is written
        // here so the form that edited it can be reloaded from what was saved rather than
        // re-split (the same reason `updateOwnProfile` stores both).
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

      // A school member cannot also be an operator (ADR-003, and the trigger below).
      await assertNoActiveSchoolMembership(tx, userId);

      // A previously revoked grant is restored rather than duplicated: `platform_admins`
      // is keyed by user id, and revocation is a timestamp on the same row.
      await tx
        .insert(platformAdmins)
        .values({ userId })
        .onConflictDoUpdate({ target: platformAdmins.userId, set: { revokedAt: null, grantedAt: new Date() } });

      await writeAuditEvent(tx, {
        actorUserId: actor.id,
        action: "PLATFORM_ADMIN_GRANTED",
        entityType: "USER",
        entityId: userId,
        metadata: { targetUserId: userId, createdUser },
      });

      return { userId, createdUser };
    })
    .catch(identityConflict);
}

/**
 * Changes an administrator's name and login number.
 *
 * Both the account row and the placeholder email carry the number, so they are written
 * together — a number whose email still encodes the old one is a session and lookup
 * inconsistency waiting to happen. The target must already be an active administrator:
 * this edits an operator, it does not grant authority.
 */
export async function updatePlatformAdmin(options: {
  headers: Headers;
  input: UpdatePlatformAdminInput;
}): Promise<{ userId: string }> {
  const actor = await requirePlatformAdmin(options.headers);
  const input = updatePlatformAdminSchema.parse(options.input);
  const name = `${input.firstName} ${input.lastName}`.trim();
  const db = getDb();

  return db
    .transaction(async (tx) => {
      const [grant] = await tx
        .select({ userId: platformAdmins.userId })
        .from(platformAdmins)
        .where(and(eq(platformAdmins.userId, input.adminUserId), isNull(platformAdmins.revokedAt)))
        .limit(1);

      if (!grant) throw new Error("Platform Admin not found.");

      // The conflict trigger covers membership↔grant; this covers one login identity
      // being claimed by two accounts, which the unique index refuses but cannot explain.
      const [owner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.phoneNumber, input.mobile), ne(users.id, input.adminUserId)))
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
        .where(eq(users.id, input.adminUserId));

      await writeAuditEvent(tx, {
        actorUserId: actor.id,
        action: "PLATFORM_ADMIN_UPDATED",
        entityType: "USER",
        entityId: input.adminUserId,
        metadata: { targetUserId: input.adminUserId },
      });

      return { userId: input.adminUserId };
    })
    .catch(identityConflict);
}

/**
 * Ends an administrator's platform authority.
 *
 * Revocation, not deletion: the account, its password, and its sessions are kept,
 * because the person may be a School Admin elsewhere or may be re-granted later. The
 * actor cannot revoke themselves — losing the last operator would leave nobody able to
 * restore access, and the UI disables the same action for the same reason.
 */
export async function revokePlatformAdmin(options: {
  headers: Headers;
  input: RevokePlatformAdminInput;
}): Promise<{ userId: string }> {
  const actor = await requirePlatformAdmin(options.headers);
  const input = revokePlatformAdminSchema.parse(options.input);

  if (input.adminUserId === actor.id) throw new Error(SELF_REVOCATION_MESSAGE);

  const db = getDb();

  return db.transaction(async (tx) => {
    const [revoked] = await tx
      .update(platformAdmins)
      .set({ revokedAt: new Date() })
      .where(and(eq(platformAdmins.userId, input.adminUserId), isNull(platformAdmins.revokedAt)))
      .returning({ userId: platformAdmins.userId });

    if (!revoked) throw new Error("Platform Admin not found.");

    await writeAuditEvent(tx, {
      actorUserId: actor.id,
      action: "PLATFORM_ADMIN_REVOKED",
      entityType: "USER",
      entityId: input.adminUserId,
      metadata: { targetUserId: input.adminUserId },
    });

    return { userId: revoked.userId };
  });
}

export type { Transaction as PlatformTransaction };
