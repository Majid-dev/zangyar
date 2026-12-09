import "server-only";

import { asc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { schoolPeriods, schoolSettings } from "@/lib/db/schema";

import {
  NO_NOTIFICATION_RULES,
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
      // The saved set, sorted so the predicates and the form read it the same way.
      periods: [...(row.attendanceNotifyPeriods ?? [])].sort((left, right) => left - right),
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
    periods: readonly number[];
    /**
     * How many periods this school has configured. The windows are cumulative over the
     * first N lessons, so the options *are* the period list — a school with three bells
     * must not be offered a window ending at four.
     */
    periodCount: number;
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
      periodCount: await countSchoolPeriods(context.schoolId),
    },
    activity: rules.activity,
  };
}

/**
 * The number of periods this school has configured.
 *
 * Read from `school_periods`, which is the school's own timetable configuration — the same
 * list the attendance register uses — rather than a second setting that could disagree with
 * it. Scoped by school id, so one tenant's count can never shape another's form.
 *
 * A period's ordinal also bounds its count: a gap in the ordinals would make "زنگ ۱ تا N" name
 * a lesson that does not exist, so the highest ordinal wins.
 */
export async function countSchoolPeriods(schoolId: string): Promise<number> {
  const rows = await getDb().select({ ordinal: schoolPeriods.ordinal }).from(schoolPeriods)
    .where(eq(schoolPeriods.schoolId, schoolId))
    .orderBy(asc(schoolPeriods.ordinal));
  if (rows.length === 0) return 0;
  return Math.max(...rows.map((row) => row.ordinal));
}
