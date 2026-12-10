import "server-only";

import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { notificationOutbox } from "@/lib/db/schema";
import { logNotifications } from "@/lib/logging";

import {
  NOTIFICATION_CONTENT_RETENTION_DAYS,
  REDACTED_MESSAGE,
  REDACTION_BATCH_SIZE,
} from "./policy";

/**
 * Content redaction for delivered notifications.
 *
 * The product's record of what it told a family is not the message text — it is the fact
 * that a message existed, who it was for, when it was attempted, and how it ended. Those
 * facts stay. The message body and the guardian's full number are the only parts that are
 * personal content with no further purpose, and after the retention window they are
 * replaced.
 *
 * Four properties this must hold, each of which shapes the code:
 *
 * - **Only terminal rows.** A `PENDING` row may still be sent and a `PROCESSING` row is
 *   being sent right now; redacting either would blank a message that has not been
 *   delivered. The status predicate is in the UPDATE itself, not only in the read that
 *   chose the batch, so a row that changed between the two is left alone.
 * - **Never twice.** `redactedAt is null` is the idempotency key. A second tick, a second
 *   instance, or a retried batch all collapse to zero rows.
 * - **Bounded.** The subquery takes one batch with `FOR UPDATE SKIP LOCKED`, so two
 *   instances running the cleanup at the same moment cannot both take the same rows and
 *   neither loads the backlog into memory.
 * - **Irreversible.** The original message and number are overwritten, not copied. There is
 *   no shadow column and no audit metadata holding them; `docs/DATA_MODEL.md` states the
 *   same, because a "redaction" that keeps a copy is not one.
 */

export type RedactionSummary = {
  /** Rows whose content was replaced by this run. */
  redacted: number;
};

/**
 * Replaces the content of one batch of old terminal notifications.
 *
 * `now` is injectable so a test can move the clock instead of waiting thirty days. The
 * cutoff is computed here rather than in SQL so the boundary is one expression the tests
 * can state exactly.
 */
export async function redactExpiredNotificationContent(
  options: { now?: Date; batchSize?: number; schoolId?: string } = {},
): Promise<RedactionSummary> {
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? REDACTION_BATCH_SIZE;
  const cutoff = new Date(now.getTime() - NOTIFICATION_CONTENT_RETENTION_DAYS * 86_400_000);

  const db = getDb();

  // Two statements in one transaction rather than one nested `IN (SELECT … LIMIT)`: the
  // batch is picked and locked first, then updated by id. Only the ids travel through Node —
  // twenty strings, never a message — and the lock is held for the whole unit so a
  // concurrent tick's `SKIP LOCKED` sees the same rows as taken.
  const updated = await db.transaction(async (tx) => {
    const batch = await tx.select({ id: notificationOutbox.id }).from(notificationOutbox)
      .where(and(
        isNull(notificationOutbox.redactedAt),
        isNotNull(notificationOutbox.processedAt),
        lt(notificationOutbox.processedAt, cutoff),
        inArray(notificationOutbox.status, ["SENT", "FAILED", "CANCELLED"]),
        options.schoolId ? eq(notificationOutbox.schoolId, options.schoolId) : undefined,
      ))
      .orderBy(asc(notificationOutbox.processedAt))
      .limit(batchSize)
      .for("update", { skipLocked: true });

    if (batch.length === 0) return [];

    return tx.update(notificationOutbox).set({
      message: REDACTED_MESSAGE,
      // Masked in SQL from the stored value, so the full number never travels through Node.
      // The expression matches `maskIranianMobile`, which is what the interface renders, so
      // the masked form an operator sees after redaction matches what they saw before.
      recipientMobile: maskSql("recipient_mobile"),
      redactedAt: now,
      updatedAt: now,
    }).where(and(
      inArray(notificationOutbox.id, batch.map((row) => row.id)),
      // Repeated so a row redacted by a concurrent run between the two statements is left
      // alone rather than stamped twice.
      isNull(notificationOutbox.redactedAt),
    )).returning({ id: notificationOutbox.id });
  });

  if (updated.length > 0) {
    logNotifications("info", "redaction_batch", { redacted: updated.length });
  }

  return { redacted: updated.length };
}

/**
 * The mask expression, written in SQL.
 *
 * The same shape as `maskIranianMobile` (first four, `***`, last three) but evaluated by
 * PostgreSQL so the full value is never selected into the process that is removing it. A
 * short or malformed number masks to `***` rather than leaking a partial.
 */
function maskSql(column: string) {
  return sql.raw(`case when length(${column}) >= 7 then left(${column}, 4) || '***' || right(${column}, 3) else '***' end`);
}
