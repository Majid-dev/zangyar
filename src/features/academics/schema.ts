import { z } from "zod";

import { isoDateSchema } from "@/lib/date-schema";
import { toAsciiDigits } from "@/lib/digits";

import { MAX_CLASSROOM_CAPACITY, MIN_CLASSROOM_CAPACITY, persianNumber } from "./validation";

const dateSchema = isoDateSchema;
const timezoneSchema = z.string().min(1).max(64);

/**
 * A catalogue code, as the school's own identifier.
 *
 * The length bound matches the column, and the message says what is wrong rather than
 * leaving a bare "invalid": the code is what appears on the school's paperwork, so an
 * administrator who has typed something too long should be told which limit they met.
 * The value is trimmed so a trailing space — which the unique index would treat as a
 * different code — never reaches the database.
 */
const catalogCode = z.string().trim().min(1, "کد الزامی است.").max(32, "کد نمی‌تواند بیشتر از ۳۲ نویسه باشد.");

/**
 * A class's declared capacity.
 *
 * Nullable because the column is, and the form may leave it blank. The floor is the
 * database's own check constraint; the ceiling is named here so the message can state
 * it instead of a generic bound failure. The number is accepted as a string first so a
 * Persian-digit entry is normalized rather than coerced to NaN, which is what
 * `z.coerce.number()` alone would do with "۳۰".
 */
const classroomCapacity = z
  .preprocess(
    (value) => {
      if (typeof value !== "string") return value;
      const trimmed = value.trim();
      if (trimmed.length === 0) return null;
      const ascii = toAsciiDigits(trimmed).replace(/[٫٬،,\s]/g, "");
      return /^[+-]?\d+$/.test(ascii) ? Number(ascii) : trimmed;
    },
    z
      .number({ message: "ظرفیت کلاس باید یک عدد درست باشد." })
      .int("ظرفیت کلاس باید عدد صحیح باشد.")
      .min(MIN_CLASSROOM_CAPACITY, `ظرفیت کلاس باید حداقل ${persianNumber(MIN_CLASSROOM_CAPACITY)} نفر باشد.`)
      .max(MAX_CLASSROOM_CAPACITY, `ظرفیت کلاس نمی‌تواند بیشتر از ${persianNumber(MAX_CLASSROOM_CAPACITY)} نفر باشد.`)
      .nullable(),
  )
  // Omitted, blank, and explicitly null all mean the same thing — the school has not
  // recorded a capacity — so they converge on one value rather than three. The
  // optionality sits outside the preprocess because the preprocess's input type is
  // `unknown` and would otherwise demand a key the caller has no reason to send.
  .optional();

export const updateSchoolConfigurationSchema = z.object({
  name: z.string().trim().min(1).max(200),
  timezone: timezoneSchema,
  phone: z.string().trim().max(32).nullable().optional(),
  address: z.string().trim().max(2000).nullable().optional(),
});

export const updateSchoolStatusSchema = z.object({
  schoolId: z.string().uuid(),
  status: z.enum(["ACTIVE", "SUSPENDED", "ARCHIVED"]),
});

