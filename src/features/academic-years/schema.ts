import { z } from "zod";

import { isoDateSchema } from "@/lib/date-schema";

/**
 * The platform's identifier for a global academic year.
 *
 * Distinct from a school's own year code: this one is shared by every school, so its
 * characters are constrained to what survives a spreadsheet, a URL, and a phone call.
 * Case is preserved rather than uppercased, for the same reason the school code is: a
 * value that comes back spelled differently from what was entered is a value the
 * operator will mistype on the next lookup.
 */
const yearCode = z
  .string()
  .trim()
  .min(1, "کد سال تحصیلی الزامی است.")
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, "کد سال تحصیلی فقط می‌تواند شامل حروف انگلیسی، رقم، خط تیره و زیرخط باشد.");

const dateSchema = isoDateSchema;

export const createGlobalAcademicYearSchema = z
  .object({
    code: yearCode,
    title: z.string().trim().min(1, "عنوان سال تحصیلی الزامی است.").max(120),
    startDate: dateSchema,
    endDate: dateSchema,
  })
  .superRefine((value, context) => {
    if (value.startDate >= value.endDate) {
      context.addIssue({ code: "custom", path: ["endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
    }
  });

/** Editing a draft year's identity. A published year's dates are frozen by the service. */
export const updateGlobalAcademicYearSchema = z
  .object({
    academicYearId: z.string().uuid(),
    code: yearCode,
    title: z.string().trim().min(1, "عنوان سال تحصیلی الزامی است.").max(120),
    startDate: dateSchema,
    endDate: dateSchema,
  })
  .superRefine((value, context) => {
    if (value.startDate >= value.endDate) {
      context.addIssue({ code: "custom", path: ["endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
    }
  });

export const transitionGlobalAcademicYearSchema = z.object({
  academicYearId: z.string().uuid(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
});

export type CreateGlobalAcademicYearInput = z.infer<typeof createGlobalAcademicYearSchema>;
export type UpdateGlobalAcademicYearInput = z.infer<typeof updateGlobalAcademicYearSchema>;
export type TransitionGlobalAcademicYearInput = z.infer<typeof transitionGlobalAcademicYearSchema>;
