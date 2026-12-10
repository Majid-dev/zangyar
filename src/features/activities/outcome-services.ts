import "server-only";

import { and, eq, gt, inArray, isNull, lte, ne, or } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import { type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { activityRecords, enrollments, notificationOutbox, students } from "@/lib/db/schema";
import { isOperationalSchool } from "@/features/schools/policy";

import { acceptsActivityOutcomes, canRecordActivityOutcomes, type ActivityCategory, type ActivityOutcome } from "./policy";
import { activityOutcomeStudentName, queueActivityOutcomeNotification } from "./notification-services";
import { resolveActivityForContext, requireActivityWriteAccess } from "./policy.server";
import {
  recordActivityOutcomesSchema,
  removeActivityOutcomeSchema,
  resultShapeIssue,
  type RecordActivityOutcomesInput,
} from "./schema";

type OutcomeTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * The two write gates, asked once at the top of each outcome operation.
 *
 * Marking a class is operational work: a suspended school may still read its history but
 * records nothing new. The role rule is stated separately in the pure policy module so the
 * interface and the service ask the same question, even though the action's own role gate
 * would already have refused anyone else.
 */
function assertCanMark(context: ActiveSchoolMembership) {
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");
  if (!canRecordActivityOutcomes({ role: context.role })) throw new Error("Only a teacher may record or correct activity results.");
}

/**
 * Records outcomes for a set of students on one activity.
 *
 * One transaction for the whole submission, because a bulk save is one statement by the
 * teacher and a half-written register would be a lie about the class. Every row is judged
 * before anything is written: an ineligible student refuses the whole operation with a
 * sentence naming them, rather than a partially saved grid whose missing rows the teacher
 * would have to notice. That is the "validate everything, then commit" order the task
 * requires, and it is also the order that keeps the retry safe.
 *
 * Eligibility is the enrollment the row is written against being effective in *this*
 * activity's classroom on *this* activity's date. The enrollment id comes from the
 * client, so it is re-read here under the tenant and the date bounds — a stale page, an id
 * from another class, or an id from another school all resolve to nothing and are refused
 * by name.
 *
 * Upsert on `(activity, enrollment)` makes a second save a correction of the rows it
 * names. The original recorder is preserved, the editor is stamped, and a genuine change
 * writes an `ACTIVITY_OUTCOME_CORRECTED` event carrying the previous value. A re-save that
 * changed nothing writes no event, because nothing happened.
 */
export async function recordActivityOutcomes(options: {
  headers: Headers;
  input: RecordActivityOutcomesInput;
}) {
  const context = await requireActivityWriteAccess(options.headers);
  return recordActivityOutcomesForContext(context, options.input);
}

export async function recordActivityOutcomesForContext(
  context: ActiveSchoolMembership,
  rawInput: RecordActivityOutcomesInput,
) {
  const input = recordActivityOutcomesSchema.parse(rawInput);
  assertCanMark(context);

  return getDb().transaction(async (tx) => {
    const { activity, classroom } = await resolveActivityForContext(context, input.classActivityId, tx);
    // Archiving freezes the marking. Checked before the roster so an archived activity is
    // refused with a sentence about the archive rather than about a student.
    if (!acceptsActivityOutcomes(activity.status)) throw new Error("Archived activities cannot be changed.");
    // The category decides whether a row carries an outcome code or a score, so it is
    // checked against the activity that was just read under the tenant rather than against
    // anything the request supplied.
    const shapeIssue = resultShapeIssue(activity.category as ActivityCategory, input.records);
    if (shapeIssue) throw new Error(shapeIssue);

    const requestedEnrollmentIds = input.records.map((record) => record.enrollmentId);
    const eligible = await listEligibleEnrollments(tx, context, {
      classroomId: classroom.id,
      activityDate: activity.activityDate,
      enrollmentIds: requestedEnrollmentIds,
    });
    // Names are resolved for every requested id, not only the eligible ones, because the
    // refusal below has to name the student who failed rather than a bare id.
    const nameByEnrollment = await enrollmentNames(tx, context, requestedEnrollmentIds);

    // Every student is checked before the first write, so the refusal names the actual
    // student instead of an inventory of ids, and nothing is saved when one row is wrong.
    const refused = input.records
      .filter((record) => !eligible.has(record.enrollmentId))
      .map((record) => nameByEnrollment.get(record.enrollmentId) ?? record.enrollmentId);
    if (refused.length > 0) {
      throw new Error(`This student is not enrolled in the activity's classroom on its date: ${refused.join("، ")}`);
    }

    const existing = await tx.select().from(activityRecords).where(and(
      eq(activityRecords.schoolId, context.schoolId),
      eq(activityRecords.classActivityId, activity.id),
      inArray(activityRecords.enrollmentId, input.records.map((record) => record.enrollmentId)),
    ));
    const existingByEnrollment = new Map(existing.map((record) => [record.enrollmentId, record]));

    const saved: ActivityOutcomeSavedRow[] = [];
    for (const record of input.records) {
      const previous = existingByEnrollment.get(record.enrollmentId);
      const note = record.note ?? null;
      const outcome = record.outcome ?? null;
      // Numeric columns come back as strings from the driver, so the comparison is made on
      // the normalized decimal rather than on whatever representation arrived.
      const score = record.score === null || record.score === undefined ? null : record.score.toFixed(2);
      const changed = !previous
        || (previous.outcome ?? null) !== outcome
        || (previous.score ?? null) !== score
        || (previous.note ?? null) !== note;

      const [savedRecord] = await tx.insert(activityRecords).values({
        schoolId: context.schoolId,
        classActivityId: activity.id,
        enrollmentId: record.enrollmentId,
        classroomId: classroom.id,
        outcome,
        score,
        note,
        recordedByMembershipId: context.membershipId,
        updatedByMembershipId: context.membershipId,
      }).onConflictDoUpdate({
        target: [activityRecords.schoolId, activityRecords.classActivityId, activityRecords.enrollmentId],
        // `recordedByMembershipId` is absent on purpose: it names whoever marked the
        // student first, and a correction — by a colleague or an administrator — must not
        // erase that. The editor is stamped so the row itself shows it has moved.
        set: { outcome, score, note, updatedByMembershipId: context.membershipId, updatedAt: new Date() },
      }).returning();

      saved.push({
        enrollmentId: savedRecord.enrollmentId,
        outcome: savedRecord.outcome,
        score: savedRecord.score,
        note: savedRecord.note,
      });

      // Queued before the audit event, and only for a first record. The policy decides
      // whether this particular first result is worth a message — a scored record never is
      // — and is silent when the answer is no. Outside the `changed` branch on purpose: a
      // first record is always `changed`, but stating the condition separately keeps
      // "should this notify" in the policy module rather than folded into the audit rule.
      if (!previous) {
        const studentName = nameByEnrollment.get(record.enrollmentId) ?? (await activityOutcomeStudentName(tx, context, record.enrollmentId));
        if (studentName) {
          await queueActivityOutcomeNotification(tx, context, {
            activityRecordId: savedRecord.id,
            outcome: (savedRecord.outcome as ActivityOutcome | null) ?? null,
            // The score travels with the outcome: an exam carries only this, and the
            // school's "all grades" or "below ten" rule is judged on it.
            score: savedRecord.score ?? null,
            previousOutcome: null,
            previousScore: null,
            activity,
            studentName,
          });
        }
      }

      if (changed) {
        await writeAuditEvent(tx, {
          schoolId: context.schoolId,
          actorUserId: context.userId,
          actorMembershipId: context.membershipId,
          action: previous ? "ACTIVITY_OUTCOME_CORRECTED" : "ACTIVITY_OUTCOME_RECORDED",
          entityType: "ACTIVITY_RECORD",
          entityId: savedRecord.id,
          metadata: {
            classActivityId: activity.id,
            classroomId: classroom.id,
            enrollmentId: record.enrollmentId,
            studentName: nameByEnrollment.get(record.enrollmentId) ?? null,
            // Present on a correction, absent on a first record, so the log can tell the
            // two apart without reading a null as "no change".
            previousOutcome: previous?.outcome ?? null,
            previousScore: previous?.score ?? null,
            previousNote: previous?.note ?? null,
            outcome,
            score,
            note,
            recordedByMembershipId: previous?.recordedByMembershipId ?? context.membershipId,
          },
        });
      }
    }
    return { saved, classActivityId: activity.id };
  });
}

/**
 * Removes one student's outcome.
 *
 * Deletion is offered because a mis-marked student is a correction, not a fact to keep;
 * the event written first carries the value that is about to disappear, which is what
 * makes the removal auditable even though the row itself is gone.
 *
 * Refused on an archived activity for the same reason a write is, and refused for an
 * enrollment that is not in the activity's classroom, so the operation cannot reach a
 * student who was never on the activity by guessing an id. A pending notification intent
 * for the outcome is withdrawn with it; one that has already been attempted refuses the
 * removal, because a message a family received cannot be unsent by deleting a row.
 */
export async function removeActivityOutcome(options: {
  headers: Headers;
  input: { classActivityId: string; enrollmentId: string };
}) {
  const context = await requireActivityWriteAccess(options.headers);
  return removeActivityOutcomeForContext(context, options.input);
}

export async function removeActivityOutcomeForContext(
  context: ActiveSchoolMembership,
  rawInput: { classActivityId: string; enrollmentId: string },
) {
  const input = removeActivityOutcomeSchema.parse(rawInput);
  assertCanMark(context);

  return getDb().transaction(async (tx) => {
    const { activity, classroom } = await resolveActivityForContext(context, input.classActivityId, tx);
    if (!acceptsActivityOutcomes(activity.status)) throw new Error("Archived activities cannot be changed.");

    const eligible = await listEligibleEnrollments(tx, context, {
      classroomId: classroom.id,
      activityDate: activity.activityDate,
      enrollmentIds: [input.enrollmentId],
    });
    if (!eligible.has(input.enrollmentId)) throw new Error("Student is not in the activity's classroom on its date.");

    const [existing] = await tx.select({ id: activityRecords.id }).from(activityRecords).where(and(
      eq(activityRecords.schoolId, context.schoolId),
      eq(activityRecords.classActivityId, activity.id),
      eq(activityRecords.enrollmentId, input.enrollmentId),
    )).limit(1);
    if (!existing) throw new Error("Activity outcome not found.");

    // A notification intent points at the record by foreign key, so the record cannot be
    // deleted while one exists. An undelivered intent is withdrawn instead of blocking the
    // correction — nothing was sent, so there is no delivery history to keep — while an
    // intent that has already been attempted stays put and refuses the removal, because
    // retracting a message a family received is not something deleting a row can do.
    const [delivered] = await tx.select({ id: notificationOutbox.id }).from(notificationOutbox).where(and(
      eq(notificationOutbox.schoolId, context.schoolId),
      eq(notificationOutbox.activityRecordId, existing.id),
      ne(notificationOutbox.status, "PENDING"),
    )).limit(1);
    if (delivered) {
      throw new Error("This student's family has already been notified about this outcome; it cannot be removed.");
    }
    await tx.delete(notificationOutbox).where(and(
      eq(notificationOutbox.schoolId, context.schoolId),
      eq(notificationOutbox.activityRecordId, existing.id),
      eq(notificationOutbox.status, "PENDING"),
    ));

    const [removed] = await tx.delete(activityRecords).where(and(
      eq(activityRecords.schoolId, context.schoolId),
      eq(activityRecords.classActivityId, activity.id),
      eq(activityRecords.enrollmentId, input.enrollmentId),
    )).returning();
    if (!removed) throw new Error("Activity outcome not found.");

    const name = (await enrollmentNames(tx, context, [input.enrollmentId])).get(input.enrollmentId) ?? null;
    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACTIVITY_OUTCOME_REMOVED",
      entityType: "ACTIVITY_RECORD",
      entityId: removed.id,
      metadata: {
        classActivityId: activity.id,
        classroomId: classroom.id,
        enrollmentId: input.enrollmentId,
        studentName: name,
        previousOutcome: removed.outcome,
        previousScore: removed.score,
        previousNote: removed.note,
        recordedByMembershipId: removed.recordedByMembershipId,
      },
    });
    return { enrollmentId: input.enrollmentId };
  });
}

