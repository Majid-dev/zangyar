import { z } from "zod";

/**
 * The platform's own school identifier.
 *
 * Deliberately *not* an official education-authority code: it is the handle Platform
 * Admin quotes when talking about a school, so it is constrained to characters that
 * survive a spreadsheet, a URL, and a phone call. Case is preserved rather than
 * uppercased, because silently rewriting an identifier the operator typed is the same
 * surprise the password rules refuse in the other direction (ADR-048) — a code that
 * comes back in a different spelling to the one that was entered is a code the
 * operator will mistype on the next lookup.
 */
const schoolCode = z
  .string()
  .trim()
  .min(2, "کد مدرسه باید حداقل ۲ نویسه باشد.")
  .max(32, "کد مدرسه نمی‌تواند بیشتر از ۳۲ نویسه باشد.")
  .regex(/^[A-Za-z0-9_-]+$/, "کد مدرسه فقط می‌تواند شامل حروف انگلیسی، رقم، خط تیره و زیرخط باشد.");

const timezone = z.string().trim().min(1).max(64);

const optionalText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim().length === 0 ? null : value),
    z.string().trim().max(max).nullable().optional(),
  );

export const createSchoolSchema = z.object({
  name: z.string().trim().min(1, "نام مدرسه الزامی است.").max(200),
  code: schoolCode,
  timezone: timezone.default("Asia/Tehran"),
  phone: optionalText(32),
  address: optionalText(2000),
});

/**
 * Changing a school's identity in place.
 *
 * The code is nullable here but not in creation: existing schools were migrated without
 * one rather than given an invented value, and this is the operation that lets an
 * operator supply it. Everything else is the same identity the create form writes.
 */
export const updateSchoolIdentitySchema = z.object({
  schoolId: z.string().uuid(),
  name: z.string().trim().min(1, "نام مدرسه الزامی است.").max(200),
  code: schoolCode.nullable(),
  timezone: timezone,
  phone: optionalText(32),
  address: optionalText(2000),
});

export const setSchoolStatusSchema = z.object({
  schoolId: z.string().uuid(),
  status: z.enum(["ACTIVE", "SUSPENDED", "ARCHIVED"]),
});

/**
 * Connecting an existing global account to a school.
 *
 * The account is named by its mobile number, which is the login identity the platform
 * already uses everywhere else, rather than by an internal id an operator would have to
 * look up. The platform does not create accounts here: a membership is a decision about
 * a person who already exists.
 */
export const addSchoolMembershipSchema = z.object({
  schoolId: z.string().uuid(),
  mobile: z.string().trim().min(1, "شماره همراه الزامی است.").max(32),
  role: z.enum(["SCHOOL_ADMIN", "TEACHER"]),
});

export const setSchoolMembershipStatusSchema = z.object({
  schoolId: z.string().uuid(),
  membershipId: z.string().uuid(),
  status: z.enum(["ACTIVE", "SUSPENDED", "REVOKED"]),
});

export type CreateSchoolInput = z.infer<typeof createSchoolSchema>;
export type UpdateSchoolIdentityInput = z.infer<typeof updateSchoolIdentitySchema>;
export type SetSchoolStatusInput = z.infer<typeof setSchoolStatusSchema>;
export type AddSchoolMembershipInput = z.infer<typeof addSchoolMembershipSchema>;
export type SetSchoolMembershipStatusInput = z.infer<typeof setSchoolMembershipStatusSchema>;
