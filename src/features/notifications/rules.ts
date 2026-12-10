/**
 * The school's notification rules, as pure decisions.
 *
 * Two vocabularies and two predicates. The vocabularies are the *options a school chooses
 * from* — a closed list, stored as codes, labelled only in the interface — and the
 * predicates answer "does this event qualify" for a given rules object. Both the services
 * that write intents and the settings page read this module, so a label, a mode, and the
 * rule that applies it cannot drift into three paraphrases.
 *
 * Nothing here touches the database or the outbox. Persistence and intent-writing live in
 * the features that own each event; this is the part that has one right answer.
 */

import { ACTIVITY_CATEGORY_RESULT_SHAPE, type ActivityCategory, type ActivityOutcome } from "@/features/activities/policy";
import { toPersianDigits } from "@/lib/jalali";

/**
 * The label of an attendance window, derived from its lesson count.
 *
 * A window is "lessons 1..N", so the label is always "زنگ ۱ تا N" and there is no ceiling:
 * the options are the school's own periods, and a school with twelve bells must be offered
 * twelve labelled chips. A fixed lookup could only ever name the first few, which is how a
 * fifth-period option came to render as nothing at all.
 *
 * The first two read as the school says them — «زنگ ۱» and «زنگ ۱ و ۲» — rather than as a
 * range, because a span of one or two lessons is not a span in speech.
 */
export function attendancePeriodLabel(lessons: number): string {
  if (lessons <= 1) return "زنگ ۱";
  if (lessons === 2) return "زنگ ۱ و ۲";
  return `زنگ ۱ تا ${toPersianDigits(lessons)}`;
}

export type AttendanceStatus = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: "حاضر",
  ABSENT: "غایب",
  LATE: "تأخیر",
  EXCUSED: "موجه",
};

/** The activity result rules a school may choose, one per category shape. */
export const GROUP_WORK_MODES = ["ALL_RESULTS", "NON_PARTICIPATION_ONLY"] as const;
export const EXAM_MODES = ["ALL_SCORES", "SCORES_BELOW_10"] as const;
export const HOMEWORK_MODES = ["ALL_OUTCOMES", "WEAK_AND_ZERO"] as const;

export type GroupWorkMode = (typeof GROUP_WORK_MODES)[number];
export type ExamMode = (typeof EXAM_MODES)[number];
export type HomeworkMode = (typeof HOMEWORK_MODES)[number];

export const GROUP_WORK_MODE_LABELS: Record<GroupWorkMode, string> = {
  ALL_RESULTS: "همه نتایج",
  NON_PARTICIPATION_ONLY: "فقط شرکت نکرد",
};

export const EXAM_MODE_LABELS: Record<ExamMode, string> = {
  ALL_SCORES: "همه نمرات",
  SCORES_BELOW_10: "فقط نمرات زیر ۱۰",
};

export const HOMEWORK_MODE_LABELS: Record<HomeworkMode, string> = {
  ALL_OUTCOMES: "همه معیارها",
  WEAK_AND_ZERO: "فقط ضعیف و صفر",
};

/** The threshold the «fewer than 10» exam rule compares against, exclusive. */
export const EXAM_BELOW_THRESHOLD = 10;

/**
 * The rule set one school has saved.
 *
 * Shape-neutral: the four attendance statuses are a set rather than four booleans, so a new
 * status in the domain becomes one more member rather than a fifth field nothing reads.
 */
export type NotificationRules = {
  attendance: {
    enabled: boolean;
    /** Statuses that qualify. Empty means "enabled but nothing selected", which notifies nobody. */
    statuses: ReadonlySet<AttendanceStatus>;
    /**
   * Which cumulative windows notify, by lesson count. The options are the school's own
   * periods, so the set can be any length; independent, not a prefix.
   */
    periods: readonly number[];
  };
  activity: {
    enabled: boolean;
    groupWork: { enabled: boolean; mode: GroupWorkMode };
    exam: { enabled: boolean; mode: ExamMode };
    homework: { enabled: boolean; mode: HomeworkMode };
  };
};

/** A school with no settings row has not enabled anything. */
export const NO_NOTIFICATION_RULES: NotificationRules = {
  attendance: { enabled: false, statuses: new Set(), periods: [] },
  activity: {
    enabled: false,
    // The strict defaults are what Phase 7 shipped: only the attention-worthy outcomes.
    groupWork: { enabled: false, mode: "NON_PARTICIPATION_ONLY" },
    exam: { enabled: false, mode: "ALL_SCORES" },
    homework: { enabled: false, mode: "WEAK_AND_ZERO" },
  },
};

/** Whether a given cumulative window is enabled, by its lesson count. */
export function windowEnabled(rules: NotificationRules, lessons: number): boolean {
  return rules.attendance.periods.includes(lessons);
}

/**
 * Whether a student qualifies for an attendance notification.
 *
 * The statuses are the student's *whole day's* records across the covered lessons, not one
 * period's: `periods` says how many consecutive lessons from the first are judged together,
 * so a child absent in lesson one and late in lesson two is one message, and a child who
 * was present all morning is none. The caller passes only the statuses inside the window.
 */
export function qualifiesForAttendance(input: {
  rules: NotificationRules;
  statusesInWindow: readonly AttendanceStatus[];
}): boolean {
  if (!input.rules.attendance.enabled) return false;
  if (input.rules.attendance.statuses.size === 0) return false;
  return input.statusesInWindow.some((status) => input.rules.attendance.statuses.has(status));
}

/**
 * Whether an activity result qualifies, or null when the category is off.
 *
 * Each category asks its own question because each has its own result shape:
 *
 * - Group work marks participation, so the mode chooses between both answers and only the
 *   negative one.
 * - Homework marks quality, so the mode chooses between every code and the two that say
 *   the work was not done.
 * - An exam marks a number, so there is no code to test and the mode chooses between every
 *   score and those strictly below ten. Exactly ten does not qualify: "زیر ۱۰" is a strict
 *   comparison, and treating it as inclusive would message a family about a passing grade.
 */
export function qualifiesForActivityOutcome(input: {
  rules: NotificationRules;
  category: ActivityCategory;
  outcome: ActivityOutcome | null;
  score: number | null;
}): boolean {
  const { rules, category, outcome, score } = input;
  if (!rules.activity.enabled) return false;

  const shape = ACTIVITY_CATEGORY_RESULT_SHAPE[category];

  if (shape === "SCORE") {
    const rule = rules.activity.exam;
    if (!rule.enabled) return false;
    if (score === null) return false;
    return rule.mode === "ALL_SCORES" ? true : score < EXAM_BELOW_THRESHOLD;
  }

  if (outcome === null) return false;

  if (shape === "PARTICIPATION") {
    const rule = rules.activity.groupWork;
    if (!rule.enabled) return false;
    // A group-work activity only ever stores the two participation codes, so "all results"
    // is every code and the narrow mode is the one negative code.
    return rule.mode === "ALL_RESULTS" ? true : outcome === "NOT_PARTICIPATED";
  }

  const rule = rules.activity.homework;
  if (!rule.enabled) return false;
  return rule.mode === "ALL_OUTCOMES" ? true : outcome === "WEAK" || outcome === "ZERO";
}
