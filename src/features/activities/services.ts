import "server-only";

import { and, eq } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import { requireSchoolRole, type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { getSchoolBusinessDate } from "@/lib/date";
import { classActivities, schoolSettings, subjects, timetableEntries } from "@/lib/db/schema";
import { isOperationalSchool } from "@/features/schools/policy";

import { activityDateBlocker, canRecordActivityOutcomes, isActivityEditable } from "./policy";
import {
  activityTargetSchema,
  createClassActivitySchema,
  setActivityArchivedSchema,
  type CreateClassActivityInput,
} from "./schema";
import {
  assertCanManageActivity,
  requireActivityWriteAccess,
  resolveActivityClassroom,
  resolveActivityForContext,
} from "./policy.server";

type ActivityTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Whether the activity's date is allowed for this school, or a sentence saying why not.
 *
 * Wrapped around the pure rule because the two facts it needs — the school's business date
 * and the year's frozen term — are read server-side and must be read *now*. A teacher in
 * one school and an administrator in another could otherwise disagree about whether a
 * date is in the future, and the date the rule is judged against must be the school's own
 * day rather than the server's.
 *
 * Unlike attendance, there is no window: an activity may be dated any day from the year's
 * beginning up to and including today. Recording yesterday's lesson this morning is the
 * ordinary case, not an exception.
 */
/**
 * Whether this actor may author an activity.
 *
 * Teachers only (ADR-077). A School Admin administers the school — people, classes,
 * calendar, settings — and reads every activity in it, but authoring a lesson record is the
 * teacher's own work. Stated as a refusal rather than a boolean so the service cannot
 * silently proceed.
 */
function assertCanAuthorActivity(context: ActiveSchoolMembership) {
  if (!canRecordActivityOutcomes({ role: context.role })) {
    throw new Error("Only a teacher may create an activity.");
  }
}

/**
 * Whether this subject is a lesson the actor's own timetable assigns to this classroom.
 *
 * The lesson is a client-supplied id, so it is re-read here against the timetable rather
 * than trusted: a subject from another school, a colleague's lesson, or a subject this
 * class is not taught resolves to nothing and is refused. This is the same pair
 * {@link listActivityLessonsForContext} offers, so the picker cannot propose a lesson the
 * save would reject.
 *
 * An administrator never reaches this, because authoring is a teacher's work and
 * `assertCanAuthorActivity` has already refused them.
 */
async function assertLessonAssigned(
  tx: ActivityTransaction,
  context: ActiveSchoolMembership,
  input: { classroomId: string; subjectId: string },
) {
  const [row] = await tx.select({ subjectId: timetableEntries.subjectId })
    .from(timetableEntries)
    .innerJoin(subjects, and(
      eq(subjects.id, timetableEntries.subjectId),
      eq(subjects.schoolId, context.schoolId),
      eq(subjects.status, "ACTIVE"),
    ))
    .where(and(
      eq(timetableEntries.schoolId, context.schoolId),
      eq(timetableEntries.classroomId, input.classroomId),
      eq(timetableEntries.subjectId, input.subjectId),
      eq(timetableEntries.status, "ACTIVE"),
      eq(timetableEntries.teacherMembershipId, context.membershipId),
    ))
    .limit(1);
  if (!row) throw new Error("این درس در برنامه‌ی هفتگی شما برای این کلاس نیست.");
}

function assertActivityDateAllowed(
  context: ActiveSchoolMembership,
  input: { activityDate: string; yearStartDate: string; yearEndDate: string },
  now: Date,
) {
  const blocker = activityDateBlocker({
    activityDate: input.activityDate,
    businessDate: getSchoolBusinessDate(context.school.timezone, now),
    yearStartDate: input.yearStartDate,
    yearEndDate: input.yearEndDate,
  });
  if (blocker) throw new Error(blocker);
}

/**
 * Creates a classroom activity.
 *
 * The client supplies the classroom, the date, the category, and the text; every
 * relationship that makes the row a school record — the school, the academic year, the
 * creator — is derived here from the verified context and the classroom row. That is why
 * the schema has no field for any of them: an activity cannot be filed under another
 * school's year or attributed to another author, because those values are never accepted
 * from the request.
 *
 * The teacher's authority to write in this class is checked by `resolveActivityClassroom`
 * using the same timetable rule that grants access to the roster and the register, so a
 * teacher cannot create an activity in a class they do not teach even though the class is
 * in their school.
 */
export async function createClassActivity(options: { headers: Headers; input: CreateClassActivityInput; now?: Date }) {
  const context = await requireActivityWriteAccess(options.headers);
  return createClassActivityForContext(context, options.input, options.now);
}

/**
 * The same write, given an already-authorized context.
 *
 * Split from the header-taking function so the write path can be exercised against a
 * context built by a test fixture, without a Better Auth session. The authorization
 * itself is not bypassed — the context is the shape `requireSchoolAccess` returns, and the
 * rules below still check the teacher's timetable access and the date window.
 */
export async function createClassActivityForContext(
  context: ActiveSchoolMembership,
  rawInput: CreateClassActivityInput,
  nowOption?: Date,
) {
  const input = createClassActivitySchema.parse(rawInput);
  const now = nowOption ?? new Date();
  assertCanAuthorActivity(context);
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");

  return getDb().transaction(async (tx) => {
    const { classroom, academicYear } = await resolveActivityClassroom(context, input.classroomId, tx);
    await assertLessonAssigned(tx, context, { classroomId: classroom.id, subjectId: input.subjectId });
    assertActivityDateAllowed(context, {
      activityDate: input.activityDate,
      yearStartDate: academicYear.originalStartDate,
      yearEndDate: academicYear.originalEndDate,
    }, now);

    const [activity] = await tx.insert(classActivities).values({
      schoolId: context.schoolId,
      classroomId: classroom.id,
      // Taken from the classroom row rather than from the request: the class already
      // belongs to exactly one year, and a caller naming a different one would produce a
      // row whose year and class disagree.
      academicYearId: classroom.academicYearId,
      activityDate: input.activityDate,
      subjectId: input.subjectId,
      category: input.category,
      title: input.title,
      description: input.description ?? null,
      createdByMembershipId: context.membershipId,
      updatedByMembershipId: context.membershipId,
      status: "ACTIVE",
    }).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACTIVITY_CREATED",
      entityType: "CLASS_ACTIVITY",
      entityId: activity.id,
      metadata: {
        classroomId: classroom.id,
        academicYearId: classroom.academicYearId,
        activityDate: activity.activityDate,
        subjectId: activity.subjectId,
        category: activity.category,
        title: activity.title,
      },
    });
    return activity;
  });
}

