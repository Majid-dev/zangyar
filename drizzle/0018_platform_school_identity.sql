-- A school is an independent platform entity.
--
-- This migration gives the tenant root its own platform-level identifier, so a school
-- can be created, addressed, suspended, and archived without naming any user, and so
-- two schools cannot share the handle operators quote to each other.
--
-- The column is nullable and nothing is invented for existing rows. A code is an
-- operator's decision about their own school; a migration that filled it with a
-- generated value would either collide or leave the platform full of identifiers nobody
-- chose, and `db:seed:demo`'s slug is already a separate internal key. The partial
-- unique index enforces the rule for every school that has a code while leaving a
-- school without one outside the index entirely — a plain unique column would allow at
-- most one such school.
--
-- No table is rewritten, no row is deleted, and no membership is touched: schools,
-- memberships, users, and every school-owned record keep their ids and their data.

ALTER TABLE "schools" ADD COLUMN "code" varchar(32);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "schools_code_unique" ON "schools" USING btree ("code") WHERE "code" IS NOT NULL;
