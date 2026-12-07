-- Make the platform-wide active-enrollment rule concurrency-safe.
--
-- Migration `0025` added a constraint trigger for the cross-table rule. It is correct for
-- a single writer and for two statements in one transaction, but it is *not* safe under
-- concurrent COMMITs: a deferred constraint is checked in each transaction's own
-- snapshot, so two connections that insert a running row for the same student and commit
-- together each see the other's row as absent. A probe with two open transactions
-- reproduced exactly that — both committed, leaving two active enrollments.
--
-- The reliable primitive is a unique index, because Postgres serializes conflicting
-- unique-key insertions. The rule needs the *global* year, which lives one table away, so
-- this migration keeps a small copy on the enrollment — but only for running rows:
-- `active_global_year_id` holds the global year id while the row is `ACTIVE` and is NULL
-- once it is closed. A partial unique index on `(student_id, active_global_year_id)` then
-- says exactly "one running enrollment per student per global year", enforced by the
-- index rather than by any code path.
--
-- The column is maintained by a trigger so no caller can forget it, and the same trigger
-- keeps the two facts in step: an enrollment whose status or school year changes has its
-- copy recomputed. Closed rows store NULL, so they can never collide — which is what
-- makes the approved transfer legal: the source closes, its copy becomes NULL, and the
-- destination's row may take the key.

ALTER TABLE "public"."enrollments" ADD COLUMN IF NOT EXISTS "active_global_year_id" uuid;
--> statement-breakpoint

-- Backfill: only running rows carry a value. Every value is read from the enrollment's own
-- school year, never supplied by the caller.
UPDATE "public"."enrollments" e
SET "active_global_year_id" = y."global_academic_year_id"
FROM "public"."school_academic_years" y
WHERE y."id" = e."academic_year_id"
  AND y."school_id" = e."school_id"
  AND e."status" = 'ACTIVE';
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."sync_enrollment_active_global_year"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_global_year uuid;
BEGIN
  IF NEW."status" = 'ACTIVE' THEN
    SELECT "global_academic_year_id" INTO target_global_year
    FROM "public"."school_academic_years"
    WHERE "id" = NEW."academic_year_id" AND "school_id" = NEW."school_id";

    IF target_global_year IS NULL THEN
      RAISE EXCEPTION 'Enrollment year does not belong to its school.';
    END IF;

    NEW."active_global_year_id" := target_global_year;
  ELSE
    -- A closed enrollment is history: it must not hold the uniqueness key.
    NEW."active_global_year_id" := NULL;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "enrollments_sync_active_global_year" ON "public"."enrollments";
--> statement-breakpoint
CREATE TRIGGER "enrollments_sync_active_global_year"
  BEFORE INSERT OR UPDATE OF "status", "academic_year_id", "student_id" ON "public"."enrollments"
  FOR EACH ROW
  EXECUTE FUNCTION "public"."sync_enrollment_active_global_year"();
--> statement-breakpoint

-- The authority. A conflicting concurrent insert violates this index and its transaction
-- rolls back; there is no window in which two running rows both exist.
CREATE UNIQUE INDEX IF NOT EXISTS "enrollments_one_active_per_global_year_unique"
  ON "public"."enrollments" ("student_id", "active_global_year_id")
  WHERE "active_global_year_id" IS NOT NULL;
--> statement-breakpoint

-- 0025's deferred trigger was a second, weaker statement of the same rule. With the index
-- in place it would duplicate the refusal with a different error shape, so it is removed;
-- the index is the single source of truth.
DROP TRIGGER IF EXISTS "enrollments_one_active_per_global_year" ON "public"."enrollments";
--> statement-breakpoint
DROP FUNCTION IF EXISTS "public"."enforce_one_active_enrollment_per_global_year"();
