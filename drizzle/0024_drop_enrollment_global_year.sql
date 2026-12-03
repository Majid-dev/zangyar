-- Complete the withdrawal of the Phase 8 transfer workflow.
--
-- Migration `0023` removed `student_transfers` and `transfer_status`, but the reverted
-- work had also denormalized the platform year onto each enrollment so a cross-school
-- "one active enrollment per global year" index could exist. That index
-- (`enrollments_one_active_per_global_year_unique`) and the column it reads
-- (`enrollments.global_academic_year_id`) are Phase 8 artifacts too: nothing in Phases
-- 1–7 reads the column, the enrollment already reaches its global year through
-- `academic_year_id` → `school_academic_years.global_academic_year_id`, and the index
-- enforces a platform-wide uniqueness rule this phase explicitly deferred.
--
-- Dropping the column therefore loses no information. Every value was verified equal to
-- the global year of the enrollment's own school year (0 mismatched rows) before this
-- migration was written, and a CHECK below aborts the whole transaction if that is not
-- true in the database it runs against — so a divergence is a failed migration, never a
-- silent overwrite.
--
-- The school-year side is left alone: `school_academic_years.global_academic_year_id`,
-- its FK, its unique pair, and its index all belong to Phase 4 and every enrollment date
-- rule still reaches the calendar through them.

-- The composite FK widened in the reverted work to include the denormalized column.
-- Restore the Phase 4 shape first, because it is what names the column.
ALTER TABLE "enrollments" DROP CONSTRAINT IF EXISTS "enrollments_school_academic_year_fk";
--> statement-breakpoint
ALTER TABLE "school_academic_years" DROP CONSTRAINT IF EXISTS "school_academic_years_school_id_global_id_unique";
--> statement-breakpoint

-- Guard: refuse to drop a column whose values disagree with the school year it belongs
-- to. `IS DISTINCT FROM` also catches a NULL that should have been filled. The block is
-- conditional because a database built from the committed history never had the column:
-- there the whole migration is a no-op and must still succeed.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'enrollments' AND column_name = 'global_academic_year_id'
  ) THEN
    IF EXISTS (
      SELECT 1
      FROM "enrollments" e
      JOIN "school_academic_years" y
        ON y."id" = e."academic_year_id" AND y."school_id" = e."school_id"
      WHERE e."global_academic_year_id" IS DISTINCT FROM y."global_academic_year_id"
    ) THEN
      RAISE EXCEPTION 'enrollments.global_academic_year_id disagrees with its school year; review before dropping';
    END IF;
  END IF;
END $$;
--> statement-breakpoint

DROP INDEX IF EXISTS "enrollments_one_active_per_global_year_unique";
--> statement-breakpoint
ALTER TABLE "enrollments" DROP COLUMN IF EXISTS "global_academic_year_id";
--> statement-breakpoint

-- The enrollment's year reference returns to the Phase 4 composite: same school, same
-- school year. This is the FK migration `0000` created and `0020` left intact.
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_academic_year_fk" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "public"."school_academic_years"("school_id", "id") ON DELETE restrict ON UPDATE no action;
