/**
 * The activity-notification rules that need no database.
 *
 * The *policy* lives with the school now (Phase 8.6): `src/features/notifications/rules.ts`
 * holds the per-category modes a school chooses, and this module states how an activity
 * result is judged against them, plus the key and the message shape. The split exists
 * because the settings page and the outcome service must give the same answer to "does this
 * result message the family", and one of them is rendering a form while the other is inside
 * a transaction.
 *
 * Two rules survive unchanged from Phase 7, because neither is a matter of taste:
 *
 * - **Recording sends; correcting does not.** The first record of a result on an activity
 *   for a student queues the intent. A later correction — a different outcome, a changed
 *   score, a changed note — sends nothing further, and neither does removing it. The
 *   correction stays fully audited. This is also what keeps the idempotency key honest: it
 *   is scoped to the record, so a retried request and a corrected row collapse onto the row
 *   that already exists.
 *
 * - **Attendance rules are never consulted.** An activity is not a register, and a school
 *   that messages families about attendance has not thereby agreed to message them about
 *   classwork.
 */

import type { ActivityCategory, ActivityOutcome, ActivityStatus } from "./policy";
import { qualifiesForActivityOutcome, type NotificationRules } from "@/features/notifications/rules";

/**
 * The outcomes that were the Phase 7 default: non-participation in group work, and weak or
 * zero homework. An exam score never notified.
 *
 * This is no longer the policy — each school chooses per category (ADR-088) — and it
 * survives as the seed those defaults came from, so the old rule stays legible beside the
 * new one.
 */
export const DEFAULT_NOTIFIABLE_ACTIVITY_OUTCOMES: readonly ActivityOutcome[] = [
  "NOT_PARTICIPATED",
  "WEAK",
  "ZERO",
];

/** Whether this outcome was in the Phase 7 default set. */
export function isDefaultNotifiableActivityOutcome(outcome: ActivityOutcome): boolean {
  return DEFAULT_NOTIFIABLE_ACTIVITY_OUTCOMES.includes(outcome);
}

/**
 * Whether a write of this result should queue a message.
 *
 * `previousOutcome` and `previousScore` are what is already stored for this enrollment on
 * this activity, both null when this is the first record. The order matters:
 *
 * 1. A correction is never notified, whatever it changes to — including a correction *into*
 *    a qualifying value, because the family has already been told about this student on
 *    this activity, or the teacher is still editing.
 * 2. An archived activity notifies nothing.
 * 3. The result is judged against the school's rules for this category: the category's own
 *    switch, and that category's mode. A scored exam is judged on its score, a categorical
 *    result on its code — the caller passes both and the predicate reads the one the
 *    category's shape uses.
 */
export function shouldNotifyActivityOutcome(input: {
  outcome: ActivityOutcome | null;
  score: number | null;
  previousOutcome: ActivityOutcome | null;
  previousScore: string | null;
  activityStatus: ActivityStatus;
  category: ActivityCategory;
  rules: NotificationRules;
}): boolean {
  if (input.previousOutcome !== null || input.previousScore !== null) return false;
  if (input.activityStatus !== "ACTIVE") return false;
  if (input.outcome === null && input.score === null) return false;
  return qualifiesForActivityOutcome({
    rules: input.rules,
    category: input.category,
    outcome: input.outcome,
    score: input.score,
  });
}

/**
 * The idempotency key for one outcome's notification.
 *
 * Scoped to the outcome record and the guardian, and nothing else. The result value is
 * absent on purpose: a correction that changed it must produce no new row, and a key
 * carrying the value would produce one. Since only first records notify, one record has at
 * most one intent per guardian, which is what the key states.
 */
export function activityOutcomeIdempotencyKey(input: {
  activityRecordId: string;
  guardianId: string;
}) {
  return `activity:${input.activityRecordId}:${input.guardianId}`;
}

/**
 * The message a guardian receives.
 *
 * Student name, activity title, the result, and the activity date. The optional teacher note
 * and the activity description are excluded: both are free text written for the school's own
 * record, not composed for a family's phone, and an SMS is a surface the school cannot
 * retract. The date is the activity's own business date, not the moment the teacher marked
 * it, because a family is being told about the lesson.
 *
 * A result is either an outcome label or a score. The score is rendered «۱۷٫۵ از ۲۰» rather
 * than as a bare number, because a school that asked to hear about every grade is telling a
 * family something about a scale, and "17.5" alone invites a question the message cannot
 * answer. The prefix names the product so a message from an unknown number is identifiable.
 */
export function activityOutcomeMessage(input: {
  studentName: string;
  activityTitle: string;
  categoryLabel: string;
  /** The Persian outcome label, or null for a scored record. */
  outcomeLabel: string | null;
  /** The recorded score, or null for a categorical record. */
  scoreLabel: string | null;
  persianDate: string;
}) {
  const result = input.outcomeLabel ?? input.scoreLabel ?? "—";
  return `زنگ‌یار: ${input.studentName} — ${input.activityTitle} (${input.categoryLabel})، ${input.persianDate}: ${result}`;
}
