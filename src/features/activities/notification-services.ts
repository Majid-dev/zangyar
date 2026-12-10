import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  activityRecords,
  classActivities,
  enrollments,
  guardians,
  notificationOutbox,
  studentGuardians,
  students,
} from "@/lib/db/schema";
import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { formatPersianDateShort } from "@/lib/date";

import { ACTIVITY_CATEGORY_LABELS, ACTIVITY_OUTCOME_LABELS, type ActivityCategory, type ActivityOutcome } from "./policy";
import {
  activityOutcomeIdempotencyKey,
  activityOutcomeMessage,
  shouldNotifyActivityOutcome,
} from "./notification-policy";
import { readNotificationRules } from "@/features/notifications/settings-queries";
import { toPersianDigits } from "@/lib/jalali";

type NotificationTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Queues the guardian messages one outcome write implies, inside the caller's transaction.
 *
 * Called from `recordActivityOutcomesForContext` after the outcome row is written, with the
 * transaction that wrote it — the same shape attendance uses, and for the same reason: the
 * intent must not exist unless the record does, and the record must not fail because a
 * message could not be queued. Nothing here calls a provider. The row is a `PENDING`
 * `notification_outbox` item, and delivery is the worker's job (Phase 8).
 *
 * Every refusal is silent rather than an error. A school with the switch off, an outcome
 * that is not attention-worthy, a correction of a row already notified, or a student with
 * no SMS-eligible guardian is a normal state, and turning any of them into a thrown error
 * would fail a save the teacher is entitled to make.
 *
 * @param input.previousOutcome The outcome stored before this write, or null.
 * @param input.previousScore The score stored before this write, or null. Both are passed
 *   in rather than re-read, because the caller has already read the row inside the same
 *   transaction and a second read could disagree.
 */
export async function queueActivityOutcomeNotification(
  tx: NotificationTransaction,
  context: ActiveSchoolMembership,
  input: {
    activityRecordId: string;
    outcome: ActivityOutcome | null;
    score: string | null;
    previousOutcome: ActivityOutcome | null;
    previousScore: string | null;
    activity: typeof classActivities.$inferSelect;
    studentName: string;
  },
) {
  // The school's rules, read inside the caller's transaction so a settings save that lands
  // mid-request cannot split the difference between the switch and the mode.
  const rules = await readNotificationRules(context.schoolId, tx);

  if (!shouldNotifyActivityOutcome({
    outcome: input.outcome,
    // Numeric columns come back as strings from the driver; the rule compares a number.
    score: input.score === null ? null : Number(input.score),
    previousOutcome: input.previousOutcome,
    previousScore: input.previousScore,
    activityStatus: input.activity.status,
    category: input.activity.category as ActivityCategory,
    rules,
  })) {
    return;
  }

  const recipients = await listSmsGuardians(tx, context, input.activityRecordId);
  if (recipients.length === 0) return;

  const message = activityOutcomeMessage({
    studentName: input.studentName,
    activityTitle: input.activity.title,
    categoryLabel: ACTIVITY_CATEGORY_LABELS[input.activity.category as ActivityCategory] ?? input.activity.category,
    // Exactly one of the two is present, by the category's shape: a participation or
    // quality row carries a code and no score, a scored row the reverse.
    outcomeLabel: input.outcome ? ACTIVITY_OUTCOME_LABELS[input.outcome] : null,
    scoreLabel: input.score === null ? null : `${toPersianDigits(Number(input.score).toString())} از ۲۰`,
    persianDate: formatPersianDateShort(input.activity.activityDate),
  });

  for (const guardian of recipients) {
    await tx.insert(notificationOutbox).values({
      schoolId: context.schoolId,
      eventType: "ACTIVITY",
      activityRecordId: input.activityRecordId,
      guardianId: guardian.id,
      recipientMobile: guardian.normalizedMobile!,
      message,
      // The policy decision in effect when the intent was written, snapshotted the same way
      // attendance snapshots it: turning the switch off later must not retract a message the
      // school had already decided to send.
      policyDecision: true,
      idempotencyKey: activityOutcomeIdempotencyKey({
        activityRecordId: input.activityRecordId,
        guardianId: guardian.id,
      }),
    }).onConflictDoNothing({ target: [notificationOutbox.schoolId, notificationOutbox.idempotencyKey] });
  }
}

/**
 * The SMS-eligible guardians of the student behind one outcome record.
 *
 * The student is resolved *through* the outcome record rather than taken from the caller:
 * the record is already tenant-scoped by the write that produced it, and the join chain
 * `activity_record → enrollment → student_guardians → guardian` keeps the recipient
 * relationship a database fact instead of an argument. Every link carries `schoolId`, so a
 * record from another school resolves to nothing rather than to that school's guardians.
 *
 * Eligibility is the register's rule, restated for activities: the guardian link asks for
 * `receivesSms`, the guardian must be `ACTIVE`, and a normalized mobile must exist —
 * a guardian the school cannot reach is not a recipient, and a null number would otherwise
 * become a null `recipient_mobile` on a not-null column.
 */
async function listSmsGuardians(
  tx: NotificationTransaction,
  context: ActiveSchoolMembership,
  activityRecordId: string,
) {
  return tx.select({
    id: guardians.id,
    normalizedMobile: guardians.normalizedMobile,
  }).from(activityRecords)
    .innerJoin(enrollments, and(
      eq(enrollments.id, activityRecords.enrollmentId),
      eq(enrollments.schoolId, context.schoolId),
    ))
    .innerJoin(studentGuardians, and(
      eq(studentGuardians.studentId, enrollments.studentId),
      eq(studentGuardians.schoolId, context.schoolId),
      eq(studentGuardians.receivesSms, true),
    ))
    .innerJoin(guardians, and(
      eq(guardians.id, studentGuardians.guardianId),
      eq(guardians.schoolId, context.schoolId),
      eq(guardians.status, "ACTIVE"),
      sql`${guardians.normalizedMobile} is not null`,
    ))
    .where(and(
      eq(activityRecords.id, activityRecordId),
      eq(activityRecords.schoolId, context.schoolId),
    ));
}

/**
 * The student name an outcome row belongs to, for the message.
 *
 * Read here rather than accepted from the caller for the same reason the recipient is: the
 * name in a message sent to a family must be the record's own.
 */
export async function activityOutcomeStudentName(
  tx: NotificationTransaction,
  context: ActiveSchoolMembership,
  enrollmentId: string,
) {
  const [row] = await tx.select({ firstName: students.firstName, lastName: students.lastName })
    .from(enrollments)
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .where(and(eq(enrollments.id, enrollmentId), eq(enrollments.schoolId, context.schoolId)))
    .limit(1);
  return row ? `${row.firstName} ${row.lastName}` : null;
}
