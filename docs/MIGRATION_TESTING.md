# Database migration testing

The repository includes migration validation scripts for the current Drizzle schema. They are development verification helpers, not a replacement for a production migration workflow.

## Clean migration

Run `corepack pnpm db:test-clean`.

The script creates an ephemeral PostgreSQL database, applies the committed Drizzle migrations, verifies the Better Auth, school, membership, academic-year, classroom, shift, period, operating-day, timetable, and teacher-hour tables, asserts that the superseded `class_teachers` table, the `attendance_session_kind` enum, and the per-assignment `period_assignment_scope` and `timetable_rotation` enums are gone, that the hour-slot timetable columns exist while `scope`, `hour_count`, the partner teacher, the rotation, and the classroom's homeroom teacher are gone, that the attendance session is keyed on the period rather than the timetable hour, and that a period carries both shifts' times (`afternoon_start_time`, `afternoon_end_time`) alongside the opening pair. Migration `0018_platform_school_identity` adds `schools.code` and the partial unique index `schools_code_unique` without rewriting, deleting, or backfilling any row; existing schools keep their ids, memberships, and school-owned data, and their `code` stays null until an operator supplies one. It then drops the temporary database. The configured `DATABASE_URL` is used only to connect to PostgreSQL and is not modified.

## Authentication, demo seed, and tenant isolation

Run `corepack pnpm test:integration:auth`.

This command creates an isolated ephemeral database, applies migrations, and runs the persisted authentication suites: the mobile login boundary, demo tenant seed and its idempotency, and demo tenant isolation and role boundaries. It then drops the temporary database. Suites run without file parallelism because they share the demo tenant rows.

The persisted suites verify that a repeat seed creates no duplicate school, account, or membership and leaves the password hash and profile values unchanged; that the stored password is hashed; that mobile sign-in succeeds, an unknown mobile and a wrong password return the same status, and a non-Iranian number is rejected; that OTP delivery endpoints are unreachable; that a School Admin cannot grant platform access; and that revoked or suspended membership is denied.

## Phase 4 persisted integration tests

Run `corepack pnpm test:integration:phase4`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted school and academic-management tests, then drops the database. It verifies tenant-scoped school configuration, academic-year lifecycle, grade/subject/classroom creation, teacher assignment, audit events, and role rejection.

Do not run persisted integration tests directly against a shared development database. Use isolated wrapper commands so test records cannot affect local data.

## Phase 5 persisted integration tests

Run `corepack pnpm test:integration:phase5`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted student, guardian, cross-tenant, enrollment-transfer, and overlap tests, then drops the temporary database. It verifies school-local student and guardian records, relationship safety, and effective-dated enrollment history.

## Phase 6 persisted integration tests
Run `corepack pnpm test:integration:phase6`.

This command creates an isolated ephemeral database, applies migrations, runs persisted attendance tests, then drops the temporary database. It verifies per-period session and record persistence (a class registers each period once a date, and a split period is one register rather than two), school notification policy evaluation, eligible guardian filtering, recipient/policy snapshots naming the lesson, pending outbox intent, same-status idempotency, the school's submission window, refusal of a non-operating weekday, refusal of a date whose weekday the period is not scheduled on, refusal of a period from another school, that a split period alternates its responsible teacher week by week from the academic year's start date and refuses the other teacher in a week that is not theirs, and that alternating responsibility leaves each teacher's assigned hours unchanged. It also verifies that a rotating school's submission deadline is measured from the period's end time in the shift the date falls in — the afternoon schedule in an afternoon week, the morning schedule in a morning one. SMS delivery, retries, and provider logs are covered by the Phase 8 suite below.

## Database integrity and concurrency tests

Run `corepack pnpm test:integration:integrity` (45 cases).

Two suites that go around the services on purpose: they execute the statement PostgreSQL would
receive and assert the database's own answer, so bypassing the application is the point rather than
an accident.

