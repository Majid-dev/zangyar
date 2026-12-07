-- Phase 7.2: a student outcome says who last changed it.
--
-- `activity_records` already carried `recorded_by_membership_id`, which answers "who
-- marked this student" and is deliberately never rewritten by a correction, exactly as an
-- attendance record's recorder is kept. What it could not answer is "who last touched
-- this row": after an administrator corrected a teacher's outcome the row still named the
-- teacher as its only author, and the only record of the change was in `audit_logs`.
--
-- `updated_by_membership_id` is the missing half of that pair. It is written on creation
-- and on every correction, so the row itself can say it has moved since it was recorded;
-- the ordered history of what changed and from what value stays in the audit log, where
-- every correction event is already written.
--
-- The column is nullable and additive. A row written before this migration has no editor
-- beyond its recorder, which is true of it, so no existing row is rewritten.
--
-- The composite foreign key pins the editor to the school, so an outcome cannot name a
-- membership from another school as having changed it — the same guarantee the recorder
-- column already has.

ALTER TABLE "activity_records" ADD COLUMN "updated_by_membership_id" uuid;
--> statement-breakpoint
ALTER TABLE "activity_records" ADD CONSTRAINT "activity_records_school_editor_membership_fk" FOREIGN KEY ("school_id","updated_by_membership_id") REFERENCES "public"."school_memberships"("school_id","id") ON DELETE restrict ON UPDATE no action;
