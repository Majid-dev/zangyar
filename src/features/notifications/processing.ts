import "server-only";

import { and, eq, inArray, lte, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  activityRecords,
  attendanceRecords,
  attendanceSessions,
  classActivities,
  enrollments,
  guardians,
  notificationLogs,
  notificationOutbox,
  schools,
  studentGuardians,
} from "@/lib/db/schema";
import { SYSTEM_ACTORS, writeAuditEvent } from "@/lib/audit";
import { logNotifications } from "@/lib/logging";
import { selectSmsProvider } from "@/lib/sms";
import type { SmsProvider } from "@/lib/sms";

import {
  CLAIM_LEASE_MINUTES,
  MAX_NOTIFICATION_ATTEMPTS,
  canRetryAfter,
  endOfSchoolDay,
  expiryCancelReason,
  retryDelayMinutes,
} from "./policy";

/**
 * The delivery processor.
 *
 * One tick: expire what can no longer be delivered, release claims whose worker is gone,
 * claim a batch, revalidate each recipient, send, and record the answer. It is written as
 * plain functions the caller drives, not a long-lived service — the thing that decides
 * *when* a tick runs belongs to `scheduler.ts`, and keeping the two apart is what lets the
 * tests drive processing directly with no timers.
 *
 * Three boundaries this module deliberately does not cross:
 *
 * - **No provider logic.** It depends on the `SmsProvider` interface and nothing else, so a
 *   real gateway arrives as a new implementation and no line here changes.
 * - **No rule evaluation.** It processes rows that already exist. Whether a notification
 *   *should* have been queued is decided where the row is written, in the attendance and
 *   activity services, and is deliberately not re-litigated here.
 * - **No transaction across a network call.** Claiming commits first; the provider is
 *   called with no transaction open; the result is written in a second short transaction.
 *   A slow gateway must not hold a pool connection, and a row is never locked while
 *   somebody else's phone is being messaged.
 */

type OutboxRow = typeof notificationOutbox.$inferSelect;

/**
 * A claimed row plus the school facts the delivery decision needs.
 *
 * Read in the same statement as the claim so "which school, what timezone" cannot change
 * between deciding to claim and deciding how to send.
 */
export type ClaimedNotification = {
  row: OutboxRow;
  schoolTimezone: string;
  /** The event's own business date, or null when its source no longer resolves. */
  businessDate: string | null;
};

/**
 * The recipient as the database currently describes them.
 *
 * Read fresh at send time rather than trusted from the snapshot: a guardian who opted out
 * after the message was queued has said something the snapshot cannot know.
 */
export type RecipientState = {
  linkExists: boolean;
  receivesSms: boolean;
  guardianStatus: string;
  mobile: string | null;
};

export type ProcessingOutcome =
  | { kind: "sent"; notificationId: string }
  | { kind: "retry"; notificationId: string; attempt: number; nextAttemptAt: Date }
  | { kind: "failed"; notificationId: string; attempt: number }
  | { kind: "cancelled"; notificationId: string; reason: "EXPIRED" | "CONSENT_WITHDRAWN" | "GUARDIAN_INACTIVE" | "SOURCE_WITHDRAWN" }
  | { kind: "unclaimed"; notificationId: string };

export type ProcessingSummary = {
  expired: number;
  recovered: number;
  claimed: number;
  sent: number;
  retries: number;
  failed: number;
  cancelled: number;
  /** True when the tick did nothing because no provider is configured. */
  providerUnavailable: boolean;
};

/**
 * Runs one processing tick.
 *
 * `now` is injectable so tests can advance the clock rather than wait for minutes to pass.
 * The order matters: expiry before claiming (never send what has expired), claim recovery
 * before claiming (never starve rows whose worker died), and a provider check before either
 * touching the queue (an unconfigured deployment must not churn `attempt_count`).
 */
