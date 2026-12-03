"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";
import { formDataToObject, nullableString } from "@/features/academics/form-data";

import {
  closeEnrollment,
  createAndLinkGuardian,
  createEnrollment,
  createGuardian,
  createStudent,
  linkGuardian,
  lookupStudentForRegistration,
  registerStudent,
  registerStudentWithLookup,
  resolveRegistrationIdentity,
  transitionGuardian,
  transferEnrollment,
  updateGuardian,
  updateStudent,
  updateStudentGuardian,
} from "./services";
import {
  closeEnrollmentSchema,
  createEnrollmentSchema,
  createAndLinkGuardianSchema,
  createGuardianSchema,
  createStudentSchema,
  linkGuardianSchema,
  registerStudentWorkflowSchema,
  registerStudentSchema,
  registrationIdentifiersSchema,
  studentLookupSchema,
  transitionGuardianSchema,
  transferEnrollmentSchema,
  updateGuardianSchema,
  updateStudentGuardianSchema,
  updateStudentSchema,
} from "./schema";

function revalidateStudents(studentId?: string) {
  revalidatePath("/students");
  revalidatePath("/students/new");
  if (studentId) revalidatePath(`/students/${studentId}`);
  revalidatePath("/dashboard");
  revalidatePath("/attendance");
}

export async function createStudentAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await createStudent({ headers: await headers(), input: createStudentSchema.parse({ ...formDataToObject(formData), nationalId: nullableString(formData.get("nationalId")), birthDate: nullableString(formData.get("birthDate")) }) });
    revalidateStudents();
    return result;
  }, "دانش‌آموز با موفقیت ثبت شد.");
}

export async function updateStudentAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const input = updateStudentSchema.parse({ ...formDataToObject(formData), nationalId: nullableString(formData.get("nationalId")), birthDate: nullableString(formData.get("birthDate")) });
    const result = await updateStudent({ headers: await headers(), input });
    revalidateStudents(input.studentId);
    return result;
  }, "اطلاعات دانش‌آموز به‌روزرسانی شد.");
}

export async function closeEnrollmentAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const input = closeEnrollmentSchema.parse(formDataToObject(formData));
    const result = await closeEnrollment({ headers: await headers(), input });
    revalidateStudents(String(formData.get("studentId") || ""));
    return result;
  }, "ثبت‌نام دانش‌آموز بسته شد.");
}

/**
 * Lookup-first registration, in three Server Actions.
 *
 * The wizard asks three questions and each is answered on the server against the
 * platform, never from a value the browser supplied: is this identifier a person
 * (`lookupRegistrationIdentityAction`), do these two identifiers agree
 * (`resolveRegistrationIdentityAction`), and only then write
 * (`registerStudentWithLookupAction`). Splitting them this way keeps the lookup
 * read-only — an operator typing into the search box never creates a row — and lets
 * the form refuse a conflicting pair before it fills in a single identity field.
 */
export async function lookupRegistrationIdentityAction(input: unknown): Promise<ActionResult<Awaited<ReturnType<typeof lookupStudentForRegistration>>>> {
  return executeAction(async () => {
    const parsed = studentLookupSchema.parse(input);
    return lookupStudentForRegistration({ headers: await headers(), input: parsed });
  });
}

export async function resolveRegistrationIdentityAction(input: unknown): Promise<ActionResult<Awaited<ReturnType<typeof resolveRegistrationIdentity>>>> {
  return executeAction(async () => {
    const parsed = registrationIdentifiersSchema.parse(input);
    return resolveRegistrationIdentity({ headers: await headers(), input: parsed });
  });
}

export async function registerStudentWithLookupAction(input: unknown): Promise<ActionResult<{ studentId: string; reusedIdentity: boolean }>> {
  return executeAction(async () => {
    const parsed = registerStudentWorkflowSchema.parse(input);
    const result = await registerStudentWithLookup({ headers: await headers(), input: parsed });
    revalidateStudents(result.student.id);
    return { studentId: result.student.id, reusedIdentity: result.reusedIdentity };
  }, "ثبت‌نام با موفقیت انجام شد.");
}

/** One-shot registration used by the guided wizard; all steps land in one transaction. */
export async function registerStudentAction(input: unknown): Promise<ActionResult<{ studentId: string }>> {
  return executeAction(async () => {
    const parsed = registerStudentSchema.parse(input);
    const result = await registerStudent({ headers: await headers(), input: parsed });
    revalidateStudents(result.student.id);
    return { studentId: result.student.id };
  }, "دانش‌آموز با موفقیت ثبت شد.");
}

