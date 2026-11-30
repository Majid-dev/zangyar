"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";

import { formDataToObject, nullableString } from "./form-data";
import {
  archiveCatalogItemSchema,
  createAcademicYearSchema,
  createClassroomSchema,
  createGradeSchema,
  createSubjectSchema,
  deleteAcademicYearSchema,
  deleteClassroomSchema,
  deleteGradeSchema,
  deleteSubjectSchema,
  transitionAcademicYearSchema,
  updateAcademicYearSchema,
  updateClassroomSchema,
  updateGradeSchema,
  updateSchoolConfigurationSchema,
  updateSubjectSchema,
  updateSchoolStatusSchema,
} from "./schema";
import {
  archiveClassroom,
  archiveGrade,
  archiveSubject,
  createAcademicYear,
  createClassroom,
  createGrade,
  createSubject,
  deleteAcademicYear,
  deleteClassroom,
  deleteGrade,
  deleteSubject,
  transitionAcademicYear,
  updateAcademicYear,
  updateClassroom,
  updateGrade,
  updateSchoolConfiguration,
  updateSubject,
  updateSchoolStatus,
} from "./services";

const ACADEMICS_PATHS = ["/academics", "/academics/years", "/academics/catalog", "/academics/classrooms", "/dashboard"] as const;

function revalidateAcademics() {
  for (const path of ACADEMICS_PATHS) revalidatePath(path);
}

export async function updateSchoolConfigurationAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(
    async () => {
      const raw = formDataToObject(formData);
      const result = await updateSchoolConfiguration({
        headers: await headers(),
        input: updateSchoolConfigurationSchema.parse({ ...raw, phone: nullableString(formData.get("phone")), address: nullableString(formData.get("address")) }),
      });
      revalidatePath("/academics/school");
      revalidatePath("/dashboard");
      return result;
    },
    "تنظیمات مدرسه ذخیره شد.",
  );
}

export async function updateSchoolStatusAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await updateSchoolStatus({ headers: await headers(), input: updateSchoolStatusSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "وضعیت مدرسه به‌روزرسانی شد.");
}

export async function createAcademicYearAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await createAcademicYear({ headers: await headers(), input: createAcademicYearSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "سال تحصیلی ایجاد شد.");
}

export async function updateAcademicYearAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await updateAcademicYear({ headers: await headers(), input: updateAcademicYearSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "سال تحصیلی ویرایش شد.");
}

/**
 * Deleting an academic year.
 *
 * Attendance and the shell are revalidated as well as the academic pages, because the
 * year is what scopes both of them: the dashboard's picker and the shell's year label
 * are built from the same set this removes from.
 */
export async function deleteAcademicYearAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await deleteAcademicYear({ headers: await headers(), input: deleteAcademicYearSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    revalidatePath("/attendance");
    revalidatePath("/", "layout");
    return result;
  }, "سال تحصیلی حذف شد.");
}

export async function transitionAcademicYearAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await transitionAcademicYear({ headers: await headers(), input: transitionAcademicYearSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "وضعیت سال تحصیلی تغییر کرد.");
}

export async function createGradeAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    // The order travels as typed and the schema defaults it, so a blank field means the
    // schema's own 0 rather than a second default decided here.
    const result = await createGrade({ headers: await headers(), input: createGradeSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "پایه اضافه شد.");
}

export async function createSubjectAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await createSubject({ headers: await headers(), input: createSubjectSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "درس اضافه شد.");
}

export async function archiveGradeAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await archiveGrade({ headers: await headers(), input: archiveCatalogItemSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "پایه بایگانی شد.");
}

export async function archiveSubjectAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await archiveSubject({ headers: await headers(), input: archiveCatalogItemSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "درس بایگانی شد.");
}

export async function createClassroomAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const raw = formDataToObject(formData);
    // The capacity travels as the string that was typed rather than as a pre-parsed
    // number: the schema normalizes Persian digits and writes the sentence for a value
    // it refuses, and a `Number()` taken here would turn "۳۰" into NaN before either
    // could happen.
    const result = await createClassroom({ headers: await headers(), input: createClassroomSchema.parse({ ...raw, capacity: raw.capacity }) });
    revalidateAcademics();
    return result;
  }, "کلاس ایجاد شد.");
}

export async function updateClassroomAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const raw = formDataToObject(formData);
    const result = await updateClassroom({ headers: await headers(), input: updateClassroomSchema.parse({ ...raw, capacity: raw.capacity }) });
    revalidateAcademics();
    // Attendance is not revalidated: a class's name, code, or grade is not what a
    // register is keyed on, so the pages that show a class in a list are the ones that
    // need to be rebuilt, and nothing else changed shape.
    return result;
  }, "کلاس ویرایش شد.");
}

export async function archiveClassroomAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await archiveClassroom({ headers: await headers(), input: archiveCatalogItemSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "کلاس بایگانی شد.");
}

export async function deleteClassroomAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await deleteClassroom({ headers: await headers(), input: deleteClassroomSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    // Attendance is revalidated here and not on edit: a delete can change what the
    // attendance page and the dashboard find for a day, since the class is gone from
    // them, while renaming a class changes only how it is labelled.
    revalidatePath("/attendance");
    revalidatePath("/dashboard");
    return result;
  }, "کلاس حذف شد.");
}

export async function updateGradeAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await updateGrade({ headers: await headers(), input: updateGradeSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "پایه ویرایش شد.");
}

export async function deleteGradeAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await deleteGrade({ headers: await headers(), input: deleteGradeSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "پایه حذف شد.");
}

export async function updateSubjectAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await updateSubject({ headers: await headers(), input: updateSubjectSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "درس ویرایش شد.");
}

export async function deleteSubjectAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await deleteSubject({ headers: await headers(), input: deleteSubjectSchema.parse(formDataToObject(formData)) });
    revalidateAcademics();
    return result;
  }, "درس حذف شد.");
}
