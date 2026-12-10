import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import process from "node:process";

import { Client } from "pg";
import { config } from "dotenv";

config({ path: ".env.local" });

const sourceUrl = process.env.DATABASE_URL;
if (!sourceUrl) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const temporaryDatabase = `zangyar_migration_${randomUUID().replaceAll("-", "")}`;
const adminUrl = new URL(sourceUrl);
adminUrl.pathname = "/postgres";

function quoteIdentifier(value) {
  return `\"${value.replaceAll('"', '\\"')}\"`;
}

const admin = new Client({ connectionString: adminUrl.toString() });
let created = false;
/** The inspection client, closed in `finally` so a failed assertion still frees the DB. */
let inspected = null;

try {
  await admin.connect();
  await admin.query(`CREATE DATABASE ${quoteIdentifier(temporaryDatabase)}`);
  created = true;

  const migrationUrl = new URL(sourceUrl);
  migrationUrl.pathname = `/${temporaryDatabase}`;
  const result = spawnSync("corepack", ["pnpm", "drizzle-kit", "migrate"], {
    env: { ...process.env, DATABASE_URL: migrationUrl.toString() },
    encoding: "utf8",
    shell: true,
  });
  const migrationOutput = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.replaceAll("\r", "\n");
  console.log(migrationOutput.split("\n").filter((line) => !line.includes("applying migrations")).join("\n").trim());

  if (result.status !== 0) {
    throw new Error(`drizzle-kit migrate failed with exit code ${result.status ?? 1}`);
  }

  const migrated = new Client({ connectionString: migrationUrl.toString() });
  inspected = migrated;
  await migrated.connect();
  const { rows } = await migrated.query(`
    select
      to_regclass('public."user"') as auth_user,
      to_regclass('public.session') as auth_session,
      to_regclass('public.schools') as schools,
      to_regclass('public.school_memberships') as memberships,
      to_regclass('public.school_settings') as school_settings,
      to_regclass('public.academic_years') as legacy_academic_years,
      to_regclass('public.school_academic_years') as school_academic_years,
      to_regclass('public.global_academic_years') as global_academic_years,
      to_regclass('public.classrooms') as classrooms,
      to_regclass('public.students') as students,
      to_regclass('public.school_periods') as school_periods,
      to_regclass('public.school_operating_days') as school_operating_days,
      to_regclass('public.timetable_entries') as timetable_entries,
      to_regclass('public.teacher_weekly_hour_requirements') as teacher_weekly_hour_requirements,
      to_regclass('public.guardians') as guardians,
      to_regclass('public.student_guardians') as student_guardians,
      to_regclass('public.enrollments') as enrollments,
      to_regclass('public.attendance_sessions') as attendance_sessions,
      to_regclass('public.attendance_records') as attendance_records,
      to_regclass('public.class_activities') as class_activities,
      to_regclass('public.activity_records') as activity_records,
      to_regclass('public.notification_outbox') as notification_outbox,
      to_regclass('public.audit_logs') as audit_logs,
      to_regclass('public.teacher_profiles') as teacher_profiles,
      to_regclass('public.teacher_registrations') as teacher_registrations,
      to_regclass('public.otp_challenges') as otp_challenges,
      to_regclass('public.platform_admins') as platform_admins
    `);
  // Enrollment lifecycle is two states plus a reason, and the pair is constrained:
  // an active row carries no reason and a closed row must. The old four-value enum is
  // gone, so a stale row can no longer use a value the application does not write.
  const enrollmentValues = new Set(
    (await migrated.query(`select unnest(enum_range(null::public.enrollment_status))::text as value`)).rows.map((row) => row.value),
  );
  for (const required of ["ACTIVE", "CLOSED"]) {
    if (!enrollmentValues.has(required)) throw new Error(`Clean migration omitted enrollment_status value: ${required}`);
  }
  for (const removed of ["WITHDRAWN", "GRADUATED", "ARCHIVED"]) {
    if (enrollmentValues.has(removed)) throw new Error(`Clean migration left the superseded enrollment_status value: ${removed}`);
  }
  const closureValues = new Set(
    (await migrated.query(`select unnest(enum_range(null::public.enrollment_closure_reason))::text as value`)).rows.map((row) => row.value),
  );
  for (const required of ["TRANSFERRED", "DROPPED_OUT", "GRADUATED", "CANCELLED", "COMPLETED"]) {
    if (!closureValues.has(required)) throw new Error(`Clean migration omitted enrollment_closure_reason value: ${required}`);
  }
  const closureCheck = await migrated.query(`
    select pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'public.enrollments'::regclass and conname = 'enrollments_closure_reason_check'
  `);
  if (!closureCheck.rows.length) throw new Error("Clean migration omitted the enrollment closure-reason check.");
  const closureColumns = await migrated.query(`
    select column_name, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'enrollments' and column_name = 'closure_reason'
  `);
  // Nullable because an active enrollment has no reason; the check enforces the pairing.
  if (closureColumns.rows[0]?.is_nullable !== "YES") throw new Error("Clean migration made enrollments.closure_reason mandatory.");
  const admissionIndex = await migrated.query(`
    select indexdef from pg_indexes where schemaname = 'public' and tablename = 'enrollments' and indexname = 'enrollments_school_year_admission_unique'
  `);
  if (!admissionIndex.rows[0]?.indexdef.includes("status <> 'CLOSED'")) {
    throw new Error("Clean migration left the admission index on the superseded status predicate.");
  }

  // The withdrawn Phase 8 transfer work must leave nothing behind: no transfer table, no
  // transfer enum, and no denormalized platform year on the enrollment. These are
  // asserted *absent* rather than present, because the rollback migrations drop them and
  // a fresh database never creates them.
  const transferTable = await migrated.query(`select to_regclass('public.student_transfers') as transfers`);
  if (transferTable.rows[0]?.transfers) throw new Error("Clean migration kept the withdrawn student_transfers table.");
  const transferType = await migrated.query(`select 1 from pg_type where typname = 'transfer_status'`);
  if (transferType.rows.length) throw new Error("Clean migration kept the withdrawn transfer_status enum.");
  const globalYearColumn = await migrated.query(`
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'enrollments' and column_name = 'global_academic_year_id'
  `);
  if (globalYearColumn.rows.length) throw new Error("Clean migration kept the withdrawn enrollments.global_academic_year_id column.");
  // The rollback's index is gone, but Phase 8 reintroduces an index of the same name over
  // a different, trigger-maintained column; that one is asserted present below.
  // The Phase 8 platform-wide invariant is a unique index over a trigger-maintained copy
  // of the global year. It must exist here or two schools can hold the same student active
  // in one global year.
  const activeYearIndex = await migrated.query(`
    select indexdef from pg_indexes
    where schemaname = 'public' and tablename = 'enrollments' and indexname = 'enrollments_one_active_per_global_year_unique'
  `);
  if (!activeYearIndex.rows[0]?.indexdef?.includes("active_global_year_id")) {
    throw new Error("Clean migration omitted the platform-wide one-active-enrollment index.");
  }
  const activeYearTrigger = await migrated.query(`
    select tgname from pg_trigger
    where tgrelid = 'public.enrollments'::regclass and tgname = 'enrollments_sync_active_global_year'
  `);
  if (!activeYearTrigger.rows.length) throw new Error("Clean migration omitted the active-global-year trigger.");
  const activeYearColumn = await migrated.query(`
    select is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'enrollments' and column_name = 'active_global_year_id'
  `);
  // Nullable because a closed row stores NULL, which is what lets history and transfers
  // coexist with the unique key.
  if (activeYearColumn.rows[0]?.is_nullable !== "YES") {
    throw new Error("Clean migration made enrollments.active_global_year_id mandatory.");
  }

  // The Phase 4 year link on the school year itself must survive: the rollback removes
  // the enrollment's copy, not the relationship.
  const schoolYearGlobal = await migrated.query(`
    select is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'school_academic_years' and column_name = 'global_academic_year_id'
  `);
  if (schoolYearGlobal.rows[0]?.is_nullable !== "NO") throw new Error("Clean migration lost school_academic_years.global_academic_year_id.");
  const compositeYearFk = await migrated.query(`
    select pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'public.enrollments'::regclass and conname = 'enrollments_school_academic_year_fk'
  `);
  if (!compositeYearFk.rows[0]?.def?.includes("FOREIGN KEY (school_id, academic_year_id)")) {
    throw new Error("Clean migration lost the Phase 4 enrollment year composite foreign key.");
  }

  const constraints = await migrated.query(`
    select conname from pg_constraint
    where conrelid = 'public.enrollments'::regclass
      and conname = 'enrollments_no_student_year_overlap'
  `);
  // A migration can apply "successfully" and still leave an object missing, so the
  // removed table is asserted absent as well as the new one present.
  const dropped = await migrated.query(`
    select
      to_regclass('public.teacher_invitations') as teacher_invitations,
      to_regclass('public.class_teachers') as class_teachers,
      to_regclass('public.attendance_session_kind') as attendance_session_kind,
      to_regclass('public.school_shifts') as school_shifts,
      to_regclass('public.school_shift_periods') as school_shift_periods,
      to_regclass('public.period_assignment_scope') as period_assignment_scope,
      to_regclass('public.timetable_rotation') as timetable_rotation
  `);
  // The approval states must exist as enum values, or every teacher insert fails.
  const enumValues = await migrated.query(`
    select unnest(enum_range(null::public.membership_status))::text as value
  `);
  const otpValues = await migrated.query(`
    select unnest(enum_range(null::public.otp_purpose))::text as value
  `);
  const columnRows = await migrated.query(`
    select table_name, column_name from information_schema.columns
    where table_schema = 'public' and table_name in ('attendance_sessions', 'school_periods', 'timetable_entries', 'classrooms')
  `);
  const columnsByTable = new Map();
  for (const row of columnRows.rows) {
    columnsByTable.set(row.table_name, [...(columnsByTable.get(row.table_name) ?? []), row.column_name]);
  }
  // The student identity columns are mandatory and platform-unique, which is the
  // shape this migration established: a nullable national ID or birth date and a
  // school-scoped national-ID index are all superseded.
  const studentColumns = await migrated.query(`
    select column_name, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'students'
  `);
  const studentNullability = new Map(studentColumns.rows.map((row) => [row.column_name, row.is_nullable]));
  const studentIndexes = await migrated.query(`select indexname from pg_indexes where schemaname = 'public' and tablename = 'students'`);
  const studentIndexNames = new Set(studentIndexes.rows.map((row) => row.indexname));

  // `academic_years` is now `school_academic_years`; the legacy name must be absent,
  // which is the other half of asserting the rename happened.
  if (rows[0].legacy_academic_years !== null) {
    throw new Error("Clean migration left the legacy academic_years table behind.");
  }
  const missing = Object.entries(rows[0])
    .filter(([name]) => name !== "legacy_academic_years")
    .filter(([, value]) => value === null)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`Clean migration omitted tables: ${missing.join(", ")}`);
  }
  if (constraints.rows.length !== 1) {
    throw new Error("Clean migration omitted enrollment overlap constraint.");
  }
  if (dropped.rows[0].teacher_invitations !== null) {
    throw new Error("Clean migration did not drop teacher_invitations.");
  }
  if (dropped.rows[0].class_teachers !== null) {
    throw new Error("Clean migration did not drop class_teachers.");
  }
  if (dropped.rows[0].attendance_session_kind !== null) {
    throw new Error("Clean migration did not drop the attendance_session_kind enum.");
  }
  if (dropped.rows[0].school_shifts !== null || dropped.rows[0].school_shift_periods !== null) {
    throw new Error("Clean migration did not drop the per-shift tables.");
  }
  if (dropped.rows[0].period_assignment_scope !== null || dropped.rows[0].timetable_rotation !== null) {
    throw new Error("Clean migration did not drop the per-assignment scope and rotation enums.");
  }
  // Checked per table, because the two disagree on purpose: a period has no hour
  // count (the assignment does) and no kind or label at all.
  const timetableColumns = new Set(columnsByTable.get("timetable_entries") ?? []);
  for (const required of ["hour_index", "period_id", "teacher_membership_id"]) {
    if (!timetableColumns.has(required)) {
      throw new Error(`Clean migration omitted timetable_entries column: ${required}`);
    }
  }
  // The scope, the hours, and the second teacher are the shape this migration
  // replaced: an assignment is one hour now, so it states its hour and nothing
  // about how much of the period it takes.
  for (const removed of ["shift_id", "scope", "hour_count", "primary_teacher_membership_id", "partner_teacher_membership_id", "rotation", "rotation_base_date"]) {
    if (timetableColumns.has(removed)) {
      throw new Error(`Clean migration left timetable_entries.${removed} behind.`);
    }
  }
  // A class names no teacher of its own any more; its teachers are its hours.
  const classroomColumns = new Set(columnsByTable.get("classrooms") ?? []);
  if (classroomColumns.has("homeroom_teacher_membership_id")) {
    throw new Error("Clean migration left classrooms.homeroom_teacher_membership_id behind.");
  }
  const periodColumns = new Set(columnsByTable.get("school_periods") ?? []);
  for (const removed of ["kind", "label", "hour_count", "shift_id"]) {
    if (periodColumns.has(removed)) {
      throw new Error(`Clean migration left school_periods.${removed} behind.`);
    }
  }
  // A period carries both shifts' times, so a rotating school can run a different
  // schedule in the afternoon; the opening pair stays required.
  for (const required of ["start_time", "end_time", "afternoon_start_time", "afternoon_end_time"]) {
    if (!periodColumns.has(required)) {
      throw new Error(`Clean migration omitted school_periods column: ${required}`);
    }
  }
  // Phase 7: an activity records when and by whom it was archived, and the school has one
  // activity-notification switch beside the attendance toggles.
  const activityColumns = await migrated.query(`
    select column_name, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'class_activities'
  `);
  const activityColumnNames = new Set(activityColumns.rows.map((row) => row.column_name));
  for (const required of ["archived_at", "archived_by_membership_id", "updated_by_membership_id", "subject_id"]) {
    if (!activityColumnNames.has(required)) {
      throw new Error(`Clean migration omitted class_activities column: ${required}`);
    }
  }
  // The lesson must be pinned to the same school, so a subject from another tenant cannot
  // be named as this activity's lesson.
  const lessonFk = await migrated.query(`
    select conname from pg_constraint
    where conrelid = 'public.class_activities'::regclass and conname = 'class_activities_school_subject_fk'
  `);
  if (lessonFk.rows.length !== 1) {
    throw new Error("Clean migration omitted the class_activities lesson foreign key.");
  }
  const activityRecordColumns = await migrated.query(`
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'activity_records'
  `);
  const activityRecordColumnNames = new Set(activityRecordColumns.rows.map((row) => row.column_name));
  for (const required of ["recorded_by_membership_id", "updated_by_membership_id", "outcome", "score"]) {
    if (!activityRecordColumnNames.has(required)) {
      throw new Error(`Clean migration omitted activity_records column: ${required}`);
    }
  }
  // An exam stores a score and no outcome code, so `outcome` must be nullable and the score
  // bounded by the 0..20 check the amendment added.
  const outcomeNullable = await migrated.query(`
    select is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'activity_records' and column_name = 'outcome'
  `);
  if (outcomeNullable.rows[0]?.is_nullable !== 'YES') {
    throw new Error("activity_records.outcome is not nullable, so an exam result cannot be stored.");
  }
  const scoreCheck = await migrated.query(`
    select conname from pg_constraint
    where conrelid = 'public.activity_records'::regclass and conname = 'activity_records_score_range_check'
  `);
  if (scoreCheck.rows.length !== 1) {
    throw new Error("Clean migration omitted the activity_records score range check.");
  }
  // One outcome per student per activity is the rule the bulk upsert depends on, so the
  // clean database must carry the unique constraint that enforces it under concurrency.
  const outcomeUnique = await migrated.query(`
    select conname from pg_constraint
    where conrelid = 'public.activity_records'::regclass and conname = 'activity_records_activity_enrollment_unique'
  `);
  if (outcomeUnique.rows.length !== 1) {
    throw new Error("Clean migration omitted the activity_records activity/enrollment uniqueness rule.");
  }
  const activityCheck = await migrated.query(`
    select conname from pg_constraint
    where conrelid = 'public.class_activities'::regclass and conname = 'class_activities_archive_pair_check'
  `);
  if (activityCheck.rows.length !== 1) {
    throw new Error("Clean migration omitted the class_activities archive-pair constraint.");
  }
  const activityIndex = await migrated.query(`
    select indexname from pg_indexes
    where schemaname = 'public' and tablename = 'class_activities' and indexname = 'class_activities_school_year_status_date_idx'
  `);
  if (activityIndex.rows.length !== 1) {
    throw new Error("Clean migration omitted the class_activities year/status index.");
  }
  const activityNotify = await migrated.query(`
    select column_name, column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'school_settings' and column_name = 'notify_on_activity'
  `);
  if (activityNotify.rows.length !== 1) {
    throw new Error("Clean migration omitted school_settings.notify_on_activity.");
  }
  if (!String(activityNotify.rows[0].column_default).startsWith("false")) {
    throw new Error("Clean migration gave school_settings.notify_on_activity a non-false default.");
  }
  const phaseSixColumnNames = new Set(columnsByTable.get("attendance_sessions") ?? []);
  for (const required of ["period_id", "teacher_membership_id", "submission_deadline_at", "applicable_shift"]) {
    if (!phaseSixColumnNames.has(required)) {
      throw new Error(`Clean migration omitted attendance_sessions column: ${required}`);
    }
  }
  // The session is keyed on the period, not on one of its hours: the hour-level
  // columns and the session-kind enum are all shapes this migration replaced.
  for (const removed of ["session_kind", "timetable_entry_id", "subject_id"]) {
    if (phaseSixColumnNames.has(removed)) {
      throw new Error(`Clean migration left attendance_sessions.${removed} behind.`);
    }
  }
  const membershipValues = new Set(enumValues.rows.map((row) => row.value));
  for (const required of ["ACTIVE", "SUSPENDED", "REVOKED", "PENDING_ADMIN_APPROVAL", "REJECTED"]) {
    if (!membershipValues.has(required)) {
      throw new Error(`Clean migration omitted membership_status value: ${required}`);
    }
  }
  const purposeValues = new Set(otpValues.rows.map((row) => row.value));
  if (!purposeValues.has("TEACHER_REGISTRATION")) {
    throw new Error("Clean migration omitted otp_purpose value: TEACHER_REGISTRATION");
  }
  // A student's number and national ID identify them platform-wide, so both
  // columns are mandatory and carry a global unique index. The school-scoped
  // national-ID index is gone, subsumed by the global one.
  for (const required of ["national_id", "birth_date"]) {
    if (studentNullability.get(required) !== "NO") {
      throw new Error(`Clean migration left students.${required} nullable.`);
    }
  }
  // The student identity is global now: the person's identifiers are platform-unique,
  // the school-scoped admission index is gone (admission numbers live on enrollment), and
  // the school/status columns are gone with the school ownership they described.
  for (const required of ["students_student_number_unique", "students_national_id_unique"]) {
    if (!studentIndexNames.has(required)) {
      throw new Error(`Clean migration omitted student index: ${required}`);
    }
  }
  for (const removed of ["students_admission_number_unique", "students_school_admission_unique", "students_school_national_id_unique", "students_school_id_id_unique", "students_school_status_name_idx"]) {
    if (studentIndexNames.has(removed)) {
      throw new Error(`Clean migration left the superseded student index: ${removed}`);
    }
  }
  for (const removed of ["school_id", "status", "admission_number"]) {
    if (studentNullability.has(removed)) {
      throw new Error(`Clean migration left students.${removed} behind.`);
    }
  }
  for (const required of ["student_number", "father_name", "gender"]) {
    if (!studentNullability.has(required)) {
      throw new Error(`Clean migration omitted students.${required}.`);
    }
  }
  if (studentNullability.get("student_number") !== "NO") {
    throw new Error("Clean migration left students.student_number nullable.");
  }
  // Optional identity details must be nullable, so a person without them stays valid.
  for (const optional of ["father_name", "gender"]) {
    if (studentNullability.get(optional) !== "YES") {
      throw new Error(`Clean migration made students.${optional} mandatory.`);
    }
  }

  // A school carries a platform code, unique when present, on top of the slug the
  // seed keys on. The column is nullable by design so a migration never invents an
  // identifier for an existing school.
  const schoolColumns = await migrated.query(`
    select column_name, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'schools'
  `);
  const schoolNullability = new Map(schoolColumns.rows.map((row) => [row.column_name, row.is_nullable]));
  if (schoolNullability.get("code") !== "YES") {
    throw new Error("Clean migration did not add a nullable schools.code.");
  }
  if (!(await migrated.query(`select indexname from pg_indexes where schemaname = 'public' and tablename = 'schools' and indexname = 'schools_code_unique'`)).rows.length) {
    throw new Error("Clean migration omitted the schools_code_unique index.");
  }

  // Phase 9.5: content redaction is marked on the row itself, and its batch query has a
  // partial index that only ever holds rows still awaiting redaction.
  const redactionColumns = await migrated.query(`
    select column_name, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'notification_outbox' and column_name = 'redacted_at'
  `);
  if (redactionColumns.rows.length !== 1) {
    throw new Error("Clean migration omitted notification_outbox.redacted_at.");
  }
  if (redactionColumns.rows[0].is_nullable !== "YES") {
    // Every existing row predates the policy, so the column must accept null or the
    // migration would have had to invent a redaction time for rows that have content.
    throw new Error("Clean migration made notification_outbox.redacted_at mandatory.");
  }
  const redactionIndex = await migrated.query(`
    select indexdef from pg_indexes
    where schemaname = 'public' and tablename = 'notification_outbox' and indexname = 'notification_outbox_redaction_idx'
  `);
  if (redactionIndex.rows.length !== 1) {
    throw new Error("Clean migration omitted the notification_outbox redaction index.");
  }
  if (!String(redactionIndex.rows[0].indexdef).includes("WHERE")) {
    throw new Error("The notification_outbox redaction index must be partial.");
  }
  await migrated.end();

  console.log(`Clean migration passed in database ${temporaryDatabase}.`);
} finally {
  // The inspection connection is closed before the drop, in every path: an open client
  // would make `DROP DATABASE` fail with "being accessed by other users" and mask the
  // assertion that actually failed.
  if (inspected) await inspected.end().catch(() => {});
  if (created) {
    await admin.query(`DROP DATABASE ${quoteIdentifier(temporaryDatabase)}`);
  }
  await admin.end();
}