- `database-integrity.integration.test.ts` (21 cases) — every CHECK on `notification_outbox` and
  `notification_logs` exercised in both directions (a PROCESSING row without a claim mark refused, a
  PENDING row with one refused; a CANCELLED row without a reason refused, a SENT row with one
  refused; the source pair; a negative attempt count; a row naming itself as its own original), the
  attempt-number unique key, the attempt foreign key, and seven cross-tenant reference refusals —
  an outbox row naming another school's attendance record, guardian, activity outcome, or a re-send
  of another school's row; an attempt record in the wrong school; an enrollment naming another
  school's classroom; an attendance record naming another school's enrollment. Every refusal is
  asserted by SQLSTATE *and* constraint name, because the name is what proves the composite key
  did the refusing rather than a plain one.
- `concurrency.integration.test.ts` (9 cases) — two real `pg.Client` connections, never two
  promises. The processor's claim statement run verbatim on two connections claims exactly one row;
  a claim is refused outright while another transaction holds the row lock (SKIP LOCKED returns
  nothing, deterministically, with no sleep); a result written against a superseded claim mark
  updates zero rows; two concurrent attempt inserts produce one row and one `23505`; a rolled-back
  transaction leaves no attempt record; three concurrent re-sends cannot exceed the cap of two; a
  competing lock waits and is refused by its own `statement_timeout` rather than hanging; and two
  simultaneous processor ticks deliver once.
- `retention.integration.test.ts` (15 cases) — the content-retention policy against a real database. A terminal row older than the window is redacted; a younger one, a `PENDING` row, a `PROCESSING` row, and a row with no `processed_at` are all untouched however old. All three terminal statuses are covered, not only `SENT`. A record is redacted exactly once — a second run leaves `redacted_at` and `updated_at` where they were — and the batch limit holds, draining a backlog of 23 in pages of 20 then 3. What survives is asserted explicitly: status, attempt count, `cancel_reason`, re-send linkage, and the attempt record. The serialized row is checked to contain neither the student's name nor the original number, which is what makes "irreversible" testable. A school-scoped run leaves another school's rows alone. The OTP cases cover a spent challenge removed after the window, a live pending challenge kept, a recent consumed challenge kept for the rate limit, a long-expired pending one removed, and the batch limit.

**Methodology note.** `Promise.all` is not treated as proof of concurrency anywhere here. Two
promises interleave at await points without ever racing in PostgreSQL, so an assertion that passes
against them could pass against a schema with no constraints at all. Where a race is deliberate the
loser is observed failing; where it is not, an explicit `FOR UPDATE` pins the competing operation at
a known point. No sleeps.

The concurrency suite needs a timeout above Vitest's 5-second default on a cold database; it sets
one on its own `describe` rather than changing the global config, so the ordinary unit suite keeps
failing fast.
## Phase 9.3 authorization sweep

Phase 9.3 audited the reports, classroom-activity, and notification routes and services without
adding a suite of its own; its regression cases were added to the suites that already own each
feature, because a second harness for the same tables would drift from the first.

- `test:integration:phase8` (`reliability.integration.test.ts`) — a re-send is refused for a
  suspended and for an archived school, and the refusal queues no row and writes no
  `NOTIFICATION_RESENT` audit event. 92 cases in the suite.
- `test:integration:phase7` (`activities.integration.test.ts`) — the activity-notification switch
  is refused for a suspended and for an archived school, and the refusal creates no settings row.
  59 cases in the suite.
- `test:integration:reports` (`summaries.integration.test.ts`) — the exported count helpers
  (`countClassroomActivities`, `countEffectiveEnrollments`) return nothing for another school's
  classroom and for a class the teacher does not teach, while the owning teacher's figure is
  unchanged. 39 cases in the suite.

