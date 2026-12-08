-- Phase 8: the notification outbox can be worked on.
--
-- Until now every row was written PENDING and stayed there: there was nothing to claim it.
-- A delivery worker needs two facts the row did not carry — who currently holds it, and why
-- a message was decided against — and one index that answers its own question.
--
-- Additive and non-destructive. No existing row is rewritten: `claimed_at` is null on every
-- row, which the new check accepts for each status except PROCESSING, and no row is
-- CANCELLED, so `cancel_reason` is null where the other new check requires it.

ALTER TABLE "notification_outbox" ADD COLUMN "claimed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "cancel_reason" varchar(32);
--> statement-breakpoint

-- A claim mark exists exactly while the row is being worked on.
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_claim_check" CHECK ((
  ("status" = 'PROCESSING' and "claimed_at" is not null)
  or ("status" <> 'PROCESSING' and "claimed_at" is null)
));
--> statement-breakpoint

-- A reason belongs to a cancellation and nothing else.
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_cancel_reason_check" CHECK ((
  ("status" = 'CANCELLED' and "cancel_reason" is not null)
  or ("status" <> 'CANCELLED' and "cancel_reason" is null)
));
--> statement-breakpoint

-- Claiming asks "which rows are due, in any school", so the index cannot lead with
-- `school_id`. The previous school-leading index cannot answer that question and is
-- replaced. `notification_outbox_created_idx` stays: the tenant pages still read one
-- school's history newest-first.
DROP INDEX IF EXISTS "notification_outbox_pending_idx";
--> statement-breakpoint
CREATE INDEX "notification_outbox_due_idx" ON "notification_outbox" USING btree ("status","next_attempt_at");
