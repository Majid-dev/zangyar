-- Phase 7: classroom activities become operational, and archived becomes a dated fact.
--
-- `class_activities` and `activity_records` have existed since the initial schema but
-- nothing wrote them. This migration prepares the activity row for the workflow the
-- product now defines; it adds no table and renames nothing.
--
-- Archiving is soft and reversible, so it needs to say *when* and *by whom*. The previous
-- shape carried only `status`, which could tell an archived activity from an active one
-- but not when it was retired or who retired it — and a restored activity then had no
-- record that it had ever been archived. Two columns answer that, and the check
-- constraint holds them and `status` together: an archived row must carry both, an active
-- row must carry neither. A half-written pair is refused by the database rather than
-- discovered later as a row that disagrees with itself.
--
-- `updated_by_membership_id` is separate from `created_by_membership_id` on purpose: an
-- administrator correcting a teacher's activity must not erase the fact that the teacher
-- created it, and "who last edited this activity" is a question about the activity's own
-- fields — outcomes already carry their own recorder.
--
-- All three columns are nullable and no existing row is rewritten. The activity tables
-- are empty in every product flow before this phase, but a database that already holds
-- rows (a development seed, a manual insert) keeps them untouched: their `status` is
-- `ACTIVE`, which the check accepts with both new pairs null.
--
-- `school_settings.notify_on_activity` is the one school-wide switch for activity
-- notifications, added beside the attendance toggles rather than folded into them. It
-- defaults to false, so enabling a school's attendance SMS changes nothing about
-- activities, and no existing school begins sending activity messages because of this
-- migration. The setting gates outbox intent only; delivery remains the worker's job.

ALTER TABLE "class_activities" ADD COLUMN "archived_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "class_activities" ADD COLUMN "archived_by_membership_id" uuid;
--> statement-breakpoint
ALTER TABLE "class_activities" ADD COLUMN "updated_by_membership_id" uuid;
--> statement-breakpoint
ALTER TABLE "class_activities" ADD CONSTRAINT "class_activities_archive_pair_check" CHECK ((
    ("class_activities"."status" = 'ARCHIVED' and "class_activities"."archived_at" is not null and "class_activities"."archived_by_membership_id" is not null)
    or ("class_activities"."status" = 'ACTIVE' and "class_activities"."archived_at" is null and "class_activities"."archived_by_membership_id" is null)
  ));
--> statement-breakpoint
ALTER TABLE "class_activities" ADD CONSTRAINT "class_activities_school_archiver_membership_fk" FOREIGN KEY ("school_id","archived_by_membership_id") REFERENCES "public"."school_memberships"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_activities" ADD CONSTRAINT "class_activities_school_editor_membership_fk" FOREIGN KEY ("school_id","updated_by_membership_id") REFERENCES "public"."school_memberships"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "class_activities_school_year_status_date_idx" ON "class_activities" USING btree ("school_id","academic_year_id","status","activity_date");
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "notify_on_activity" boolean DEFAULT false NOT NULL;
