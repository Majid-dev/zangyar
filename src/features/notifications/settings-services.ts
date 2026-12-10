import "server-only";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { writeAuditEvent } from "@/lib/audit";
import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { isOperationalSchool } from "@/features/schools/policy";

import { countSchoolPeriods } from "./settings-queries";
import { schoolSettings } from "@/lib/db/schema";

import { EXAM_MODES, GROUP_WORK_MODES, HOMEWORK_MODES } from "./rules";

/**
 * Saving a school's notification rules.
 *
 * Two cards, two saves. Each schema accepts only its own fields and each write touches only
 * its own columns, so the attendance card can never overwrite unsaved activity edits — the
 * bug a single combined form would have once the page gained two save buttons.
 *
 * The shape is flat and boolean-per-field because that is what a form posts. Each
 * subordinate value is accepted even while its group switch is off, and stored as sent: the
 * chosen statuses and modes must survive a switch being turned off and back on, so the
 * switch is a separate fact from the selection, not a gate on the write.
 *
 * Only a School Admin may write, checked here rather than only in the action — a future
 * caller cannot skip it. The school id comes from the verified membership, never the form.
 */
/**
 * The two forms, as the page posts them.
 *
 * Split because the page now has two cards and two save buttons, and the specification
 * requires one card's save never to overwrite the other card's unsaved edits. A single
 * combined schema would force the page to post both halves on every save, which is exactly
 * the overwrite that must not happen: the attendance card would silently write back a stale
 * copy of the activity switches.
 *
 * Each schema accepts its own fields only, so a payload can only address its own half.
 */
export const attendanceNotificationSettingsSchema = z.object({
  notifyOnAttendance: z.boolean(),
  attendanceStatuses: z.array(z.enum(["PRESENT", "ABSENT", "LATE", "EXCUSED"])).max(4),
  // The enabled windows, as independently chosen combinations. A longer window does not
  // imply the shorter ones: they are separate messages that fire at different lessons.
  // Out-of-range stops are the boundary's business: anything outside 1–4 is refused rather
  // than silently dropped, so a hand-edited request fails loudly instead of saving a window
  // the administrator did not choose. A gap is tolerated because the form's bar cannot
  // produce one; the write below turns the set into the cumulative prefix it means.
  // Bounded by the school's own period count, which the service enforces below; the schema's
  // ceiling only stops an absurd payload before the tenant-aware check runs.
  attendancePeriods: z.array(z.coerce.number().int().min(1).max(30)).max(30),
});

export const activityNotificationSettingsSchema = z.object({
  notifyOnActivity: z.boolean(),
  notifyGroupWork: z.boolean(),
  groupWorkMode: z.enum(GROUP_WORK_MODES),
  notifyClassroomExam: z.boolean(),
  examMode: z.enum(EXAM_MODES),
  notifyClassroomHomework: z.boolean(),
  homeworkMode: z.enum(HOMEWORK_MODES),
});

export type AttendanceNotificationSettingsInput = z.infer<typeof attendanceNotificationSettingsSchema>;
export type ActivityNotificationSettingsInput = z.infer<typeof activityNotificationSettingsSchema>;



/** Saves the attendance card. Writes only attendance fields. */
export async function saveAttendanceNotificationSettings(
  context: ActiveSchoolMembership,
  rawInput: AttendanceNotificationSettingsInput,
  options: { ipAddress?: string | null; userAgent?: string | null } = {},
) {
  if (context.role !== "SCHOOL_ADMIN") throw new Error("Only a School Admin may change notification settings.");
  const input = attendanceNotificationSettingsSchema.parse(rawInput);
  const statuses = new Set(input.attendanceStatuses);

  // A window is "lessons 1..N", so N must be a lesson this school actually has. A shorter
  // period list shrinks the options, and a selection made under the old list must not be
  // saved as a window naming a bell that no longer exists — that would message a family
  // about a lesson the school does not run. Refused, not silently trimmed: the form shows
  // the current options, so a stale value means the payload came from somewhere else.
  const periodCount = await countSchoolPeriods(context.schoolId);
  const outOfRange = input.attendancePeriods.filter((lessons) => lessons > periodCount);
  if (outOfRange.length > 0) {
    throw new Error("بازه‌ی زنگی انتخاب شده از تعداد زنگ‌های مدرسه بیشتر است.");
  }

  return writeSettings(context, {
    notifyOnAttendance: input.notifyOnAttendance,
    notifyOnPresent: statuses.has("PRESENT"),
    notifyOnAbsent: statuses.has("ABSENT"),
    notifyOnLate: statuses.has("LATE"),
    notifyOnExcused: statuses.has("EXCUSED"),
    // Each option is a window that notifies *when it closes*, and they are independent:
    // checking only "زنگ ۱ تا ۳" means one message, at the end of lesson three. Sorted on
    // the way in so the column and the form agree on order without a second sort downstream.
    attendanceNotifyPeriods: [...new Set(input.attendancePeriods)].sort((left, right) => left - right),
  }, options);
}