What the sweep found already correct, and therefore tested nothing new for: every notification
read is scoped by `(schoolId, id)` with every join carrying the school id; the activity list,
detail, and write resolver all apply creator privacy and timetable access; no report query reads a
school id from a URL or accepts a foreign tenant id as anything but an empty result. The one
documentation defect it fixed was `ARCHITECTURE.md`'s claim that any teacher holding an hour may
mark an activity and that a School Admin may correct any outcome — the code follows ADR-077/078,
which allow neither.
## Phase 8 persisted integration tests

Run `corepack pnpm test:integration:phase8`.

This command creates an isolated ephemeral database, applies every migration, runs the four persisted notification suites (91 cases), then drops the temporary database.

- `processing.integration.test.ts` (18 cases) — claim and fence, retry backoff and the five-attempt ceiling, permanent failure, lease recovery, the expiry sweep, consent withdrawal and inactive-guardian cancellation, source withdrawal, the suspended-school hold and its resume/expiry behaviour, an unconfigured provider changing nothing, and per-school recipient/timezone isolation.
- `reliability.integration.test.ts` (23 cases) — the attempt record per provider call with a unique attempt number, no attempt record for a cancellation, one terminal-failure audit per notification, the named system actor, manual re-send creating a linked row, the untouched original, the cap of two under concurrent requests, refusal of an in-flight or expired original, teacher and cross-tenant refusal, and consent still winning on the next tick.
- `visibility.integration.test.ts` (13 cases) — list isolation and both source chains, every filter, malformed parameters, re-send linkage, detail isolation, cancellation reason and audit visibility, and tenant-scoped pickers.
- `rules.integration.test.ts` (37 cases) — both group switches, every window, multi-status selection, per-category modes, the ten boundary, windows bounded by the school's own period count, two independent card saves, future-only effect, tenant isolation, role refusal, the operational-school refusal for suspended and archived schools, and audit.

None of these suites needs a schema change beyond the committed migrations `0032`–`0037`. The clean-migration script and `db:check` still assert the shape.

## Phase 7 persisted integration tests

Run `corepack pnpm test:integration:phase7`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted classroom-activity and activity-notification suites, then drops the temporary database. It verifies that an activity's school, academic year, and creator are derived from the verified context and the classroom row rather than the request; that a future date and a date outside the year's frozen term are refused while an earlier date inside it is accepted; that a teacher may write only in a class their timetable reaches and that a teacher's list is scoped to those classes; that another school's activity is not readable by id; that an edit records the previous values in `audit_logs`; that a teacher cannot edit another teacher's activity; that archiving hides a row from the active list, keeps it visible with `includeArchived`, stamps the archive time and membership, is reversible, and refuses edits while archived; that a repeated archive request is a no-op; that the class picker offers a teacher only the classes they teach; and that `notifyOnActivity` is school-scoped, independent of the four attendance toggles, and untouched by activity recording. The notification suite (`notifications.integration.test.ts`, 21 cases) additionally proves that an attention-worthy first record queues exactly one intent for the one eligible guardian while an opted-out, archived, and mobile-less guardian are all excluded; that the four positive/neutral outcomes queue nothing; that corrections, re-saves, archived activities, and restoring send nothing further; that the message carries the student, title, category, Jalali date, and Persian label and no note; that removing a pending outcome withdraws its intent while an attempted one refuses removal; that a switch-off school records the outcome and queues nothing; that enabling the switch does not re-notify stored outcomes; that one school's activity write reaches neither another school's outbox nor its guardians; and that a teacher cannot change the setting.

Migration `0029_phase7_activity_outcome_editor` is additive: it adds `activity_records.updated_by_membership_id` and its same-school composite foreign key, rewriting no row. A row written before it keeps its recorder as its only author, which is true of it.

