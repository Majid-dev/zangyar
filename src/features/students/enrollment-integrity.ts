import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { enrollments, schoolAcademicYears } from "@/lib/db/schema";

/**
 * Platform-wide "one running enrollment per student per global year".
 *
 * The rule cannot be stated directly: the year an enrollment belongs to is two hops away
 * (`enrollments.academic_year_id` → `school_academic_years.global_academic_year_id`), and
 * a school-scoped constraint would only catch duplicates inside one school.
 *
 * **The authority is a unique index**, `enrollments_one_active_per_global_year_unique`.
 * It is a partial index on `(student_id, active_global_year_id)` where that column is not
 * null. `active_global_year_id` is a copy of the enrollment's global year, written by a
 * trigger (`sync_enrollment_active_global_year`) on every insert and on any change to
 * status or year — never by application code. A running row carries the value; a closed
 * row stores NULL, so history can never collide and a transfer's close-then-open sequence
 * is legal. Concurrency is handled by PostgreSQL itself: a second concurrent insert hits
 * the index and its transaction rolls back.
 *
 * Why not a deferred constraint trigger (which `0025` tried): a deferred constraint is
 * checked in each transaction's own snapshot, so two connections that insert and commit
 * together both see the other's row as absent. A probe reproduced two committed active
 * enrollments. A unique index has no such window, so `0026` replaced the trigger with it.
 *
 * The advisory lock below does not enforce the rule — the index does — it makes a losing
 * request *wait* and then report a sentence instead of surfacing a raw index violation.
 * A hash collision between unrelated pairs only serializes unrelated transactions.
 *
 * See migration `0026` and `docs/DECISIONS.md` (ADR-063).
 */

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** The global calendar a school year belongs to, or a refusal if the year is not this school's. */
export async function resolveGlobalYearId(tx: Tx, schoolId: string, academicYearId: string): Promise<string> {
  const [row] = await tx.select({ globalAcademicYearId: schoolAcademicYears.globalAcademicYearId })
    .from(schoolAcademicYears)
    .where(and(eq(schoolAcademicYears.id, academicYearId), eq(schoolAcademicYears.schoolId, schoolId)))
    .limit(1);
  if (!row) throw new Error("Academic year not found.");
  return row.globalAcademicYearId;
}

async function lockStudentGlobalYear(tx: Tx, studentId: string, globalAcademicYearId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${studentId}::text || ':' || ${globalAcademicYearId}::text, 0))`);
}

/**
 * Serialize writers for one student-year, then refuse if anyone else already holds a
 * running enrollment in that global year.
 *
 * The same-school case gets its own sentence naming the year, because the operator can
 * open the record and act on it. A *different* school's row is reported without naming
 * the school: the fact of a conflict is what the operator needs to stop, and the source
 * school's identity is not this school's to read.
 */
export async function assertNoActiveEnrollmentElsewhere(
  tx: Tx,
  input: { studentId: string; schoolId: string; globalAcademicYearId: string; excludeEnrollmentId?: string },
) {
  await lockStudentGlobalYear(tx, input.studentId, input.globalAcademicYearId);

  const rows = await tx.select({ id: enrollments.id, schoolId: enrollments.schoolId, academicYearId: enrollments.academicYearId })
    .from(enrollments)
    .innerJoin(schoolAcademicYears, and(
      eq(schoolAcademicYears.id, enrollments.academicYearId),
      eq(schoolAcademicYears.schoolId, enrollments.schoolId),
    ))
    .where(and(
      eq(enrollments.studentId, input.studentId),
      eq(enrollments.status, "ACTIVE"),
      eq(schoolAcademicYears.globalAcademicYearId, input.globalAcademicYearId),
    ));

  // A classroom transfer is replacing its own running row, so that one is not a conflict
  // — it is what the write is about to close.
  const conflicts = rows.filter((row) => row.id !== input.excludeEnrollmentId);
  if (conflicts.length === 0) return;

  if (conflicts.some((row) => row.schoolId === input.schoolId)) {
    throw new Error("This student already has an active enrollment in this academic year.");
  }
  throw new Error("This student has an active enrollment at another school in this academic year.");
}