/** Saves the activity card. Writes only activity fields. */
export async function saveActivityNotificationSettings(
  context: ActiveSchoolMembership,
  rawInput: ActivityNotificationSettingsInput,
  options: { ipAddress?: string | null; userAgent?: string | null } = {},
) {
  if (context.role !== "SCHOOL_ADMIN") throw new Error("Only a School Admin may change notification settings.");
  const input = activityNotificationSettingsSchema.parse(rawInput);

  return writeSettings(context, {
    notifyOnActivity: input.notifyOnActivity,
    notifyGroupWork: input.notifyGroupWork,
    groupWorkNotificationMode: input.groupWorkMode,
    notifyClassroomExam: input.notifyClassroomExam,
    examNotificationMode: input.examMode,
    notifyClassroomHomework: input.notifyClassroomHomework,
    homeworkNotificationMode: input.homeworkMode,
  }, options);
}

/**
 * The one write both cards use.
 *
 * `next` contains only the fields its caller owns, so an update can never carry the other
 * card's values — this is what makes the two saves independent rather than merely separate
 * buttons. The audit event names exactly the fields that moved; a save that changes nothing
 * writes no event, because nothing happened.
 *
 * The attendance prefix is implied by the form (selecting window 3 sends 1, 2, and 3), so no
 * repair is needed here; the database check would refuse a gap that slipped through anyway.
 */
/** Scalar equality, and element-wise equality for the period array. */
function sameValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }
  return left === right;
}

async function writeSettings(
  context: ActiveSchoolMembership,
  next: Partial<typeof schoolSettings.$inferInsert>,
  options: { ipAddress?: string | null; userAgent?: string | null },
) {
  // Deciding what the school tells families is operational configuration: a suspended or
  // archived school stays readable, but it may not start, stop, or retune its messages. The
  // check sits here because this is the one write path both cards share.
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");

  return getDb().transaction(async (tx) => {
    await ensureSettings(tx, context.schoolId);
    const [before] = await tx.select().from(schoolSettings).where(eq(schoolSettings.schoolId, context.schoolId)).limit(1);

    const [after] = await tx.update(schoolSettings)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(schoolSettings.schoolId, context.schoolId))
      .returning();

    // Compared by value, not by reference: the window set is an array, and two arrays holding
    // the same numbers are never `===`. A schema call always builds a fresh array, so a
    // reference check reported every save as a change and filled the audit trail with no-ops.
    const changed = Object.entries(next)
      .filter(([key, value]) => !sameValue((before as Record<string, unknown> | undefined)?.[key], value))
      .map(([key]) => key);

    if (changed.length > 0) {
      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: "SCHOOL_NOTIFICATION_POLICY_UPDATED",
        entityType: "SCHOOL_SETTINGS",
        entityId: context.schoolId,
        // Field names and their new values only. Statuses and modes are codes, not personal
        // data; no message content or phone number belongs in a policy event.
        metadata: { changed, ...Object.fromEntries(changed.map((key) => [key, next[key as keyof typeof next]])) },
        ipAddress: options.ipAddress ?? null,
        userAgent: options.userAgent ?? null,
      });
    }

    return after;
  });
}

async function ensureSettings(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], schoolId: string) {
  const [existing] = await tx.select({ schoolId: schoolSettings.schoolId }).from(schoolSettings).where(eq(schoolSettings.schoolId, schoolId)).limit(1);
  if (existing) return;
  await tx.insert(schoolSettings).values({ schoolId }).onConflictDoNothing({ target: schoolSettings.schoolId });
}
