/**
 * The activity-notification rules that need no database.
 *
 * An activity outcome is the only event this feature notifies on. Three rules are stated
 * here, in one place, because the service writes the outbox intent, the settings page
 * describes what the switch does, and a test asserts the boundary — and three paraphrases
 * of one policy drift.
 *
 * - **Attention-worthy outcomes notify; the rest do not.** Only `HOMEWORK_MISSING` and
 *   `NEEDS_ATTENTION` reach a guardian. The switch exists to tell a family something they
 *   should act on; a message for every "مشارکت کرد" would make the channel noise a family
 *   learns to skip, which costs the two messages that matter. This is a product decision
 *   (ADR-076), not a delivery detail: it is why the vocabulary is split rather than the
 *   whole set being routed.
 *
 * - **Recording sends; correcting does not.** The first record of an outcome on an
 *   activity for a student queues the intent. A later correction — a different outcome, a
 *   changed note — sends nothing further, and neither does removing the outcome. The
 *   correction stays fully audited in `audit_logs`; what it does not do is re-message a
 *   family about a row a teacher is in the middle of fixing. This is also what keeps the
 *   idempotency key honest: it is scoped to the outcome record, so a retried request and a
 *   corrected row both collapse onto the row that already exists.
 *
 * - **The school-wide switch is the gate, and the school is the only scope.** One boolean
 *   (`school_settings.notify_on_activity`) for the whole school. There is no per-category
 *   or per-grade override, and the attendance toggles are never consulted — an activity is
 *   not a register, and a school that messages families about attendance has not thereby
 *   agreed to message them about classwork.
 */

import type { ActivityOutcome, ActivityStatus } from "./policy";

/**
 * The outcomes that generate a guardian notification.
 *
 * The three codes that say something went wrong: a student who did not take part in the
 * group exercise, and homework judged weak or unsubmitted. Everything else — participating,
 * excellent, good, average — is either routine or good news, and a message for each of those
 * would train a family to ignore the channel.
 *
 * An exam used to be a question here. It is not notified on for a reason that follows from
 * its shape: a score is a point on a scale the school has its own reporting for, and an SMS
 * quoting one number with no context invites a conversation the channel cannot hold. If a
 * school wants low exam scores notified, that is a decision with a threshold, and it belongs
 * with the school rather than in a hard-coded constant here.
 *
 * Listed as a positive set rather than "everything except…" so that adding an outcome forces
 * a decision: a new code that defaults to notifying would put a category of message on a
 * school's channel without anybody choosing it.
 */
export const NOTIFIABLE_ACTIVITY_OUTCOMES: readonly ActivityOutcome[] = [
  "NOT_PARTICIPATED",
  "WEAK",
  "ZERO",
];

/** Whether this outcome is one the product messages a guardian about. */
export function isNotifiableActivityOutcome(outcome: ActivityOutcome): boolean {
  return NOTIFIABLE_ACTIVITY_OUTCOMES.includes(outcome);
}

/**
 * Whether a write of this result should queue a message.
 *
 * `previousOutcome` and `previousScore` are what is already stored for this enrollment on
 * this activity, both null when this is the first record. Three conditions, all necessary:
 *
 * 1. The school has the switch on.
 * 2. This is a first record. A correction is any case where something was already stored,
 *    and is never notified, whatever it changes to — including a correction *into* an
 *    attention-worthy value, because the family has already been told about this student on
 *    this activity, or the teacher is still editing.
 * 3. The result is attention-worthy. A scored record never notifies, so a score is not
 *    examined.
 */
export function shouldNotifyActivityOutcome(input: {
  outcome: ActivityOutcome | null;
  previousOutcome: ActivityOutcome | null;
  previousScore: string | null;
  activityStatus: ActivityStatus;
  notifyOnActivity: boolean;
}): boolean {
  if (!input.notifyOnActivity) return false;
  if (input.activityStatus !== "ACTIVE") return false;
  if (input.previousOutcome !== null || input.previousScore !== null) return false;
  if (input.outcome === null) return false;
  return isNotifiableActivityOutcome(input.outcome);
}

/**
 * The idempotency key for one outcome's notification.
 *
 * Scoped to the outcome record and the guardian, and nothing else. The outcome value is
 * absent on purpose: a correction that changed it must produce no new row, and a key
 * carrying the value would produce one — the same mistake the attendance key avoids by
 * including the status it *does* want to notify on. Since only first records notify, one
 * record has at most one intent per guardian, which is what the key states.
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
 * Student name, activity title, the outcome in its Persian label, and the activity date.
 * The optional teacher note and the activity description are excluded: both are free text
 * written for the school's own record, not composed for a family's phone, and an SMS is a
 * surface the school cannot retract. The date is the activity's own business date, not the
 * moment the teacher marked it, because a family is being told about the lesson.
 *
 * The prefix names the product so a message arriving from an unknown number is
 * identifiable, which is the same convention the attendance message follows.
 */
export function activityOutcomeMessage(input: {
  studentName: string;
  activityTitle: string;
  categoryLabel: string;
  outcomeLabel: string;
  persianDate: string;
}) {
  return `زنگ‌یار: ${input.studentName} — ${input.activityTitle} (${input.categoryLabel})، ${input.persianDate}: ${input.outcomeLabel}`;
}
