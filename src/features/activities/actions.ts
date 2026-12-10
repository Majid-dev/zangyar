"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";
import { formDataToObject, nullableString } from "@/features/academics/form-data";

import {
  activityTargetSchema,
  createClassActivitySchema,
  recordActivityOutcomesSchema,
  removeActivityOutcomeSchema,
  setActivityArchivedSchema,
} from "./schema";
import { recordActivityOutcomes, removeActivityOutcome } from "./outcome-services";
import {
  createClassActivity,
  setActivityNotificationEnabled,
  setClassActivityArchived,
  updateClassActivity,
} from "./services";

const ACTIVITY_PATHS = ["/activities", "/dashboard"] as const;

function revalidateActivities(classActivityId?: string) {
  for (const path of ACTIVITY_PATHS) revalidatePath(path);
  if (classActivityId) revalidatePath(`/activities/${classActivityId}`);
}

/**
 * Reads the activity form into the shape its schemas take.
 *
 * The description is the one free-text field that may be blank, so it is normalized here —
 * the same empty-to-null decision the academics forms make — rather than left to the schema,
 * which would store an empty string as though it were a sentence.
 */
function readActivityForm(formData: FormData) {
  const raw = formDataToObject(formData);
  return { ...raw, description: nullableString(formData.get("description")) };
}

/**
 * Creates an activity from the form.
 *
 * The form's fields are parsed here with the same Zod schema the service trusts, so the
 * browser's validation is a convenience and never the boundary. Every relationship the row
 * needs is absent from the payload by design; the service derives the school, year, and
 * creator from the verified context and the classroom row.
 */
export async function createClassActivityAction(_previous: unknown, formData: FormData): Promise<ActionResult<{ id: string }>> {
  return executeAction(async () => {
    const input = createClassActivitySchema.parse(readActivityForm(formData));
    const activity = await createClassActivity({ headers: await headers(), input });
    revalidateActivities(activity.id);
    return { id: activity.id };
  }, "فعالیت کلاسی ثبت شد.");
}

/**
 * Edits an activity from the form.
 *
 * The target travels in the body, and the service re-reads it under the tenant and the
 * timetable scope before writing, so an id from another school is refused exactly as a
 * list read would be. The classroom is part of the payload only so the schema can pin it —
 * the service refuses a move.
 */
export async function updateClassActivityAction(_previous: unknown, formData: FormData): Promise<ActionResult<{ id: string }>> {
  return executeAction(async () => {
    const input = createClassActivitySchema.extend(activityTargetSchema.shape)
      .parse(readActivityForm(formData));
    const activity = await updateClassActivity({ headers: await headers(), input });
    revalidateActivities(activity.id);
    return { id: activity.id };
  }, "فعالیت کلاسی به‌روزرسانی شد.");
}

/** Archives or restores an activity. The direction is the submitted flag, not a toggle. */
export async function setActivityArchivedAction(_previous: unknown, formData: FormData): Promise<ActionResult<{ id: string }>> {
  return executeAction(async () => {
    const input = setActivityArchivedSchema.parse({
      classActivityId: formData.get("classActivityId"),
      archived: String(formData.get("archived") ?? "") === "true",
    });
    const activity = await setClassActivityArchived({ headers: await headers(), input });
    revalidateActivities(activity.id);
    return { id: activity.id };
  }, "وضعیت بایگانی فعالیت به‌روزرسانی شد.");
}

/**
 * Saves a set of outcomes for one activity.
 *
 * The payload is a JSON string in one field rather than repeated form fields, because a
 * grid submission is a list of rows with two values each and form encoding loses the row
 * boundaries: `outcome` repeated three times cannot say which note belongs to which
 * enrollment. The server parses and validates the list with the same schema the service
 * trusts, so a hand-edited request is refused exactly like a stale one.
 *
 * The action revalidates the detail page and the list, because a saved outcome changes what
 * the activity shows in both places.
 */
export async function recordActivityOutcomesAction(formData: FormData): Promise<ActionResult<{ classActivityId: string; saved: number }>> {
  return executeAction(async () => {
    const raw = String(formData.get("records") ?? "[]");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = [];
    }
    const input = recordActivityOutcomesSchema.parse({
      classActivityId: formData.get("classActivityId"),
      records: parsed,
    });
    const result = await recordActivityOutcomes({ headers: await headers(), input });
    revalidateActivities(result.classActivityId);
    return { classActivityId: result.classActivityId, saved: result.saved.length };
  }, "نتیجه‌ی فعالیت دانش‌آموزان ذخیره شد.");
}

/** Removes one student's outcome from an activity. */
export async function removeActivityOutcomeAction(formData: FormData): Promise<ActionResult<{ enrollmentId: string }>> {
  return executeAction(async () => {
    const input = removeActivityOutcomeSchema.parse({
      classActivityId: formData.get("classActivityId"),
      enrollmentId: formData.get("enrollmentId"),
    });
    const result = await removeActivityOutcome({ headers: await headers(), input });
    revalidateActivities(input.classActivityId);
    return result;
  }, "نتیجه‌ی این دانش‌آموز حذف شد.");
}

/** The school-wide activity-notification switch. */
export async function setActivityNotificationSettingAction(_previous: unknown, formData: FormData): Promise<ActionResult<{ enabled: boolean }>> {
  return executeAction(async () => {
    const enabled = String(formData.get("enabled") ?? "") === "true";
    const settings = await setActivityNotificationEnabled({ headers: await headers(), input: { enabled } });
    revalidatePath("/notifications");
    revalidatePath("/notifications/history");
    return { enabled: settings.notifyOnActivity };
  }, "تنظیم اطلاع‌رسانی فعالیت‌ها ذخیره شد.");
}
