import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { platformAdmins, schoolMemberships } from "@/lib/db/schema";

/**
 * Platform authority and school membership are mutually exclusive.
 *
 * ADR-003 reserves platform operations for an explicit platform-level grant and keeps
 * that grant out of school roles. A person is therefore one or the other: an operator
 * who inspects and administers schools from outside, or a member who works inside one.
 *
 * The rule is stated here, checked by every writer, and mirrored by a database trigger
 * (`0027_platform_admin_school_separation`) so no path — application, script, or manual
 * SQL — can leave an account holding both. Application checks produce the sentence the
 * operator reads; the trigger is the guarantee.
 *
 * "Holds" means an *active* membership. A revoked or suspended membership is inert
 * history, so an account whose access to a school was ended may still be an operator.
 */
export const PLATFORM_SCHOOL_CONFLICT_MESSAGE =
  "This account belongs to a school and cannot hold platform access. Remove the school membership first.";

export const MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE =
  "This account is a Platform Admin and cannot belong to a school.";

export const SELF_REVOCATION_MESSAGE = "A Platform Admin cannot revoke their own platform access.";

/**
 * Refuses when the account has an active school membership.
 *
 * Read inside the caller's transaction so the check and the grant it authorizes see the
 * same snapshot; the trigger closes the remaining window between two transactions.
 */
export async function assertNoActiveSchoolMembership(
  db: Pick<ReturnType<typeof getDb>, "select">,
  userId: string,
) {
  const [membership] = await db
    .select({ id: schoolMemberships.id })
    .from(schoolMemberships)
    .where(and(eq(schoolMemberships.userId, userId), eq(schoolMemberships.status, "ACTIVE")))
    .limit(1);

  if (membership) throw new Error(PLATFORM_SCHOOL_CONFLICT_MESSAGE);
}

/** Refuses when the account holds an active platform grant. */
export async function assertNotPlatformAdmin(
  db: Pick<ReturnType<typeof getDb>, "select">,
  userId: string,
) {
  const [grant] = await db
    .select({ userId: platformAdmins.userId })
    .from(platformAdmins)
    .where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.revokedAt)))
    .limit(1);

  if (grant) throw new Error(MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE);
}