The outcome cases in the same suite verify that an eligible student's outcome is recorded and listed with its recorder; that a second save updates the one row rather than adding another and preserves the original recorder while stamping the editor; that a correction writes `ACTIVITY_OUTCOME_CORRECTED` with the previous value; that a student not yet enrolled on the activity's date, and an enrollment from another school, are refused; that a teacher outside the class is refused while a teacher holding an hour is recorded as the recorder; that an archived activity refuses both new and corrected marks and still lists what was recorded; that restoring duplicates nothing; that removing one outcome deletes exactly that row and audits the value; that a repeated student in one request is refused and a mixed submission with one ineligible row writes nothing; that two concurrent writes converge on one row; and that recording an outcome writes no outbox item.

Migration `0028_phase7_activity_archive` is additive. It adds the three activity columns and their paired check, two same-school composite foreign keys, an index on `(school_id, academic_year_id, status, activity_date)`, and `school_settings.notify_on_activity` with a `false` default. No existing row is rewritten; a pre-existing activity row keeps `ACTIVE` status with all three new columns null, which the check accepts. The clean-migration script asserts the activity tables, the three columns, the check constraint, the index, and the new setting with its default.

## Attendance report persisted integration tests

Run `corepack pnpm test:integration:reports`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted attendance-report suite, then drops the temporary database. It verifies that a day's statuses are counted per status and that the daily percentage is over recorded entries only (one present of three recorded is 33.3%, not one of the class's students); that one row is produced per recorded class-period; that scheduled versus recorded occurrences are counted from the timetable per operating weekday and that a day with no timetable hours reports zero scheduled while still counting its registers; that a class's roster coverage names the students without a record; that classroom and grade filters narrow the same set; that a teacher's daily read is limited to their own class and their scope options list only their own classrooms; that a Jalali month aggregates only the registers inside it and reports its per-student rows and percentage; that pagination over the per-student table returns distinct students across pages with the full total; that a month wholly outside the year reports as outside rather than as zeros; that a year id from another school yields nothing; that the drill-down lists exactly the student's own days; and that the stored attendance, enrollments, and sessions are unchanged after the reads.

The same command also runs `summaries.integration.test.ts`, which verifies that a classroom summary reports recorded-only attendance identical to `countRecordedStatuses` for the same scope, that unrecorded occurrences are counted separately and never enter the percentage, that the enrolled count is taken as of the period's end, that a teacher outside the class gets nothing while the class's teacher gets the summary, that another school's class resolves to null, that a student summary spans both enrollments of a mid-term transfer, that activity eligibility and outcome counts match what was seeded, that an unknown student resolves to null, and that the stored records are unchanged after the reads.

No migration accompanies these reports or summaries: they are reads over `attendance_sessions`, `attendance_records`, `class_activities`, and `activity_records`, and the existing indexes serve them.

## Timetable assignment persisted integration tests

Run `corepack pnpm test:integration:scheduling`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted assignment suite, then drops the temporary database. It verifies that a period's two hours with the same teacher and subject read as one joined full lesson, that a period's two hours with different teachers and subjects read as two separate lessons, and that each counts one hour for the teacher it names. Refusals are covered as one operation: a teacher already teaching a selected hour in another classroom, a teacher with no recorded mandatory hours, a teacher from another school who holds hours there, an assignment that would exceed the teacher's mandatory hours, and an hour on a day the school does not operate. It also verifies that re-saving a teacher's own hour is not counted twice against their limit, that clearing hours frees the cells and stops counting them, and that raising a teacher's mandatory figure is what lets more be assigned.

## Student identity and enrollment

Run `corepack pnpm test:integration:identity`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted identity/enrollment suite, then drops the temporary database. It verifies that a student identity is created with no school and normalized identifiers, that optional father name and gender stay null when absent, that a second year is a second enrollment rather than a second identity, that two schools can enroll one identity and each keeps its own roster, that an admission number is unique per school year but may repeat across schools, that a duplicate student number and national ID are refused, and that a school cannot edit a person it has not enrolled.

