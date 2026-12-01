import { z } from "zod";

import { isoDateSchema } from "@/lib/date-schema";

import { isValidIranianMobile, normalizeMobile } from "./normalization";
import { birthDateRefusal, isValidNationalIdChecksum, nationalIdRefusal, normalizeNationalIdInput, normalizeStudentId, studentIdRefusal } from "./student-rules";

const uuid = z.string().uuid();

export const dateSchema = isoDateSchema;

/**
 * The student number: 8–11 ASCII digits, normalized from Persian/Arabic numerals
 * and the surrounding whitespace. A value outside that shape is refused with a
 * sentence rather than truncated, so nothing is silently rewritten on its way to
 * the database.
 *
 * A conflicting rule that cannot be stated as a regex — the platform-wide
 * uniqueness of both identifiers — is left to the unique indexes, which is the
 * only place a concurrent save can be settled. See `services.ts`.
 */
const studentId = z
  .string()
  .trim()
  .superRefine((value, context) => {
    const refusal = studentIdRefusal(value);
    if (refusal) context.addIssue({ code: "custom", message: refusal });
  })
  .transform(normalizeStudentId);

const nationalId = z.preprocess(
  (value) => normalizeNationalIdInput(typeof value === "string" ? value : undefined),
  z.string(),
).superRefine((value, context) => {
  if (!value) {
    context.addIssue({ code: "custom", message: "کد ملی را وارد کنید." });
    return;
  }
  // Re-assert the checksum after normalization so an Arabic-digit value that
  // becomes valid ASCII is accepted in the same pass.
  if (!isValidNationalIdChecksum(value)) {
    context.addIssue({ code: "custom", message: nationalIdRefusal(value) ?? "کد ملی واردشده معتبر نیست." });
  }
});

/**
 * The birth date is mandatory, and the age rule is re-checked here so a request
 * that skipped the picker cannot register an adult. An empty or absent value is
 * refused with a sentence rather than the generic "expected string" message the
 * raw date schema would produce.
 */
const birthDate = z.preprocess((value) => (typeof value === "string" && value.trim().length > 0 ? value : ""), z.string()).superRefine((value, context) => {
  if (!value) {
    context.addIssue({ code: "custom", message: "تاریخ تولد را وارد کنید." });
    return;
  }
  const dateRefusal = isoDateSchema.safeParse(value);
  if (!dateRefusal.success) {
    context.addIssue({ code: "custom", message: dateRefusal.error.issues[0]?.message ?? "این تاریخ وجود ندارد." });
    return;
  }
  const refusal = birthDateRefusal(value);
  if (refusal) context.addIssue({ code: "custom", message: refusal });
});

/** The edit variant: an absent value means "leave it alone", not "clear it". */
const optionalBirthDate = z.preprocess((value) => (typeof value === "string" && value.trim().length > 0 ? value : undefined), birthDate.optional());
const normalizedMobile = z.preprocess((value) => normalizeMobile(typeof value === "string" ? value : null), z.string().regex(/^09\d{9}$/, "شماره همراه باید یک شماره‌ی همراه معتبر ایران باشد.").nullable());
const optionalEmail = z.preprocess(
  (value) => (typeof value === "string" && value.trim().length > 0 ? value.trim().toLowerCase() : null),
  z.string().max(320).email("نشانی ایمیل معتبر نیست.").nullable(),
);

export const studentStatusSchema = z.enum(["ACTIVE", "WITHDRAWN", "GRADUATED", "ARCHIVED"]);
export const createStudentSchema = z.object({
  admissionNumber: studentId,
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  nationalId,
  birthDate,
});
/**
 * Edit accepts any subset. The fields are re-declared rather than `.partial()`-ed
 * from the create schema, because the create schema's mandatory-ness lives inside
 * each field (the transform and the `superRefine`), which `.partial()` on the
 * object does not undo: an absent `admissionNumber` would reach the transform as
 * `undefined`. Here each field is optional *and* still normalized and checked when
 * present — a present value is held to exactly the same rules as a new one.
 */
export const updateStudentSchema = z.object({
  studentId: uuid,
  admissionNumber: studentId.optional(),
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  nationalId: nationalId.optional(),
  birthDate: optionalBirthDate,
});
export const transitionStudentSchema = z.object({ studentId: uuid, status: studentStatusSchema });

export const createGuardianSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  normalizedMobile,
  email: optionalEmail.optional(),
});
export const updateGuardianSchema = createGuardianSchema.partial().extend({ guardianId: uuid });
export const transitionGuardianSchema = z.object({ guardianId: uuid, status: z.enum(["ACTIVE", "ARCHIVED"]) });

/**
 * A relationship is either a known preset or the free-text value behind `سایر`.
 * The upper bound is the stored column width, so a legacy custom value stays
 * valid and is never rejected on edit.
 */
const relationshipType = z.string().trim().min(1).max(64);
export const linkGuardianSchema = z.object({
  studentId: uuid,
  guardianId: uuid,
  relationshipType,
  isPrimary: z.boolean().default(false),
  receivesSms: z.boolean().default(false),
  isEmergency: z.boolean().default(false),
});

export const createAndLinkGuardianSchema = createGuardianSchema.extend({
  studentId: uuid,
  relationshipType,
  isPrimary: z.boolean().default(false),
  receivesSms: z.boolean().default(false),
  isEmergency: z.boolean().default(false),
});