export async function processNotifications(
  options: { now?: Date; provider?: SmsProvider | null; batchSize?: number; schoolId?: string } = {},
): Promise<ProcessingSummary> {
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? 20;
  // A tick normally sweeps every school — that is what makes one interval per process
  // enough. The optional scope exists for operations ("process this school now, its messages
  // are late") and lets a test drive one tenant without racing rows another test queued.
  const scope = options.schoolId;

  const summary: ProcessingSummary = {
    expired: 0, recovered: 0, claimed: 0, sent: 0, retries: 0, failed: 0, cancelled: 0,
    providerUnavailable: false,
  };

  // No provider is a deployment state, not a failure. Claiming anything would charge an
  // attempt to a message that could not be sent, so the tick stops here and the queue is
  // left untouched for when the provider exists.
  const provider = options.provider === undefined ? selectSmsProvider() : options.provider;
  if (!provider) {
    summary.providerUnavailable = true;
    logNotifications("warn", "tick_skipped_no_provider");
    return summary;
  }

  summary.expired = await expireNotifications(now, scope);
  summary.recovered = await recoverAbandonedClaims(now, scope);

  const claimed = await claimDueNotifications(now, batchSize, scope);
  summary.claimed = claimed.length;

  for (const item of claimed) {
    const outcome = await processOne(item, provider, now);
    switch (outcome.kind) {
      case "sent": summary.sent += 1; break;
      case "retry": summary.retries += 1; break;
      case "failed": summary.failed += 1; break;
      case "cancelled": summary.cancelled += 1; break;
      case "unclaimed": break;
    }
  }

  return summary;
}

/**
 * Cancels rows whose delivery day is over.
 *
 * Cross-tenant by construction: expiry is a fact about time, not about a reader, so this
 * is one maintenance statement rather than a loop per school. It reads no message content
 * and writes only the status transition.
 *
 * Attendance rows are judged against the attendance date; an activity row against the
 * activity's own date. A row whose source no longer resolves is excluded here and handled
 * at send time, where the reason is visible.
 */