/**
 * Edits an activity's own fields.
 *
 * The classroom is not among them: an activity belongs to the class it happened in, and
 * moving it would silently rewrite which roster its outcomes should have been drawn from.
 * A correction that changes the date is allowed and judged by the same date rule as
 * creation, because the date is what the record is about.
 *
 * Only the creator or a School Admin may edit, checked before anything is written; the
 * service does not distinguish "their own" from "the school's" in the update itself,
 * because the permission has already narrowed it.
 */
export async function updateClassActivity(options: {
  headers: Headers;
  input: CreateClassActivityInput & { classActivityId: string };
  now?: Date;
}) {
  const context = await requireActivityWriteAccess(options.headers);
  return updateClassActivityForContext(context, options.input, options.now);
}

export async function updateClassActivityForContext(
  context: ActiveSchoolMembership,
  rawInput: CreateClassActivityInput & { classActivityId: string },
  nowOption?: Date,
) {
  const input = createClassActivitySchema.extend(activityTargetSchema.shape).parse(rawInput);
  const now = nowOption ?? new Date();
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");

  return getDb().transaction(async (tx) => {
    const { activity, classroom, academicYear } = await resolveActivityForContext(context, input.classActivityId, tx);
    assertCanManageActivity(context, activity);
    if (!isActivityEditable(activity.status)) throw new Error("Archived activities cannot be changed.");
    // The activity's classroom is the one that matters, not one the caller might name:
    // an edit can only be a correction of this record, so its year and date rules come
    // from the row it already belongs to.
    if (input.classroomId !== activity.classroomId) throw new Error("An activity cannot be moved to another classroom.");
    await assertLessonAssigned(tx, context, { classroomId: activity.classroomId, subjectId: input.subjectId });
    assertActivityDateAllowed(context, {
      activityDate: input.activityDate,
      yearStartDate: academicYear.originalStartDate,
      yearEndDate: academicYear.originalEndDate,
    }, now);

    const [updated] = await tx.update(classActivities).set({
      activityDate: input.activityDate,
      subjectId: input.subjectId,
      category: input.category,
      title: input.title,
      description: input.description ?? null,
      updatedByMembershipId: context.membershipId,
      updatedAt: new Date(),
    }).where(and(
      eq(classActivities.id, activity.id),
      eq(classActivities.schoolId, context.schoolId),
      eq(classActivities.classroomId, classroom.id),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACTIVITY_UPDATED",
      entityType: "CLASS_ACTIVITY",
      entityId: updated.id,
      metadata: {
        classroomId: classroom.id,
        // The fields that changed are recorded as they were before, so the log answers
        // "what did the correction alter" rather than only "a correction happened".
        previous: {
          activityDate: activity.activityDate,
          subjectId: activity.subjectId,
          category: activity.category,
          title: activity.title,
          description: activity.description,
        },
      },
    });
    return updated;
  });
}