Migration `0021_student_identity_enrollment` is the second non-additive migration and should be reviewed before applying. It keeps every student's id, so their enrollment, guardian, attendance, and activity references do not move; it copies each person's admission number onto their enrollments, creates an archived enrollment for a person with none, retypes the enrollment status, and drops the superseded `students.school_id`, `students.status`, `students.admission_number`, and the `student_status` enum. The clean-migration script asserts the new indexes exist, the superseded ones are gone, `students.student_number` is mandatory, and `father_name`/`gender` are nullable.

## Enrollment lifecycle and closure reasons

Run `corepack pnpm test:integration:identity` (the closure cases live in the identity suite) and `corepack pnpm test:integration:phase4` (the academic-year close that writes `COMPLETED`).

Together they verify that an operator closure records the chosen reason and closes the row one-way — a second close is refused rather than rewriting the record; that the person and their other enrollments are untouched; that a returning student is registered as a new enrollment on the same identity, not a reopened row; and that an in-school classroom transfer closes the superseded row as `CANCELLED` while carrying the admission number forward. The academic-year suite verifies that closing a year writes `COMPLETED` on its still-active enrollments, leaves an already-closed row's own reason and end date alone, and remains idempotent on a repeat close.

Migration `0022_enrollment_closure_reason` is non-additive and should be reviewed before applying. It narrows `enrollment_status` to `ACTIVE`/`CLOSED`, creates `enrollment_closure_reason`, backfills the reason from the old status (`WITHDRAWN→DROPPED_OUT`, `GRADUATED→GRADUATED`, `ARCHIVED→COMPLETED`) before dropping the old type, adds the paired check constraint, and rebuilds the admission-number partial index on `status <> 'CLOSED'`. The old admission index is dropped before the column is retyped, because PostgreSQL re-evaluates the index predicate during the retype and cannot compare the old and new enum values. No row is deleted. The mapping was exercised on a scratch database seeded with a legacy `WITHDRAWN`, `GRADUATED`, and `ARCHIVED` row plus an `ACTIVE` one: each mapped by meaning, and the check refused both an active row carrying a reason and a closed row with none. The clean-migration script asserts the two-value enum, the absence of the superseded values, the five closure reasons, the check constraint, the nullable reason column, and the index predicate.

## Student registration and existing-identity lookup

Run `corepack pnpm test:integration:registration`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted registration suite, then drops the temporary database. It verifies the lookup-first workflow end to end: a new identity is created with exactly one enrollment; the same person registered in a second school year reuses the identity instead of creating another; a national ID and student number that name two different people are refused with no row created and neither identity renamed; a person another school owns answers a lookup as found-but-not-visible and cannot be attached to an enrollment here; the school that has enrolled a person receives their identity and enrollment history; a duplicate running enrollment in the same school year is refused; and registration from an account with no membership is denied. The unit suite `lookup-schema.test.ts` covers identifier normalization (Persian/Arabic numerals), the 10-digit national-ID and 8–11-digit student-number rules, refusal of non-numeric input, and the optional identity payload.

## Cross-school transfer and active-enrollment integrity

Run `corepack pnpm test:integration:transfer`.

This command builds an isolated ephemeral database, applies migrations, runs the transfer suite, and drops it. It verifies the approved three-step workflow (source closes with `TRANSFERRED`, destination resolves the same identity, destination enrolls), that a destination is refused while the source enrollment is still running, that a same-school duplicate is refused, that a close-then-open inside one transaction is legal, that the destination cannot overwrite identity fields or move source history, and that the destination's summary exposes no source-school data beyond the approved fields. It also runs two **raw** concurrent inserts through two independent connections, bypassing the service layer, and asserts exactly one commits — the test fails if the unique index is dropped, which is how the suite is known to exercise the database rather than an application check.

Migration `0025_enrollment_global_year_guard` added a deferred constraint trigger, which a two-connection probe proved unsafe under concurrent commit; `0026_enrollment_active_global_year_unique` removes it and adds a trigger-maintained `enrollments.active_global_year_id` column plus the partial unique index that enforces the platform-wide rule. The clean-migration script asserts the index and the sync trigger exist and that the column is nullable (closed rows store NULL).

