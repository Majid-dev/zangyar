"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";

import { formDataToObject, nullableString } from "@/features/academics/form-data";
import {
  addPlatformSchoolMembership,
  createPlatformSchool,
  setPlatformSchoolMembershipStatus,
  setPlatformSchoolStatus,
  updatePlatformSchoolIdentity,
} from "./services";
import {
  addSchoolMembershipSchema,
  createSchoolSchema,
  setSchoolMembershipStatusSchema,
  setSchoolStatusSchema,
  updateSchoolIdentitySchema,
} from "./schema";

function revalidatePlatform(schoolId?: string) {
  revalidatePath("/platform");
  if (schoolId) revalidatePath(`/platform/schools/${schoolId}`);
  // A school's status is read by the school shell, so a suspension must reach the
  // school pages' next render rather than waiting for a hard refresh.
  revalidatePath("/", "layout");
}

export async function createSchoolAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const raw = formDataToObject(formData);
    const school = await createPlatformSchool({
      headers: await headers(),
      input: createSchoolSchema.parse({
        ...raw,
        phone: nullableString(formData.get("phone")),
        address: nullableString(formData.get("address")),
      }),
    });
    revalidatePlatform(school.id);
    return school;
  }, "مدرسه ثبت شد.");
}

export async function updateSchoolIdentityAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const raw = formDataToObject(formData);
    const school = await updatePlatformSchoolIdentity({
      headers: await headers(),
      input: updateSchoolIdentitySchema.parse({
        ...raw,
        code: nullableString(formData.get("code")),
        phone: nullableString(formData.get("phone")),
        address: nullableString(formData.get("address")),
      }),
    });
    revalidatePlatform(school.id);
    return school;
  }, "اطلاعات مدرسه ذخیره شد.");
}

export async function setSchoolStatusAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const school = await setPlatformSchoolStatus({
      headers: await headers(),
      input: setSchoolStatusSchema.parse(formDataToObject(formData)),
    });
    revalidatePlatform(school.id);
    return school;
  }, "وضعیت مدرسه تغییر کرد.");
}

export async function addSchoolMembershipAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const membership = await addPlatformSchoolMembership({
      headers: await headers(),
      input: addSchoolMembershipSchema.parse(formDataToObject(formData)),
    });
    revalidatePlatform(membership.schoolId);
    return membership;
  }, "عضویت مدرسه افزوده شد.");
}

export async function setSchoolMembershipStatusAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const membership = await setPlatformSchoolMembershipStatus({
      headers: await headers(),
      input: setSchoolMembershipStatusSchema.parse(formDataToObject(formData)),
    });
    revalidatePlatform(membership.schoolId);
    return membership;
  }, "وضعیت عضویت تغییر کرد.");
}
