-- Phase 7 amendment: an exam's result is a score, and an outcome is now optional.
--
-- The amendment replaced the flat six-category vocabulary with three categories, each with
-- its own result shape: group work is a two-way status, homework a five-point quality, and
-- an exam a number from 0 to 20. The first two are still stored in `activity_records.outcome`;
-- the third needs somewhere to put the number, which is this column.
--
-- `outcome` was `NOT NULL`, which encoded the old assumption that every activity has an
-- outcome. It is dropped to nullable because an exam row has a score and no outcome, and a
-- whole-table rewrite to add a "not applicable" code would have stored a value the product
-- does not have. A participation or quality row still always carries an outcome — the
-- service refuses one that does not — so nullability is a fact about exams rather than a
-- loosening of the other two categories.
--
-- `score` is `numeric(4,2)`: every value the slider can produce (0.0 to 20.0 in half points)
-- is exact, and the scale leaves room for a finer step later without a type change. There is
-- deliberately no check constraint tying the pair to the category, because the category lives
-- on `class_activities` and a table check cannot read across tables; the pairing rule is
-- stated once in the service that reads both rows under the tenant.
--
-- Both changes are additive to the schema's meaning and rewrite no existing row. The three
-- demo activities and their six records were cleared separately, so no row written under the
-- old vocabulary survives to be misinterpreted.

ALTER TABLE "activity_records" ALTER COLUMN "outcome" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "activity_records" ADD COLUMN "score" numeric(4, 2);
--> statement-breakpoint
ALTER TABLE "activity_records" ADD CONSTRAINT "activity_records_score_range_check" CHECK ("score" is null or ("score" >= 0 and "score" <= 20));
