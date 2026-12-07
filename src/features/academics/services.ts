import "server-only";

import { and, count, eq, gte, lte, ne, sql } from "drizzle-orm";

import { fieldConflictFromConstraint } from "@/lib/actions/conflict";
import { writeAuditEvent } from "@/lib/audit";
import { requireSchoolRole } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { EXCLUSION_VIOLATION, UNIQUE_VIOLATION, postgresErrorCode, postgresErrorDetail } from "@/lib/db/errors";
import { getSchoolBusinessDate } from "@/lib/date";
import { isOperationalSchool } from "@/features/schools/policy";
import { isAdoptableAcademicYear, isEditableAcademicYear } from "./academic-year-rules";
import { assertAcademicYearTransition } from "./policy";

import {
  schoolAcademicYears,
  activityRecords,
  attendanceSessions,
  classActivities,
  classrooms,
  enrollments,
  globalAcademicYears,
  grades,
  schoolSettings,
  schools,
  subjects,
  teacherWeeklyHourRequirements,
  timetableEntries,
} from "@/lib/db/schema";

import {
  archiveCatalogItemSchema,
  createAcademicYearSchema,
  createClassroomSchema,
  createGradeSchema,
  createSubjectSchema,
  deleteAcademicYearSchema,
  deleteClassroomSchema,
  deleteGradeSchema,
  deleteSubjectSchema,
  transitionAcademicYearSchema,
  updateAcademicYearSchema,
  updateClassroomSchema,
  updateGradeSchema,
  updateSubjectSchema,
  updateSchoolConfigurationSchema,
  type ArchiveCatalogItemInput,
  type CreateAcademicYearInput,
  type CreateClassroomInput,
  type CreateGradeInput,
  type CreateSubjectInput,
  type DeleteAcademicYearInput,
  type DeleteClassroomInput,
  type DeleteGradeInput,
  type DeleteSubjectInput,
  type TransitionAcademicYearInput,
  type UpdateAcademicYearInput,
  type UpdateClassroomInput,
  type UpdateGradeInput,
  type UpdateSubjectInput,
  type UpdateSchoolConfigurationInput,
} from "./schema";

/** The transaction handle `getDb().transaction` hands its callback. */
type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Refusals for the school-side year operations the product no longer offers.
 *
 * Stated as constants because they are matched by the message translator, and a sentence
 * an administrator reads should exist once.
 */
export const SCHOOL_YEAR_IMMUTABLE_MESSAGE = "A school academic year is defined by the platform calendar and cannot be edited here.";
export const SCHOOL_YEAR_DELETE_FORBIDDEN_MESSAGE = "A school academic year cannot be deleted. Close it instead, so its records stay readable.";
export const PAST_ACADEMIC_YEAR_MESSAGE = "An academic year that has already ended cannot be added to a school.";

function assertDateRange(startDate: string, endDate: string) {
  if (startDate >= endDate) {
    throw new Error("Academic year end date must be after its start date.");
  }
}

/**
 * The unique indexes each catalog write may meet, and the field each one blames.
 *
 * Only the school-scoped code indexes are listed. Every catalog table also carries a
 * `(school_id, id)` uniqueness that exists to support composite foreign keys, and a
 * violation of that one is not a duplicate the administrator caused — it is a bug — so
 * it is deliberately absent and falls through to the generic handler, where it is
 * logged rather than reported as a form error.
 *
 * The class table's index spans the academic year as well as the school, because two
 * years may each have a room called "A" and a check that ignored the year would refuse
 * a class the school is entitled to create.
 */
const GRADE_CODE_CONSTRAINTS = { grades_school_code_unique: { field: "code", message: "This grade code is already used in this school." } } as const;
const SUBJECT_CODE_CONSTRAINTS = { subjects_school_code_unique: { field: "code", message: "This subject code is already used in this school." } } as const;
const CLASSROOM_CODE_CONSTRAINTS = { classrooms_school_year_code_unique: { field: "code", message: "This class code is already used in this academic year." } } as const;

/**
 * Runs a write and reports a duplicate code — or an overlapping range — as a
 * field-scoped refusal.
 *
 * Used instead of a pre-flight "is this code free" read, and the difference matters:
 * a check taken before the insert answers about a moment that has already passed by the
 * time the insert runs, so two concurrent saves of the same code both pass it and one
 * of them still meets the index. Letting the constraint decide and mapping its answer
 * means the duplicate is caught exactly when it exists.
 *
 * Two SQLSTATEs are matched rather than one. A unique index refuses a duplicate code;
 * the academic years' `EXCLUDE` constraint refuses two overlapping ranges and reports
 * `23P01` instead. Both are rules about the value the administrator typed, both are
 * mapped to the same shape of refusal, and both are matched here so a caller does not
 * have to know which mechanism its table happens to use.
 *
 * Anything else is re-thrown untouched, so a genuine fault is still reported as a fault
 * rather than being dressed up as a form error.
 */
async function mappingDuplicates<T>(
  operation: () => Promise<T>,
  constraints: Readonly<Record<string, { field: string; message: string }>>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const code = postgresErrorCode(error);
    if (code !== UNIQUE_VIOLATION && code !== EXCLUSION_VIOLATION) throw error;
    const refusal = fieldConflictFromConstraint(postgresErrorDetail(error), constraints);
    // An exclusion violation with no mapping is still a rule about two rows rather than a
    // duplicate, so it falls through to the caller's generic handler instead of being
    // reported with the duplicate sentence.
    if (refusal) throw refusal;
    throw error;
  }
}

async function requireOperationalAdmin(headers: Headers) {
  const context = await requireSchoolRole({ headers, roles: ["SCHOOL_ADMIN"] });
  if (!isOperationalSchool(context.school.status)) {
    throw new Error("School is not operational.");
  }
  return context;
}

