-- Platform-wide invariant: one running enrollment per student per global year.
--
-- The rule spans tables — an enrollment knows its school year, and the school year knows
-- its global year — so a unique index cannot state it. It is enforced here as a
-- constraint trigger, which is the strongest form the database can offer for a
-- cross-table rule: it runs for every INSERT and UPDATE of `enrollments`, whatever wrote
-- it, and it is DEFERRABLE INITIALLY DEFERRED so a single transaction can close one
-- enrollment and open its replacement without tripping mid-way.
--
-- The trigger is the authority. The services also take a per-(student, global-year)
-- advisory lock so a losing concurrent request waits and reports a sentence rather than
-- colliding with this trigger's error; see `src/features/students/enrollment-integrity.ts`.
--
-- The check refuses a *second* running enrollment in one global year. A closed row never
-- conflicts, which is exactly what makes the approved transfer workflow legal: the source
-- school closes with `TRANSFERRED`, and only then can the destination open its row.

CREATE OR REPLACE FUNCTION "public"."enforce_one_active_enrollment_per_global_year"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_global_year uuid;
  conflict_count integer;
BEGIN
  -- Only a running row can conflict; a closed one is history and always allowed.
  IF NEW."status" IS DISTINCT FROM 'ACTIVE' THEN
    RETURN NEW;
  END IF;

  SELECT "global_academic_year_id" INTO target_global_year
  FROM "public"."school_academic_years"
  WHERE "id" = NEW."academic_year_id" AND "school_id" = NEW."school_id";

  IF target_global_year IS NULL THEN
    -- The school-year foreign key already guarantees a match; this is defensive.
    RAISE EXCEPTION 'Enrollment year does not belong to its school.';
  END IF;

  SELECT count(*) INTO conflict_count
  FROM "public"."enrollments" e
  JOIN "public"."school_academic_years" y
    ON y."id" = e."academic_year_id" AND y."school_id" = e."school_id"
  WHERE e."student_id" = NEW."student_id"
    AND e."status" = 'ACTIVE'
    AND y."global_academic_year_id" = target_global_year
    AND e."id" <> NEW."id";

  IF conflict_count > 0 THEN
    RAISE EXCEPTION 'A student cannot have more than one active enrollment in the same global academic year.'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'enrollments_one_active_per_global_year';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- Drop first so the migration is safe to re-run against a database that already has it.
DROP TRIGGER IF EXISTS "enrollments_one_active_per_global_year" ON "public"."enrollments";
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "enrollments_one_active_per_global_year"
  AFTER INSERT OR UPDATE OF "status", "academic_year_id", "student_id" ON "public"."enrollments"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "public"."enforce_one_active_enrollment_per_global_year"();
