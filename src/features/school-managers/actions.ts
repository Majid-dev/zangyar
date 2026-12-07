"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";

import { formDataToObject } from "@/features/academics/form-data";
import { createSchoolManager, removeSchoolManager, updateSchoolManager } from "./services";
import { createSchoolManagerSchema, removeSchoolManagerSchema, updateSchoolManagerSchema } from "./schema";

/**
 * A user change reaches the platform list and the school shell, which reads membership on
 * every request; revalidating the layout covers the second without naming every route.
 */
function revalidateManagerSurfaces() {
  revalidatePath("/platform/users");
  revalidatePath("/platform");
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
  }, "کاربر جدید ساخته شد.");
}

export async function updateSchoolManagerAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await updateSchoolManager({
      headers: await headers(),
      input: updateSchoolManagerSchema.parse(formDataToObject(formData)),
    });
    revalidateManagerSurfaces();
    return result;
  }, "اطلاعات کاربر ذخیره شد.");
}

export async function removeSchoolManagerAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const parsed = removeSchoolManagerSchema.parse(formDataToObject(formData));
    const result = await removeSchoolManager({ headers: await headers(), userId: parsed.userId });
    revalidateManagerSurfaces();
    return result;
  }, "حساب کاربر حذف شد.");
}