export async function updateSchoolConfiguration(options: {
  headers: Headers;
  input: UpdateSchoolConfigurationInput;
}) {
  // The profile is school-level configuration, not an operational write: a suspended
  // school may still correct its own name, timezone, phone, and address, because those
  // describe the school rather than add a record to it.
  const context = await requireSchoolRole({ headers: options.headers, roles: ["SCHOOL_ADMIN"] });
  const input = updateSchoolConfigurationSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [school] = await tx
      .update(schools)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(schools.id, context.schoolId))
      .returning();

    await tx.insert(schoolSettings).values({ schoolId: context.schoolId }).onConflictDoNothing();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "SCHOOL_CONFIGURATION_UPDATED",
      entityType: "SCHOOL",
      entityId: context.schoolId,
      metadata: { name: input.name, timezone: input.timezone },
    });

    return school;
  });
}

/**
 * How long a write waits for the school's academic-year lock before giving up.
 *
 * A transaction-scoped setting rather than a connection one, so it applies only to this
 * transaction and is restored automatically. Five seconds is well beyond the time a
 * read-then-write of one school's years takes, so a wait that long means a genuine
 * stuck transaction rather than ordinary contention.
 */
const LOCK_TIMEOUT = sql`set local lock_timeout = '5s'`;

/**
 * Serializes academic-year writes for one school.
 *
 * Overlap and duplicate-code are both facts about the set of a school's years, so two
 * concurrent writes can each be individually valid and jointly invalid — the classic
 * read-then-write race. A transaction-scoped advisory lock keyed on the school makes
 * the check and the write atomic with respect to each other without locking any rows:
 * the second writer waits, then re-reads and sees the first one's row.
 *
 * The lock is taken *after* `lock_timeout` is set, so a writer that is waiting reports
 * contention after five seconds instead of holding a pooled connection open.
 *
 * The key is a hash of the school id, so every request for the same tenant contends on
 * the same lock and requests for different tenants never do. `hashtext` is a Postgres
 * built-in, so no application-side registry of lock numbers is needed.
 */
