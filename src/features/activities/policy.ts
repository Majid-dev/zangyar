/**
 * The classroom-activity vocabulary and the rules that need no database.
 *
 * Activities are a school's record of what happened in a class: a dated event with a
 * category, and one outcome per student who was marked. Three decisions are stated
 * here rather than spread across the service and the interface:
 *
 * - **Categories and outcomes are a fixed product vocabulary.** A school picks from a
 *   small, known set; it does not compose its own. The codes are ASCII and stored in the
 *   existing `class_activities.category` / `activity_records.outcome` columns, and the
 *   Persian labels live only here, so a wording change never rewrites stored history.
 *   The shape is a list of codes plus a label map rather than a table precisely so that a
 *   future school-managed catalog can replace it without changing what is stored: a row
 *   holding `HOMEWORK` stays readable whichever surface offers the choice.
 *
 * - **An activity is about the past or today.** A teacher may record what happened, not
 *   what is planned to happen; a future-dated activity is refused because it would be a
 *   commitment nobody has observed. There is no same-day-only rule — unlike attendance,
 *   an activity has no bell and no submission window, and a teacher commonly writes up
 *   yesterday's class the next morning.
 *
 * - **Archiving is soft and reversible.** The creator or a School Admin may archive;
 *   archived activities leave the operational lists, refuse outcome edits, and keep
 *   every record they hold. Restoring is the same authority and the same row — archive
 *   is a visibility decision, never a deletion.
 */

/**
 * Activity categories, as codes.
 *
 * The order is the order the picker offers: the everyday classroom events first, the
 * catch-all last. Codes are the stored value, so reordering this list is a UI change
 * and nothing more.
 */
export const ACTIVITY_CATEGORY_CODES = [
  "PARTICIPATION",
  "CLASSWORK",
  "HOMEWORK",
  "BEHAVIOR",
  "ASSESSMENT",
  "OTHER",
] as const;

export type ActivityCategory = (typeof ACTIVITY_CATEGORY_CODES)[number];

/** Persian labels for the categories. Display only; never stored. */
export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  PARTICIPATION: "مشارکت",
  CLASSWORK: "کار کلاسی",
  HOMEWORK: "تکلیف",
  BEHAVIOR: "رفتار",
  ASSESSMENT: "ارزشیابی",
  OTHER: "سایر",
};

/**
 * Student outcomes, as codes.
 *
 * Deliberately a flat set rather than a per-category matrix: the product's examples
 * mix participation, questions, homework, and general performance, and a student can be
 * marked with any of them on any activity. Constraining outcome by category would add a
 * second vocabulary to keep in step for a rule no requirement states.
 *
 * The list is ordered from positive to attention-needed, which is how the marking
 * control offers them; the neutral completion value sits first because it is the most
 * common.
 */
export const ACTIVITY_OUTCOME_CODES = [
  "PARTICIPATED",
  "ANSWERED_QUESTION",
  "HOMEWORK_DONE",
  "HOMEWORK_MISSING",
  "POSITIVE_PERFORMANCE",
  "NEEDS_ATTENTION",
] as const;

export type ActivityOutcome = (typeof ACTIVITY_OUTCOME_CODES)[number];

/** Persian labels for the outcomes. Display only; never stored. */
export const ACTIVITY_OUTCOME_LABELS: Record<ActivityOutcome, string> = {
  PARTICIPATED: "مشارکت کرد",
  ANSWERED_QUESTION: "به پرسش پاسخ داد",
  HOMEWORK_DONE: "تکلیف را انجام داد",
  HOMEWORK_MISSING: "تکلیف را انجام نداد",
  POSITIVE_PERFORMANCE: "عملکرد مثبت",
  NEEDS_ATTENTION: "نیازمند توجه",
};

export type ActivityStatus = "ACTIVE" | "ARCHIVED";

/**
 * Whether an outcome may still be written for an activity in this state.
 *
 * Only an active activity takes records. Archiving freezes the marking, which is what
 * makes the archive a statement — "this activity is closed" — rather than a filter the
 * page happens to apply. The records already written stay untouched and readable.
 */
export function isActivityEditable(status: ActivityStatus) {
  return status === "ACTIVE";
}

/**
 * Why an activity may not be dated as asked, or null when it may.
 *
 * Two rules, both about the date the activity belongs to:
 *
 * 1. It must fall inside the school academic year's frozen term — the same half-open
 *    `[start, end)` range attendance uses, read from the year row rather than from the
 *    global calendar, so a later platform correction cannot reinterpret the school's own
 *    record.
 * 2. It must not be in the future relative to the school's business date. A teacher
 *    records what happened; a date the school has not reached is not observable.
 *
 * The business date is supplied by the caller, resolved in the school's timezone, so this
 * function holds no clock of its own and a test can place "today" anywhere.
 */
export function activityDateBlocker(input: {
  activityDate: string;
  businessDate: string;
  yearStartDate: string;
  yearEndDate: string;
}): string | null {
  if (input.activityDate < input.yearStartDate || input.activityDate >= input.yearEndDate) {
    return "تاریخ فعالیت باید داخل بازه‌ی سال تحصیلی باشد.";
  }
  if (input.activityDate > input.businessDate) {
    return "فعالیت را نمی‌توان برای تاریخ آینده ثبت کرد.";
  }
  return null;
}

/**
 * Whether this actor may archive or restore this activity.
 *
 * The creator and a School Admin. The rule names both rather than checking
 * "creator-or-admin" at each call site, because archiving is the activity's own
 * lifecycle decision and every surface that offers it has to agree about who may take it.
 * A teacher who created the activity may retract it; a School Admin may retire any of the
 * school's activities, which is the same authority they hold over the register.
 */
export function canManageActivity(input: {
  role: "SCHOOL_ADMIN" | "TEACHER";
  membershipId: string;
  createdByMembershipId: string;
}) {
  return input.role === "SCHOOL_ADMIN" || input.createdByMembershipId === input.membershipId;
}

/**
 * Whether this actor may write or correct outcomes on this activity.
 *
 * Wider than {@link canManageActivity} on purpose, and the difference is the product
 * decision: an activity's *text* belongs to whoever wrote it, but its *marking* belongs to
 * the class. Every teacher who holds an hour in the classroom records outcomes — a
 * colleague covering the lesson, or marking the same activity later, is doing the ordinary
 * work — and a School Admin may correct any of them, as they may correct a register.
 *
 * The classroom itself is already the gate for a teacher: `resolveActivityForContext`
 * refuses an activity whose class their timetable does not reach, so reaching this
 * function at all means the class is theirs. What this adds is the right to touch the
 * marking, which the reading path does not imply.
 */
export function canRecordActivityOutcomes(input: { role: "SCHOOL_ADMIN" | "TEACHER" }) {
  return input.role === "SCHOOL_ADMIN" || input.role === "TEACHER";
}

/**
 * Whether an outcome may still be written for an activity in this state.
 *
 * Stated separately from `isActivityEditable` because the two are asked by different
 * services and read this way: archiving freezes both the activity's own fields and its
 * marking, but an interface that disables the edit form must still be able to say why the
 * outcome grid is read-only, and one boolean reused for both would let the two drift.
 */
export function acceptsActivityOutcomes(status: ActivityStatus) {
  return status === "ACTIVE";
}
