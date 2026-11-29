import { z } from "zod";

import { isoDateSchema } from "@/lib/date-schema";

const dateSchema = isoDateSchema;
const timezoneSchema = z.string().min(1).max(64);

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
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  startDate: dateSchema,
  endDate: dateSchema,
}).superRefine((value, context) => {
  if (value.startDate >= value.endDate) {
    context.addIssue({ code: "custom", path: ["endDate"], message: "تاریخ پایان باید بعد از تاریخ شروع باشد." });
  }
});

export const transitionAcademicYearSchema = z.object({
  academicYearId: z.string().uuid(),
  status: z.enum(["DRAFT", "ACTIVE", "CLOSED", "ARCHIVED"]),
});

export const createGradeSchema = z.object({
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  sortOrder: z.coerce.number().int().min(0).max(10000).default(0),
});

export const createSubjectSchema = z.object({
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
});

export const archiveCatalogItemSchema = z.object({
  itemId: z.string().uuid(),
});

export const createClassroomSchema = z.object({
  academicYearId: z.string().uuid(),
  gradeId: z.string().uuid(),
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  capacity: z.coerce.number().int().positive().max(1000).nullable().optional(),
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
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  capacity: z.coerce.number().int().positive().max(1000).nullable().optional(),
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
 * The grade is an id rather than a term because a grade is a row, not free text: a
 * school's grades are a short fixed list, and picking one is exact where typing part
 * of a name would also match another grade's.
 *
 * `q` is kept alongside them so a link or bookmark made before the columns were
 * split still narrows the list rather than silently widening it.
 */
export const classroomTableFilterSchema = z.object({
  name: z.string().trim().max(80).optional(),
  code: z.string().trim().max(32).optional(),
  gradeId: z.string().uuid().optional(),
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
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  sortOrder: z.coerce.number().int().min(0).max(10000),
});

export const deleteGradeSchema = z.object({
  gradeId: z.string().uuid(),
});

export const updateSubjectSchema = z.object({
  subjectId: z.string().uuid(),
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
});

export const deleteSubjectSchema = z.object({
  subjectId: z.string().uuid(),
});

export type UpdateSchoolConfigurationInput = z.infer<typeof updateSchoolConfigurationSchema>;
export type UpdateSchoolStatusInput = z.infer<typeof updateSchoolStatusSchema>;
export type CreateAcademicYearInput = z.infer<typeof createAcademicYearSchema>;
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