async function lockSchoolAcademicYears(tx: Transaction, schoolId: string) {
  await tx.execute(LOCK_TIMEOUT);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${schoolId}))`);
}

/**
 * Refuses an academic-year range that overlaps another year of the same school.
 *
 * Read under the school's advisory lock, so the set it compares against cannot change
 * between the check and the write. `excludeId` is the row being edited: without it,
 * re-saving a year without touching its dates would report it as overlapping itself.
 *
 * The comparison is inclusive at both ends and is stated in SQL rather than in
 * JavaScript so it uses the same date semantics as the column: `a.start <= b.end and
 * b.start <= a.end` is the exact negation of "the two ranges are disjoint".
 */
async function assertNoRangeOverlap(
  tx: Transaction,
  input: { schoolId: string; startDate: string; endDate: string; excludeId?: string | null },
) {
  const [clash] = await tx
    .select({ name: schoolAcademicYears.name, startDate: schoolAcademicYears.originalStartDate, endDate: schoolAcademicYears.originalEndDate })
    .from(schoolAcademicYears)
    .where(and(
      eq(schoolAcademicYears.schoolId, input.schoolId),
      input.excludeId ? ne(schoolAcademicYears.id, input.excludeId) : undefined,
      lte(schoolAcademicYears.originalStartDate, input.endDate),
      gte(schoolAcademicYears.originalEndDate, input.startDate),
    ))
    .limit(1);
  if (clash) throw new Error("Academic year range overlaps another year.");
}

/**
 * The unique indexes an academic-year write may meet, and where each one is reported.
 *
 * Both are on this table, and both are drawn from the database rather than from a
 * pre-check so a concurrent write cannot slip between the check and the insert.
 */
const ACADEMIC_YEAR_CONSTRAINTS = {
  academic_years_school_code_unique: { field: "code", message: "This academic year code is already used in this school." },
  academic_years_no_range_overlap: { field: "endDate", message: "Academic year range overlaps another year." },
} as const;

/**
 * The published global year a school's own year belongs to, by code.
 *
 * Every school year is a participation in a platform calendar, so creating or
 * re-coding one asks the platform which global year it names. The lookup is by code
 * because that is the identifier the two share, and it requires the global year to be
 * published: a draft calendar is not yet something a school may adopt. The refusal
 * names the code, because "no such year" and "that year exists but is not published"
 * lead an operator to different fixes.
 */
async function resolveGlobalYearId(
  tx: Transaction,
  input: { code: string; startDate: string; endDate: string },
) {
  const [global] = await tx
    .select({ id: globalAcademicYears.id, status: globalAcademicYears.status })
    .from(globalAcademicYears)
    .where(eq(globalAcademicYears.code, input.code))
    .limit(1);
  if (!global) throw new Error("No global academic year matches this code.");
  if (global.status === "DRAFT") throw new Error("This global academic year is not published yet.");
  return global.id;
}

/**
 * Adopts every published global year the school does not yet participate in.
 *
 * The school's year list is no longer something it composes: the platform defines the
 * calendar, and a school's part in it is a participation row whose code and dates are the
 * global year's. So "creating a year" from the school side is really "take up the years
 * that have been published since I last looked", which is what this does.
 *
 * Two invariants are deliberately not restated here, because the database owns them: the
 * unique `(schoolId, globalAcademicYearId)` index makes a duplicate participation
 * impossible, and the composite foreign key keeps the row inside one tenant. The insert
 * uses `onConflictDoNothing` against that same index, so running this twice — two tabs, a
 * retry, a page refresh — adds nothing the second time rather than failing.
 *
 * Each row begins `NOT_ACTIVATED` and carries the global year's dates as its own frozen
 * snapshot, which is what every dependent date rule then reads. A later correction to the
 * global calendar therefore cannot rewrite a term this school already ran.
 *
 * Only years that are current or upcoming may be taken up: a term whose end date has already
 * passed is history, not something a school can newly adopt, whichever school it is. Years
 * already belonging to the school are never touched by this — they stay in its list and stay
 * readable, including the closed ones. `isAdoptableAcademicYear` is the rule, and the years
 * page filters its own list by it so the button and the service agree.
 */
export async function adoptPublishedAcademicYears(options: { headers: Headers }) {
  const context = await requireOperationalAdmin(options.headers);
  const db = getDb();
  const today = getSchoolBusinessDate(context.school.timezone ?? "Asia/Tehran");

  return db.transaction(async (tx) => {
    await lockSchoolAcademicYears(tx, context.schoolId);

    const published = await tx
      .select({
        id: globalAcademicYears.id,
        code: globalAcademicYears.code,
        title: globalAcademicYears.title,
        startDate: globalAcademicYears.startDate,
        endDate: globalAcademicYears.endDate,
      })
      .from(globalAcademicYears)
      .where(eq(globalAcademicYears.status, "PUBLISHED"));

    // Only terms that have not ended. What the school already holds is untouched: the
    // exclusion below keeps adopted rows out, and this filter only decides what may be new.
    const eligible = published.filter((year) => isAdoptableAcademicYear(year.endDate, today));

    if (eligible.length === 0) return { adopted: 0 };

    const inserted = await tx
      .insert(schoolAcademicYears)
      .values(eligible.map((global) => ({
        schoolId: context.schoolId,
        globalAcademicYearId: global.id,
        // The school's own label for its term starts as the platform's title; a school
        // that numbers terms its own way can still rename the row (ADR-058 keeps `name`
        // school-owned).
        code: global.code,
        name: global.title,
        status: "NOT_ACTIVATED" as const,
        originalStartDate: global.startDate,
        originalEndDate: global.endDate,
      })))
      .onConflictDoNothing({ target: [schoolAcademicYears.schoolId, schoolAcademicYears.globalAcademicYearId] })
      .returning({ id: schoolAcademicYears.id });

    if (inserted.length > 0) {
      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: "ACADEMIC_YEARS_ADOPTED",
        entityType: "SCHOOL",
        entityId: context.schoolId,
        metadata: { adopted: inserted.length },
      });
    }

    return { adopted: inserted.length };
  });
}

/**
 * Adds one published global year to the school by its code.
 *
 * The code is the only thing the caller chooses. The platform has already defined what that
 * code means — its dates and its title — and the school's participation row is written from
 * those, not from anything supplied here, so a school can never hold a term that disagrees
 * with the calendar it claims to belong to (ADR-067). The dates in the input are therefore
 * ignored; they are accepted only so the shape of the call did not have to change.
 *
 * A code with no global year, or one whose global year is still a draft, is refused: a
 * calendar the platform has not published is not something a school may adopt.
 *
 * A second participation in the same global year is refused by the unique
 * `(schoolId, globalAcademicYearId)` index, and the refusal is mapped onto the field the
 * caller chose — the code.
 */
export async function createAcademicYear(options: { headers: Headers; input: CreateAcademicYearInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createAcademicYearSchema.parse(options.input);
  const db = getDb();

  const today = getSchoolBusinessDate(context.school.timezone ?? "Asia/Tehran");

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [global] = await tx
      .select({
        id: globalAcademicYears.id,
        code: globalAcademicYears.code,
        title: globalAcademicYears.title,
        startDate: globalAcademicYears.startDate,
        endDate: globalAcademicYears.endDate,
        status: globalAcademicYears.status,
      })
      .from(globalAcademicYears)
      .where(eq(globalAcademicYears.code, input.code))
      .limit(1);

    if (!global) throw new Error("No global academic year matches this code.");
    if (global.status === "DRAFT") throw new Error("This global academic year is not published yet.");

    // The same rule as the bulk adoption path: a term that has already ended is history, and
    // may not be newly added — to any school.
    if (!isAdoptableAcademicYear(global.endDate, today)) {
      throw new Error(PAST_ACADEMIC_YEAR_MESSAGE);
    }

    const [year] = await tx.insert(schoolAcademicYears).values({
      schoolId: context.schoolId,
      globalAcademicYearId: global.id,
      // The calendar's code and term; the school's own label starts as the platform's
      // title and stays the school's to rename (ADR-058).
      code: global.code,
      name: input.name || global.title,
      status: "NOT_ACTIVATED",
      originalStartDate: global.startDate,
      originalEndDate: global.endDate,
    }).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACADEMIC_YEAR_CREATED",
      entityType: "ACADEMIC_YEAR",
      entityId: year.id,
      metadata: { code: year.code, globalAcademicYearId: global.id, startDate: year.originalStartDate, endDate: year.originalEndDate },
    });

    return year;
  }, ACADEMIC_YEAR_CONSTRAINTS));
}

/**
 * Change an academic year's identity in place.
 *
 * Only a draft or active year may be edited: a closed or archived year's dates were
 * used to bound enrollments and attendance that already exist, so rewriting them would
 * reinterpret records the school has, rather than describing a plan.
 *
 * The row is re-read inside the transaction and updated by id under the school's
 * advisory lock, so two concurrent edits — or an edit racing a create — are decided by
 * the database rather than by what a stale page believed. The previous values go into
 * the audit event, which is the only place they survive.
 */
export async function updateAcademicYear(options: { headers: Headers; input: UpdateAcademicYearInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateAcademicYearSchema.parse(options.input);
  assertDateRange(input.startDate, input.endDate);
  const db = getDb();

  // A school year's code and term are the platform calendar's, not the school's to
  // rewrite: adopting a global year is what fixes them, and a school-side edit would
  // silently disagree with the calendar it claims to belong to. Society-level corrections
  // are made on the global year by Platform Admin (ADR-067).
  throw new Error(SCHOOL_YEAR_IMMUTABLE_MESSAGE);

  return db.transaction((tx) => mappingDuplicates(async () => {
    await lockSchoolAcademicYears(tx, context.schoolId);

    const [existing] = await tx.select().from(schoolAcademicYears).where(and(
      eq(schoolAcademicYears.id, input.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Academic year not found.");
    if (!isEditableAcademicYear(existing.status)) throw new Error("Academic year is not editable.");

    await assertNoRangeOverlap(tx, {
      schoolId: context.schoolId,
      startDate: input.startDate,
      endDate: input.endDate,
      excludeId: existing.id,
    });

    const [year] = await tx.update(schoolAcademicYears).set({
      code: input.code,
      name: input.name,
      globalAcademicYearId: await resolveGlobalYearId(tx, input),
      // The snapshot is the school's term as recorded. Re-coding a not-yet-started or
      // running year is the operator correcting their own plan, so it moves with the
      // form; it is still never touched by a change to the *global* calendar.
      originalStartDate: input.startDate,
      originalEndDate: input.endDate,
      updatedAt: new Date(),
    }).where(and(
      eq(schoolAcademicYears.id, existing.id),
      eq(schoolAcademicYears.schoolId, context.schoolId),
      // Compare-and-set on the status we observed, so a year closed in another tab
      // while this form was open cannot be edited through the stale read.
      eq(schoolAcademicYears.status, existing.status),
    )).returning();
    if (!year) throw new Error("Academic year status changed concurrently.");

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACADEMIC_YEAR_UPDATED",
      entityType: "ACADEMIC_YEAR",
      entityId: year.id,
      metadata: {
        before: { code: existing.code, name: existing.name, startDate: existing.originalStartDate, endDate: existing.originalEndDate },
        after: { code: year.code, name: year.name, startDate: year.originalStartDate, endDate: year.originalEndDate },
      },
    });
    return year;
  }, ACADEMIC_YEAR_CONSTRAINTS));
}

/**
 * Remove an academic year that nothing depends on.
 *
 * The gate is the point, and it is counted rather than assumed: a class, an
 * enrollment, a timetable hour, a recorded register, a teacher's declared weekly
 * hours, or a class activity all name an academic year, and each is a record of
 * something the school did. Deleting the year they belong to would either break those
 * references or — with a cascade — take them with it, so the answer is a refusal that
 * names what is holding it.
 *
 * Every count is taken inside the same transaction that does the delete, under the
 * school's advisory lock, and the row is deleted by id rather than trusted from the
 * earlier read, so two concurrent deletes cannot both pass a check taken before either
 * committed: the second finds no row and is refused.
 *
 * No cascading delete is issued here at all. Each dependency is checked by hand, so a
 * table this sequence does not know about — a future feature's rows — either fails the
 * delete loudly (the foreign keys are `on delete restrict`) or, if it were added with a
 * cascade, would be a deliberate decision rather than a side effect of tidying up.
 */
export async function deleteAcademicYear(options: { headers: Headers; input: DeleteAcademicYearInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = deleteAcademicYearSchema.parse(options.input);
  const db = getDb();

  // Deleting is not offered: a participation row is the only link between the school's
  // records and the calendar they were recorded under, and removing it would orphan them.
  // A year the school no longer runs is closed, which keeps its history readable.
  throw new Error(SCHOOL_YEAR_DELETE_FORBIDDEN_MESSAGE);

  return db.transaction(async (tx) => {
    await lockSchoolAcademicYears(tx, context.schoolId);

    const [existing] = await tx.select().from(schoolAcademicYears).where(and(
      eq(schoolAcademicYears.id, input.academicYearId),
      eq(schoolAcademicYears.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Academic year not found.");
    if (!isEditableAcademicYear(existing.status)) throw new Error("Academic year is not deletable.");

    const held = await academicYearDependencies(tx, context.schoolId, existing.id);
    if (held) throw new Error(held);

    const [deleted] = await tx.delete(schoolAcademicYears).where(and(
      eq(schoolAcademicYears.id, existing.id),
      eq(schoolAcademicYears.schoolId, context.schoolId),
      // Only the status we observed may be removed, so a year activated concurrently is
      // not deleted on the strength of a stale read that saw a draft.
      eq(schoolAcademicYears.status, existing.status),
    )).returning();
    if (!deleted) throw new Error("Academic year changed concurrently.");

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACADEMIC_YEAR_DELETED",
      entityType: "ACADEMIC_YEAR",
      entityId: deleted.id,
      // The year is gone, so the log is the only place its identity survives.
      metadata: { code: deleted.code, name: deleted.name, startDate: deleted.originalStartDate, endDate: deleted.originalEndDate },
    });
    return deleted;
  });
}

/**
 * The first dependency that blocks deleting an academic year, or null when none does.
 *
 * Ordered from the most specific to the least: a class is something the administrator
 * can see and act on, a recorded register is not removable at all, and a teacher's
 * weekly hours are configuration that can simply be changed. Reporting the first one
 * found gives an action rather than a list to work through.
 *
 * Every count is scoped by the school as well as by the year, so a year id from another
 * tenant cannot be probed for its usage — and each table is named explicitly rather
 * than derived, because "what references an academic year" is exactly the list that
 * must be kept correct when a table is added.
 */
async function academicYearDependencies(
  tx: Transaction,
  schoolId: string,
  academicYearId: string,
): Promise<string | null> {
  const [enrolled] = await tx.select({ value: count() }).from(enrollments)
    .where(and(eq(enrollments.schoolId, schoolId), eq(enrollments.academicYearId, academicYearId)));
  if (Number(enrolled?.value ?? 0) > 0) return "Academic year has enrollments.";

  const [recorded] = await tx.select({ value: count() }).from(attendanceSessions)
    .where(and(eq(attendanceSessions.schoolId, schoolId), eq(attendanceSessions.academicYearId, academicYearId)));
  if (Number(recorded?.value ?? 0) > 0) return "Academic year has attendance history.";

  const [rooms] = await tx.select({ value: count() }).from(classrooms)
    .where(and(eq(classrooms.schoolId, schoolId), eq(classrooms.academicYearId, academicYearId)));
  if (Number(rooms?.value ?? 0) > 0) return "Academic year is used by classrooms.";

  const [entries] = await tx.select({ value: count() }).from(timetableEntries)
    .where(and(eq(timetableEntries.schoolId, schoolId), eq(timetableEntries.academicYearId, academicYearId)));
  if (Number(entries?.value ?? 0) > 0) return "Academic year is used by the timetable.";

  const [activities] = await tx.select({ value: count() }).from(classActivities)
    .where(and(eq(classActivities.schoolId, schoolId), eq(classActivities.academicYearId, academicYearId)));
  if (Number(activities?.value ?? 0) > 0) return "Academic year has class activities.";

  const [hours] = await tx.select({ value: count() }).from(teacherWeeklyHourRequirements)
    .where(and(eq(teacherWeeklyHourRequirements.schoolId, schoolId), eq(teacherWeeklyHourRequirements.academicYearId, academicYearId)));
  if (Number(hours?.value ?? 0) > 0) return "Academic year has teacher weekly hours.";

  return null;
}
/**
 * The unique indexes an academic-year status transition may meet.
 *
 * Only the one-active-per-school index is listed: it is the rule an administrator trips by
 * activating a year while another is active, and the message names what to do about it.
 * The year's code and range indexes are reachable from the edit form rather than from this
 * operation, so a violation of those here would be a bug rather than something to report.
 */
const TRANSITION_CONSTRAINTS = {
  academic_years_one_active_per_school_idx: {
    field: "status",
    message: "Another academic year is already active.",
  },
} as const;

/**
 * Why a year cannot be activated, with the year that is already active named.
 *
 * A placeholder rather than a fixed sentence because the name is the part that makes it
 * actionable: "another year is active" sends the administrator hunting, while naming it
 * tells them to close that one first.
 */
const ACTIVE_YEAR_EXISTS_MESSAGE = "Another academic year is already active: {name}";

export async function transitionAcademicYear(options: { headers: Headers; input: TransitionAcademicYearInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = transitionAcademicYearSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [currentYear] = await tx
      .select()
      .from(schoolAcademicYears)
      .where(and(eq(schoolAcademicYears.id, input.academicYearId), eq(schoolAcademicYears.schoolId, context.schoolId)))
      .limit(1);
    if (!currentYear) throw new Error("Academic year not found.");
    assertAcademicYearTransition(currentYear.status, input.status);

    // At most one year per school may be active, which the database enforces with a
    // partial unique index. That index is the authority — two tabs activating two years at
    // once are decided by it, not by a check taken beforehand — but on its own it reports
    // itself as a driver error, and "duplicate key value violates unique constraint
    // academic_years_one_active_per_school_idx" is not a sentence an administrator can act
    // on. So the rule is also stated here, where it can name the year already holding the
    // status and say what to do about it; the index remains the backstop for the race this
    // read cannot see.
    if (input.status === "ACTIVE" && currentYear.status !== "ACTIVE") {
      const [alreadyActive] = await tx
        .select({ name: schoolAcademicYears.name })
        .from(schoolAcademicYears)
        .where(and(
          eq(schoolAcademicYears.schoolId, context.schoolId),
          eq(schoolAcademicYears.status, "ACTIVE"),
        ))
        .limit(1);
      if (alreadyActive) throw new Error(ACTIVE_YEAR_EXISTS_MESSAGE.replace("{name}", alreadyActive.name));
    }

    // Compare-and-set on the status we just observed, so a concurrent request can
    // never overwrite a newer decision with a stale one. The academic-year constraints are
    // mapped too, so a write that loses the race above still reaches the operator as a
    // sentence rather than as the index's own text.
    const year = await mappingDuplicates(async () => {
      const [updated] = await tx
        .update(schoolAcademicYears)
        .set({
        status: input.status,
        // Each timestamp is written on the transition into its state and cleared on the
        // way out, so the row records when the school actually entered the state it is
        // now in rather than a history of every state it has ever held.
        activatedAt: input.status === "ACTIVE" ? currentYear.activatedAt ?? new Date() : currentYear.activatedAt,
        registrationClosedAt: input.status === "REGISTRATION_CLOSED" ? new Date() : null,
        closedAt: input.status === "CLOSED" ? new Date() : null,
        updatedAt: new Date(),
      })
        .where(and(
          eq(schoolAcademicYears.id, input.academicYearId),
          eq(schoolAcademicYears.schoolId, context.schoolId),
          eq(schoolAcademicYears.status, currentYear.status),
        ))
        .returning();
      return updated;
    }, TRANSITION_CONSTRAINTS);
    if (!year) throw new Error("Academic year status changed concurrently.");

    // The sweep runs only on a real transition into CLOSED. CLOSED -> CLOSED is a
    // legal no-op the policy allows for retries, so gating on the observed status
    // keeps a repeat closure from re-auditing an operation that already happened.
    // The ACTIVE predicate on the enrollments makes the close idempotent anyway:
    // a second pass simply matches nothing.
    if (input.status === "CLOSED" && currentYear.status !== "CLOSED") {
      // Active enrollments end with their academic year: the year's close ends them for
      // everyone still enrolled, which is not a departure any one family chose, so the
      // reason is COMPLETED. GREATEST guards the date-order check if legacy data starts
      // after the year end; closed enrollments are excluded by the status predicate and
      // keep their history.
      const closedEnrollments = await tx
        .update(enrollments)
        .set({
          status: "CLOSED",
          closureReason: "COMPLETED",
          endDate: sql`GREATEST(${enrollments.startDate}, ${currentYear.originalEndDate}::date)`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(enrollments.schoolId, context.schoolId),
          eq(enrollments.academicYearId, currentYear.id),
          eq(enrollments.status, "ACTIVE"),
        ))
        .returning({ id: enrollments.id, endDate: enrollments.endDate });

      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: "ACADEMIC_YEAR_ENROLLMENTS_CLOSED",
        entityType: "ACADEMIC_YEAR",
        entityId: year.id,
        metadata: { enrollmentCount: closedEnrollments.length, closedAt: currentYear.originalEndDate },
      });
    }

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "ACADEMIC_YEAR_STATUS_CHANGED",
      entityType: "ACADEMIC_YEAR",
      entityId: year.id,
      metadata: { status: year.status },
    });
    return year;
  });
}

export async function createGrade(options: { headers: Headers; input: CreateGradeInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createGradeSchema.parse(options.input);
  const db = getDb();
  return db.transaction((tx) => mappingDuplicates(async () => {
    const [grade] = await tx.insert(grades).values({ schoolId: context.schoolId, ...input }).returning();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_CREATED", entityType: "GRADE", entityId: grade.id, metadata: { code: grade.code },
    });
    return grade;
  }, GRADE_CODE_CONSTRAINTS));
}

export async function createSubject(options: { headers: Headers; input: CreateSubjectInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createSubjectSchema.parse(options.input);
  const db = getDb();
  return db.transaction((tx) => mappingDuplicates(async () => {
    const [subject] = await tx.insert(subjects).values({ schoolId: context.schoolId, ...input }).returning();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_CREATED", entityType: "SUBJECT", entityId: subject.id, metadata: { code: subject.code },
    });
    return subject;
  }, SUBJECT_CODE_CONSTRAINTS));
}

export async function archiveGrade(options: { headers: Headers; input: ArchiveCatalogItemInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = archiveCatalogItemSchema.parse(options.input);
  const db = getDb();
  return db.transaction(async (tx) => {
    const [grade] = await tx.update(grades).set({ status: "ARCHIVED", updatedAt: new Date() })
      .where(and(eq(grades.id, input.itemId), eq(grades.schoolId, context.schoolId))).returning();
    if (!grade) throw new Error("Grade not found.");
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_ARCHIVED", entityType: "GRADE", entityId: grade.id, metadata: { code: grade.code },
    });
    return grade;
  });
}

export async function archiveSubject(options: { headers: Headers; input: ArchiveCatalogItemInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = archiveCatalogItemSchema.parse(options.input);
  const db = getDb();
  return db.transaction(async (tx) => {
    const [subject] = await tx.update(subjects).set({ status: "ARCHIVED", updatedAt: new Date() })
      .where(and(eq(subjects.id, input.itemId), eq(subjects.schoolId, context.schoolId))).returning();
    if (!subject) throw new Error("Subject not found.");
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_ARCHIVED", entityType: "SUBJECT", entityId: subject.id, metadata: { code: subject.code },
    });
    return subject;
  });
}

export async function createClassroom(options: { headers: Headers; input: CreateClassroomInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = createClassroomSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [year] = await tx.select().from(schoolAcademicYears).where(and(
      eq(schoolAcademicYears.id, input.academicYearId), eq(schoolAcademicYears.schoolId, context.schoolId),
    )).limit(1);
    if (!year || year.status === "CLOSED") throw new Error("Academic year is not available for classrooms.");

    const [grade] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId),
    )).limit(1);
    if (!grade || grade.status === "ARCHIVED") throw new Error("Grade is not available for classrooms.");

    const [classroom] = await tx.insert(classrooms).values({ schoolId: context.schoolId, ...input }).returning();
    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_CREATED", entityType: "CLASSROOM", entityId: classroom.id,
      metadata: { academicYearId: classroom.academicYearId, gradeId: classroom.gradeId },
    });
    return classroom;
  }, CLASSROOM_CODE_CONSTRAINTS));
}

/**
 * Change a class in place.
 *
 * The grade is re-checked against this school's own grades rather than trusted from
 * the form: a grade id is a bare uuid, and the check is what makes "the grade of this
 * class" a tenant-scoped fact instead of whatever the request carried. The academic
 * year is not editable — see `updateClassroomSchema` — so a class cannot be moved out
 * from under the enrollments and timetable rows that are keyed to it.
 *
 * The row is read first rather than updated with `returning()` alone, so a class that
 * has been archived between the page's read and this write is refused with a sentence
 * instead of being quietly edited back into the list.
 */
export async function updateClassroom(options: { headers: Headers; input: UpdateClassroomInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateClassroomSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [existing] = await tx.select().from(classrooms).where(and(
      eq(classrooms.id, input.classroomId), eq(classrooms.schoolId, context.schoolId), eq(classrooms.status, "ACTIVE"),
    )).limit(1);
    if (!existing) throw new Error("Classroom not found.");

    const [grade] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId),
    )).limit(1);
    if (!grade || grade.status === "ARCHIVED") throw new Error("Grade is not available for classrooms.");

    const [classroom] = await tx.update(classrooms).set({
      gradeId: input.gradeId,
      code: input.code,
      name: input.name,
      capacity: input.capacity ?? null,
      updatedAt: new Date(),
    }).where(and(eq(classrooms.id, existing.id), eq(classrooms.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_UPDATED", entityType: "CLASSROOM", entityId: classroom.id,
      // The previous values are recorded beside the new ones, because the audit log is
      // the only place a school can see what a room used to be called after it has
      // been renamed — the row itself carries only the present.
      metadata: {
        before: { code: existing.code, name: existing.name, gradeId: existing.gradeId, capacity: existing.capacity },
        after: { code: classroom.code, name: classroom.name, gradeId: classroom.gradeId, capacity: classroom.capacity },
      },
    });
    return classroom;
  }, CLASSROOM_CODE_CONSTRAINTS));
}

/**
 * Delete a class outright, when nothing depends on it having existed.
 *
 * What an administrator means by "delete" on a class row is that the room was a
 * mistake or a duplicate, and keeping it as an archived row to accumulate is not what
 * they asked for. But two things a class can carry must never be destroyed by that,
 * and each is a refusal rather than a cascade:
 *
 * - A student's enrollment. An enrollment is a fact about a student's schooling, and
 *   deleting a class is not a request to erase anyone's history. The count is over
 *   *every* enrollment of the class and not only the active ones, because a class
 *   whose students have since left still holds their enrollment rows.
 * - A register that was taken. Attendance is the record the school sends home and the
 *   one thing here that cannot be reconstructed. If any session or attendance record
 *   exists for this class, the delete is refused and the caller is pointed at
 *   archiving instead, which retires the class while leaving its registers intact.
 *
 * Between those two gates the class is genuinely unused: nothing enrolled in it and
 * nothing ever recorded against it. What is left to remove are the rows that exist
 * only because the class does — its timetable assignments and its class activities
 * with their records — and none of them is a record of anything that happened to a
 * student.
 *
 * The deletes are written out rather than left to database cascades. The foreign keys
 * referencing `classrooms` are `on delete restrict`, so they stay as they are and keep
 * acting as a safety net: a table this sequence forgets — as it would have forgotten
 * attendance, had the gate above not refused first — fails the delete loudly instead
 * of silently losing rows. Every statement is scoped by `schoolId` as well as by the
 * classroom, so a classroom id from another tenant cannot be reached.
 */
/**
 * Retire a class, keeping everything that references it.
 *
 * The counterpart to `deleteClassroom`, and the reason each exists is the other. A
 * class with attendance history cannot be deleted — that history is the record the
 * school sends home — so archiving is what an administrator does with a class that
 * has been used and is not wanted any more: it leaves every list, picker, and
 * attendance screen, while its enrollments, timetable, and registers stay where they
 * are. A report about last term still resolves the room it happened in.
 *
 * It is offered in the interface for exactly the classes delete refuses, so the two
 * are never both unavailable and never both meaningless: a class nobody ever used can
 * be erased, and any other class can be retired.
 */
export async function archiveClassroom(options: { headers: Headers; input: ArchiveCatalogItemInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = archiveCatalogItemSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(classrooms).where(and(
      eq(classrooms.id, input.itemId), eq(classrooms.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Classroom not found.");
    // Already retired is the same outcome, not a conflict; archiving twice is
    // archiving once.
    if (existing.status === "ARCHIVED") return existing;

    const [classroom] = await tx.update(classrooms).set({ status: "ARCHIVED", updatedAt: new Date() })
      .where(and(eq(classrooms.id, existing.id), eq(classrooms.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_ARCHIVED", entityType: "CLASSROOM", entityId: classroom.id,
      metadata: { code: classroom.code, name: classroom.name },
    });
    return classroom;
  });
}

export async function deleteClassroom(options: { headers: Headers; input: DeleteClassroomInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = deleteClassroomSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(classrooms).where(and(
      eq(classrooms.id, input.classroomId), eq(classrooms.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Classroom not found.");

    const [enrolled] = await tx.select({ count: count(enrollments.id) }).from(enrollments).where(and(
      eq(enrollments.schoolId, context.schoolId),
      eq(enrollments.classroomId, existing.id),
    ));
    if (Number(enrolled?.count ?? 0) > 0) throw new Error("Classroom still has enrolled students.");

    // The gate that keeps the register. Checked before anything is removed, so a class
    // with history is refused with nothing deleted rather than part-way through.
    const [recorded] = await tx.select({ count: count(attendanceSessions.id) }).from(attendanceSessions).where(and(
      eq(attendanceSessions.schoolId, context.schoolId),
      eq(attendanceSessions.classroomId, existing.id),
    ));
    if (Number(recorded?.count ?? 0) > 0) throw new Error("Classroom has attendance history.");

    // Activity records hang off an activity and an enrollment; with no enrollments and
    // no attendance, what remains is this class's own activities and their records.
    await tx.delete(activityRecords).where(and(
      eq(activityRecords.schoolId, context.schoolId),
      eq(activityRecords.classroomId, existing.id),
    ));
    await tx.delete(classActivities).where(and(
      eq(classActivities.schoolId, context.schoolId),
      eq(classActivities.classroomId, existing.id),
    ));
    await tx.delete(timetableEntries).where(and(
      eq(timetableEntries.schoolId, context.schoolId),
      eq(timetableEntries.classroomId, existing.id),
    ));
    // No enrollment and no attendance delete: reaching this point means there are none,
    // and writing either anyway would be the cascade this function exists to refuse.
    const [deleted] = await tx.delete(classrooms).where(and(
      eq(classrooms.id, existing.id), eq(classrooms.schoolId, context.schoolId),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "CLASSROOM_DELETED", entityType: "CLASSROOM", entityId: deleted.id,
      // The class is gone, so the log is the only place its identity survives — which
      // is exactly why the name and code are recorded rather than only the id.
      metadata: { code: deleted.code, name: deleted.name, gradeId: deleted.gradeId, academicYearId: deleted.academicYearId },
    });
    return deleted;
  });
}

/**
 * Change a grade in place.
 *
 * The code is unique per school, so a rename onto an existing code is rejected by the
 * database rather than needing a pre-check that would race with a concurrent write.
 * The `sortOrder` is editable because it is what the grade lists are ordered by, and a
 * catalogue that cannot be reordered is one an administrator has to work around.
 */
export async function updateGrade(options: { headers: Headers; input: UpdateGradeInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateGradeSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [existing] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId), eq(grades.status, "ACTIVE"),
    )).limit(1);
    if (!existing) throw new Error("Grade not found.");

    const [grade] = await tx.update(grades).set({
      code: input.code, name: input.name, sortOrder: input.sortOrder, updatedAt: new Date(),
    }).where(and(eq(grades.id, existing.id), eq(grades.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_UPDATED", entityType: "GRADE", entityId: grade.id,
      metadata: {
        before: { code: existing.code, name: existing.name, sortOrder: existing.sortOrder },
        after: { code: grade.code, name: grade.name, sortOrder: grade.sortOrder },
      },
    });
    return grade;
  }, GRADE_CODE_CONSTRAINTS));
}

/**
 * Delete a grade, when no class is filed under it.
 *
 * The gate is the point. A class names its grade, so deleting a grade that classes
 * carry would either break the reference or — with a cascade — take the classes and
 * everything under them with it. Classes are not collateral for tidying a catalogue,
 * so the answer is a refusal that names the count, and the class's own grade filter is
 * how the administrator finds them.
 *
 * The count is taken inside the same transaction that does the delete, and the grade
 * row is re-read and deleted by id rather than trusted from the earlier read, so two
 * concurrent deletes cannot both pass a check taken before either committed: the
 * second finds no row and is refused.
 */
export async function deleteGrade(options: { headers: Headers; input: DeleteGradeInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = deleteGradeSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(grades).where(and(
      eq(grades.id, input.gradeId), eq(grades.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Grade not found.");

    const [used] = await tx.select({ count: count(classrooms.id) }).from(classrooms).where(and(
      eq(classrooms.schoolId, context.schoolId),
      eq(classrooms.gradeId, existing.id),
    ));
    if (Number(used?.count ?? 0) > 0) throw new Error("Grade is used by classrooms.");

    const [deleted] = await tx.delete(grades).where(and(
      eq(grades.id, existing.id), eq(grades.schoolId, context.schoolId),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "GRADE_DELETED", entityType: "GRADE", entityId: deleted.id,
      metadata: { code: deleted.code, name: deleted.name },
    });
    return deleted;
  });
}

/** Change a subject in place. Subjects are listed by name, so there is no order to set. */
export async function updateSubject(options: { headers: Headers; input: UpdateSubjectInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = updateSubjectSchema.parse(options.input);
  const db = getDb();

  return db.transaction((tx) => mappingDuplicates(async () => {
    const [existing] = await tx.select().from(subjects).where(and(
      eq(subjects.id, input.subjectId), eq(subjects.schoolId, context.schoolId), eq(subjects.status, "ACTIVE"),
    )).limit(1);
    if (!existing) throw new Error("Subject not found.");

    const [subject] = await tx.update(subjects).set({
      code: input.code, name: input.name, updatedAt: new Date(),
    }).where(and(eq(subjects.id, existing.id), eq(subjects.schoolId, context.schoolId))).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_UPDATED", entityType: "SUBJECT", entityId: subject.id,
      metadata: {
        before: { code: existing.code, name: existing.name },
        after: { code: subject.code, name: subject.name },
      },
    });
    return subject;
  }, SUBJECT_CODE_CONSTRAINTS));
}

/**
 * Delete a subject, when no timetable hour teaches it.
 *
 * A subject reaches the school's data through `timetable_entries`, so that is what the
 * gate counts — not the catalogue's own rows. Deleting a subject that a weekly
 * schedule references would leave those hours naming a lesson that no longer exists,
 * so the refusal is counted rather than cascaded, and the count is what tells the
 * administrator whether they are looking at one stray assignment or a whole timetable.
 *
 * Where a grade has a second path to the data — a class filed under it — a subject has
 * none beyond the timetable, so this is the whole rule.
 */
export async function deleteSubject(options: { headers: Headers; input: DeleteSubjectInput }) {
  const context = await requireOperationalAdmin(options.headers);
  const input = deleteSubjectSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(subjects).where(and(
      eq(subjects.id, input.subjectId), eq(subjects.schoolId, context.schoolId),
    )).limit(1);
    if (!existing) throw new Error("Subject not found.");

    const [used] = await tx.select({ count: count(timetableEntries.id) }).from(timetableEntries).where(and(
      eq(timetableEntries.schoolId, context.schoolId),
      eq(timetableEntries.subjectId, existing.id),
    ));
    if (Number(used?.count ?? 0) > 0) throw new Error("Subject is used by the timetable.");

    const [deleted] = await tx.delete(subjects).where(and(
      eq(subjects.id, existing.id), eq(subjects.schoolId, context.schoolId),
    )).returning();

    await writeAuditEvent(tx, {
      schoolId: context.schoolId, actorUserId: context.userId, actorMembershipId: context.membershipId,
      action: "SUBJECT_DELETED", entityType: "SUBJECT", entityId: deleted.id,
      metadata: { code: deleted.code, name: deleted.name },
    });
    return deleted;
  });
}

