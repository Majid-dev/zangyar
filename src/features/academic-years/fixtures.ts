import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { globalAcademicYears, schoolAcademicYears } from "@/lib/db/schema";

/**
 * Test fixtures for the school-year relationship.
 *
 * A school year cannot be inserted on its own any more: it names a global year and
 * carries a frozen term snapshot, both non-null. These helpers create the global year
 * the test's school year belongs to, so a fixture states the range once and the two rows
 * agree — which is the invariant the migration's backfill established for real data.
 *
 * Not a test file itself (no `.test` suffix), so it is never collected as a suite.
 */

type Db = ReturnType<typeof getDb>;

/** Lifecycle values the older tests still spell in the previous vocabulary. */
function normalizeStatus(status: string | undefined) {
  if (!status || status === "DRAFT") return "NOT_ACTIVATED" as const;
  if (status === "ARCHIVED") return "CLOSED" as const;
  return status as "NOT_ACTIVATED" | "ACTIVE" | "REGISTRATION_CLOSED" | "CLOSED";
}

/** The global year for a code, created (published) if the suite has not made it yet. */
export async function ensureGlobalYear(input: { code: string; title?: string; startDate: string; endDate: string }, db: Db = getDb()) {
  const [existing] = await db.select().from(globalAcademicYears).where(eq(globalAcademicYears.code, input.code)).limit(1);
  if (existing) return existing;
  const [created] = await db
    .insert(globalAcademicYears)
    .values({
      code: input.code,
      title: input.title ?? `سال ${input.code}`,
      startDate: input.startDate,
      endDate: input.endDate,
      status: "PUBLISHED",
      publishedAt: new Date(),
    })
    .returning();
  return created;
}

/**
 * Insert a school year with its global link and snapshot.
 *
 * Returns the row exactly as the schema stores it, so a test reading `originalStartDate`
 * sees the same value it passed as `startDate`.
 */
export async function insertSchoolYear(
  input: {
    schoolId: string;
    code: string;
    name: string;
    startDate: string;
    endDate: string;
    status?: string;
    title?: string;
  },
  db: Db = getDb(),
) {
  const global = await ensureGlobalYear({ code: input.code, title: input.title, startDate: input.startDate, endDate: input.endDate }, db);
  const [year] = await db
    .insert(schoolAcademicYears)
    .values({
      schoolId: input.schoolId,
      globalAcademicYearId: global.id,
      code: input.code,
      name: input.name,
      status: normalizeStatus(input.status),
      originalStartDate: input.startDate,
      originalEndDate: input.endDate,
    })
    .returning();
  return year;
}

/** Remove a school's years and any global years a suite created for it. */
export async function deleteSchoolYears(schoolId: string, db: Db = getDb()) {
  await db.delete(schoolAcademicYears).where(eq(schoolAcademicYears.schoolId, schoolId));
}

export { and, eq };
