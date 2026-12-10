-- Phase 9.5: notification content redaction.
--
-- Delivery history keeps everything that explains what happened, but the message body and
-- the recipient's full number are personal content that no longer serves a purpose once the
-- message has been terminal for the retention window. This column records when that content
-- was replaced, so the cleanup is idempotent and an operator can tell a redacted row from one
-- that simply had no message.
--
-- Additive and nullable: every existing row predates the policy and keeps its content until
-- the first cleanup run reaches it, which is what the 30-day window is measured from.
--
-- Not `updated_at`: that column moves on every claim, retry, and result, so it cannot say
-- whether the content is still there.

ALTER TABLE "notification_outbox" ADD COLUMN "redacted_at" timestamp with time zone;
--> statement-breakpoint

-- The cleanup's own question — terminal rows whose content is still present, oldest first.
-- Partial so the index stays small: it only ever holds rows still awaiting redaction.
CREATE INDEX "notification_outbox_redaction_idx" ON "notification_outbox" USING btree ("processed_at")
  WHERE "redacted_at" is null AND "status" in ('SENT', 'FAILED', 'CANCELLED');
