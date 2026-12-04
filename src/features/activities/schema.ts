import { z } from "zod";

import { isoDateSchema } from "@/lib/date-schema";

import { ACTIVITY_CATEGORY_CODES, ACTIVITY_OUTCOME_CODES } from "./policy";

const uuid = z.string().uuid();

/**
 * A category or an outcome, as one of the fixed product vocabulary.
 *
 * The stored value is the ASCII code; the label is the interface's. Parsing here is what
 * makes the vocabulary real — the columns are plain `varchar(64)`, so without this a
 * service could write any string and the only way back to a label would be a guess.
 */
export const activityCategorySchema = z.enum(ACTIVITY_CATEGORY_CODES);
export const activityOutcomeSchema = z.enum(ACTIVITY_OUTCOME_CODES);

/**
 * Creating a classroom activity.
 *
 * The school, the academic year, and the creator are deliberately absent: all three are
 * derived from the verified context and the classroom row server-side. Accepting them
 * would let a caller name a year the classroom does not belong to, or an author they are
 * not. The classroom id is the only relationship the client supplies, and the service
 * re-reads it under the tenant before anything is written.
 *
 * `title` is trimmed and bounded to the column's 160 characters; the description is free
 * text and optional. The date is the shared ISO contract — Jalali lives only in the
 * picker — and the service holds it to the year's term and to "not in the future".
 */
export const createClassActivitySchema = z.object({
  classroomId: uuid,
  activityDate: isoDateSchema,
  category: activityCategorySchema,
  title: z.string().trim().min(1, "عنوان فعالیت الزامی است.").max(160, "عنوان فعالیت نمی‌تواند بیشتر از ۱۶۰ نویسه باشد."),
  description: z.string().trim().max(2000, "توضیحات نمی‌تواند بیشتر از ۲۰۰۰ نویسه باشد.").nullable().optional(),
});

export type CreateClassActivityInput = z.infer<typeof createClassActivitySchema>;

/**
 * One student's marking on an activity.
 *
 * The enrollment is what a record is written against, exactly as attendance is: it names
 * the student's registration in *this* classroom, so a transfer keeps the history with the
 * enrollment it happened under. The service checks the enrollment is effective in the
 * classroom on the activity's date; the schema cannot, because that is a fact about the
 * enrollment's date range rather than about the value typed.
 */
export const activityOutcomeRecordSchema = z.object({
  enrollmentId: uuid,
  outcome: activityOutcomeSchema,
  note: z.string().trim().max(500, "یادداشت نمی‌تواند بیشتر از ۵۰۰ نویسه باشد.").nullable().optional(),
});

export type ActivityOutcomeRecordInput = z.infer<typeof activityOutcomeRecordSchema>;

/**
 * Recording outcomes for an activity.
 *
 * A partial submission is normal — a teacher marks the students who did something rather
 * than every student on the roster — so the array is the set of students being marked now,
 * not the whole class. Each row upserts on `(activity, enrollment)`, which is what makes a
 * second save a correction of the rows it names rather than a rewrite of the activity.
 *
 * A repeated enrollment is refused before the write: two outcomes for one student in one
 * request has no single answer, and letting the upsert pick the last would be a rule the
 * caller never agreed to. The same repetition is also the one error that cannot be
 * attributed to a single row of the database, so it is caught here with a message about
 * the student rather than left to the unique index.
 */
export const recordActivityOutcomesSchema = z.object({
  classActivityId: uuid,
  records: z.array(activityOutcomeRecordSchema)
    .min(1, "حداقل یک دانش‌آموز را برای ثبت انتخاب کنید.")
    .max(1000, "تعداد ردیف‌های این ثبت بیش از حد مجاز است.")
    .refine(
      (records) => new Set(records.map((record) => record.enrollmentId)).size === records.length,
      { message: "برای یک دانش‌آموز بیش از یک نتیجه ثبت شده است." },
    ),
});

export type RecordActivityOutcomesInput = z.infer<typeof recordActivityOutcomesSchema>;

/**
 * Removing one student's outcome from an activity.
 *
 * Marking is corrected, not just replaced: a teacher who marked the wrong child needs the
 * row to go. The activity and the enrollment identify it — the pair is the unique key the
 * row already has — and the service checks the same eligibility and archive rules it
 * checks for a write, so a deletion cannot reach a student who was never on the activity.
 *
 * The removal is audited like a correction, because "this outcome existed and was taken
 * away" is history the register needs to keep; the row itself is deleted, which is the one
 * place in the activity feature where a row is not preserved. That is safe because an
 * outcome is a statement about one student's participation in one lesson, not a record
 * anything else points at — the attendance table is untouched, and the audit log holds the
 * value that was removed.
 */
export const removeActivityOutcomeSchema = z.object({
  classActivityId: uuid,
  enrollmentId: uuid,
});

export type RemoveActivityOutcomeInput = z.infer<typeof removeActivityOutcomeSchema>;

/**
 * Archiving or restoring an activity.
 *
 * One schema for both directions, because they are one row and one authority: the
 * direction is which service function the action calls, not a field a client may set by
 * hand. Keeping the target inside the body rather than in a path means a Server Action
 * carries it the same way every other mutation on this page does.
 */
export const activityTargetSchema = z.object({ classActivityId: uuid });

export type ActivityTargetInput = z.infer<typeof activityTargetSchema>;

/**
 * Archiving and restoring, which differ only in the direction.
 *
 * The flag is explicit rather than derived from the current state, so the service can tell
 * "archive" from "this is already archived" and make a repeated request a no-op rather than
 * a toggle. A client that cannot see the row's current status still asks for the state it
 * wants, and gets it or gets the same state back.
 */
export const setActivityArchivedSchema = activityTargetSchema.extend({ archived: z.boolean() });

export type SetActivityArchivedInput = z.infer<typeof setActivityArchivedSchema>;

/**
 * The list filters: which activities to show.
 *
 * Every field is optional and they intersect, following the attendance page. The year is
 * a narrowing rather than a scope: unlike attendance's grade, an activity list is
 * meaningful across the school, and the page resolves a default year only when the caller
 * does not name one. `classroomId` narrows to one class, `category` to one vocabulary
 * value, and the date pair bounds a period — both ends inclusive, because these are
 * human-chosen dates rather than the half-open ranges the database uses for effectiveness.
 *
 * `includeArchived` is a separate flag rather than a status filter with three states: the
 * operational question is "show me the active ones", and the historical one is "include
 * what I retired". A status enum would invite an "only archived" view nobody asked for
 * and make the default depend on the caller remembering to set it.
 */
export const activityListFilterSchema = z.object({
  academicYearId: uuid.optional(),
  classroomId: uuid.optional(),
  category: activityCategorySchema.optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  includeArchived: z.boolean().optional(),
});

export type ActivityListFilter = z.infer<typeof activityListFilterSchema>;
