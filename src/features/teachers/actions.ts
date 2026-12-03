"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult, ActionState } from "@/lib/actions/result";
import { formDataToObject } from "@/features/academics/form-data";

import type { BulkRegistrationOutcome } from "./bulk";

import {
  TEACHER_DECISION_MESSAGES,
} from "./status";
import {
  completeTeacherRegistration,
  deleteRegistration,
  registerTeacherMobile,
  registerTeacherMobiles,
  requestTeacherRegistrationCode,
  setTeacherStatus,
  setTeacherWeeklyHours,
  updateRegistrationMobile,
  updateTeacher,
} from "./services";
import {
  bulkRegisterTeacherMobilesSchema,
  completeTeacherRegistrationSchema,
  deleteRegistrationSchema,
  registerTeacherMobileSchema,
  requestTeacherRegistrationCodeSchema,
  setTeacherStatusSchema,
  setTeacherWeeklyHoursSchema,
  updateRegistrationMobileSchema,
  updateTeacherSchema,
} from "./schema";

type FormAction<T> = (previous: ActionState<T>, formData: FormData) => Promise<ActionResult<T>>;

function revalidateTeachers(registrationId?: string) {
  revalidatePath("/teachers");
  if (registrationId) revalidatePath(`/teachers/${registrationId}`);
  revalidatePath("/dashboard");
}

// --- School Admin -----------------------------------------------------------------

export const registerTeacherMobileAction: FormAction<unknown> = async (_previous, formData) => {
  const result = await executeAction(async () => {
    const parsed = registerTeacherMobileSchema.parse(formDataToObject(formData));
    const registered = await registerTeacherMobile({ headers: await headers(), input: parsed });
    revalidateTeachers(registered.registrationId);
    return registered;
  });
  if (!result.ok) return result;

  // The sentence follows the outcome, which is why it is written here rather than passed
  // to `executeAction`: a known teacher was added straight to the list and is waiting for
  // approval, while an unknown number still has to register.
  return {
    ...result,
    message: result.data.knownTeacher
      ? "این شماره از قبل دبیر زنگ‌یار بود؛ بدون ثبت‌نام دوباره به فهرست اضافه شد و در انتظار تأیید شماست."
      : "شماره همراه ثبت شد. دبیر می‌تواند با آن ثبت‌نام کند.",
  };
};

/**
 * Authorizes several numbers in one request.
 *
 * Typed to its own payload rather than to `unknown`, unlike the other actions here,
 * because the caller renders the batch entry by entry: the counts and the per-entry
 * reasons *are* the interface, so the shape has to survive the boundary rather than
 * being widened and narrowed again at the far end.
 *
 * The success sentence is still written from the outcome rather than fixed, because a
 * batch that added six and refused two is neither a success nor a failure and must not
 * be reported as either.
 */
export const registerTeacherMobilesAction: (previous: ActionState<BulkRegistrationOutcome>, formData: FormData) => Promise<ActionResult<BulkRegistrationOutcome>> = async (_previous, formData) => {
  const result = await executeAction(async () => {
    const parsed = bulkRegisterTeacherMobilesSchema.parse(formDataToObject(formData));
    const outcome = await registerTeacherMobiles({ headers: await headers(), input: parsed });
    revalidateTeachers();
    return outcome;
  });
  return result.ok ? { ...result, message: bulkOutcomeMessage(result.data) } : result;
};

function bulkOutcomeMessage(outcome: BulkRegistrationOutcome) {
  if (outcome.added.length === 0) {
    return `هیچ شماره‌ای ثبت نشد؛ هر ${outcome.rejected.length} شماره دلیل رد شدن دارد.`;
  }
  return outcome.rejected.length === 0
    ? `${outcome.added.length} شماره همراه ثبت شد.`
    : `${outcome.added.length} شماره همراه ثبت شد و ${outcome.rejected.length} شماره رد شد.`;
}

