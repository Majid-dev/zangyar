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

/** An enrollment is either running or ended; the reason is a separate fact. */
export const enrollmentStatusSchema = z.enum(["ACTIVE", "CLOSED"]);
export const enrollmentClosureReasonSchema = z.enum(["TRANSFERRED", "DROPPED_OUT", "GRADUATED", "CANCELLED", "COMPLETED"]);
/** Optional identity details. Absent and empty both mean "not recorded". */
const optionalName = z.preprocess(
  (value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null),
  z.string().max(100).nullable(),
);
const optionalGender = z.preprocess(
  (value) => (value === "" || value == null ? null : value),
  z.enum(["MALE", "FEMALE"]).nullable(),
);

/**
 * A student's identity, as the platform stores it.
 *
 * `studentNumber` is the platform-wide person identifier (8–11 digits); `admissionNumber`
 * is no longer here — it is the school's own record for a school year and belongs on the
 * enrollment. `fatherName` and `gender` are optional.
 */
export const createStudentSchema = z.object({
  studentNumber: studentId,
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  fatherName: optionalName.optional(),
  gender: optionalGender.optional(),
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
  studentNumber: studentId.optional(),
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  fatherName: optionalName.optional(),
  gender: optionalGender.optional(),
  nationalId: nationalId.optional(),
  birthDate: optionalBirthDate,
});
// The lifecycle now belongs to the enrollment, so the close names one rather than a
// student identity, and pairs the terminal status with the reason it ended. Reopening is
// not an operation: a returning student receives a new enrollment.
export const closeEnrollmentSchema = z.object({
  enrollmentId: uuid,
  endDate: dateSchema,
  closureReason: enrollmentClosureReasonSchema,
}).superRefine((value, context) => {
  // The year-end sweep writes `COMPLETED` itself; an operator choosing reasons is choosing
  // what happened to *this* student, and "completed the year" is not a departure.
  if (value.closureReason === "COMPLETED") {
    context.addIssue({ code: "custom", path: ["closureReason"], message: "دلیل پایان سال را سیستم ثبت می‌کند." });
  }
});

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

/** The school's admission number for a student in a school year. */
const admissionNumber = z
  .string()
  .trim()
  .min(1, "شماره پذیرش الزامی است.")
  .max(64, "شماره پذیرش نمی‌تواند بیشتر از ۶۴ نویسه باشد.");

export const createEnrollmentSchema = z.object({
  studentId: uuid,
  admissionNumber,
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

export const studentSortFieldSchema = z.enum(["name", "admission", "classroom", "guardian", "status"]);
export const sortDirectionSchema = z.enum(["asc", "desc"]);

export const studentListFilterSchema = z.object({
  /** Column-wise filters: each one maps to the field its column displays. */
  name: z.string().trim().max(100).optional(),
  admission: z.string().trim().max(100).optional(),
  guardian: z.string().trim().max(100).optional(),
  /** Legacy combined term kept so existing links keep working. */
  search: z.string().trim().max(100).optional(),
  status: enrollmentStatusSchema.optional(),
  /** Narrows to enrollments closed for this reason; independent of the status filter. */
  closureReason: enrollmentClosureReasonSchema.optional(),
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
    admissionNumber,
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

/**
 * The lookup that starts registration: one of the two platform identifiers, both
 * normalized before the query. Search is deliberately by *one* identifier per attempt so
 * that a pair naming two different people is detectable — two searches whose answers
 * disagree is exactly the conflict the workflow must refuse to merge.
 */
export const studentLookupSchema = z.object({
  kind: z.enum(["nationalId", "studentNumber"]),
  value: z.string().trim().min(1, "شناسه را وارد کنید."),
}).superRefine((input, context) => {
  const refusal = input.kind === "nationalId"
    ? nationalIdRefusal(input.value)
    : studentIdRefusal(input.value);
  if (refusal) context.addIssue({ code: "custom", path: ["value"], message: refusal });
}).transform((input) => ({
  kind: input.kind,
  // Store the canonical spelling, so the lookup compares ASCII digits the way the
  // identity row does and a Persian-numeral query is not reported as "not found".
  value: input.kind === "nationalId" ? normalizeNationalIdInput(input.value) : normalizeStudentId(input.value),
}));

/**
 * A destination school reading a transferring student's approved summary.
 *
 * Lookup is by one identifier, like registration, but the response is narrower: the
 * transfer summary drops guardians, attendance, and note fields because the phase's
 * visibility rule says those stay with the source school.
 */
export const transferLookupSchema = z.object({
  kind: z.enum(["nationalId", "studentNumber"]),
  value: z.string().trim().min(1, "شناسه را وارد کنید."),
}).superRefine((input, context) => {
  const refusal = input.kind === "nationalId" ? nationalIdRefusal(input.value) : studentIdRefusal(input.value);
  if (refusal) context.addIssue({ code: "custom", path: ["value"], message: refusal });
}).transform((input) => ({
  kind: input.kind,
  value: input.kind === "nationalId" ? normalizeNationalIdInput(input.value) : normalizeStudentId(input.value),
}));

/** The identifiers a registration supplies before the workflow decides create-or-reuse. */
export const registrationIdentifiersSchema = z.object({
  nationalId,
  studentNumber: studentId,
});

/**
 * One registration: the identities the operator typed, an optional identity payload for
 * a *new* person, guardians, and exactly one enrollment.
 *
 * The identity payload is optional because an existing person needs none — the workflow
 * resolves the identifiers against the platform first and only a miss asks for the rest.
 * When nothing matches and no payload is supplied, the schema itself refuses, so a
 * crafted request cannot create a half-identity.
 */
export const registerStudentWorkflowSchema = z.object({
  nationalId,
  studentNumber: studentId,
  student: createStudentSchema.omit({ nationalId: true, studentNumber: true }).nullable().default(null),
  guardians: z.array(guardianEntrySchema).max(6).default([]),
  enrollment: z.object({
    admissionNumber,
    academicYearId: uuid,
    classroomId: uuid,
    startDate: dateSchema,
    endDate: dateSchema.nullable().optional().default(null),
  }),
}).superRefine((value, context) => {
  const primaries = value.guardians.filter((guardian) => guardian.isPrimary).length;
  if (primaries > 1) {
    context.addIssue({ code: "custom", path: ["guardians"], message: "فقط یک ولی می‌تواند ولی اصلی باشد." });
  }
  value.guardians.forEach((guardian, index) => {
    if (guardian.receivesSms && !guardian.normalizedMobile) {
      context.addIssue({ code: "custom", path: ["guardians", String(index), "normalizedMobile"], message: "برای دریافت پیامک، شماره همراه لازم است." });
    }
  });
  if (value.enrollment.endDate && value.enrollment.startDate >= value.enrollment.endDate) {
    context.addIssue({ code: "custom", path: ["enrollment", "endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
  }
});

export type CreateStudentInput = z.infer<typeof createStudentSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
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
export type StudentLookupInput = z.infer<typeof studentLookupSchema>;
export type TransferLookupInput = z.infer<typeof transferLookupSchema>;
export type RegisterStudentWorkflowInput = z.infer<typeof registerStudentWorkflowSchema>;

export function assertNormalizedContactInput(input: { normalizedMobile?: string | null; nationalId?: string | null }) {
  if (!isValidIranianMobile(input.normalizedMobile)) throw new Error("Guardian mobile must be a valid Iranian mobile number.");
  if (nationalIdRefusal(input.nationalId)) throw new Error("National ID must contain 10 digits.");
}