## School academic years

Run `corepack pnpm test:integration:school-years`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted school-year suite, then drops the temporary database. It verifies that two schools can participate in one global year independently and begin unactivated, that a school cannot hold two participations in the same global year, that moving one school's lifecycle (including `REGISTRATION_CLOSED`) leaves another school's row untouched, that correcting the global calendar directly does not change a school's frozen term snapshot, that an unpublished or unknown global code is refused, that a school cannot edit or transition another school's year, and that a classroom still joins the correct school year.

## Global academic years

Run `corepack pnpm test:integration:academic-years`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted global-year suite, then drops the temporary database. It verifies that a year can be created independently of any school (with no `schoolId` and a platform-level audit row), that a duplicate code is refused as a field conflict, that an overlapping range is refused, that a non-platform user is refused, that a published year's dates are frozen while its title remains correctable, that a published year cannot be reopened, and that publishing activates the year for no school. (The read-only conflict audit that this suite also exercised has been removed — ADR-065 — because every school year is now structurally linked to a published global year.) Migration `0019_global_academic_years` is additive: it creates one enum and one table and reads, rewrites, moves, or deletes no existing row, so a database holding school-owned academic years keeps every one of them.

Migration `0020_school_academic_years` is not additive, and is the one to review before applying: it renames `academic_years` to `school_academic_years`, adds the global link and the immutable term snapshot, backfills the snapshot from each row's own `start_date`/`end_date`, creates one global year per distinct code from the ranges the schools use, retypes the lifecycle enum (`DRAFT→NOT_ACTIVATED`, `ARCHIVED→CLOSED`), and then drops the superseded columns and enum. It deletes no row and moves no dependent id: every foreign key that pointed at `academic_years(id)` keeps pointing at the same id under the new name, which the clean-migration script asserts by checking the legacy table name is gone and the new one is present.

## Platform school entity and lifecycle

Run `corepack pnpm test:integration:schools`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted school-entity suite, then drops the temporary database. It verifies that a school can be created through the platform with its own id and code and no owner column, that a duplicate platform code is refused as a field conflict rather than a driver error, that a non-platform user is refused, that one school may have several managers and replacing one leaves the school's id, code, and status unchanged, that one user may belong to two schools with each request scoped to the school it names, that a membership is refused for a mobile number with no account, and that suspending a school makes it read-only — an academic-year write is refused — while its members still resolve their school for reading, with reactivation allowed and archival terminal.

## Teacher registration persisted integration tests

Run `corepack pnpm test:integration:teachers`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted teacher suites, then drops the temporary database. It verifies that authorizing a number creates no account or membership, that a localized spelling is normalized before storage, that a duplicate live number in one school is refused while another school may authorize the same number, and that an unauthorized number is not sent a code.

It also verifies the registration itself: completing it creates a verified identity with a hashed password, a `TEACHER` membership in `PENDING_ADMIN_APPROVAL`, and a school-local profile carrying the supplied name and personnel code; a wrong code creates nothing; a valid code is not itself authorization; registering without a personnel code is allowed; and a number authorized by two schools yields one identity with a pending membership and profile at each. The status transitions are covered as one operation: approval grants access, rejection does not, a rejected teacher is re-admitted by the same approval transition, an illegal pair such as `ACTIVE → REJECTED` is refused, and every change records its decision on the audit trail. Deleting an unclaimed authorization removes the row and leaves no membership or profile behind while remaining on the audit trail and freeing the number to be re-authorized, whereas a claimed one cannot be deleted or have its number changed. Tenant isolation is covered for both list and detail reads, and a direct insert proves a registration cannot reference another school's membership.

One suite (`auth-transaction.integration.test.ts`) covers the transaction binding directly: a failure after identity creation must leave no user or account row behind, and a committed transaction must persist them. That case guards the invariant that registration cannot orphan an identity holding a mobile number.

