-- Phase 8.4: attempt history, re-send linkage, and a system actor in the audit trail.
--
-- Three additive changes, each closing a gap the delivery work exposed:
--
-- 1. `notification_logs` existed since Phase 6 and nothing ever wrote to it. The processor
--    now records one row per provider call, and needs an attempt number so history can be
--    ordered under concurrency and so a retried write of the same attempt cannot duplicate
--    itself. The unique key is what makes that guarantee a database fact rather than a
--    convention in the worker.
-- 2. `notification_outbox.resend_of_id` links a manual re-send to the notification it
--    repeats. The original is never mutated; the link is how "at whose request, and how
--    many times" stays answerable.
-- 3. `audit_logs.actor_user_id` was NOT NULL, so the processor could not record a single
--    business event: expiry and delivery happen with no signed-in person. A nullable actor
--    plus a named `system_actor` gives a worker its own identity instead of borrowing one.
--
-- Additive: no existing row is rewritten. Every `notification_logs` row predating this
-- migration is impossible (nothing wrote to the table), so the new NOT NULL attempt number
-- needs no backfill; on a database that somehow held rows, the DEFAULT 1 covers them and
-- the unique key rejects a duplicate pair rather than silently merging them.

ALTER TABLE "notification_outbox" ADD COLUMN "resend_of_id" uuid;
--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_resend_not_self_check" CHECK ("resend_of_id" is null or "resend_of_id" <> "id");
--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_school_resend_fk" FOREIGN KEY ("school_id","resend_of_id") REFERENCES "public"."notification_outbox"("school_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "notification_logs" ADD COLUMN "attempt_number" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_attempt_number_check" CHECK ("attempt_number" >= 1);
--> statement-breakpoint
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_attempt_unique" UNIQUE ("school_id","notification_outbox_id","attempt_number");
--> statement-breakpoint

ALTER TABLE "audit_logs" ALTER COLUMN "actor_user_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "system_actor" varchar(64);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_check" CHECK ((
  ("actor_user_id" is not null and "system_actor" is null)
  or ("actor_user_id" is null and "system_actor" is not null)
));
