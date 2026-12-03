import "server-only";

import { and, asc, desc, eq, gte, lte } from "drizzle-orm";

import { fieldConflictFromConstraint } from "@/lib/actions/conflict";
import { writeAuditEvent } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { schoolAcademicYears, globalAcademicYears, schools } from "@/lib/db/schema";
import { UNIQUE_VIOLATION, postgresErrorCode, postgresErrorDetail } from "@/lib/db/errors";

import {
  buildGlobalYearConflictReport,
  type ProposedGlobalYear,
  type SchoolAcademicYearRecord,
} from "./conflict-audit";
import { assertGlobalAcademicYearTransition, isGlobalAcademicYearEditable, type GlobalAcademicYearStatus } from "./policy";
import {
  createGlobalAcademicYearSchema,
  transitionGlobalAcademicYearSchema,
  updateGlobalAcademicYearSchema,
  type CreateGlobalAcademicYearInput,
  type TransitionGlobalAcademicYearInput,
  type UpdateGlobalAcademicYearInput,
} from "./schema";

/**
 * Unique rules a global-year write can meet, and the field each one blames.
 *
 * The code index is the one an operator trips by typing a code that already exists.
 * The date-overlap rule is deliberately *not* listed: two global years sharing a day is
 * caught by the service's own overlap read, which can name the year in the way, whereas
 * the check constraint that guards ordering is a bug if it fires.
 */
const GLOBAL_YEAR_CONSTRAINTS = {
  global_academic_years_code_unique: { field: "code", message: "A global academic year with this code already exists." },
} as const;

function conflict(error: unknown): never {
  if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
    const refusal = fieldConflictFromConstraint(postgresErrorDetail(error), GLOBAL_YEAR_CONSTRAINTS);
    if (refusal) throw refusal;
    throw new Error("A global academic year with these unique values already exists.");
  }
  throw error instanceof Error ? error : new Error("The academic year operation could not be completed.");
}

/**
 * The global year whose range overlaps a candidate, or null.
 *
 * A platform calendar is a sequence of back-to-back years, so two global years that
 * share a day would make "which year is 5 Azar in" unanswerable for every school at
 * once. The comparison is inclusive at both ends, matching the school-level rule this
 * table will eventually replace.
 *
 * `excludeId` is the row being edited, so re-saving an untouched form does not collide
 * with itself. The exclusion is applied in JavaScript rather than SQL because the
 * candidate set is the whole (small) platform calendar and the alternative — an extra
 * `ne()` branch — is the kind of conditional a hand-written query gets wrong.
 */
async function findOverlappingGlobalYear(
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  input: { startDate: string; endDate: string; excludeId?: string | null },
) {
  const rows = await tx
    .select({ id: globalAcademicYears.id, code: globalAcademicYears.code, title: globalAcademicYears.title })
    .from(globalAcademicYears)
    .where(and(lte(globalAcademicYears.startDate, input.endDate), gte(globalAcademicYears.endDate, input.startDate)));
  return rows.find((row) => row.id !== input.excludeId) ?? null;
}

export type GlobalAcademicYearRow = typeof globalAcademicYears.$inferSelect;

/** Every global year, newest range first. A platform read, so Platform Admin only. */
export async function listGlobalAcademicYears(options: { headers: Headers }): Promise<GlobalAcademicYearRow[]> {
  await requirePlatformAdmin(options.headers);
  return getDb().select().from(globalAcademicYears).orderBy(desc(globalAcademicYears.startDate));
}

export async function getGlobalAcademicYear(options: { headers: Headers; academicYearId: string }) {
  await requirePlatformAdmin(options.headers);
  const [year] = await getDb().select().from(globalAcademicYears).where(eq(globalAcademicYears.id, options.academicYearId)).limit(1);
  return year ?? null;
}

/**
 * Define a new global year.
 *
 * A `DRAFT` by default, because a calendar is usually entered before it is relied on.
 * Creating it does not activate anything for any school — that is a per-school decision
 * in a later phase, and this table has no per-school column to activate.
 */
export async function createGlobalAcademicYear(options: { headers: Headers; input: CreateGlobalAcademicYearInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = createGlobalAcademicYearSchema.parse(options.input);
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      if (await findOverlappingGlobalYear(tx, input)) {
        throw new Error("Global academic year range overlaps another year.");
      }

      const [year] = await tx
        .insert(globalAcademicYears)
        .values({ code: input.code, title: input.title, startDate: input.startDate, endDate: input.endDate, status: "DRAFT" })
        .returning();

      await writeAuditEvent(tx, {
        schoolId: null,
        actorUserId: user.id,
        action: "GLOBAL_ACADEMIC_YEAR_CREATED",
        entityType: "GLOBAL_ACADEMIC_YEAR",
        entityId: year.id,
        metadata: { code: year.code, startDate: year.startDate, endDate: year.endDate },
      });

      return year;
    });
  } catch (error) {
    return conflict(error);
  }
}

/**
 * Edit a year's identity.
 *
 * A draft may have every field rewritten. A published year may have its **title**
 * corrected and nothing else: the code and dates are the calendar schools already run
 * against, and rewriting them would reinterpret records that exist. The refusal names
 * the rule rather than quietly ignoring the submitted dates, so a form that was left
 * open across a publication is told why it can no longer be saved.
 */
