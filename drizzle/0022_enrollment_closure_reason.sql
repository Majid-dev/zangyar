-- Enrollment lifecycle becomes two states plus a separate closure reason.
--
-- `enrollments.status` narrows from `ACTIVE`/`WITHDRAWN`/`GRADUATED`/`ARCHIVED` to
-- `ACTIVE`/`CLOSED`, and a new `enrollment_closure_reason` column says why a row ended.
-- The richer old values were four half-reasons folded into one column; the new pair keeps
-- "did it end" and "why did it end" as separate facts, which is what the closure reasons
-- are asked for by name.
--
-- No row is deleted. Every existing value maps by meaning:
--   ACTIVE    -> status ACTIVE,  reason NULL
--   WITHDRAWN -> status CLOSED,  reason DROPPED_OUT
--   GRADUATED -> status CLOSED,  reason GRADUATED
--   ARCHIVED  -> status CLOSED,  reason COMPLETED
-- `ARCHIVED` was what a closed academic year wrote on the enrollments it ended, and what
-- a classroom transfer wrote on the row it superseded. The year's close is `COMPLETED`:
-- the enrollment ran to the end of its year. That is the dominant case, and mapping it to
-- a departure would mislabel every normal year rollover. (A transferred-out row that was
-- archived before this migration is indistinguishable from a completed one in the stored
-- data, so it becomes `COMPLETED`; from now on transfers record `CANCELLED` explicitly.)

ALTER TYPE "public"."enrollment_status" RENAME TO "enrollment_status_old";
--> statement-breakpoint
CREATE TYPE "public"."enrollment_status" AS ENUM('ACTIVE', 'CLOSED');
--> statement-breakpoint
CREATE TYPE "public"."enrollment_closure_reason" AS ENUM('TRANSFERRED', 'DROPPED_OUT', 'GRADUATED', 'CANCELLED', 'COMPLETED');
--> statement-breakpoint

ALTER TABLE "enrollments" ADD COLUMN "closure_reason" "public"."enrollment_closure_reason";
--> statement-breakpoint

-- The admission-number index's partial predicate compares `status` against the old
-- enum's value. PostgreSQL re-evaluates that predicate while retyping the column and
-- cannot compare the two enum types, so the index is dropped before the retype and
-- rebuilt against the new vocabulary below.
DROP INDEX IF EXISTS "enrollments_school_year_admission_unique";
--> statement-breakpoint

-- The closure reason is written first, from the old status, because the mapping is the
-- only place the old vocabulary still exists. Then the status is retyped, and only then
-- is the old type dropped.
UPDATE "enrollments" SET
  "closure_reason" = (CASE "status"::text
    WHEN 'WITHDRAWN' THEN 'DROPPED_OUT'
    WHEN 'GRADUATED' THEN 'GRADUATED'
    WHEN 'ARCHIVED' THEN 'COMPLETED'
  END)::"public"."enrollment_closure_reason";
--> statement-breakpoint

ALTER TABLE "enrollments" ALTER COLUMN "status" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "enrollments" ALTER COLUMN "status" TYPE "public"."enrollment_status" USING (
  CASE "status"::text
    WHEN 'ACTIVE' THEN 'ACTIVE'::"public"."enrollment_status"
    ELSE 'CLOSED'::"public"."enrollment_status"
  END
);
--> statement-breakpoint
ALTER TABLE "enrollments" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
--> statement-breakpoint
DROP TYPE "public"."enrollment_status_old";
--> statement-breakpoint

-- Status and reason are one decision; the database refuses a row that carries only half
-- of it. Existing rows all satisfy this by construction of the mapping above.
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_closure_reason_check" CHECK (
  ("status" = 'ACTIVE' and "closure_reason" is null)
  or ("status" = 'CLOSED' and "closure_reason" is not null)
);
--> statement-breakpoint

-- The admission-number index excluded archived rows; the state it now excludes is
-- CLOSED. A classroom transfer still reuses the number, because the row it supersedes is
-- CLOSED at the moment the replacement is inserted in the same transaction.
CREATE UNIQUE INDEX "enrollments_school_year_admission_unique" ON "enrollments" USING btree ("school_id", "academic_year_id", "admission_number") WHERE "status" <> 'CLOSED';