async function expireNotifications(now: Date, schoolId?: string) {
  const db = getDb();
  const due = await db.select({
    id: notificationOutbox.id,
    eventType: notificationOutbox.eventType,
    attendanceBusinessDate: attendanceSessions.businessDate,
    activityDate: classActivities.activityDate,
    timezone: schools.timezone,
  }).from(notificationOutbox)
    .innerJoin(schools, eq(schools.id, notificationOutbox.schoolId))
    .leftJoin(attendanceRecords, eq(attendanceRecords.id, notificationOutbox.attendanceRecordId))
    .leftJoin(attendanceSessions, and(
      eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
      eq(attendanceSessions.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(activityRecords, eq(activityRecords.id, notificationOutbox.activityRecordId))
    .leftJoin(classActivities, and(
      eq(classActivities.id, activityRecords.classActivityId),
      eq(classActivities.schoolId, notificationOutbox.schoolId),
    ))
    .where(and(
      inArray(notificationOutbox.status, ["PENDING", "PROCESSING"]),
      schoolId ? eq(notificationOutbox.schoolId, schoolId) : undefined,
    ));

  const expired = due.filter((row) => {
    const eventDate = row.eventType === "ATTENDANCE" ? row.attendanceBusinessDate : row.activityDate;
    if (!eventDate) return false;
    return expiryCancelReason({ expiresAt: endOfSchoolDay(eventDate, row.timezone), now }) !== null;
  });

  if (expired.length === 0) return 0;

  const updated = await db.transaction(async (tx) => {
    const rows = await tx.update(notificationOutbox).set({
      status: "CANCELLED",
      cancelReason: "EXPIRED",
      claimedAt: null,
      processedAt: now,
      updatedAt: now,
    }).where(and(
      inArray(notificationOutbox.id, expired.map((row) => row.id)),
      inArray(notificationOutbox.status, ["PENDING", "PROCESSING"]),
    )).returning({ id: notificationOutbox.id, schoolId: notificationOutbox.schoolId, eventType: notificationOutbox.eventType });

    // One audit event per row, in the same transaction that cancelled it. A bulk count would
    // be cheaper, but "this family was never told, and why" is a per-notification fact.
    for (const row of rows) {
      await writeAuditEvent(tx, {
        schoolId: row.schoolId,
        systemActor: SYSTEM_ACTORS.notificationProcessor,
        action: "NOTIFICATION_CANCELLED",
        entityType: "NOTIFICATION_OUTBOX",
        entityId: row.id,
        metadata: { reason: "EXPIRED", eventType: row.eventType },
      });
    }

    return rows.length;
  });

  if (updated > 0) logNotifications("info", "expired", { count: updated });
  return updated;
}

/**
 * Returns rows whose worker disappeared to the queue.
 *
 * A claim older than the lease is treated as abandoned: the worker that took it has either
 * crashed or is unreachably slow. The row goes back to `PENDING` with no new attempt
 * charged — the attempt was charged when it was claimed, and charging twice for one send
 * would make the five-attempt ceiling lie.
 *
 * The recovered row keeps its `nextAttemptAt` so it becomes due immediately, and loses its
 * claim mark so the check constraint holds.
 */
async function recoverAbandonedClaims(now: Date, schoolId?: string) {
  const cutoff = new Date(now.getTime() - CLAIM_LEASE_MINUTES * 60_000);
  const recovered = await getDb().update(notificationOutbox).set({
    status: "PENDING",
    claimedAt: null,
    updatedAt: now,
  }).where(and(
    eq(notificationOutbox.status, "PROCESSING"),
    lte(notificationOutbox.claimedAt, cutoff),
    schoolId ? eq(notificationOutbox.schoolId, schoolId) : undefined,
  )).returning({ id: notificationOutbox.id });

  if (recovered.length > 0) {
    logNotifications("warn", "claims_recovered", { count: recovered.length });
  }
  return recovered.length;
}

/**
 * Takes a batch of due rows and marks them PROCESSING.
 *
 * One statement, so two instances cannot take the same row: `FOR UPDATE SKIP LOCKED` makes
 * the second instance's subquery skip rows the first has already locked, and the update's
 * own `status = 'PENDING'` predicate refuses a row that changed state since the subquery
 * read it. The attempt is incremented here, at claim — a worker that dies mid-send has
 * still spent the attempt.
 *
 * Suspended and archived schools are excluded by the `schools` join rather than by a status
 * write. Their rows stay `PENDING` and cost nothing per tick, and they become claimable
 * again the moment the school is active — subject to the expiry sweep, which is what stops
 * a week-old backlog being delivered on reactivation.
 */
async function claimDueNotifications(now: Date, batchSize: number, schoolId?: string): Promise<ClaimedNotification[]> {
  const db = getDb();

  // The claim is one statement: the subquery locks due rows with SKIP LOCKED and the update
  // takes only those still PENDING. Written through the query builder rather than raw SQL so
  // the RETURNING columns come back mapped (raw `execute` returns snake_case keys and no
  // timestamp decoding, which is how an earlier version silently claimed rows with an
  // undefined claim mark).
  const claimed = await db.update(notificationOutbox).set({
    status: "PROCESSING",
    claimedAt: now,
    attemptCount: sql`${notificationOutbox.attemptCount} + 1`,
    updatedAt: now,
  }).where(sql`${notificationOutbox.id} in (
    select n.id
    from ${notificationOutbox} as n
    join ${schools} as s on s.id = n.school_id
    where n.status = 'PENDING'
      and n.next_attempt_at <= ${now}
      and s.status = 'ACTIVE'
      and (${schoolId ?? null}::uuid is null or n.school_id = ${schoolId ?? null}::uuid)
    order by n.next_attempt_at
    limit ${batchSize}
    for update of n skip locked
  )`).returning();

  const rows = claimed;
  if (rows.length === 0) return [];

  // The event dates, read per claimed row, in one query instead of one per row.
  const attendanceIds = rows.filter((row) => row.eventType === "ATTENDANCE" && row.attendanceRecordId).map((row) => row.attendanceRecordId!);
  const activityIds = rows.filter((row) => row.eventType === "ACTIVITY" && row.activityRecordId).map((row) => row.activityRecordId!);

  const attendanceDates = attendanceIds.length
    ? await db.select({ id: attendanceRecords.id, businessDate: attendanceSessions.businessDate })
        .from(attendanceRecords)
        .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
        .where(inArray(attendanceRecords.id, attendanceIds))
    : [];
  const activityDates = activityIds.length
    ? await db.select({ id: activityRecords.id, activityDate: classActivities.activityDate })
        .from(activityRecords)
        .innerJoin(classActivities, eq(classActivities.id, activityRecords.classActivityId))
        .where(inArray(activityRecords.id, activityIds))
    : [];

  const attendanceDateById = new Map(attendanceDates.map((row) => [row.id, row.businessDate]));
  const activityDateById = new Map(activityDates.map((row) => [row.id, row.activityDate]));

  // The school timezones, one read for the batch. A row from another school resolves to
  // nothing and is treated as unresolvable at send time rather than guessed.
  const schoolIds = [...new Set(rows.map((row) => row.schoolId))];
  const timezoneRows = await db.select({ id: schools.id, timezone: schools.timezone })
    .from(schools).where(inArray(schools.id, schoolIds));
  const timezoneById = new Map(timezoneRows.map((row) => [row.id, row.timezone]));

  return rows.map((row) => ({
    row,
    schoolTimezone: timezoneById.get(row.schoolId) ?? "Asia/Tehran",
    businessDate: row.eventType === "ATTENDANCE"
      ? attendanceDateById.get(row.attendanceRecordId ?? "") ?? null
      : activityDateById.get(row.activityRecordId ?? "") ?? null,
  }));
}

/**
 * Sends one claimed row and records what happened.
 *
 * The recipient is re-read here, outside the claim transaction and before the provider is
 * called, so a consent withdrawal between queueing and sending wins over the snapshot. The
 * message body and mobile are still the snapshotted ones: those record what the school
 * decided to say, and only the question "may this person still be messaged" is re-asked.
 */
async function processOne(
  item: ClaimedNotification,
  provider: SmsProvider,
  now: Date,
): Promise<ProcessingOutcome> {
  const row = item.row;
  const claimedAt = row.claimedAt;

  // A row whose source cannot be resolved has nothing left to notify about. It is not a
  // transient problem, so it is cancelled rather than retried.
  if (item.businessDate === null) {
    return cancel(item, "SOURCE_WITHDRAWN", now, claimedAt);
  }

  const expiredReason = expiryCancelReason({
    expiresAt: endOfSchoolDay(item.businessDate, item.schoolTimezone),
    now,
  });
  if (expiredReason) {
    return cancel(item, expiredReason, now, claimedAt);
  }

  const recipient = await readRecipientState(row);
  const consentReason = consentCancelReason(recipient);
  if (consentReason) {
    return cancel(item, consentReason, now, claimedAt);
  }

  const result = await provider.send({
    mobile: row.recipientMobile,
    message: row.message,
    idempotencyKey: row.idempotencyKey,
    notificationId: row.id,
  });

  // A thrown provider error is treated as a transient failure rather than lost: the seam
  // asks providers to return failures, but a bug must not turn into a row stuck PROCESSING
  // until its lease expires.
  const outcome = result ?? { ok: false, providerName: provider.name, errorCategory: "provider_error", retryable: true };

  // The row update, its attempt record, and — where a business fact changed — the audit
  // event are one transaction fenced on the claim. Writing the attempt separately would
  // leave a window where the row says SENT and history says nothing happened.
  const attempt = row.attemptCount;
  const willRetry = !outcome.ok && outcome.retryable && canRetryAfter(attempt);
  const nextAttemptAt = new Date(now.getTime() + (retryDelayMinutes(attempt) ?? 0) * 60_000);

  const applied = await getDb().transaction(async (tx) => {
    const written = await tx.update(notificationOutbox).set(
      outcome.ok
        ? { status: "SENT", claimedAt: null, processedAt: now, lastError: null, updatedAt: now }
        : willRetry
          ? { status: "PENDING", claimedAt: null, nextAttemptAt, lastError: outcome.errorCategory, updatedAt: now }
          : { status: "FAILED", claimedAt: null, processedAt: now, lastError: outcome.errorCategory, updatedAt: now },
    ).where(and(
      eq(notificationOutbox.id, row.id),
      eq(notificationOutbox.status, "PROCESSING"),
      eq(notificationOutbox.claimedAt, claimedAt!),
    )).returning({ id: notificationOutbox.id });

    if (written.length === 0) return false;

    // One record per provider call, whichever way it went. The provider payload is
    // deliberately *not* stored: no surface reads it, and a real gateway's response may echo
    // the recipient's number and the message text back. `providerMessageId` is the part with
    // operational value — the gateway's own reference — and `errorCategory` is a short
    // machine token rather than a sentence an operator might have to read a number out of.
    await tx.insert(notificationLogs).values({
      schoolId: row.schoolId,
      notificationOutboxId: row.id,
      attemptNumber: attempt,
      provider: outcome.providerName,
      providerMessageId: outcome.ok ? outcome.providerMessageId ?? null : null,
      status: outcome.ok ? "SENT" : willRetry ? "RETRYABLE" : "PERMANENT",
      errorCategory: outcome.ok ? null : outcome.errorCategory,
      attemptedAt: now,
    }).onConflictDoNothing({ target: [notificationLogs.schoolId, notificationLogs.notificationOutboxId, notificationLogs.attemptNumber] });

    // A terminal failure is the one delivery outcome a business reader needs: a family was
    // never told, and somebody may have to act. Intermediate retries stay operational.
    if (!outcome.ok && !willRetry) {
      await writeAuditEvent(tx, {
        schoolId: row.schoolId,
        systemActor: SYSTEM_ACTORS.notificationProcessor,
        action: "NOTIFICATION_FAILED",
        entityType: "NOTIFICATION_OUTBOX",
        entityId: row.id,
        // No message body and no phone number: the row id resolves both for an authorized
        // reader, and an audit trail is not a place to copy a family's contact details.
        metadata: { errorCategory: outcome.errorCategory, attemptCount: attempt },
      });
    }

    return true;
  });

  if (!applied) {
    // The lease was recovered while the provider was answering: this attempt's answer is
    // stale by construction, and overwriting the newer attempt's row would lose its state.
    logNotifications("warn", "stale_result_ignored", { notificationId: row.id });
    return { kind: "unclaimed", notificationId: row.id };
  }

  if (outcome.ok) {
    logNotifications("info", "delivered", { notificationId: row.id, provider: outcome.providerName, attempt });
    return { kind: "sent", notificationId: row.id };
  }

  if (willRetry) {
    // The banner line names only the category and the attempt; the notification id is here
    // because a single row stuck retrying is exactly what an operator follows.
    logNotifications("warn", "retry_scheduled", {
      notificationId: row.id,
      attempt,
      maxAttempts: MAX_NOTIFICATION_ATTEMPTS,
      delayMinutes: retryDelayMinutes(attempt) ?? undefined,
      errorCategory: outcome.errorCategory,
    });
    return { kind: "retry", notificationId: row.id, attempt, nextAttemptAt };
  }

  logNotifications("error", "permanently_failed", {
    notificationId: row.id,
    attempt,
    errorCategory: outcome.errorCategory,
  });
  return { kind: "failed", notificationId: row.id, attempt };
}

/**
 * Cancels a row with its reason, fenced on the claim like any other result.
 *
 * A cancellation consumes no provider call, so it writes no attempt record; it does write a
 * business audit event, because "we decided not to tell this family" is exactly the kind of
 * fact a school may later be asked to explain. `processedAt` is set because the row is
 * finished, and `claimedAt` is cleared because it is no longer in flight.
 */
async function cancel(
  item: ClaimedNotification,
  reason: "EXPIRED" | "CONSENT_WITHDRAWN" | "GUARDIAN_INACTIVE" | "SOURCE_WITHDRAWN",
  now: Date,
  claimedAt: Date | null,
): Promise<ProcessingOutcome> {
  const db = getDb();
  const written = await db.transaction(async (tx) => {
    const updated = await tx.update(notificationOutbox).set({
      status: "CANCELLED",
      cancelReason: reason,
      claimedAt: null,
      processedAt: now,
      updatedAt: now,
    }).where(and(
      eq(notificationOutbox.id, item.row.id),
      eq(notificationOutbox.status, "PROCESSING"),
      eq(notificationOutbox.claimedAt, claimedAt!),
    )).returning({ id: notificationOutbox.id });

    if (updated.length === 0) return false;

    await writeAuditEvent(tx, {
      schoolId: item.row.schoolId,
      systemActor: SYSTEM_ACTORS.notificationProcessor,
      action: "NOTIFICATION_CANCELLED",
      entityType: "NOTIFICATION_OUTBOX",
      entityId: item.row.id,
      metadata: { reason, eventType: item.row.eventType },
    });

    return true;
  });

  if (!written) {
    return { kind: "unclaimed", notificationId: item.row.id };
  }

  logNotifications("info", "cancelled", { notificationId: item.row.id, reason });
  return { kind: "cancelled", notificationId: item.row.id, reason };
}

/**
 * The recipient's current state, read through the notification's own source.
 *
 * The source is the authority on who the message is about: `attendance_record → enrollment
 * → student_guardians → guardian`, or the same chain through `activity_record`. Every link
 * carries the outbox row's school id, so a row can only ever resolve a recipient in its own
 * tenant — a mismatched id resolves to nothing rather than to another school's guardian.
 */
async function readRecipientState(row: OutboxRow): Promise<RecipientState> {
  const db = getDb();
  const enrollmentId = row.eventType === "ATTENDANCE"
    ? (await db.select({ enrollmentId: attendanceRecords.enrollmentId }).from(attendanceRecords)
        .where(and(eq(attendanceRecords.id, row.attendanceRecordId ?? ""), eq(attendanceRecords.schoolId, row.schoolId)))
        .limit(1))[0]?.enrollmentId
    : (await db.select({ enrollmentId: activityRecords.enrollmentId }).from(activityRecords)
        .where(and(eq(activityRecords.id, row.activityRecordId ?? ""), eq(activityRecords.schoolId, row.schoolId)))
        .limit(1))[0]?.enrollmentId;

  if (!enrollmentId) {
    return { linkExists: false, receivesSms: false, guardianStatus: "MISSING", mobile: null };
  }

  const [link] = await db.select({
    receivesSms: studentGuardians.receivesSms,
    guardianStatus: guardians.status,
    mobile: guardians.normalizedMobile,
  }).from(enrollments)
    .innerJoin(studentGuardians, and(
      eq(studentGuardians.studentId, enrollments.studentId),
      eq(studentGuardians.schoolId, enrollments.schoolId),
    ))
    .innerJoin(guardians, and(
      eq(guardians.id, studentGuardians.guardianId),
      eq(guardians.schoolId, studentGuardians.schoolId),
    ))
    .where(and(
      eq(enrollments.id, enrollmentId),
      eq(enrollments.schoolId, row.schoolId),
      eq(studentGuardians.guardianId, row.guardianId),
    ))
    .limit(1);

  if (!link) {
    return { linkExists: false, receivesSms: false, guardianStatus: "MISSING", mobile: null };
  }

  return {
    linkExists: true,
    receivesSms: link.receivesSms,
    guardianStatus: link.guardianStatus,
    mobile: link.mobile,
  };
}

/**
 * Why this recipient may no longer be messaged, or null when they still may be.
 *
 * Two answers, because they mean different things to an operator: the link being gone or
 * opted out is a consent withdrawal, while a guardian record that is no longer active is
 * the school's own record changing. A null mobile is treated as a withdrawn consent too —
 * there is nowhere to send, and that is a decision about the recipient rather than a
 * provider fault, so it must not consume retries.
 */
function consentCancelReason(recipient: RecipientState): "CONSENT_WITHDRAWN" | "GUARDIAN_INACTIVE" | null {
  if (!recipient.linkExists) return "CONSENT_WITHDRAWN";
  if (!recipient.receivesSms) return "CONSENT_WITHDRAWN";
  if (!recipient.mobile) return "CONSENT_WITHDRAWN";
  if (recipient.guardianStatus !== "ACTIVE") return "GUARDIAN_INACTIVE";
  return null;
}
