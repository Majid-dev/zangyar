import { z } from "zod";

import { isValidIranianMobile, normalizeIranianMobile } from "@/lib/mobile";
import { PASSWORD_MIN_LENGTH, passwordRejections } from "@/lib/password";

const uuid = z.string().uuid();

/** The login identity, in the same canonical form every other mobile path stores. */
const normalizedMobile = z.preprocess(
  (value) => normalizeIranianMobile(typeof value === "string" ? value : null),
  z
    .string()
    .refine((value) => isValidIranianMobile(value) && /^09\d{9}$/.test(value), "شماره همراه باید یک شماره‌ی همراه معتبر ایران باشد."),
);

const personName = z
  .string()
  .trim()
  .min(1, "این فیلد الزامی است.")
  .max(100, "این مقدار نمی‌تواند بیشتر از ۱۰۰ نویسه باشد.");

/**
 * A password for a newly created manager.
 *
 * Optional, because an operator may create the account and let its owner choose a password
 * later; when supplied it is held to the product's one set of rules, so the sentence a form
 * shows and the refusal the server raises cannot disagree.
 */
const newPassword = z.preprocess(
  (value) => (typeof value === "string" && value.length === 0 ? undefined : value),
  z
    .string()
    .superRefine((value, context) => {
      for (const rejection of passwordRejections(value)) {
        context.addIssue({ code: "custom", message: rejection.message });
      }
    })
    .refine((value) => value.length >= PASSWORD_MIN_LENGTH, {
      message: `گذرواژه باید حداقل ${PASSWORD_MIN_LENGTH} نویسه داشته باشد.`,
    }),
);

/**
 * Creating a school user.
 *
 * No school and no role: this makes an *account*, and connecting that person to a school is
 * a separate decision made from the school's own page, where the role is chosen and the
 * membership is created. Keeping them apart is what lets one person hold different roles at
 * different schools, and what stops an account from existing with an implied school.
 *
 * The person is named by mobile number, the login identity the platform already uses
 * everywhere, and an account that already exists for the number is reused rather than
 * duplicated.
 */
export const createSchoolManagerSchema = z
  .object({
    firstName: personName,
    lastName: personName,
    mobile: normalizedMobile,
    password: newPassword.optional(),
    confirmPassword: z.string().optional(),
  })
  .refine((value) => !value.password || value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "تکرار گذرواژه با گذرواژه یکسان نیست.",
  });

/**
 * Editing a manager's identity.
 *
 * The school is not an input: this changes who the person is, not which schools they
 * manage. Moving a manager between schools is a separate membership decision with its own
 * history, and folding it into an identity edit would make one submit do two unlike things.
 */
export const updateSchoolManagerSchema = z.object({
  userId: z.string().trim().min(1),
  firstName: personName,
  lastName: personName,
  mobile: normalizedMobile,
});

/** Taking a manager out of, or restoring them to, one school. */
export const schoolManagerStatusSchema = z.object({
  schoolId: uuid,
  membershipId: uuid,
  status: z.enum(["ACTIVE", "SUSPENDED"]),
});

/** Removing a manager's school access. The account is kept unless nothing depends on it. */
export const removeSchoolManagerSchema = z.object({ userId: z.string().trim().min(1) });

/**
 * URL-derived list filters, each a bounded whitelist so a hand-edited query string cannot
 * widen a query or reach the database unchanged.
 */
export const schoolManagerFilterSchema = z.object({
  search: z.string().trim().max(100).optional(),
  role: z.enum(["SCHOOL_ADMIN", "TEACHER"]).optional(),
  schoolId: uuid.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type CreateSchoolManagerInput = z.input<typeof createSchoolManagerSchema>;
export type UpdateSchoolManagerInput = z.input<typeof updateSchoolManagerSchema>;
export type SchoolManagerStatusInput = z.input<typeof schoolManagerStatusSchema>;
export type SchoolManagerFilter = z.infer<typeof schoolManagerFilterSchema>;