export async function updateGlobalAcademicYear(options: { headers: Headers; input: UpdateGlobalAcademicYearInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = updateGlobalAcademicYearSchema.parse(options.input);
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(globalAcademicYears).where(eq(globalAcademicYears.id, input.academicYearId)).limit(1);
      if (!existing) throw new Error("Academic year not found.");
      if (existing.status === "ARCHIVED") throw new Error("Academic year is not editable.");

      const editable = isGlobalAcademicYearEditable(existing.status as GlobalAcademicYearStatus);
      if (!editable && (existing.code !== input.code || existing.startDate !== input.startDate || existing.endDate !== input.endDate)) {
        throw new Error("Published academic year dates cannot be changed.");
      }

      if (editable && (existing.startDate !== input.startDate || existing.endDate !== input.endDate)) {
        if (await findOverlappingGlobalYear(tx, { ...input, excludeId: existing.id })) {
          throw new Error("Global academic year range overlaps another year.");
        }
      }

      const [year] = await tx
        .update(globalAcademicYears)
        .set({
          code: editable ? input.code : existing.code,
          title: input.title,
          startDate: editable ? input.startDate : existing.startDate,
          endDate: editable ? input.endDate : existing.endDate,
          updatedAt: new Date(),
        })
        .where(and(eq(globalAcademicYears.id, existing.id), eq(globalAcademicYears.status, existing.status)))
        .returning();
      if (!year) throw new Error("Academic year status changed concurrently.");

      await writeAuditEvent(tx, {
        schoolId: null,
        actorUserId: user.id,
        action: "GLOBAL_ACADEMIC_YEAR_UPDATED",
        entityType: "GLOBAL_ACADEMIC_YEAR",
        entityId: year.id,
        metadata: {
          before: { code: existing.code, title: existing.title, startDate: existing.startDate, endDate: existing.endDate },
          after: { code: year.code, title: year.title, startDate: year.startDate, endDate: year.endDate },
        },
      });

      return year;
    });
  } catch (error) {
    return conflict(error);
  }
}

/**
 * Publish or archive a year.
 *
 * Publishing makes the calendar available to schools; it activates it for none of them.
 * The stamp is written once and compared-and-set so two concurrent publishes cannot both
 * win, and archival keeps the row so historical school terms still resolve.
 */
export async function transitionGlobalAcademicYear(options: { headers: Headers; input: TransitionGlobalAcademicYearInput }) {
  const user = await requirePlatformAdmin(options.headers);
  const input = transitionGlobalAcademicYearSchema.parse(options.input);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(globalAcademicYears).where(eq(globalAcademicYears.id, input.academicYearId)).limit(1);
    if (!existing) throw new Error("Academic year not found.");

    assertGlobalAcademicYearTransition(existing.status as GlobalAcademicYearStatus, input.status);

    const [year] = await tx
      .update(globalAcademicYears)
      .set({
        status: input.status,
        publishedAt: input.status === "DRAFT" ? null : existing.publishedAt ?? new Date(),
        archivedAt: input.status === "ARCHIVED" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(globalAcademicYears.id, existing.id), eq(globalAcademicYears.status, existing.status)))
      .returning();
    if (!year) throw new Error("Academic year status changed concurrently.");

    await writeAuditEvent(tx, {
      schoolId: null,
      actorUserId: user.id,
      action: "GLOBAL_ACADEMIC_YEAR_STATUS_CHANGED",
      entityType: "GLOBAL_ACADEMIC_YEAR",
      entityId: year.id,
      metadata: { previousStatus: existing.status, status: year.status },
    });

    return year;
  });
}

/**
 * Build the conflict report from the live database.
 *
 * Read-only. It joins every school's existing academic years to the schools that own
 * them, then classifies them against the global years that already exist (a published
 * global year's own code and dates are the proposal for that code). Nothing is written
 * and nothing is changed; the caller decides whether to act on it.
 *
 * Because a global year created through this phase carries the platform's code, and the
 * school rows carry their own codes, the comparison is by code — which is exactly the
 * question a migration has to answer: does this school's "1405" mean the platform's
 * "1405"?
 */
export async function getGlobalYearConflictReport(options: { headers: Headers }) {
  await requirePlatformAdmin(options.headers);
  const db = getDb();

  const [rows, globals] = await Promise.all([
    db
      .select({
        schoolId: schoolAcademicYears.schoolId,
        schoolSlug: schools.slug,
        schoolName: schools.name,
        academicYearId: schoolAcademicYears.id,
        code: schoolAcademicYears.code,
        name: schoolAcademicYears.name,
        startDate: schoolAcademicYears.originalStartDate,
        endDate: schoolAcademicYears.originalEndDate,
        status: schoolAcademicYears.status,
      })
      .from(schoolAcademicYears)
      .innerJoin(schools, eq(schools.id, schoolAcademicYears.schoolId))
      .orderBy(asc(schools.slug), asc(schoolAcademicYears.originalStartDate)),
    db.select().from(globalAcademicYears),
  ]);

  const proposals: ProposedGlobalYear[] = globals.map((year) => ({
    code: year.code,
    title: year.title,
    startDate: year.startDate,
    endDate: year.endDate,
  }));

  return buildGlobalYearConflictReport(rows as SchoolAcademicYearRecord[], proposals);
}
