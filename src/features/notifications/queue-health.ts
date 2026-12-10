import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { notificationOutbox } from "@/lib/db/schema";

/**
 * How much work the queue is holding, for the health endpoint.
 *
 * Two questions an operator actually asks: "is anything waiting", and "has anything moved
 * lately". Both are answered from row timestamps rather than from the scheduler's in-process
 * state, because the process reporting health need not be the one running the tick — with two
 * instances behind a load balancer, half the responses would otherwise describe the wrong
 * process.
 *
 * The cost is bounded on purpose. `pending` counts at most the first `QUEUE_PROBE_LIMIT + 1`
 * rows through the `(status, next_attempt_at)` index, so the answer for a large backlog is
 * `beyond_limit` rather than a slow exact count, and the oldest-due read is a single indexed
 * row. A health check must stay cheap enough to call every few seconds.
 */

/** Rows counted before the answer becomes "more than this". */
export const QUEUE_PROBE_LIMIT = 500;

/**
 * How long a due message may sit untouched before the queue is called stalled.
 *
 * The tick runs every 60 seconds by default and the claim lease is five minutes, so a
 * processor whose last three ticks did nothing is not slow — it is stopped. Ten minutes is
 * comfortably past that without hiding a real stall for an hour.
 */
export const STALL_THRESHOLD_MINUTES = 10;

export type QueueHealth = {
  /** Undelivered rows, or `null` when there are more than `QUEUE_PROBE_LIMIT`. */
  pending: number | null;
  /** The `nextAttemptAt` of the earliest due row, or null when nothing is due. */
  oldestPendingAt: string | null;
  /** "idle" (nothing due), "draining", or "stalled" (work due and nothing moved it). */
  state: "idle" | "draining" | "stalled" | "unknown";
};

export async function notificationQueueDepth(now = new Date()): Promise<QueueHealth> {
  try {
    const db = getDb();

    // `LIMIT` inside a subquery keeps this from scanning a large backlog: the index answers
    // "the first N due rows" without touching the rest.
    const [{ value: pending }] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(
        db.select({ id: notificationOutbox.id })
          .from(notificationOutbox)
          .where(and(
            eq(notificationOutbox.status, "PENDING"),
            sql`${notificationOutbox.nextAttemptAt} <= ${now}`,
          ))
          .orderBy(notificationOutbox.nextAttemptAt)
          .limit(QUEUE_PROBE_LIMIT + 1)
          .as("due"),
      );

    if (pending === 0) return { pending: 0, oldestPendingAt: null, state: "idle" };

    const [oldest] = await db.select({ nextAttemptAt: notificationOutbox.nextAttemptAt })
      .from(notificationOutbox)
      .where(and(
        eq(notificationOutbox.status, "PENDING"),
        sql`${notificationOutbox.nextAttemptAt} <= ${now}`,
      ))
      .orderBy(notificationOutbox.nextAttemptAt)
      .limit(1);

    const oldestAt = oldest?.nextAttemptAt ?? null;
    const stalled = oldestAt !== null && now.getTime() - oldestAt.getTime() > STALL_THRESHOLD_MINUTES * 60_000;

    return {
      pending: pending > QUEUE_PROBE_LIMIT ? null : pending,
      oldestPendingAt: oldestAt?.toISOString() ?? null,
      state: stalled ? "stalled" : "draining",
    };
  } catch {
    // A queue it cannot read is reported as unknown rather than as healthy or as an outage;
    // the caller's own database check already decides whether the service is up.
    return { pending: null, oldestPendingAt: null, state: "unknown" };
  }
}
