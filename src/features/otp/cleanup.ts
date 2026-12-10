import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { otpChallenges } from "@/lib/db/schema";
import { logOtp } from "@/lib/logging";

/**
 * Cleanup for spent one-time-code challenges.
 *
 * Two facts make a plain period safe, rather than a rule per row:
 *
 * - The OTP service only ever *reads* a challenge while it is `PENDING` and unexpired, or
 *   through the rate-limit query, which counts rows created inside `requestWindowSeconds`
 *   (600 by default). A revoked or consumed row is never read again.
 * - Ten minutes is the longest window either query looks back over, so anything a day old is
 *   unreadable by construction.
 *
 * The retention period exists to keep the rate-limit query correct, not to preserve history.
 * Deleting a live pending challenge would break sign-in, so the predicate never names
 * `PENDING` as deletable — it only admits one that expired long enough ago that no query can
 * reach it.
 */

/** How long a spent challenge is kept. Comfortably longer than the rate-limit window. */
export const OTP_CHALLENGE_RETENTION_HOURS = 24;

/** Rows per batch, matching the notification batch convention. */
export const OTP_CLEANUP_BATCH_SIZE = 100;

/**
 * Deletes one batch of spent challenges.
 *
 * Bounded like the redaction batch: the subquery selects one page and the `DELETE` takes only
 * those rows, so a table with years of history drains over several ticks instead of one long
 * statement. No row lock is needed — a challenge that becomes live again would have to be
 * re-requested, which inserts a new row rather than reviving an old one.
 */
export async function deleteSpentOtpChallenges(
  options: { now?: Date; batchSize?: number } = {},
): Promise<{ deleted: number }> {
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? OTP_CLEANUP_BATCH_SIZE;
  const cutoff = new Date(now.getTime() - OTP_CHALLENGE_RETENTION_HOURS * 3_600_000);

  const deleted = await getDb().delete(otpChallenges).where(
    sql`${otpChallenges.id} in (
      select c.id from ${otpChallenges} as c
      where c.updated_at < ${cutoff}
        and (
          c.status in ('CONSUMED', 'REVOKED')
          or (c.status = 'PENDING' and c.expires_at < ${cutoff})
        )
      order by c.updated_at
      limit ${batchSize}
    )`,
  ).returning({ id: otpChallenges.id });

  if (deleted.length > 0) {
    logOtp("info", "challenges_deleted", { deleted: deleted.length });
  }

  return { deleted: deleted.length };
}