/**
 * The one archive transition, in both directions.
 *
 * Archive and restore are one operation because they are one column pair: archive stamps
 * the time and the actor and hides the activity from the operational lists; restore clears
 * both and brings it back. Writing them as two functions that both update the same pair is
 * how a half-state gets in; there is one place that decides what each direction writes.
 *
 * Archiving is refused when the activity carries outcomes only for *restore* to be
 * meaningful — an archived activity with records is exactly the historical case the soft
 * archive exists for, so archiving never deletes or detaches them. What archiving does
 * stop is further outcome writes, which the outcome service checks against `status`.
 *
 * Repeating the same direction is a no-op that reports the state rather than an error: a
 * double click must not fail, and a stale page should end up where the first click left it.
 */
export async function setClassActivityArchived(options: {
  headers: Headers;
  input: { classActivityId: string; archived: boolean };
}) {
  const context = await requireActivityWriteAccess(options.headers);
  return setClassActivityArchivedForContext(context, options.input);
}

export async function setClassActivityArchivedForContext(
  context: ActiveSchoolMembership,
  rawInput: { classActivityId: string; archived: boolean },
) {
  const input = setActivityArchivedSchema.parse(rawInput);
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");

  return getDb().transaction(async (tx) => {
    const { activity, classroom } = await resolveActivityForContext(context, input.classActivityId, tx);
    assertCanManageActivity(context, activity);
    if ((activity.status === "ARCHIVED") === input.archived) return activity;

    const [updated] = await tx.update(classActivities).set(
      input.archived
        ? { status: "ARCHIVED", archivedAt: new Date(), archivedByMembershipId: context.membershipId, updatedAt: new Date() }
        : { status: "ACTIVE", archivedAt: null, archivedByMembershipId: null, updatedAt: new Date() },
    ).where(and(
      eq(classActivities.id, activity.id),
      eq(classActivities.schoolId, context.schoolId),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: input.archived ? "ACTIVITY_ARCHIVED" : "ACTIVITY_RESTORED",
      entityType: "CLASS_ACTIVITY",
      entityId: updated.id,
      metadata: { classroomId: classroom.id, activityDate: activity.activityDate, title: activity.title },
    });
    return updated;
  });
}

/**
 * The school's activity-notification switch.
 *
 * One boolean on the school's settings row, written here and read by the later outcome
 * workflow. It is deliberately *not* wired to anything yet: creating an activity never
 * sends and never queues a message, and this service does not touch any outbox row. The
 * attendance toggles beside it are not read or written here, which is what keeps the two
 * independent — enabling activity notifications cannot turn an attendance status on, and
 * vice versa.
 *
 * Refused for a non-operational school, matching every other notification-settings write
 * (`notifications/settings-services.ts`): the same column is written by both paths, so two
 * answers would make the rule depend on which form the administrator happened to use.
 */
export async function setActivityNotificationEnabled(options: {
  headers: Headers;
  input: { enabled: boolean };
}) {
  const context = await requireSchoolRole({ headers: options.headers, roles: ["SCHOOL_ADMIN"] });
  return setActivityNotificationEnabledForContext(context, options.input.enabled);
}

export async function setActivityNotificationEnabledForContext(
  context: ActiveSchoolMembership,
  rawEnabled: boolean,
) {
  if (context.role !== "SCHOOL_ADMIN") throw new Error("Only a School Admin may change notification settings.");
  if (!isOperationalSchool(context.school.status)) throw new Error("School is not operational.");
  const enabled = Boolean(rawEnabled);

  return getDb().transaction(async (tx) => {
    await ensureSettings(tx, context.schoolId);
    const [settings] = await tx.update(schoolSettings)
      // Enabling the group switch also enables the three categories, because a group switch
      // that turns on nothing underneath it would be a switch that changes no behaviour.
      // Turning it off leaves the categories as they are, so re-enabling restores them.
      .set({
        notifyOnActivity: enabled,
        ...(enabled ? { notifyGroupWork: true, notifyClassroomExam: true, notifyClassroomHomework: true } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schoolSettings.schoolId, context.schoolId))
      .returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "SCHOOL_NOTIFICATION_POLICY_UPDATED",
      entityType: "SCHOOL_SETTINGS",
      entityId: context.schoolId,
      // Only the activity field is named. The attendance policy is a separate decision
      // and this write does not make it, so recording it here would claim a change that
      // did not happen.
      metadata: { notifyOnActivity: enabled },
    });
    return settings;
  });
}

/** The school's settings row, created on first write so a fresh school can configure itself. */
async function ensureSettings(tx: ActivityTransaction, schoolId: string) {
  const [existing] = await tx.select().from(schoolSettings).where(eq(schoolSettings.schoolId, schoolId)).limit(1);
  if (existing) return existing;
  const [created] = await tx.insert(schoolSettings).values({ schoolId }).returning();
  return created;
}
