"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";

import { formDataToObject } from "@/features/academics/form-data";
import { createPlatformAdmin, revokePlatformAdmin, updatePlatformAdmin } from "./services";
import {
  createPlatformAdminSchema,
  revokePlatformAdminSchema,
  updatePlatformAdminSchema,
} from "./schema";

/**
 * The platform surface has no tenant to scope revalidation to, so a change here reaches
 * every platform route plus the school shell: a grant or revocation changes which of the
 * two worlds an account lands in on its next request.
 */
function revalidatePlatformAdmins() {
  revalidatePath("/platform");
  revalidatePath("/platform/admins");
  revalidatePath("/", "layout");
}

export async function createPlatformAdminAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await createPlatformAdmin({
      headers: await headers(),
      input: createPlatformAdminSchema.parse(formDataToObject(formData)),
    });
    revalidatePlatformAdmins();
    return result;
  }, "مدیر سکو افزوده شد.");
}

export async function updatePlatformAdminAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await updatePlatformAdmin({
      headers: await headers(),
      input: updatePlatformAdminSchema.parse(formDataToObject(formData)),
    });
    revalidatePlatformAdmins();
    return result;
  }, "اطلاعات مدیر سکو ذخیره شد.");
}

export async function revokePlatformAdminAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await revokePlatformAdmin({
      headers: await headers(),
      input: revokePlatformAdminSchema.parse(formDataToObject(formData)),
    });
    revalidatePlatformAdmins();
    return result;
  }, "دسترسی مدیریت سکو لغو شد.");
}
