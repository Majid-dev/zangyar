import "server-only";

import { and, asc, count, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  activityRecords,
  attendanceRecords,
  attendanceSessions,
  classActivities,
  classrooms,
  enrollments,
  auditLogs,
  notificationLogs,
  notificationOutbox,
  students,
} from "@/lib/db/schema";
import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { type AttemptStatus, type NotificationStatus } from "./notification-labels";

/**
 * The notification-delivery reads behind `/notifications`.
 *
 * Two shapes, one question: a page of the school's notifications to scan, and one
 * notification opened far enough to explain itself. Both are scoped by the school id taken
 * from the verified membership — never from the query string — and every join that reaches a
 * student or a class carries the same school id, so a row from another tenant resolves to
 * nothing rather than to that tenant's people.
 *
 * Reading never writes. Nothing here claims a row, transitions a status, or asks the worker
 * to do anything; a page load is not a delivery event.
 */

export {
  ATTEMPT_STATUS_LABELS,
  NOTIFICATION_CANCEL_REASON_LABELS,
  NOTIFICATION_EVENT_LABELS,
  NOTIFICATION_STATUS_LABELS,
  type AttemptStatus,
  type NotificationEventType,
  type NotificationStatus,
} from "./notification-labels";

export type NotificationListFilter = {
  status?: "PENDING" | "PROCESSING" | "SENT" | "FAILED" | "CANCELLED";
  eventType?: "ATTENDANCE" | "ACTIVITY";
  classroomId?: string;
  studentId?: string;
  fromDate?: string;
  toDate?: string;
  page?: number;
};

export const NOTIFICATIONS_PER_PAGE = 25;

export type NotificationListRow = {
  id: string;
  eventType: "ATTENDANCE" | "ACTIVITY";
  status: NotificationStatus;
  message: string;
  recipientMobile: string;
  attemptCount: number;
  createdAt: Date;
  nextAttemptAt: Date;
  processedAt: Date | null;
  cancelReason: string | null;
  /** The student the message is about, through the notification's own source. */
  studentName: string | null;
  studentNumber: string | null;
  classroomName: string | null;
  /** The event's own date, which is what the delivery window is measured against. */
  eventDate: string | null;
  resendOfId: string | null;
  resendCount: number;
};

/**
 * One page of the school's notifications, newest first.
 *
 * The student, class, and event date come through two different chains depending on the
 * event type, so each is left-joined from its own source and coalesced. A left join rather
 * than an inner one is deliberate: a notification whose source was archived or removed is
 * still a delivery fact the school may need to see, and hiding it would make the list
 * disagree with the audit trail.
 */