Note: the wrapper passes its suite paths as positional filters to `vitest run`. Passing a bare `--` before them makes vitest ignore the filters and run every suite in the repository, which is why the wrappers pass paths directly.

## OTP verification persisted integration tests

Run `corepack pnpm test:integration:otp`.

This command creates an isolated ephemeral database, applies migrations, runs the persisted OTP suite, then drops the temporary database. It verifies that a code is stored only as a keyed hash, that the mobile is normalized before the challenge is keyed, that the correct code is accepted exactly once, that a wrong code and a missing challenge report the same message, that attempts exhaust the challenge at the ceiling, that an expired code is refused and revoked, that purposes are isolated, that a resend invalidates the previous code, and that the resend cooldown and per-number rate limit refuse with a retry hint.

It also covers tenant linkage (a challenge cannot reference another school's membership) and the HTTP boundary: no code in the response body, an identical response for a known and an unknown number on a non-revealing purpose, session minting through OTP login, a TEACHER_REGISTRATION code refused at the login endpoint, and Better Auth's own `/phone-number/send-otp` still returning 404.

The suite runs with `NODE_ENV=development` because it exercises the Development fixed-code provider, which a production value would correctly refuse. The production refusal itself is covered by unit tests in `src/lib/otp/environment.test.ts` with injected inputs.

Teacher registration requires a code, so `test:integration:teachers` requests one before completing each registration.

Migration `0030_phase7_activity_result_shapes` drops the `NOT NULL` on `activity_records.outcome`
(additive to the row's meaning; no row is rewritten), adds `score numeric(4,2)`, and adds a
`0..20` range check. The clean-migration script asserts the column, its nullability, and the
check. The pre-amendment demo activity rows were cleared rather than remapped; no service path
produces the retired codes.

## End-to-end browser tests

Run `corepack pnpm test:e2e`.

This is not a migration test, but it uses the same isolation strategy and is documented here so
the two are read together. The command creates an ephemeral database (`zangyar_e2e_<random>`),
applies every committed migration, seeds the browser fixture, builds the application, serves it
on `http://127.0.0.1:3100`, runs the Playwright suite, and drops the database.

The suite refuses to start unless `E2E_DATABASE_URL` names a local database whose name contains
`e2e` and which is not the application's own `DATABASE_URL` — see `src/lib/e2e-database.ts`. The
wrapper sets that variable itself, so the guard is about a hand-run suite pointed somewhere
wrong, not about the normal command.

Coverage (10 tests, five scenarios): an unauthenticated visit is redirected to the login form; a
teacher signs in through the real form and reaches the dashboard; the same teacher is refused a
manager-only page; a teacher records today's register and the statuses are read back from both
the interface and the database; a second save corrects that register rather than creating a
second session; a manager corrects a recorded status and the row is tagged as an office edit; a
register containing one absence writes exactly one `PENDING` intent, which the manager sees on
`/notifications/history`; a register with no absence writes none; and a notification still in
flight offers no re-send control and leaves the queue unchanged.

No real SMS is sent: the suite runs with `SMS_PROVIDER=none` and `NOTIFICATION_PROCESSOR=off`.
Its coverage does not include delivery, retries, or attempt records — those are
`test:integration:phase8`'s job.

The fixture is rebuilt before every scenario by `scripts/seed-e2e.ts` (implementation:
`src/features/e2e/seed.ts`), which truncates `public` and writes one school, one manager, one
teacher, one academic year, one class, one period, and three students with SMS-eligible
guardians. The term contains today and the period brackets the current school-local time,
because a teacher may only submit today's register and a register is only open inside its
window. Mobiles and student numbers are fixed; the two account passwords are generated per
run by the wrapper and handed to the seeder and the browser suite through
`E2E_MANAGER_PASSWORD` / `E2E_TEACHER_PASSWORD`, so no credential is committed.