export const updateRegistrationMobileAction: FormAction<unknown> = async (_previous, formData) =>
  executeAction(async () => {
    const parsed = updateRegistrationMobileSchema.parse(formDataToObject(formData));
    const result = await updateRegistrationMobile({ headers: await headers(), input: parsed });
    revalidateTeachers(parsed.registrationId);
    return result;
  }, "شماره همراه ثبت‌نام به‌روزرسانی شد.");

export const deleteRegistrationAction: FormAction<unknown> = async (_previous, formData) =>
  executeAction(async () => {
    const parsed = deleteRegistrationSchema.parse(formDataToObject(formData));
    const result = await deleteRegistration({ headers: await headers(), input: parsed });
    revalidateTeachers(parsed.registrationId);
    return result;
  }, "شماره همراه ثبت‌شده حذف شد.");

export const updateTeacherAction: FormAction<unknown> = async (_previous, formData) =>
  executeAction(async () => {
    const result = await updateTeacher({
      headers: await headers(),
      input: updateTeacherSchema.parse(formDataToObject(formData)),
    });
    revalidateTeachers(result.registrationId);
    return result;
  }, "اطلاعات دبیر به‌روزرسانی شد.");

/**
 * The one status action: approve, reject, deactivate, or reactivate.
 *
 * The caller supplies only the target status; which transitions are legal from
 * where the teacher currently stands is decided by the transition matrix in
 * `./status`, server-side, so a stale button cannot talk the server into an
 * illegal move. The success sentence is chosen from the decision the server
 * actually made rather than from the button that was pressed, so a double-submit
 * reports a reactivation instead of claiming another approval.
 */
export const setTeacherStatusAction: FormAction<unknown> = async (_previous, formData) =>
  executeAction(async () => {
    const parsed = setTeacherStatusSchema.parse(formDataToObject(formData));
    const outcome = await setTeacherStatus({ headers: await headers(), input: parsed });
    revalidateTeachers(parsed.registrationId);
    return outcome;
  }).then((result) => (result.ok ? { ...result, message: TEACHER_DECISION_MESSAGES[result.data.decision] } : result));

/**
 * Recording or correcting a teacher's mandatory weekly hours.
 *
 * Separate from the status action because editing the obligation is routine
 * management rather than an access decision — a School Admin raising a teacher
 * from twelve hours to eighteen must not also be moving their membership.
 */
export const setTeacherWeeklyHoursAction: FormAction<unknown> = async (_previous, formData) =>
  executeAction(async () => {
    const parsed = setTeacherWeeklyHoursSchema.parse(formDataToObject(formData));
    const result = await setTeacherWeeklyHours({ headers: await headers(), input: parsed });
    revalidateTeachers(parsed.registrationId);
    return result;
  }, "ساعت موظفی هفتگی دبیر ثبت شد.");
// --- Public registration -----------------------------------------------------------

/**
 * Step 1: send a code to an authorized number.
 *
 * Public by design — the person has no session yet. Takes no tenant input, and the
 * response never names a school. `sent: false` means no school authorized the
 * number; the caller shows a generic message either way.
 */
export const requestRegistrationCodeAction: FormAction<unknown> = async (_previous, formData) =>
  executeAction(async () => {
    const parsed = requestTeacherRegistrationCodeSchema.parse(formDataToObject(formData));
    return requestTeacherRegistrationCode({ input: parsed });
  });

/**
 * Steps 2 and 3: verify the code and complete registration.
 *
 * A mobile that no school authorized is refused here even with a valid code, and
 * the client supplies no school, so a registration cannot be steered at a tenant
 * the person is not authorized for.
 */
export const completeRegistrationAction: FormAction<unknown> = async (_previous, formData) =>
  executeAction(async () => {
    return completeTeacherRegistration({ input: completeTeacherRegistrationSchema.parse(formDataToObject(formData)) });
  }, "ثبت‌نام انجام شد. حساب شما در انتظار تأیید مدیر مدرسه است.");
