/**
 * The classroom-activity vocabulary and the rules that need no database.
 *
 * Activities are a school's record of what happened in a class: a dated event with a
 * category, and one result per student who was marked. Four decisions live here rather
 * than spread across the service and the interface:
 *
 * - **Categories and results are a fixed product vocabulary.** A school picks from a
 *   small, known set; it does not compose its own. The codes are ASCII and stored in the
 *   existing `class_activities.category` / `activity_records.outcome` / `activity_records.score`
 *   columns, and the Persian labels live only here, so a wording change never rewrites
 *   stored history. The shape is a list of codes plus a label map rather than a table
 *   precisely so that a future school-managed catalog can replace it without changing
 *   what is stored.
 *
 * - **Each category has its own result shape.** Group work asks whether a student took
 *   part; homework asks how well it was done; an exam asks for a score. One flat outcome
 *   list for all three forced a teacher marking a group exercise to choose between
 *   "تکلیف را انجام نداد" and "نیازمند توجه", neither of which is what happened. The
 *   vocabulary is therefore a small union of per-category shapes, and `resultShapeFor`
 *   is the single place that says which shape a category uses.
 *
 * - **An activity is about the past or today.** A teacher may record what happened, not
 *   what is planned to happen; a future-dated activity is refused because it would be a
 *   commitment nobody has observed. There is no same-day-only rule — unlike attendance,
 *   an activity has no bell and a submission window, and a teacher commonly writes up
 *   yesterday's class the next morning.
 *
 * - **Archiving is soft and reversible.** The creator or a School Admin may archive;
 *   archived activities leave the operational lists, refuse result edits, and keep every
 *   record they hold. Restoring is the same authority and the same row — archive is a
 *   visibility decision, never a deletion.
 */

/**
 * Activity categories, as codes.
 *
 * Three, because three is what the school actually schedules and marks differently: a
 * group exercise, a piece of homework, and an exam. The order is the order the picker
 * offers, which is also the order of the result shapes below.
 */
export const ACTIVITY_CATEGORY_CODES = [
  "GROUP_WORK",
  "CLASSROOM_HOMEWORK",
  "CLASSROOM_EXAM",
] as const;

export type ActivityCategory = (typeof ACTIVITY_CATEGORY_CODES)[number];

/** Persian labels for the categories. Display only; never stored. */
export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  GROUP_WORK: "کار گروهی",
  CLASSROOM_HOMEWORK: "تکلیف کلاسی",
  CLASSROOM_EXAM: "آزمون کلاسی",
};

/**
 * The three result shapes a category can use.
 *
 * - `PARTICIPATION` — a two-way status, marked in one click.
 * - `QUALITY` — a five-point judgement of the work, marked in one click.
 * - `SCORE` — a number from 0 to 20, chosen on a slider.
 */
export const ACTIVITY_RESULT_SHAPES = ["PARTICIPATION", "QUALITY", "SCORE"] as const;

export type ActivityResultShape = (typeof ACTIVITY_RESULT_SHAPES)[number];

/** Which shape each category marks with. */
export const ACTIVITY_CATEGORY_RESULT_SHAPE: Record<ActivityCategory, ActivityResultShape> = {
  GROUP_WORK: "PARTICIPATION",
  CLASSROOM_HOMEWORK: "QUALITY",
  CLASSROOM_EXAM: "SCORE",
};

export function resultShapeFor(category: ActivityCategory): ActivityResultShape {
  return ACTIVITY_CATEGORY_RESULT_SHAPE[category];
}

/**
 * Group-work outcomes: took part, or did not.
 *
 * Two values because the question is a binary one. There is no "excused" and no separate
 * note-required absence: the activity is a record of the exercise, and a teacher who wants
 * to explain something writes it in the optional note.
 */
export const PARTICIPATION_OUTCOME_CODES = ["PARTICIPATED", "NOT_PARTICIPATED"] as const;

/** Homework outcomes, best to worst. */
export const QUALITY_OUTCOME_CODES = ["EXCELLENT", "GOOD", "AVERAGE", "WEAK", "ZERO"] as const;

/**
 * Every outcome code the product knows.
 *
 * The union of the two code lists above. An exam stores no outcome code at all — its
 * result is the `score` column — so `SCORE` contributes nothing here.
 */
