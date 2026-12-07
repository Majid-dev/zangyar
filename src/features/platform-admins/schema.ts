import { z } from "zod";

import { toDigitsOnly } from "@/lib/digits";
import { isValidIranianMobile, normalizeIranianMobile } from "@/lib/mobile";
import { PASSWORD_MIN_LENGTH, passwordRejections } from "@/lib/password";

/**
 * The login identity of a platform administrator.
 *
 * Same canonicalization as every other mobile path in the product, so a value stored
 * here is the value authentication looks up.
 */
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
 * A password chosen for a *new* platform administrator.
 *
 * Held to the same six rules as every other password in the product
 * (`@/lib/password`), so the sentence a form shows and the refusal the server raises
 * cannot disagree. Optional: an operator may create the account and let its owner set
 * its own password later through the account page.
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

/** Creating a platform administrator from an existing or fresh account. */
export const createPlatformAdminSchema = z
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
 * Editing another administrator's identity.
 *
 * The mobile number is the login identity, so changing it also rewrites the account's
 * placeholder email — both writes are made together in one transaction. A password is
 * not an input here: resetting somebody else's password is a separate decision, and the
 * account page already owns the path where a person chooses their own.
 */
export const updatePlatformAdminSchema = z.object({
  adminUserId: z.string().trim().min(1),
  firstName: personName,
  lastName: personName,
  mobile: normalizedMobile,
});

/** Removing an administrator's platform authority. The account itself is kept. */
export const revokePlatformAdminSchema = z.object({
  adminUserId: z.string().trim().min(1),
});

export type CreatePlatformAdminInput = z.input<typeof createPlatformAdminSchema>;
export type UpdatePlatformAdminInput = z.input<typeof updatePlatformAdminSchema>;
export type RevokePlatformAdminInput = z.input<typeof revokePlatformAdminSchema>;

/** A mobile number reached through a platform form; kept out of `.preprocess` results. */
export type NormalizedPlatformMobile = z.infer<typeof normalizedMobile>;

/** Exported for tests that need the same canonical spelling the schema produces. */
export const platformMobileOf = (value: string) => toDigitsOnly(normalizeIranianMobile(value) ?? "");
