-- Global academic years: the platform's calendar, defined once.
--
-- This migration is purely additive. It creates one new enum and one new table; it does
-- not read, rewrite, move, merge, or delete any existing row. In particular the
-- school-owned `academic_years` table and everything that references it are untouched:
-- classrooms, timetable entries, enrollments, attendance sessions, class activities, and
-- teacher weekly hours keep pointing at the same school rows they point at today, because
-- the `school_academic_years` relationship that will re-home them does not exist yet.
--
-- No school year is promoted into a global year here. That mapping is the conflict
-- audit's job and requires a human decision wherever schools disagree on a code's dates,
-- so it is a separate, explicit step rather than a side effect of applying this file.
--
-- The table carries no `schoolId`: a global year is not a tenant-owned record. Its code
-- is unique platform-wide, and the paired check constraints keep the lifecycle honest —
-- dates must be ordered, and `published_at` exists exactly when the year has left draft.

CREATE TYPE "public"."global_academic_year_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');
--> statement-breakpoint
CREATE TABLE "global_academic_years" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(32) NOT NULL,
	"title" varchar(120) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"status" "global_academic_year_status" DEFAULT 'DRAFT' NOT NULL,
	"published_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "global_academic_years_code_unique" UNIQUE("code"),
	CONSTRAINT "global_academic_years_date_order_check" CHECK ("start_date" < "end_date"),
	CONSTRAINT "global_academic_years_published_at_check" CHECK (
		("status" = 'DRAFT' and "published_at" is null)
		or ("status" <> 'DRAFT' and "published_at" is not null)
	)
);
--> statement-breakpoint
CREATE INDEX "global_academic_years_status_idx" ON "global_academic_years" USING btree ("status","start_date");
