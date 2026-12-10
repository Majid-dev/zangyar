import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { schoolSettings } from "@/lib/db/schema";

import {
  NO_NOTIFICATION_RULES,
  type AttendanceNotificationPeriod,
  type AttendanceStatus,
  type ExamMode,
  type GroupWorkMode,
  type HomeworkMode,
  type NotificationRules,
} from "./rules";

/**
 * Reads one school's notification rules into the neutral shape the predicates take.
 *
 * A school with no settings row has not enabled anything, which is the same answer the
 * defaults give — so this does not create a row. The row is created when an administrator
 * first saves, which is the only moment there is something to record.
 *
 * `tx` is accepted so the callers that write an intent can read the rules inside their own
 * transaction: the rules that decide a message must be the rules in force when the event
 * was written, not whatever a concurrent settings save left behind.
 */
type Reader = Pick<ReturnType<typeof getDb>, "select">;

export async function readNotificationRules(schoolId: string, db: Reader = getDb()): Promise<NotificationRules> {
  const [row] = await db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, schoolId)).limit(1);
  if (!row) return NO_NOTIFICATION_RULES;

  const statuses = new Set<AttendanceStatus>();
  if (row.notifyOnPresent) statuses.add("PRESENT");
  if (row.notifyOnAbsent) statuses.add("ABSENT");
  if (row.notifyOnLate) statuses.add("LATE");
  if (row.notifyOnExcused) statuses.add("EXCUSED");

  return {
    attendance: {
      enabled: row.notifyOnAttendance,
      statuses,
      // Stored as five booleans so the database can enforce the prefix; read back as the
      // set the predicates and the form both want.
      periods: [
        ...(row.attendanceNotifyPeriod1 ? [1 as const] : []),
        ...(row.attendanceNotifyPeriod2 ? [2 as const] : []),
        ...(row.attendanceNotifyPeriod3 ? [3 as const] : []),
        ...(row.attendanceNotifyPeriod4 ? [4 as const] : []),
      ],
    },
    activity: {
      enabled: row.notifyOnActivity,
      groupWork: { enabled: row.notifyGroupWork, mode: row.groupWorkNotificationMode as GroupWorkMode },
      exam: { enabled: row.notifyClassroomExam, mode: row.examNotificationMode as ExamMode },
      homework: { enabled: row.notifyClassroomHomework, mode: row.homeworkNotificationMode as HomeworkMode },
    },
  };
}

/** The settings shape the notifications page renders. */
export type NotificationSettingsView = {
  attendance: {
    enabled: boolean;
    statuses: AttendanceStatus[];
    periods: readonly AttendanceNotificationPeriod[];
  };
  activity: {
    enabled: boolean;
    groupWork: { enabled: boolean; mode: GroupWorkMode };
    exam: { enabled: boolean; mode: ExamMode };
    homework: { enabled: boolean; mode: HomeworkMode };
  };
};

export async function getNotificationSettingsForContext(context: { schoolId: string }): Promise<NotificationSettingsView> {
  const rules = await readNotificationRules(context.schoolId);
  return {
    attendance: {
      enabled: rules.attendance.enabled,
      statuses: [...rules.attendance.statuses],
      periods: rules.attendance.periods,
    },
    activity: rules.activity,
  };
}
