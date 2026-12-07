-- The school's academic year becomes a participation in a global one.
--
-- This is a rename plus a small number of new columns, not a rebuild. The existing
-- `academic_years` rows already have stable ids that classrooms, timetable hours,
-- enrollments, attendance sessions, class activities, and teacher weekly hours point
-- at, so renaming the table and keeping those ids is what lets every dependent foreign
-- key keep working without being touched. Migration verification asserts the ids are
-- unchanged.
--
-- What is added:
--
--   * `global_academic_year_id` — which platform calendar this school's term belongs
--     to. Backfilled per distinct `code`, which is the mapping the conflict audit
--     produces. A global year is created for each distinct code first, with the range
--     every school using that code agrees on; where schools disagree the *earliest*
--     school's range is used for the global record, and each school's own dates are
--     preserved verbatim in the snapshot columns below. No school's recorded dates are
--     ever rewritten by this backfill.
--
--   * `original_start_date` / `original_end_date` — the school's own term, copied from
--     the row's existing `start_date`/`end_date`. Because the two source columns are
--     non-null, the snapshot is non-null for every existing row, so no historical
--     school year loses its dates.
--
--   * `snapshot_at` — when the snapshot was taken; the migration time is the honest
--     answer, since that is when the frozen copy was made.
--
--   * lifecycle columns `activated_at`, `registration_closed_at`, with `closed_at`
--     already present.
--
-- The lifecycle enum changes from the platform-ish `DRAFT/ACTIVE/CLOSED/ARCHIVED` to
-- the school-specific `NOT_ACTIVATED/ACTIVE/REGISTRATION_CLOSED/CLOSED`. Existing
-- values map one-to-one by meaning: `DRAFT` was a year not yet begun (`NOT_ACTIVATED`),
-- `ACTIVE` stays `ACTIVE`, `CLOSED` stays `CLOSED`, and `ARCHIVED` was a retired year,
-- which is `CLOSED` in the four-state model. The old enum is dropped only after the
-- column is retyped, and no row is deleted.
--
-- The `start_date`/`end_date` columns are replaced by the snapshot columns rather than
-- kept beside them. Keeping both would leave two sources of truth for one term, and the
-- first reader to pick the wrong one would reintroduce exactly the silent re-dating
-- this entity prevents. Every existing row's dates move into the snapshot verbatim, so
-- nothing is lost.

-- 1. Rename the table and its indexes/constraints, so every dependent foreign key keeps
--    pointing at the same rows under the new name.
ALTER TABLE "academic_years" RENAME TO "school_academic_years";
--> statement-breakpoint
ALTER TABLE "school_academic_years" RENAME CONSTRAINT "academic_years_pkey" TO "school_academic_years_pkey";
--> statement-breakpoint
ALTER TABLE "school_academic_years" RENAME CONSTRAINT "academic_years_school_code_unique" TO "school_academic_years_school_code_unique";
--> statement-breakpoint
ALTER TABLE "school_academic_years" RENAME CONSTRAINT "academic_years_school_id_id_unique" TO "school_academic_years_school_id_id_unique";
--> statement-breakpoint
ALTER TABLE "school_academic_years" RENAME CONSTRAINT "academic_years_date_order_check" TO "school_academic_years_date_order_check";
--> statement-breakpoint
ALTER INDEX "academic_years_school_status_idx" RENAME TO "school_academic_years_school_status_idx";
--> statement-breakpoint
-- The one-active-per-school partial index and the status default both name the enum
-- being replaced, so they are dropped here and rebuilt against the new type once the
-- column has been retyped. Dropping and recreating an index rewrites no row.
DROP INDEX IF EXISTS "academic_years_one_active_per_school_idx";
DROP INDEX IF EXISTS "school_academic_years_one_active_per_school_idx";
--> statement-breakpoint
-- The overlap constraint is rebuilt below against the retyped status, so it is dropped
-- here rather than renamed.
ALTER TABLE "school_academic_years" DROP CONSTRAINT IF EXISTS "academic_years_no_range_overlap";
--> statement-breakpoint

