-- Phase 7 amendment: an activity names the lesson it belongs to.
--
-- A classroom activity used to say *what kind* of thing happened (its category) but not
-- *which lesson* it happened in, so two activities in the same class on the same day were
-- indistinguishable beyond their titles. The lesson is the subject the class's timetable
-- assigns, so the column points at `subjects` rather than copying a name: renaming a
-- subject renames every lesson that names it, which is what a school expects.
--
-- Nullable, because activities written before the field existed have no lesson to name and
-- a backfill would have to invent one. The service requires a lesson on every new or edited
-- activity, and the form offers only the subjects the teacher's own timetable assigns to the
-- chosen class, so the null rows are a bounded, historical set rather than an ongoing
-- possibility.

ALTER TABLE "class_activities" ADD COLUMN "subject_id" uuid;
--> statement-breakpoint
ALTER TABLE "class_activities" ADD CONSTRAINT "class_activities_school_subject_fk" FOREIGN KEY ("school_id","subject_id") REFERENCES "public"."subjects"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "class_activities_school_subject_idx" ON "class_activities" USING btree ("school_id","subject_id");
