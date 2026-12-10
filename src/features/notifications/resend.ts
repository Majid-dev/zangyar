import "server-only";

import { and, count, eq, isNull } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { isOperationalSchool } from "@/features/schools/policy";
import {
  activityRecords,
  attendanceRecords,
  attendanceSessions,
  classActivities,
  notificationOutbox,
  schools,
} from "@/lib/db/schema";

import { endOfSchoolDay } from "./policy";
import { MAX_MANUAL_RESENDS, type ResendableNotification } from "./resend-shared";
import { resendNotificationSchema, type ResendNotificationInput } from "./schema";

/**
 * Manual re-send.
 *
 * A School Admin may ask for one notification to be sent again, up to twice per original.
 * The original row is never touched: a new row is inserted that inherits the snapshot and
 * points back at it. Resetting the original would destroy the evidence that the first
 * attempt happened, and would re-open a row the processor may already have reported on.
 *
 * Re-sending is not a way around the delivery rules. The new row is an ordinary queue entry,
 * so the processor still revalidates consent, the school's status, and the delivery window
 * when it handles it. What the re-send does own is the *window*: an original whose day has
 * ended cannot be repeated — that would be the stale message Task 8.3 refuses to deliver —
 * so a re-send is refused rather than given a fresh deadline.
 *
 * The cap is enforced by counting inside the inserting transaction. Two concurrent requests
 * for the same original therefore serialize and the second one sees the first.
 */
export { MAX_MANUAL_RESENDS, type ResendableNotification } from "./resend-shared";

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Re-sends one notification.
 *
 * The original is resolved by `(schoolId, id)` from the verified context, so an id from
 * another school resolves to nothing rather than to that school's row. A PENDING or
 * PROCESSING original already has a delivery in flight and is refused — two messages for one
 * decision is the duplicate the queue exists to prevent.
 */
export async function resendNotificationForContext(
  context: ActiveSchoolMembership,
  rawInput: ResendNotificationInput,
  options: { now?: Date } = {},
) {
  if (context.role !== "SCHOOL_ADMIN") throw new Error("Only a School Admin may re-send a notification.");
  // A re-send is a new delivery decision, so a suspended or archived school may not make
  // one. The message would only be held by the processor's school-status join anyway, and
  // telling the administrator it was queued when it cannot be sent would be a lie about
  // what is in the queue.
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");
  const input = resendNotificationSchema.parse(rawInput);
  const now = options.now ?? new Date();

  return getDb().transaction(async (tx) => {
    const [original] = await tx.select().from(notificationOutbox).where(and(
      eq(notificationOutbox.id, input.notificationId),
      eq(notificationOutbox.schoolId, context.schoolId),
    )).limit(1);

    if (!original) throw new Error("این پیام در مدرسه‌ی شما پیدا نشد.");
    if (original.status === "PENDING" || original.status === "PROCESSING") {
      throw new Error("این پیام هنوز در صف ارسال است و ارسال دوباره‌ی آن لازم نیست.");
    }

    // The cap is counted against the root — the row a family was first told to be notified
    // about — so repeating a re-send cannot multiply the two allowed repeats.
    const rootId = original.resendOfId ?? original.id;
    const [root] = original.resendOfId
      ? await tx.select().from(notificationOutbox).where(and(
          eq(notificationOutbox.id, rootId),
          eq(notificationOutbox.schoolId, context.schoolId),
        )).limit(1)
      : [original];
    if (!root) throw new Error("پیام اصلی پیدا نشد.");

    // A row lock on the root serializes two concurrent re-sends of the same notification,
    // which is what makes the count below authoritative rather than advisory. Read for
    // update rather than through `execute`, so the lock is taken inside this transaction.
    await tx.select({ id: notificationOutbox.id }).from(notificationOutbox)
      .where(and(
        eq(notificationOutbox.id, rootId),
        eq(notificationOutbox.schoolId, context.schoolId),
      )).for("update");

    const [{ value: existing }] = await tx.select({ value: count() }).from(notificationOutbox).where(and(
      eq(notificationOutbox.schoolId, context.schoolId),
      eq(notificationOutbox.resendOfId, rootId),
    ));
    if (existing >= MAX_MANUAL_RESENDS) {
      throw new Error("برای این پیام حداکثر دو بار ارسال دوباره مجاز است.");
    }

    // The original's own window is the re-send's window; see the note above.
    const event = await eventBusinessDate(tx, root);
    if (!event) throw new Error("منبع این پیام دیگر در دسترس نیست و ارسال دوباره ممکن نیست.");
    if (endOfSchoolDay(event.date, event.timezone).getTime() <= now.getTime()) {
      throw new Error("مهلت ارسال این پیام گذشته است و ارسال دوباره ممکن نیست.");
    }

    const [created] = await tx.insert(notificationOutbox).values({
      schoolId: context.schoolId,
      eventType: root.eventType,
      attendanceRecordId: root.attendanceRecordId,
      activityRecordId: root.activityRecordId,
      guardianId: root.guardianId,
      recipientMobile: root.recipientMobile,
      message: root.message,
      policyDecision: root.policyDecision,
      // A fresh key: this is a new intent, and reusing the original's would collide with it.
      idempotencyKey: `resend:${rootId}:${Number(existing) + 1}:${root.guardianId}`,
      resendOfId: original.id,
      status: "PENDING",
      nextAttemptAt: now,
    }).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "NOTIFICATION_RESENT",
      entityType: "NOTIFICATION_OUTBOX",
      entityId: created.id,
      metadata: {
        originalId: original.id,
        rootId,
        reason: input.reason,
        resendNumber: Number(existing) + 1,
      },
    });

    return created;
  });
}

