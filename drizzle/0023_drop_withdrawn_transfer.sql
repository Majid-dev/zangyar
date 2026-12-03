-- The Phase 8 transfer workflow is withdrawn.
--
-- The reverted work had introduced one table and one enum that nothing earlier in the
-- domain depends on: `student_transfers` (a cross-school transfer request with a
-- decision lifecycle) and `transfer_status` (its `AWAITING_DECISION`/`ACCEPTED`/
-- `REJECTED` values). The code that read or wrote them is gone, no other table holds a
-- foreign key into them, and the deployed table held zero rows — so removing them
-- restores the Phase 7 shape without touching a single identity, enrollment, school,
-- academic-year, attendance, or audit row.
--
-- Deliberately *not* touched, because earlier phases own them:
--   * `enrollments.status` / `enrollment_closure_reason` (Phase 6) and their check;
--   * `enrollments_school_year_admission_unique` (Phase 5/6), whose predicate is what
--     lets a classroom transfer reuse an admission number;
--   * `enrollments_no_student_year_overlap` (Phase 5);
--   * `school_period_kind` (Phase 6 scheduling).
-- Everything above survives this migration unchanged.
--
-- The statements are written idempotently (`IF EXISTS`), because a database that never
-- applied the withdrawn migration — including every ephemeral test database built from
-- the committed history — has neither object and must still migrate cleanly.

DROP TABLE IF EXISTS "student_transfers";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."transfer_status";