export const updateStudentGuardianSchema = linkGuardianSchema;

export const createEnrollmentSchema = z.object({
  studentId: uuid,
  academicYearId: uuid,
  classroomId: uuid,
  startDate: dateSchema,
  endDate: dateSchema.nullable().optional().default(null),
}).superRefine((value, context) => {
  if (value.endDate && value.startDate >= value.endDate) {
    context.addIssue({ code: "custom", path: ["endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
  }
});
export const transferEnrollmentSchema = z.object({
  enrollmentId: uuid,
  classroomId: uuid,
  startDate: dateSchema,
  endDate: dateSchema.nullable().optional().default(null),
}).superRefine((value, context) => {
  if (value.endDate && value.startDate >= value.endDate) {
    context.addIssue({ code: "custom", path: ["endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
  }
});
export const closeEnrollmentSchema = z.object({ enrollmentId: uuid, endDate: dateSchema });

export const studentSortFieldSchema = z.enum(["name", "admission", "classroom", "guardian", "status"]);
export const sortDirectionSchema = z.enum(["asc", "desc"]);

export const studentListFilterSchema = z.object({
  /** Column-wise filters: each one maps to the field its column displays. */
  name: z.string().trim().max(100).optional(),
  admission: z.string().trim().max(100).optional(),
  guardian: z.string().trim().max(100).optional(),
  /** Legacy combined term kept so existing links keep working. */
  search: z.string().trim().max(100).optional(),
  status: studentStatusSchema.optional(),
  classroomId: uuid.optional(),
  academicYearId: uuid.optional(),
  // Explicit literal mapping: z.coerce.boolean() would read the string "false" as true.
  unenrolled: z.preprocess((value) => value === true || value === "true" || value === "1", z.boolean()).default(false),
  sort: studentSortFieldSchema.default("name"),
  dir: sortDirectionSchema.default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const rosterSchema = z.object({ classroomId: uuid, businessDate: dateSchema });

export { createStudentSchema as normalizedStudentInput };

/**
 * One-shot registration: profile, optional guardians, and an optional enrollment
 * in a single operation. Guardian rows are matched on normalized mobile within
 * the school so siblings reuse an existing contact record instead of duplicating it.
 */
export const guardianEntrySchema = createGuardianSchema.extend({
  relationshipType,
  isPrimary: z.boolean().default(false),
  receivesSms: z.boolean().default(true),
  isEmergency: z.boolean().default(false),
});

export const registerStudentSchema = z.object({
  student: createStudentSchema,
  guardians: z.array(guardianEntrySchema).max(6).default([]),
  enrollment: z.object({
    academicYearId: uuid,
    classroomId: uuid,
    startDate: dateSchema,
    endDate: dateSchema.nullable().optional().default(null),
  }).nullable().default(null),
}).superRefine((value, context) => {
  const primaries = value.guardians.filter((guardian) => guardian.isPrimary).length;
  if (primaries > 1) {
    context.addIssue({ code: "custom", path: ["guardians"], message: "فقط یک ولی می‌تواند ولی اصلی باشد." });
  }
  // A student who cannot be reached by SMS is not eligible for attendance
  // notification, so require a mobile when SMS delivery is requested.
  value.guardians.forEach((guardian, index) => {
    if (guardian.receivesSms && !guardian.normalizedMobile) {
      context.addIssue({ code: "custom", path: ["guardians", String(index), "normalizedMobile"], message: "برای دریافت پیامک، شماره همراه لازم است." });
    }
  });
  const enrollment = value.enrollment;
  if (enrollment?.endDate && enrollment.startDate >= enrollment.endDate) {
    context.addIssue({ code: "custom", path: ["enrollment", "endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
  }
});

export type CreateStudentInput = z.infer<typeof createStudentSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
export type TransitionStudentInput = z.infer<typeof transitionStudentSchema>;
export type CreateGuardianInput = z.infer<typeof createGuardianSchema>;
export type UpdateGuardianInput = z.infer<typeof updateGuardianSchema>;
export type TransitionGuardianInput = z.infer<typeof transitionGuardianSchema>;
export type LinkGuardianInput = z.infer<typeof linkGuardianSchema>;
export type CreateAndLinkGuardianInput = z.infer<typeof createAndLinkGuardianSchema>;
export type UpdateStudentGuardianInput = z.infer<typeof updateStudentGuardianSchema>;
export type CreateEnrollmentInput = z.infer<typeof createEnrollmentSchema>;
export type TransferEnrollmentInput = z.infer<typeof transferEnrollmentSchema>;
export type CloseEnrollmentInput = z.infer<typeof closeEnrollmentSchema>;
export type StudentListFilter = z.infer<typeof studentListFilterSchema>;
export type RosterInput = z.infer<typeof rosterSchema>;
export type GuardianEntryInput = z.infer<typeof guardianEntrySchema>;
export type RegisterStudentInput = z.infer<typeof registerStudentSchema>;

export function assertNormalizedContactInput(input: { normalizedMobile?: string | null; nationalId?: string | null }) {
  if (!isValidIranianMobile(input.normalizedMobile)) throw new Error("Guardian mobile must be a valid Iranian mobile number.");
  if (nationalIdRefusal(input.nationalId)) throw new Error("National ID must contain 10 digits.");
}