/**
 * The enrollments among those asked for that are effective in the classroom on the date.
 *
 * One read for the whole batch, so a bulk save costs one query rather than one per row.
 * The predicate is the effective-range rule the roster uses — start on or before the date,
 * no end or an end after it — which is what "was this student in this class on this day"
 * means in this product; the enrollment's own status is deliberately not filtered, because
 * a student who has since left was still present on the activity's date and their history
 * must be markable.
 *
 * The count is also the answer to "was this row eligible": an id that is absent from the
 * returned map is one that failed the rule, whatever the reason.
 */
async function listEligibleEnrollments(
  tx: OutcomeTransaction,
  context: ActiveSchoolMembership,
  input: { classroomId: string; activityDate: string; enrollmentIds: readonly string[] },
) {
  const rows = await tx.select({ id: enrollments.id }).from(enrollments).where(and(
    eq(enrollments.schoolId, context.schoolId),
    eq(enrollments.classroomId, input.classroomId),
    inArray(enrollments.id, [...input.enrollmentIds]),
    lte(enrollments.startDate, input.activityDate),
    or(isNull(enrollments.endDate), gt(enrollments.endDate, input.activityDate)),
  ));
  return new Map(rows.map((row) => [row.id, true]));
}

async function enrollmentNames(
  tx: OutcomeTransaction,
  context: ActiveSchoolMembership,
  enrollmentIds: readonly string[],
) {
  if (enrollmentIds.length === 0) return new Map<string, string>();
  const rows = await tx.select({ id: enrollments.id, firstName: students.firstName, lastName: students.lastName })
    .from(enrollments)
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .where(and(eq(enrollments.schoolId, context.schoolId), inArray(enrollments.id, [...enrollmentIds])));
  return new Map(rows.map((row) => [row.id, `${row.firstName} ${row.lastName}`]));
}

/** What the client learns about a save: the rows it actually stored, and nothing else. */
export type ActivityOutcomeSavedRow = { enrollmentId: string; outcome: string | null; score: string | null; note: string | null };
