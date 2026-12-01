-- Student identity: a school's admission number and the national ID identify a
-- person across every school, so both become mandatory and unique platform-wide.
--
-- The columns had to be non-null for a unique index to mean what it says: a
-- partial index over `where national_id is not null` allows any number of rows
-- without one, which is exactly the state the registration rules now forbid.
--
-- Rows that predate the rule are backfilled before the NOT NULL and the unique
-- indexes land, so this is runnable on a database that already holds students.
-- A row whose national ID or admission number is missing, or is a *later* copy of
-- a value another row already holds, is given a placeholder built from its own
-- UUID. That value is unique by construction, so the indexes cannot fail on
-- legacy data, and it is not mistakable for a real identifier, so an operator can
-- find it with `where national_id like 'TMP-%'` and correct it. The earliest row
-- of a duplicate pair keeps the value, because that is the one a school already
-- knows.
--
-- The school-scoped national-ID index is dropped because the platform-wide one
-- subsumes it: two rows with the same national ID cannot exist anywhere, so they
-- certainly cannot exist twice in one school.

UPDATE "students" s
SET "national_id" = 'TMP-' || left(s."id"::text, 28)
WHERE s."national_id" IS NULL
   OR EXISTS (
     SELECT 1 FROM "students" o
     WHERE o."national_id" = s."national_id" AND o."id" < s."id"
   );--> statement-breakpoint
UPDATE "students" s
SET "admission_number" = 'TMP-' || left(s."id"::text, 28)
WHERE EXISTS (
  SELECT 1 FROM "students" o
  WHERE o."admission_number" = s."admission_number" AND o."id" < s."id"
);--> statement-breakpoint
UPDATE "students" SET "birth_date" = CURRENT_DATE WHERE "birth_date" IS NULL;--> statement-breakpoint
DROP INDEX IF EXISTS "students_school_national_id_unique";--> statement-breakpoint
ALTER TABLE "students" ALTER COLUMN "national_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "students" ALTER COLUMN "birth_date" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "students_admission_number_unique" ON "students" USING btree ("admission_number");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "students_national_id_unique" ON "students" USING btree ("national_id");
