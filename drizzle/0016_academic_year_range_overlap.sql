-- Academic years of one school must not overlap.
--
-- The rule the service already enforces is that two academic years of the same school
-- cannot share a date. Stating it here as an exclusion constraint is what makes it hold
-- under concurrency: the service's check is a read followed by a write, and two requests
-- can each read a consistent set and each write a row the other's read did not include.
-- The advisory lock the service takes around those writes closes that window inside this
-- application; this constraint closes it for every writer, including a migration, a
-- script, or a future service that forgets the lock.
--
-- The range is inclusive at both ends (`[]`), matching the product rule that a school is
-- in a year from its first day through its last: a year ending on a day another begins
-- still overlaps, because both claim that day.
--
-- `btree_gist` is what lets an equality on `school_id` sit beside a range operator in one
-- index; it was already created by the enrollments overlap migration, and the
-- `IF NOT EXISTS` keeps this migration runnable on a database that has not run that one.
--
-- A violation arrives as SQLSTATE 23P01 rather than 23505, and the service maps it to the
-- overlap sentence for the end-date field, so the administrator sees the rule they broke
-- instead of a generic failure if the two writers race past the lock timeout.

CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_no_range_overlap" EXCLUDE USING gist (
  "school_id" WITH =,
  daterange("start_date", "end_date", '[]') WITH &&
);