export const createAcademicYearSchema = z.object({
  code: z.string().trim().min(1, "کد الزامی است.").max(32),
  name: z.string().trim().min(1, "نام الزامی است.").max(120),
  startDate: dateSchema,
  endDate: dateSchema,
}).superRefine((value, context) => {
  if (value.startDate >= value.endDate) {
    context.addIssue({ code: "custom", path: ["endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
  }
});

/**
 * Editing an academic year in place.
 *
 * The same four fields creation takes, plus the row being edited. The code and the
 * dates are revalidated against the school's *other* years — the row itself is
 * excluded, or re-saving an untouched form would report the year as overlapping
 * itself.
 *
 * No status is accepted: moving a year through its lifecycle is a different operation
 * with its own confirmation and consequences (closing one terminates its enrollments),
 * and folding it into this form would let a rename quietly activate a year.
 */
export const updateAcademicYearSchema = createAcademicYearSchema
  .safeExtend({ academicYearId: z.string().uuid() });

/** Deleting an academic year, when nothing depends on it. */
export const deleteAcademicYearSchema = z.object({ academicYearId: z.string().uuid() });

export const transitionAcademicYearSchema = z.object({
  academicYearId: z.string().uuid(),
  status: z.enum(["DRAFT", "ACTIVE", "CLOSED", "ARCHIVED"]),
});

export const createGradeSchema = z.object({
  code: catalogCode,
  name: z.string().trim().min(1, "نام پایه الزامی است.").max(120),
  sortOrder: z.coerce.number().int().min(0).max(10000).default(0),
});

export const createSubjectSchema = z.object({
  code: catalogCode,
  name: z.string().trim().min(1, "نام درس الزامی است.").max(120),
});

export const archiveCatalogItemSchema = z.object({
  itemId: z.string().uuid(),
});

export const createClassroomSchema = z.object({
  academicYearId: z.string().uuid(),
  gradeId: z.string().uuid(),
  code: catalogCode,
  name: z.string().trim().min(1, "نام کلاس الزامی است.").max(120),
  capacity: classroomCapacity,
});

/**
 * Changing a class in place.
 *
 * The academic year is deliberately absent: a class belongs to a year, its enrollments
 * are dated against that year, and its timetable rows are keyed to it — moving a class
 * to another year would silently reassign all of that, so a class is created in a year
 * rather than moved between them. What a school does change is the room's name, its
 * code, its capacity, and which grade it belongs to, and all four are here.
 *
 * The grade stays editable because correcting a mis-filed class is an ordinary
 * mistake; it is checked against the school's own grades at the service, so a class
 * cannot be moved onto another school's.
 */
export const updateClassroomSchema = z.object({
  classroomId: z.string().uuid(),
  gradeId: z.string().uuid(),
  code: catalogCode,
  name: z.string().trim().min(1, "نام کلاس الزامی است.").max(120),
  capacity: classroomCapacity,
});

/**
 * What an administrator typed into the search box.
 *
 * One free-text field rather than three: a person looking for a class types "دهم" or
 * "A" or a room's name without first deciding which of those counts as which, and the
 * query matches the term against the name, the code, and the grade's name at once.
 * The grade code is searched as well as its name because the short code is what the
 * school's own paperwork uses.
 */
export const classroomSearchSchema = z.object({
  q: z.string().trim().max(80).optional(),
});

/**
 * The class table's per-column filters.
 *
 * One field per column rather than one term over all of them, because the columns
 * answer different questions and a school compares them: "the room whose code is B"
 * is not the same question as "every room whose name contains B", and a single box
 * cannot be asked either one. Each is optional and they combine by intersection, so
 * any subset is a valid question and the empty form is the whole list.
 *
 * The grade and the academic year are ids rather than terms because each is a row, not
 * free text: a school's grades and years are short fixed lists, and picking one is
 * exact where typing part of a name would also match another row's.
 *
 * `q` is kept alongside them so a link or bookmark made before the columns were
 * split still narrows the list rather than silently widening it.
 */
/** The class table's year filter: one year's id, or "all" to stop narrowing by year. */
export const classroomYearFilterSchema = z.union([z.literal("all"), z.string().uuid()]);

export const classroomTableFilterSchema = z.object({
  name: z.string().trim().max(80).optional(),
  code: z.string().trim().max(32).optional(),
  gradeId: z.string().uuid().optional(),
  academicYearId: classroomYearFilterSchema.optional(),
  q: z.string().trim().max(80).optional(),
});

/**
 * Deleting a class outright.
 *
 * Distinct from the archive schema it replaced, and the distinction is the point:
 * archiving retired a class and kept every row that referenced it, while this removes
 * the class and the rows that only exist because it did. What it may never remove is
 * a student's enrollment, so the service refuses on the enrollment count rather than
 * on what the caller claims.
 */
export const deleteClassroomSchema = z.object({
  classroomId: z.string().uuid(),
});

/**
 * Editing a grade or a subject in place, and deleting one outright.
 *
 * Both catalogs already had create and archive; these add the other half. The delete
 * schemas take only an id because the rule that decides whether a delete is allowed is
 * a question about the school's own data — how many classes carry a grade, how many
 * timetable hours carry a subject — and a caller cannot be trusted to answer it. The
 * service counts, and refuses.
 *
 * A subject has no `sortOrder`: it is listed by name, so there is no order to correct
 * and offering the field would invite a change that does nothing.
 */
export const updateGradeSchema = z.object({
  gradeId: z.string().uuid(),
  code: catalogCode,
  name: z.string().trim().min(1, "نام پایه الزامی است.").max(120),
  sortOrder: z.coerce.number().int().min(0).max(10000),
});

export const deleteGradeSchema = z.object({
  gradeId: z.string().uuid(),
});

export const updateSubjectSchema = z.object({
  subjectId: z.string().uuid(),
  code: catalogCode,
  name: z.string().trim().min(1, "نام درس الزامی است.").max(120),
});

export const deleteSubjectSchema = z.object({
  subjectId: z.string().uuid(),
});

export type UpdateSchoolConfigurationInput = z.infer<typeof updateSchoolConfigurationSchema>;
export type UpdateSchoolStatusInput = z.infer<typeof updateSchoolStatusSchema>;
export type CreateAcademicYearInput = z.infer<typeof createAcademicYearSchema>;
export type UpdateAcademicYearInput = z.infer<typeof updateAcademicYearSchema>;
export type DeleteAcademicYearInput = z.infer<typeof deleteAcademicYearSchema>;
export type TransitionAcademicYearInput = z.infer<typeof transitionAcademicYearSchema>;
export type CreateGradeInput = z.infer<typeof createGradeSchema>;
export type CreateSubjectInput = z.infer<typeof createSubjectSchema>;
export type ArchiveCatalogItemInput = z.infer<typeof archiveCatalogItemSchema>;
export type CreateClassroomInput = z.infer<typeof createClassroomSchema>;
export type UpdateClassroomInput = z.infer<typeof updateClassroomSchema>;
export type ClassroomSearchInput = z.infer<typeof classroomSearchSchema>;
export type ClassroomTableFilter = z.infer<typeof classroomTableFilterSchema>;
export type DeleteClassroomInput = z.infer<typeof deleteClassroomSchema>;
export type UpdateGradeInput = z.infer<typeof updateGradeSchema>;
export type DeleteGradeInput = z.infer<typeof deleteGradeSchema>;
export type UpdateSubjectInput = z.infer<typeof updateSubjectSchema>;
export type DeleteSubjectInput = z.infer<typeof deleteSubjectSchema>;