/**
 * Resolves the business date and timezone of the event a notification is about.
 *
 * Read here rather than stored on the row, matching the processor: the deadline belongs to
 * the event, and a corrected school timezone applies to a pending decision.
 */
async function eventBusinessDate(
  tx: Tx,
  notification: typeof notificationOutbox.$inferSelect,
): Promise<{ date: string; timezone: string } | null> {
  const [school] = await tx.select({ timezone: schools.timezone }).from(schools)
    .where(eq(schools.id, notification.schoolId)).limit(1);
  if (!school) return null;

  if (notification.eventType === "ATTENDANCE" && notification.attendanceRecordId) {
    const [row] = await tx.select({ businessDate: attendanceSessions.businessDate })
      .from(attendanceRecords)
      .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceRecords.attendanceSessionId))
      .where(and(
        eq(attendanceRecords.id, notification.attendanceRecordId),
        eq(attendanceRecords.schoolId, notification.schoolId),
      )).limit(1);
    return row ? { date: row.businessDate, timezone: school.timezone } : null;
  }

  if (notification.eventType === "ACTIVITY" && notification.activityRecordId) {
    const [row] = await tx.select({ activityDate: classActivities.activityDate })
      .from(activityRecords)
      .innerJoin(classActivities, eq(classActivities.id, activityRecords.classActivityId))
      .where(and(
        eq(activityRecords.id, notification.activityRecordId),
        eq(activityRecords.schoolId, notification.schoolId),
      )).limit(1);
    return row ? { date: row.activityDate, timezone: school.timezone } : null;
  }

  return null;
}

/**
 * The notifications a School Admin may currently re-send, newest first, with how many
 * re-sends each already has.
 *
 * Rows that were themselves re-sends are excluded as targets: the original is the target,
 * and offering the child would let the cap be walked around by repeating the repeat.
 */
export async function listResendableNotificationsForContext(context: ActiveSchoolMembership): Promise<ResendableNotification[]> {
  const db = getDb();
  const roots = await db.select().from(notificationOutbox)
    .where(and(
      eq(notificationOutbox.schoolId, context.schoolId),
      isNull(notificationOutbox.resendOfId),
    ))
    .limit(50);

  const counts = await db.select({ rootId: notificationOutbox.resendOfId, value: count() })
    .from(notificationOutbox)
    .where(eq(notificationOutbox.schoolId, context.schoolId))
    .groupBy(notificationOutbox.resendOfId);

  const countByRoot = new Map(
    counts.filter((row) => row.rootId !== null).map((row) => [row.rootId!, Number(row.value)]),
  );

  return roots.map((row) => ({
    id: row.id,
    eventType: row.eventType,
    status: row.status,
    message: row.message,
    recipientMobile: row.recipientMobile,
    createdAt: row.createdAt,
    resendCount: countByRoot.get(row.id) ?? 0,
  }));
}
