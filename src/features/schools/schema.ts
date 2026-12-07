import { z } from "zod";

import { toAsciiDigits } from "@/lib/digits";

/**
 * The school's official Ministry of Education code.
 *
 * A number, and only a number: it is the authority's identifier, so it is stored in the
 * one spelling the authority uses. Localized digits are translated rather than refused —
 * the ordinary keyboard in this market produces them — but a letter, a separator, or any
 * other character is a mistake the operator has to correct, not something to strip
 * silently, because a code that comes back different from the one on the school's
 * paperwork is a code that will be mistyped on the next lookup.
 */
const schoolCode = z.preprocess(
  (value) => (typeof value === "string" ? toAsciiDigits(value) : value),
  z
    .string()
    .trim()
    .min(2, "کد مدرسه باید حداقل ۲ رقم باشد.")
    .max(32, "کد مدرسه نمی‌تواند بیشتر از ۳۲ رقم باشد.")
    .regex(/^\d+$/, "کد مدرسه فقط می‌تواند شامل رقم باشد."),
);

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