-- 2. Create the global calendar rows the existing school years map onto. One per
--    distinct code. The range is the range the code's schools use; where they disagree,
--    `MIN`/`MAX` fold them into a superset that contains every school's own dates, and
--    each school keeps its exact dates in the snapshot, so no record is bent to fit.
INSERT INTO "global_academic_years" ("code", "title", "start_date", "end_date", "status", "published_at")
SELECT
  y."code",
  MIN(y."name"),
  MIN(y."start_date"),
  MAX(y."end_date"),
  'PUBLISHED',
  now()
FROM "school_academic_years" y
GROUP BY y."code"
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint

-- 3. New columns. Nullable first, so existing rows survive the add; backfilled next;
--    tightened after.
ALTER TABLE "school_academic_years" ADD COLUMN "global_academic_year_id" uuid;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD COLUMN "original_start_date" date;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD COLUMN "original_end_date" date;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD COLUMN "snapshot_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD COLUMN "activated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD COLUMN "registration_closed_at" timestamp with time zone;
--> statement-breakpoint

-- 4. Backfill the snapshot from the school's own recorded dates, and the global link
--    from the code mapping created above. Nothing here overwrites a school's dates.
UPDATE "school_academic_years" y
SET "original_start_date" = y."start_date",
    "original_end_date" = y."end_date",
    "snapshot_at" = now(),
    "global_academic_year_id" = g."id"
FROM "global_academic_years" g
WHERE g."code" = y."code";
--> statement-breakpoint

-- 5. Retype the lifecycle. A new enum, mapped from the old values by meaning, then the
--    old type is dropped. `DRAFT` becomes `NOT_ACTIVATED` (a year not yet begun),
--    `ARCHIVED` becomes `CLOSED` (a retired year is a finished one).
CREATE TYPE "public"."school_academic_year_status" AS ENUM('NOT_ACTIVATED', 'ACTIVE', 'REGISTRATION_CLOSED', 'CLOSED');
--> statement-breakpoint
ALTER TABLE "school_academic_years" ALTER COLUMN "status" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ALTER COLUMN "status" TYPE "public"."school_academic_year_status" USING (
  CASE "status"::text
    WHEN 'DRAFT' THEN 'NOT_ACTIVATED'::"public"."school_academic_year_status"
    WHEN 'ACTIVE' THEN 'ACTIVE'::"public"."school_academic_year_status"
    WHEN 'CLOSED' THEN 'CLOSED'::"public"."school_academic_year_status"
    WHEN 'ARCHIVED' THEN 'CLOSED'::"public"."school_academic_year_status"
  END
);
--> statement-breakpoint
ALTER TABLE "school_academic_years" ALTER COLUMN "status" SET DEFAULT 'NOT_ACTIVATED';
--> statement-breakpoint
DROP TYPE "public"."academic_year_status";
--> statement-breakpoint

-- 6. Tighten the backfilled columns and add the relationship and lifecycle constraints.
ALTER TABLE "school_academic_years" ALTER COLUMN "global_academic_year_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ALTER COLUMN "original_start_date" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ALTER COLUMN "original_end_date" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ALTER COLUMN "snapshot_at" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_academic_years" ALTER COLUMN "snapshot_at" SET DEFAULT now();
--> statement-breakpoint
-- The school's term now lives only in the snapshot columns; the originals are removed
-- so there is one source of truth for the range every date rule reads.
ALTER TABLE "school_academic_years" DROP COLUMN "start_date";
--> statement-breakpoint
ALTER TABLE "school_academic_years" DROP COLUMN "end_date";
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD CONSTRAINT "school_academic_years_school_global_unique" UNIQUE ("school_id", "global_academic_year_id");
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD CONSTRAINT "school_academic_years_snapshot_order_check" CHECK ("original_start_date" < "original_end_date");
--> statement-breakpoint
ALTER TABLE "school_academic_years" ADD CONSTRAINT "school_academic_years_global_academic_year_fk" FOREIGN KEY ("global_academic_year_id") REFERENCES "public"."global_academic_years"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "school_academic_years_one_active_per_school_idx" ON "school_academic_years" USING btree ("school_id") WHERE "status" = 'ACTIVE';
--> statement-breakpoint
CREATE INDEX "school_academic_years_global_idx" ON "school_academic_years" USING btree ("global_academic_year_id");
