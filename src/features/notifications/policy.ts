/**
 * The delivery rules that need no database.
 *
 * These are the decisions the processor makes about a single row, stated once so the
 * processor, the tests, and the documentation cannot drift into three paraphrases of one
 * policy. Everything here is pure: given a row's snapshot and "now", it says what should
 * happen next.
 *
 * Three rules:
 *
 * - **Five attempts, then failure.** The first attempt is the initial send, so a row gets
 *   four retries. A permanent provider answer fails immediately — retrying a rejected
 *   message spends money to receive the same rejection.
 *
 * - **Expiry is the event's school-local day.** A guardian told about Tuesday's absence on
 *   Wednesday has been told something useless, and a school that reactivates after a
 *   suspension must not deliver a week of stale registers. The deadline is computed from
 *   the *event*, resolved in the school's own timezone, never from the server clock.
 *
 * - **The attempt is charged at claim, not at send.** A worker that crashes mid-send has
 *   still consumed one of the five; charging at claim is what stops a row that reliably
 *   kills its worker from being retried forever.
 */

import { schoolLocalDateTimeToInstant } from "@/lib/date";

/** Maximum delivery attempts for one notification, the initial one included. */
export const MAX_NOTIFICATION_ATTEMPTS = 5;

/**
 * How long after a failed attempt the next one is due.
 *
 * Indexed by attempt number: after attempt 1 wait one minute, after attempt 4 wait eight.
 * There is no fifth entry because attempt 5 is the last.
 */
export const RETRY_BACKOFF_MINUTES: readonly number[] = [1, 2, 4, 8];

/** How long a claimed row is considered in flight before another worker may recover it. */
export const CLAIM_LEASE_MINUTES = 5;

/**
 * The delay before the retry that follows a failed attempt, or null when it was the last.
 *
 * `failedAttempt` is the attempt that just failed (1-based). Five attempts means four
 * intervals; asking for a fifth returns null rather than guessing.
 */
export function retryDelayMinutes(failedAttempt: number): number | null {
  if (failedAttempt >= MAX_NOTIFICATION_ATTEMPTS) return null;
  return RETRY_BACKOFF_MINUTES[failedAttempt - 1] ?? null;
}

/** Whether another attempt is still permitted after `failedAttempt` failed. */
export function canRetryAfter(failedAttempt: number): boolean {
  return retryDelayMinutes(failedAttempt) !== null;
}

/**
 * Why a notification is no longer worth sending, or null while it still is.
 *
 * Only expiry is decided here; consent and school status need database reads. A message
 * whose event day is over is cancelled as `EXPIRED` — the third member of the approved
 * cancel-reason set, beside the two consent reasons.
 */
export function expiryCancelReason(input: { expiresAt: Date; now: Date }): "EXPIRED" | null {
  return input.expiresAt.getTime() <= input.now.getTime() ? "EXPIRED" : null;
}

/**
 * The instant a notification's delivery validity ends.
 *
 * The end of the event's own school-local day, resolved with the school's timezone. The
 * server's timezone never enters this calculation: a school in Tehran and a server in UTC
 * disagree about when "today" ends for several hours a day, and the school's answer is the
 * one a family experiences.
 *
 * `businessDate` is a stored Gregorian `YYYY-MM-DD`. Day + 1 at 00:00 is the first instant
 * the day is over; using it directly avoids reasoning about the last instant of a day.
 */
export function endOfSchoolDay(businessDate: string, timezone: string): Date {
  const [year, month, day] = businessDate.split("-").map(Number);
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1));
  const nextBusinessDate = nextDay.toISOString().slice(0, 10);
  return schoolLocalDateTimeToInstant(nextBusinessDate, "00:00", timezone);
}

/**
 * How long a terminal notification keeps its message body and full recipient number.
 *
 * Measured from `processedAt`, the moment the row stopped changing. Thirty days is long
 * enough for a school to answer "what exactly did we tell this family" and short enough
 * that the content is not kept indefinitely; the number is a product decision, not a
 * technical one, so it lives here as one named constant rather than inline in the query.
 */
export const NOTIFICATION_CONTENT_RETENTION_DAYS = 30;

/** How many rows one cleanup batch touches. Matches the processor's own claim batch size. */
export const REDACTION_BATCH_SIZE = 20;

/** The text that replaces a redacted message. Visible in the interface, so it is Persian. */
export const REDACTED_MESSAGE = "«متن این پیام پس از پایان مهلت نگهداری حذف شده است.»";
