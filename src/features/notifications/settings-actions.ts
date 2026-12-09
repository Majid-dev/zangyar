"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";
import { requireSchoolRole } from "@/lib/auth/authorization";

import {
  activityNotificationSettingsSchema,
  attendanceNotificationSettingsSchema,
  saveActivityNotificationSettings,
  saveAttendanceNotificationSettings,
} from "./settings-services";
import { getNotificationSettingsForContext, type NotificationSettingsView } from "./settings-queries";

/**
 * The two settings cards' save actions.
 *
 * One action per card, because the cards are saved independently: each parses only its own
 * fields, so a save from one can never carry a stale copy of the other's switches. The
 * browser's checkbox behaviour is handled here — an unchecked box posts nothing, so its
 * absence is `false` — which keeps that knowledge at the one boundary that reads form data.
 *
 * Authorization is asked twice: once here so an unauthenticated request fails before any
 * parsing, and again in each service, which is the boundary a future caller cannot skip. The
 * school id is never read from the form; the service takes it from the verified membership.
 */
function requestMetadata(requestHeaders: Headers) {
  return {
    ipAddress: requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: requestHeaders.get("user-agent"),
  };
}

export async function saveAttendanceNotificationSettingsAction(_previous: unknown, formData: FormData): Promise<ActionResult<NotificationSettingsView["attendance"]>> {
  return executeAction(async () => {
    const context = await requireSchoolRole({ headers: await headers(), roles: ["SCHOOL_ADMIN"] });
    const requestHeaders = await headers();
    const input = attendanceNotificationSettingsSchema.parse({
      notifyOnAttendance: formData.get("notifyOnAttendance") === "on",
      attendanceStatuses: formData.getAll("attendanceStatuses").map(String),
      attendancePeriods: formData.getAll("attendancePeriods").map(String),
    });

    await saveAttendanceNotificationSettings(context, input, requestMetadata(requestHeaders));
    revalidatePath("/notifications");
    // The confirmed state, read back after the write. The form re-seeds from this, so the
    // page shows what the database holds without a reload — and a rejected save returns no
    // data at all, leaving the administrator's edits on screen.
    const saved = await getNotificationSettingsForContext(context);
    return saved.attendance;
  }, "تنظیم‌های اطلاع‌رسانی حضور و غیاب ذخیره شد.");
}

export async function saveActivityNotificationSettingsAction(_previous: unknown, formData: FormData): Promise<ActionResult<NotificationSettingsView["activity"]>> {
  return executeAction(async () => {
    const context = await requireSchoolRole({ headers: await headers(), roles: ["SCHOOL_ADMIN"] });
    const requestHeaders = await headers();
    const input = activityNotificationSettingsSchema.parse({
      notifyOnActivity: formData.get("notifyOnActivity") === "on",
      notifyGroupWork: formData.get("notifyGroupWork") === "on",
      groupWorkMode: formData.get("groupWorkMode") ?? "NON_PARTICIPATION_ONLY",
      notifyClassroomExam: formData.get("notifyClassroomExam") === "on",
      examMode: formData.get("examMode") ?? "ALL_SCORES",
      notifyClassroomHomework: formData.get("notifyClassroomHomework") === "on",
      homeworkMode: formData.get("homeworkMode") ?? "WEAK_AND_ZERO",
    });

    await saveActivityNotificationSettings(context, input, requestMetadata(requestHeaders));
    revalidatePath("/notifications");
    const saved = await getNotificationSettingsForContext(context);
    return saved.activity;
  }, "تنظیم‌های اطلاع‌رسانی فعالیت‌های کلاسی ذخیره شد.");
}