export async function createGuardianAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await createGuardian({ headers: await headers(), input: createGuardianSchema.parse({ ...formDataToObject(formData), normalizedMobile: nullableString(formData.get("normalizedMobile")), email: nullableString(formData.get("email")) }) });
    revalidateStudents(String(formData.get("studentId") || ""));
    return result;
  }, "ولی با موفقیت ثبت شد.");
}

export async function updateGuardianAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const studentId = nullableString(formData.get("studentId"));
    const guardianInput = updateGuardianSchema.parse({
      ...formDataToObject(formData),
      normalizedMobile: nullableString(formData.get("normalizedMobile")),
    });
    const result = await updateGuardian({ headers: await headers(), input: guardianInput });

    // The profile editor owns both contact details and this student's relationship
    // flags. Keep one submit action so operators cannot save one half and forget
    // the other; absent relationship fields preserve existing non-profile callers.
    if (studentId && formData.has("relationshipType")) {
      await updateStudentGuardian({
        headers: await headers(),
        input: updateStudentGuardianSchema.parse({
          studentId,
          guardianId: guardianInput.guardianId,
          relationshipType: formData.get("relationshipType"),
          isPrimary: formData.get("isPrimary") === "on",
          receivesSms: formData.get("receivesSms") === "on",
          isEmergency: formData.get("isEmergency") === "on",
        }),
      });
    }

    revalidateStudents(studentId ?? "");
    return result;
  }, "اطلاعات ولی به‌روزرسانی شد.");
}

export async function transitionGuardianAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const result = await transitionGuardian({ headers: await headers(), input: transitionGuardianSchema.parse(formDataToObject(formData)) });
    revalidateStudents(String(formData.get("studentId") || ""));
    return result;
  }, "وضعیت ولی تغییر کرد.");
}

export async function linkGuardianAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const flags = { isPrimary: formData.get("isPrimary") === "on", receivesSms: formData.get("receivesSms") === "on", isEmergency: formData.get("isEmergency") === "on" };
    const guardianId = nullableString(formData.get("guardianId"));

    // An empty guardian id means "create then link": the wizard and the profile
    // panel use one action, and matching on normalized mobile avoids duplicating
    // a contact that already exists for a sibling.
    if (!guardianId) {
      const input = createAndLinkGuardianSchema.parse({
        ...formDataToObject(formData),
        guardianId: undefined,
        normalizedMobile: nullableString(formData.get("normalizedMobile")),
        email: nullableString(formData.get("email")),
        ...flags,
      });
      const result = await createAndLinkGuardian({ headers: await headers(), input });
      revalidateStudents(input.studentId);
      return result;
    }

    const input = linkGuardianSchema.parse({ ...formDataToObject(formData), ...flags });
    const result = await linkGuardian({ headers: await headers(), input });
    revalidateStudents(input.studentId);
    return result;
  }, "ولی به پرونده‌ی دانش‌آموز متصل شد.");
}

export async function updateStudentGuardianAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const input = updateStudentGuardianSchema.parse({ ...formDataToObject(formData), isPrimary: formData.get("isPrimary") === "on", receivesSms: formData.get("receivesSms") === "on", isEmergency: formData.get("isEmergency") === "on" });
    const result = await updateStudentGuardian({ headers: await headers(), input });
    revalidateStudents(input.studentId);
    return result;
  }, "ارتباط ولی به‌روزرسانی شد.");
}

export async function createEnrollmentAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const input = createEnrollmentSchema.parse({ ...formDataToObject(formData), endDate: nullableString(formData.get("endDate")) });
    const result = await createEnrollment({ headers: await headers(), input });
    revalidateStudents(input.studentId);
    return result;
  }, "ثبت‌نام دانش‌آموز ایجاد شد.");
}

export async function transferEnrollmentAction(_previous: unknown, formData: FormData): Promise<ActionResult<unknown>> {
  return executeAction(async () => {
    const input = transferEnrollmentSchema.parse({ ...formDataToObject(formData), endDate: nullableString(formData.get("endDate")) });
    const result = await transferEnrollment({ headers: await headers(), input });
    revalidateStudents(String(formData.get("studentId") || ""));
    return result;
  }, "انتقال دانش‌آموز انجام شد.");
}
