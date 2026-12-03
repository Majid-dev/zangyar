"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";

import { formDataToObject } from "@/features/academics/form-data";
import {
  createSchoolManager,
  removeSchoolManager,
  setSchoolManagerMembershipStatus,
  updateSchoolManager,
} from "./services";
import {
  createSchoolManagerSchema,
  removeSchoolManagerSchema,
  schoolManagerStatusSchema,
  updateSchoolManagerSchema,
} from "./schema";

/**
 * A manager change is visible on three surfaces: the platform's user list, the school's
 * own members, and — for a suspension — the school shell, which reads membership on every
 * request. Revalidating the layout covers the last one without naming every school route.
 */
function revalidateManagerSurfaces(schoolId?: string) {
  revalidatePath("/platform/users");
  revalidatePath("/platform");
  if (schoolId) revalidatePath(`/platform/schools/${schoolId}`);
  revalidatePath("/", "layout");
}

export async function createSchoolManagerAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await createSchoolManager({
      headers: await headers(),
      input: createSchoolManagerSchema.parse(formDataToObject(formData)),
    });
    revalidateManagerSurfaces();
    return result;
  }, "مدیر مدرسه ثبت شد.");
}

export async function updateSchoolManagerAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await updateSchoolManager({
      headers: await headers(),
      input: updateSchoolManagerSchema.parse(formDataToObject(formData)),
    });
    revalidateManagerSurfaces();
    return result;
  }, "اطلاعات مدیر مدرسه ذخیره شد.");
}

export async function setSchoolManagerStatusAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const parsed = schoolManagerStatusSchema.parse(formDataToObject(formData));
    const result = await setSchoolManagerMembershipStatus({ headers: await headers(), input: parsed });
    revalidateManagerSurfaces(parsed.schoolId);
    return result;
  }, "وضعیت دسترسی مدیر تغییر کرد.");
}

export async function removeSchoolManagerAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const parsed = removeSchoolManagerSchema.parse(formDataToObject(formData));
    const result = await removeSchoolManager({ headers: await headers(), userId: parsed.userId });
    revalidateManagerSurfaces();
    return result;
  }, "دسترسی مدیر مدرسه لغو شد.");
}