export async function listNotificationsForContext(
  context: ActiveSchoolMembership,
  filter: NotificationListFilter = {},
): Promise<{ rows: NotificationListRow[]; total: number; page: number }> {
  const db = getDb();
  const page = Math.max(1, filter.page ?? 1);

  const conditions: SQL[] = [eq(notificationOutbox.schoolId, context.schoolId)];
  if (filter.status) conditions.push(eq(notificationOutbox.status, filter.status));
  if (filter.eventType) conditions.push(eq(notificationOutbox.eventType, filter.eventType));
  // The date range is on when the notification was written, because that is the column the
  // page sorts by and the one an administrator means by "this week's messages".
  if (filter.fromDate) conditions.push(gte(notificationOutbox.createdAt, new Date(`${filter.fromDate}T00:00:00Z`)));
  if (filter.toDate) conditions.push(lte(notificationOutbox.createdAt, new Date(`${filter.toDate}T23:59:59.999Z`)));
  if (filter.studentId) conditions.push(eq(enrollments.studentId, filter.studentId));
  if (filter.classroomId) conditions.push(eq(enrollments.classroomId, filter.classroomId));

  const rows = await db.select({
    notification: notificationOutbox,
    studentFirstName: students.firstName,
    studentLastName: students.lastName,
    studentNumber: students.studentNumber,
    classroomName: classrooms.name,
    attendanceDate: attendanceSessions.businessDate,
    activityDate: classActivities.activityDate,
  }).from(notificationOutbox)
    .leftJoin(attendanceRecords, and(
      eq(attendanceRecords.id, notificationOutbox.attendanceRecordId),
      eq(attendanceRecords.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(attendanceSessions, and(
      eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
      eq(attendanceSessions.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(activityRecords, and(
      eq(activityRecords.id, notificationOutbox.activityRecordId),
      eq(activityRecords.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(classActivities, and(
      eq(classActivities.id, activityRecords.classActivityId),
      eq(classActivities.schoolId, notificationOutbox.schoolId),
    ))
    // Both event types resolve their enrollment the same way downstream; the join is left
    // so a source that no longer exists still appears with its delivery status.
    .leftJoin(enrollments, and(
      eq(enrollments.schoolId, notificationOutbox.schoolId),
      // Either source may be the one that names the enrollment: an activity carries it on
      // its own record, an attendance on the attendance row.
      eq(enrollments.id, sql`coalesce(${attendanceRecords.enrollmentId}, ${activityRecords.enrollmentId})`),
    ))
    .leftJoin(students, eq(students.id, enrollments.studentId))
    .leftJoin(classrooms, and(
      eq(classrooms.schoolId, notificationOutbox.schoolId),
      eq(classrooms.id, enrollments.classroomId),
    ))
    .where(and(...conditions))
    .orderBy(desc(notificationOutbox.createdAt), desc(notificationOutbox.id))
    .limit(NOTIFICATIONS_PER_PAGE)
    .offset((page - 1) * NOTIFICATIONS_PER_PAGE);

  const [totals] = await db.select({ value: count() }).from(notificationOutbox)
    .leftJoin(attendanceRecords, and(
      eq(attendanceRecords.id, notificationOutbox.attendanceRecordId),
      eq(attendanceRecords.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(activityRecords, and(
      eq(activityRecords.id, notificationOutbox.activityRecordId),
      eq(activityRecords.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(enrollments, and(
      eq(enrollments.schoolId, notificationOutbox.schoolId),
      // Either source may be the one that names the enrollment: an activity carries it on
      // its own record, an attendance on the attendance row.
      eq(enrollments.id, sql`coalesce(${attendanceRecords.enrollmentId}, ${activityRecords.enrollmentId})`),
    ))
    .where(and(...conditions));

  const resendCounts = await db.select({ rootId: notificationOutbox.resendOfId, value: count() })
    .from(notificationOutbox)
    .where(eq(notificationOutbox.schoolId, context.schoolId))
    .groupBy(notificationOutbox.resendOfId);
  const countByRoot = new Map(resendCounts.filter((row) => row.rootId).map((row) => [row.rootId!, Number(row.value)]));

  return {
    page,
    total: Number(totals?.value ?? 0),
    rows: rows.map((row) => ({
      id: row.notification.id,
      eventType: row.notification.eventType,
      status: row.notification.status,
      message: row.notification.message,
      recipientMobile: row.notification.recipientMobile,
      attemptCount: row.notification.attemptCount,
      createdAt: row.notification.createdAt,
      nextAttemptAt: row.notification.nextAttemptAt,
      processedAt: row.notification.processedAt,
      cancelReason: row.notification.cancelReason,
      studentName: row.studentFirstName ? `${row.studentFirstName} ${row.studentLastName}` : null,
      studentNumber: row.studentNumber,
      classroomName: row.classroomName,
      eventDate: row.notification.eventType === "ATTENDANCE" ? row.attendanceDate : row.activityDate,
      resendOfId: row.notification.resendOfId,
      resendCount: countByRoot.get(row.notification.resendOfId ?? row.notification.id) ?? 0,
    })),
  };
}

export type NotificationDetail = {
  notification: NotificationListRow & {
    policyDecision: boolean;
    lastError: string | null;
    claimedAt: Date | null;
  };
  /** Every provider call, oldest first. Empty when no provider was ever called. */
  attempts: {
    id: string;
    attemptNumber: number;
    provider: string;
    status: AttemptStatus;
    providerMessageId: string | null;
    errorCategory: string | null;
    response: Record<string, unknown> | null;
    attemptedAt: Date;
  }[];
  /** The notification this one repeats, when it is a re-send; else null. */
  original: { id: string; createdAt: Date } | null;
  /** Notifications that repeat this one, oldest first. */
  resends: { id: string; status: NotificationStatus; createdAt: Date; attemptCount: number }[];
  /** Audit events that name this notification. */
  auditEvents: { id: string; action: string; actorUserId: string | null; systemActor: string | null; metadata: Record<string, unknown> | null; occurredAt: Date }[];
};

/**
 * One notification, with its attempt history, its re-send linkage, and the audit events
 * that name it.
 *
 * The row is resolved by `(schoolId, id)` from the verified context, so an id from another
 * school returns null and the page renders "not found" — the same answer a teacher gets,
 * without confirming the id exists somewhere.
 */
export async function getNotificationDetailForContext(
  context: ActiveSchoolMembership,
  id: string,
): Promise<NotificationDetail | null> {
  const db = getDb();

  const rows = await db.select({
    notification: notificationOutbox,
    studentFirstName: students.firstName,
    studentLastName: students.lastName,
    studentNumber: students.studentNumber,
    classroomName: classrooms.name,
    attendanceDate: attendanceSessions.businessDate,
    activityDate: classActivities.activityDate,
  }).from(notificationOutbox)
    .leftJoin(attendanceRecords, and(
      eq(attendanceRecords.id, notificationOutbox.attendanceRecordId),
      eq(attendanceRecords.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(attendanceSessions, and(
      eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
      eq(attendanceSessions.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(activityRecords, and(
      eq(activityRecords.id, notificationOutbox.activityRecordId),
      eq(activityRecords.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(classActivities, and(
      eq(classActivities.id, activityRecords.classActivityId),
      eq(classActivities.schoolId, notificationOutbox.schoolId),
    ))
    .leftJoin(enrollments, and(
      eq(enrollments.schoolId, notificationOutbox.schoolId),
      // Either source may be the one that names the enrollment: an activity carries it on
      // its own record, an attendance on the attendance row.
      eq(enrollments.id, sql`coalesce(${attendanceRecords.enrollmentId}, ${activityRecords.enrollmentId})`),
    ))
    .leftJoin(students, eq(students.id, enrollments.studentId))
    .leftJoin(classrooms, and(
      eq(classrooms.schoolId, notificationOutbox.schoolId),
      eq(classrooms.id, enrollments.classroomId),
    ))
    .where(and(eq(notificationOutbox.id, id), eq(notificationOutbox.schoolId, context.schoolId)))
    .limit(1);

  const found = rows[0];
  if (!found) return null;

  const [attempts, originals, resends, resendCounts, audits] = await Promise.all([
    db.select().from(notificationLogs)
      .where(and(
        eq(notificationLogs.schoolId, context.schoolId),
        eq(notificationLogs.notificationOutboxId, id),
      ))
      .orderBy(asc(notificationLogs.attemptNumber)),
    found.notification.resendOfId
      ? db.select({ id: notificationOutbox.id, createdAt: notificationOutbox.createdAt }).from(notificationOutbox)
          .where(and(
            eq(notificationOutbox.id, found.notification.resendOfId),
            eq(notificationOutbox.schoolId, context.schoolId),
          )).limit(1)
      : Promise.resolve([]),
    db.select({
      id: notificationOutbox.id,
      status: notificationOutbox.status,
      createdAt: notificationOutbox.createdAt,
      attemptCount: notificationOutbox.attemptCount,
    }).from(notificationOutbox)
      .where(and(
        eq(notificationOutbox.resendOfId, id),
        eq(notificationOutbox.schoolId, context.schoolId),
      ))
      .orderBy(asc(notificationOutbox.createdAt)),
    db.select({ rootId: notificationOutbox.resendOfId, value: count() })
      .from(notificationOutbox)
      .where(eq(notificationOutbox.schoolId, context.schoolId))
      .groupBy(notificationOutbox.resendOfId),
    db.select().from(auditLogs)
      .where(and(eq(auditLogs.schoolId, context.schoolId), eq(auditLogs.entityId, id)))
      .orderBy(asc(auditLogs.occurredAt)),
  ]);

  const countByRoot = new Map(resendCounts.filter((row) => row.rootId).map((row) => [row.rootId!, Number(row.value)]));

  return {
    notification: {
      id: found.notification.id,
      eventType: found.notification.eventType,
      status: found.notification.status,
      message: found.notification.message,
      recipientMobile: found.notification.recipientMobile,
      attemptCount: found.notification.attemptCount,
      createdAt: found.notification.createdAt,
      nextAttemptAt: found.notification.nextAttemptAt,
      processedAt: found.notification.processedAt,
      cancelReason: found.notification.cancelReason,
      studentName: found.studentFirstName ? `${found.studentFirstName} ${found.studentLastName}` : null,
      studentNumber: found.studentNumber,
      classroomName: found.classroomName,
      eventDate: found.notification.eventType === "ATTENDANCE" ? found.attendanceDate : found.activityDate,
      resendOfId: found.notification.resendOfId,
      resendCount: countByRoot.get(found.notification.resendOfId ?? found.notification.id) ?? 0,
      policyDecision: found.notification.policyDecision,
      lastError: found.notification.lastError,
      claimedAt: found.notification.claimedAt,
    },
    attempts: attempts.map((row) => ({
      id: row.id,
      attemptNumber: row.attemptNumber,
      provider: row.provider,
      status: row.status,
      providerMessageId: row.providerMessageId,
      errorCategory: row.errorCategory,
      // Provider payloads are shown as stored, minus nothing: the processor never writes a
      // message body or a mobile number into this column, so there is nothing to redact.
      response: row.response,
      attemptedAt: row.attemptedAt,
    })),
    original: originals[0] ?? null,
    resends: resends.map((row) => ({ ...row, resendCount: 0 })),
    auditEvents: audits.map((row) => ({
      id: row.id,
      action: row.action,
      actorUserId: row.actorUserId,
      systemActor: row.systemActor,
      metadata: row.metadata,
      occurredAt: row.occurredAt,
    })),
  };
}

/**
 * The classes a filter may name.
 *
 * Read from the school's own classes only, so the picker cannot offer another tenant's id;
 * the query layer applies the same school id again when the filter is used.
 */
export async function listNotificationClassroomsForContext(context: ActiveSchoolMembership) {
  return getDb().select({ id: classrooms.id, name: classrooms.name }).from(classrooms)
    .where(eq(classrooms.schoolId, context.schoolId))
    .orderBy(asc(classrooms.name));
}

/** The school's students, for the student filter. Narrowed by the page's own school id. */
export async function listNotificationStudentsForContext(context: ActiveSchoolMembership, classroomId?: string) {
  return getDb().selectDistinct({ id: students.id, firstName: students.firstName, lastName: students.lastName })
    .from(enrollments)
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .where(and(
      eq(enrollments.schoolId, context.schoolId),
      classroomId ? eq(enrollments.classroomId, classroomId) : undefined,
    ))
    .orderBy(asc(students.lastName), asc(students.firstName));
}