export const ACTIVITY_OUTCOME_CODES = [
  ...PARTICIPATION_OUTCOME_CODES,
  ...QUALITY_OUTCOME_CODES,
] as const;

export type ActivityOutcome = (typeof ACTIVITY_OUTCOME_CODES)[number];

export type ParticipationOutcome = (typeof PARTICIPATION_OUTCOME_CODES)[number];
export type QualityOutcome = (typeof QUALITY_OUTCOME_CODES)[number];

/** Persian labels for the outcomes. Display only; never stored. */
export const ACTIVITY_OUTCOME_LABELS: Record<ActivityOutcome, string> = {
  PARTICIPATED: "شرکت کرد",
  NOT_PARTICIPATED: "شرکت نکرد",
  EXCELLENT: "عالی",
  GOOD: "خوب",
  AVERAGE: "متوسط",
  WEAK: "ضعیف",
  ZERO: "صفر",
};

/** The outcome codes a category accepts, or none for a scored category. */
export function outcomeCodesFor(category: ActivityCategory): readonly ActivityOutcome[] {
  switch (resultShapeFor(category)) {
    case "PARTICIPATION":
      return PARTICIPATION_OUTCOME_CODES;
    case "QUALITY":
      return QUALITY_OUTCOME_CODES;
    case "SCORE":
      return [];
  }
}

/**
 * Whether an outcome code belongs to a category's own shape.
 *
 * This is the rule the request boundary enforces. A homework record carrying
 * `PARTICIPATED`, or a group-work record carrying `WEAK`, is a value the interface could
 * not have produced, so it is refused rather than stored and rendered as an unknown label
 * later.
 */
export function acceptsOutcomeForCategory(category: ActivityCategory, outcome: string): boolean {
  return (outcomeCodesFor(category) as readonly string[]).includes(outcome);
}

/** Exam scores: 0 to 20, in half-point steps. */
export const SCORE_MIN = 0;
export const SCORE_MAX = 20;
export const SCORE_STEP = 0.5;

/** Whether a score is one the slider can produce. */
export function isValidScore(score: number): boolean {
  return Number.isFinite(score)
    && score >= SCORE_MIN
    && score <= SCORE_MAX
    && Math.abs(score / SCORE_STEP - Math.round(score / SCORE_STEP)) < 1e-9;
}

/** A score as the interface shows it: whole numbers without a trailing `.0`. */
export function formatScore(score: number): string {
  return Number.isInteger(score) ? String(score) : score.toFixed(1);
}

/** A score's band, for the colour the slider uses. Never stored. */
export function scoreBand(score: number): "low" | "middle" | "high" {
  if (score < 10) return "low";
  if (score < 15) return "middle";
  return "high";
}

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
 * The creator only. A School Admin reads every activity in the school but does not write
 * one: managing the school's people, classes, and calendar is not the same authority as
 * recording what happened in a lesson, and the amendment that moved administration to
 * read-only stated the distinction explicitly (ADR-077). A teacher may retract an activity
 * they wrote and nobody else's.
 */
export function canManageActivity(input: {
  role: "SCHOOL_ADMIN" | "TEACHER";
  membershipId: string;
  createdByMembershipId: string;
}) {
  if (input.role !== "TEACHER") return false;
  return input.createdByMembershipId === input.membershipId;
}

/**
 * Whether this actor may create an activity, or mark and correct its results.
 *
 * Teachers only, for the same reason as {@link canManageActivity}. The classroom is
 * already the gate for a teacher — the resolvers refuse an activity whose class their
 * timetable does not reach — so reaching this function at all means the class is theirs;
 * what it states is the right to write at all.
 */
export function canRecordActivityOutcomes(input: { role: "SCHOOL_ADMIN" | "TEACHER" }) {
  return input.role === "TEACHER";
}

/**
 * Whether a result may still be written for an activity in this state.
 *
 * Stated separately from `isActivityEditable` because the two are asked by different
 * services and read this way: archiving freezes both the activity's own fields and its
 * marking, but an interface that disables the form must still be able to say why the
 * result grid is read-only, and one boolean reused for both would let the two drift.
 */
export function acceptsActivityOutcomes(status: ActivityStatus) {
  return status === "ACTIVE";
}
