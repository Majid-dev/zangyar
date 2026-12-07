-- Platform authority and school membership are mutually exclusive (ADR-003, ADR-064).
--
-- A person is an operator or a member of a school, not both: an operator administers
-- schools from outside, and a member works inside one. Until now that separation was a
-- convention — `platform_admins` and `school_memberships` were independent tables and
-- nothing stopped one account holding an active row in each.
--
-- The rule is stated once, here, as two constraint triggers. Every application path
-- already checks it before writing, which is what produces the sentence an operator
-- reads; the triggers are the guarantee for the paths that do not — a script, a manual
-- correction, a future service. A trigger cannot be skipped by forgetting to call it.
--
-- Triggers rather than a CHECK constraint because each side of the rule lives in a
-- different table, and CHECK sees only its own row.
--
-- Revoked and suspended rows are deliberately ignored: `platform_admins.revoked_at` is
-- how authority ends, and an inactive membership is history rather than access. An
-- operator who was once a teacher, or a former operator who later joined a school, is a
-- legitimate state and must not be refused.

-- One active grant per account; the table is already keyed by user id, so this only
-- removes the possibility of a second row for the same person.
CREATE UNIQUE INDEX IF NOT EXISTS "platform_admins_user_id_unique"
  ON "public"."platform_admins" ("user_id");
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_platform_admin_has_no_school"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."revoked_at" IS NOT NULL THEN
    -- Revocation is always allowed: it is how the conflict is resolved, not created.
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM "public"."school_memberships"
    WHERE "user_id" = NEW."user_id" AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'This account belongs to a school and cannot hold platform access.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "platform_admins_require_no_school" ON "public"."platform_admins";
--> statement-breakpoint
CREATE TRIGGER "platform_admins_require_no_school"
  BEFORE INSERT OR UPDATE OF "user_id", "revoked_at" ON "public"."platform_admins"
  FOR EACH ROW
  EXECUTE FUNCTION "public"."assert_platform_admin_has_no_school"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_school_member_is_not_platform_admin"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."status" <> 'ACTIVE' THEN
    -- A revoked or suspended membership grants nothing, so it cannot conflict.
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM "public"."platform_admins"
    WHERE "user_id" = NEW."user_id" AND "revoked_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'This account is a Platform Admin and cannot belong to a school.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "school_memberships_require_no_platform_admin" ON "public"."school_memberships";
--> statement-breakpoint
CREATE TRIGGER "school_memberships_require_no_platform_admin"
  BEFORE INSERT OR UPDATE OF "user_id", "status" ON "public"."school_memberships"
  FOR EACH ROW
  EXECUTE FUNCTION "public"."assert_school_member_is_not_platform_admin"();
