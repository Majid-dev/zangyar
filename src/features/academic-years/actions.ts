"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";

import { formDataToObject } from "@/features/academics/form-data";
import {
  createGlobalAcademicYear,
  transitionGlobalAcademicYear,
  updateGlobalAcademicYear,
} from "./services";
import {
  createGlobalAcademicYearSchema,
  transitionGlobalAcademicYearSchema,
  updateGlobalAcademicYearSchema,
} from "./schema";

function revalidateYears(academicYearId?: string) {
  revalidatePath("/platform/academic-years");
  if (academicYearId) revalidatePath(`/platform/academic-years/${academicYearId}`);
}

export async function createGlobalAcademicYearAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const year = await createGlobalAcademicYear({
      headers: await headers(),
      input: createGlobalAcademicYearSchema.parse(formDataToObject(formData)),
    });
    revalidateYears(year.id);
    return year;
  }, "سال تحصیلی جهانی ثبت شد.");
}

export async function updateGlobalAcademicYearAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const year = await updateGlobalAcademicYear({
      headers: await headers(),
      input: updateGlobalAcademicYearSchema.parse(formDataToObject(formData)),
    });
    revalidateYears(year.id);
    return year;
  }, "سال تحصیلی جهانی ذخیره شد.");
}

export async function transitionGlobalAcademicYearAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const year = await transitionGlobalAcademicYear({
      headers: await headers(),
      input: transitionGlobalAcademicYearSchema.parse(formDataToObject(formData)),
    });
    revalidateYears(year.id);
    return year;
  }, "وضعیت سال تحصیلی جهانی تغییر کرد.");
}
