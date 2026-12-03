-- Student identity and enrollment are separated.
--
-- The `students` row stops being a school-owned record and becomes a person: it loses
-- `school_id`, its admission number, and its lifecycle status, and gains optional
-- `father_name` and `gender`. The identifiers that name a person across the platform
-- (the student number and the national ID) stay mandatory and platform-unique.
--
-- Everything school-specific moves to `enrollments`: the admission number (now unique per
-- school *and* school year) and the lifecycle status (`ACTIVE`/`WITHDRAWN`/`GRADUATED`/
-- `ARCHIVED`). The enrollment already carried school, school year, classroom, and grade,
-- so this completes the split rather than restructuring it.
--
-- No row is deleted. Each existing student's identity is copied into the new global row
-- (in place — the id does not change, so every enrollment, guardian link, attendance
-- record, and activity record keeps pointing at the same person), while the school-owned
-- values are copied onto that student's enrollment(s). A student with no enrollment at all
-- is a leftover with nowhere to move its admission number; the migration creates an
-- enrollment for it under its school's earliest school year so nothing is lost, marked
-- `ARCHIVED` because it is historical.

-- 0. The two composite (school_id, student_id) foreign keys are the objects depending on
--    `students_school_id_id_unique`, so they must go before that unique can be dropped.
--    Both are re-added as plain student FKs at the end of this file.
ALTER TABLE "enrollments" DROP CONSTRAINT IF EXISTS "enrollments_school_student_fk";
--> statement-breakpoint
ALTER TABLE "student_guardians" DROP CONSTRAINT IF EXISTS "student_guardians_school_student_fk";
--> statement-breakpoint

-- 1. Identity: drop the school link and status, rename the number, add optional details.
ALTER TABLE "students" DROP CONSTRAINT IF EXISTS "students_school_admission_unique";
--> statement-breakpoint
ALTER TABLE "students" DROP CONSTRAINT IF EXISTS "students_school_id_id_unique";
--> statement-breakpoint
DROP INDEX IF EXISTS "students_school_national_id_unique";
--> statement-breakpoint
DROP INDEX IF EXISTS "students_admission_number_unique";
--> statement-breakpoint
DROP INDEX IF EXISTS "students_school_status_name_idx";
--> statement-breakpoint
ALTER TABLE "students" RENAME COLUMN "admission_number" TO "student_number";
--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "father_name" varchar(100);
--> statement-breakpoint
CREATE TYPE "public"."student_gender" AS ENUM('MALE', 'FEMALE');
--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "gender" "public"."student_gender";
--> statement-breakpoint

-- 2. Enrollment takes the admission number and the lifecycle.
CREATE TYPE "public"."enrollment_status" AS ENUM('ACTIVE', 'WITHDRAWN', 'GRADUATED', 'ARCHIVED');
--> statement-breakpoint
ALTER TABLE "enrollments" ADD COLUMN "admission_number" varchar(64);
--> statement-breakpoint
-- The lifecycle column is retyped now, from the two-valued `record_status` to the new
-- four-valued enum, because the backfill below writes into it. Existing values map by
-- meaning and no row is dropped.
ALTER TABLE "enrollments" ALTER COLUMN "status" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "enrollments" ALTER COLUMN "status" TYPE "public"."enrollment_status" USING (
  CASE "status"::text
    WHEN 'ACTIVE' THEN 'ACTIVE'::"public"."enrollment_status"
    WHEN 'ARCHIVED' THEN 'ARCHIVED'::"public"."enrollment_status"
  END
);
--> statement-breakpoint
ALTER TABLE "enrollments" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
--> statement-breakpoint

-- A student with no enrollment has no row to carry its admission number. Give it one in
-- the school it belonged to, under that school's earliest school year and that year's
-- first class, so the number and the person survive. Marked ARCHIVED because it is a
-- historical leftover rather than a live registration.
INSERT INTO "enrollments" ("school_id", "student_id", "admission_number", "academic_year_id", "classroom_id", "start_date", "end_date", "status")
SELECT
  s."school_id",
  s."id",
  s."student_number",
  y."id",
  c."id",
  y."original_start_date",
  y."original_end_date",
  'ARCHIVED'
FROM "students" s
JOIN LATERAL (
  SELECT y."id", y."original_start_date", y."original_end_date"
  FROM "school_academic_years" y
  WHERE y."school_id" = s."school_id"
  ORDER BY y."original_start_date"
  LIMIT 1
) y ON TRUE
JOIN LATERAL (
  SELECT c."id" FROM "classrooms" c
  WHERE c."school_id" = s."school_id" AND c."academic_year_id" = y."id"
  ORDER BY c."code"
  LIMIT 1
) c ON TRUE
WHERE NOT EXISTS (SELECT 1 FROM "enrollments" e WHERE e."student_id" = s."id");
--> statement-breakpoint

-- Backfill every existing enrollment from its student's still-present school fields. Read
-- before the columns are dropped below.
UPDATE "enrollments" e
SET "admission_number" = s."student_number",
    -- The old `students.status` is the only lifecycle this data has ever had, so the
    -- enrollment inherits it. `record_status` only ever held ACTIVE/ARCHIVED.
    "status" = (CASE s."status"::text
      WHEN 'ACTIVE' THEN 'ACTIVE'
      WHEN 'WITHDRAWN' THEN 'WITHDRAWN'
      WHEN 'GRADUATED' THEN 'GRADUATED'
      WHEN 'ARCHIVED' THEN 'ARCHIVED'
    END)::"public"."enrollment_status"
FROM "students" s
WHERE s."id" = e."student_id";
--> statement-breakpoint

-- A student that had more than one enrollment keeps its number on each — the number was
-- unique per school before, so within one school this cannot conflict.
ALTER TABLE "enrollments" ALTER COLUMN "admission_number" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "enrollments" DROP CONSTRAINT IF EXISTS "enrollments_date_order_check";
--> statement-breakpoint

-- 3. Drop the superseded student columns and indexes, and the old enum.
ALTER TABLE "students" DROP COLUMN "school_id";
--> statement-breakpoint
ALTER TABLE "students" DROP COLUMN "status";
--> statement-breakpoint
DROP TYPE "public"."student_status";
--> statement-breakpoint
CREATE UNIQUE INDEX "students_student_number_unique" ON "students" USING btree ("student_number");
--> statement-breakpoint
CREATE INDEX "students_name_idx" ON "students" USING btree ("last_name", "first_name");
--> statement-breakpoint

-- 4. Enrollment constraints: the status check re-added against the new dates, the
--    admission number unique per school year, and the student FK now that the composite
--    same-school reference no longer exists.
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_date_order_check" CHECK ("end_date" is null or "start_date" < "end_date");
--> statement-breakpoint
-- Admission number is unique per school year. The predicate excludes archived rows so a
-- classroom transfer within a year can close a row and open the next one with the same
-- number: at no moment do two *current* rows in one year hold it.
CREATE UNIQUE INDEX "enrollments_school_year_admission_unique" ON "enrollments" USING btree ("school_id", "academic_year_id", "admission_number") WHERE "status" <> 'ARCHIVED';
--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint

-- 5. The guardian link named the student as a same-school composite; the person is global
--    now, so the student side is a plain FK while the guardian side stays school-owned.
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_student_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE restrict ON UPDATE no action;
