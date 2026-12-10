# ZangYar Roadmap

This roadmap separates product/design decisions from implementation work. Product and domain design is approved; Phase 2 establishes the application foundation before domain schema and business workflows are implemented.

## Phase 1 — Product and domain design

**Status:** Complete

- Review product scope and personas.
- Define school tenancy and membership model.
- Define academic-year, classroom, student, guardian, enrollment, attendance, activity, notification, and audit domains.
- Document ERD, ownership, cardinality, constraints, indexes, and lifecycle rules.
- Identify unresolved decisions and risks.
- Confirm role, enrollment-transfer, notification, guardian, calendar, and retention policies.
- Record confirmed decisions: one role per school membership, classroom transfers with effective-dated enrollments, admin-configurable attendance SMS triggers, and unique normalized guardian mobile numbers per school.

**Exit criteria:** Product and data-model documents approved; unresolved decisions that affect schema are resolved or explicitly deferred with an accepted design.

## Phase 2 — Foundation and project bootstrap

**Status:** Complete

- Initialize the Next.js App Router project with strict TypeScript.
- Configure Tailwind, RTL layout, Vazirmatn, and ZangYar visual tokens.
- Configure Docker Compose PostgreSQL.
- Configure Drizzle and environment-variable conventions.
- Establish Better Auth integration boundary without implementing domain workflows.
- Add health check and baseline test/type/lint/build commands.
- Add initial global identity/session schema and the Phase 3 server authorization boundary.

**Exit criteria:** Application starts, PostgreSQL starts, configuration is validated, and baseline checks pass. Verified on 2026-11-18: PostgreSQL healthy; `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm test`, `corepack pnpm db:check`, and `corepack pnpm build` pass.

## Phase 3 — Authentication, memberships, and tenant authorization

**Status:** Complete

- Implement global user/session integration.
- Implement school membership and role checks.
- Implement active-school resolution from verified membership.
- Add server-side authorization helpers.
- Add negative cross-tenant access tests.
- Add audit events for membership and school access changes.
- Add membership queries and Server Actions with Zod validation.

**Completed in this phase slice:** Better Auth Drizzle adapter wiring; tenant-scoped membership listing, creation, and status changes; membership audit events; self-status-change protection; authorization unit tests.

### Authentication foundation and demo tenant

- Mobile-number login identity (Better Auth phone-number plugin), one canonical normalization path, password-based sign-in, Persian RTL login in the public `(auth)` group, logout in the shell, unauthenticated redirect to `/login`.
- Idempotent development-only demo tenant seed (`db:seed:demo`), refusing production and non-local databases before any write.
- Persisted coverage via `test:integration:auth`: mobile login success/failure, seed idempotency and password preservation, tenant isolation, role-escalation and platform-access denial.

### Teacher registration and approval

- A School Admin authorizes a mobile number only (list searched by name, mobile, and personnel code; correctable or deletable while unclaimed).
- Public `/register`: number → OTP → teacher supplies own name, optional personnel code, and password.
- Approval gate on membership status: `PENDING_ADMIN_APPROVAL` reaches no school resource until approved. Approve/reject/deactivate/reactivate is one guarded transition available from the teachers table and the teacher page.
- Deleting an unclaimed authorization removes the row and leaves nothing behind; a claimed one is retained and ends through deactivation.
- One global identity per mobile, with a `TEACHER` membership and school-local profile per authorizing school.
- Persisted coverage via `test:integration:teachers`, including transaction atomicity, cross-school membership refusal, and delete-leaves-no-orphans.

### OTP verification infrastructure

- Provider-independent OTP service (`OtpProvider` interface, configuration-selected implementation, Development-only fixed-code provider).
- Purpose-specific challenges (`TEACHER_REGISTRATION`, `LOGIN`, `PASSWORD_RESET`) with keyed-hashed storage, expiry, attempt ceilings, resend cooldown, per-number rate limit.
- Production gate: the fixed-code provider is refused at startup with no override; a missing provider fails closed at request time.
- Persisted coverage via `test:integration:otp`.

### Account settings and school switching

- Account control in the shell for every signed-in user: initials avatar, name, role, active school; Settings; sign-out. Popover on desktop, bottom sheet on mobile.
- School switching only for teachers with more than one school, resolved server-side and persisted as a preference cookie that can only select among verified memberships (ADR-029); cleared with sign-out.
- `/settings`: edit first/last name (written to account and active school's teacher profile), read-only mobile, password change requiring the current password.
- Persisted coverage via `test:integration:account`, including forged preference and cross-user switch attempts.

**Remaining:** a real SMS provider (the `sms` provider name is reserved and currently refused), expired-challenge cleanup, and Platform Admin operations. See the known authorization gaps in `docs/ARCHITECTURE.md`.

**Exit criteria:** Protected operations reject unauthenticated users, invalid memberships, wrong roles, wrong tenants, and unauthorized resource access.

## Foundational refactor — platform ownership

**Status:** In progress

School-as-entity (complete): schools are independent platform records with a platform code and a Platform Admin lifecycle.

Platform administration (complete): the platform surface renders in the shared application shell — sidebar navigation, profile menu, account page — and manages schools, the global calendar, platform administrators, and school user accounts; school membership and its roles are decided on each school's page. Platform authority and school membership are mutually exclusive, enforced by database triggers (ADR-064).

Global academic years (complete): `global_academic_years` is the shared calendar, defined by Platform Admin, with a `DRAFT`/`PUBLISHED`/`ARCHIVED` lifecycle and a frozen published range. Every school year is created against a published global year, so the relationship is structural rather than audited (ADR-065).

School academic years (complete): `academic_years` is renamed to `school_academic_years` and becomes the participation row every dependent table already referenced. It gains the global link, an immutable term snapshot, and the `NOT_ACTIVATED`/`ACTIVE`/`REGISTRATION_CLOSED`/`CLOSED` school lifecycle; dependent foreign keys keep their ids, so classrooms, timetable, enrollments, attendance, and teacher hours needed no change.

Student identity and enrollment separation (complete): `students` is a global person (platform-unique student number and national ID, optional father name and gender) with no school and no lifecycle status; `enrollments` carries the school, school academic year, admission number (unique per school year), and lifecycle status. A school proves tenancy through an enrollment, and a person may be enrolled at several schools.

Enrollment lifecycle and closure reasons (complete): an enrollment is `ACTIVE` or `CLOSED`, with a separate `closureReason` (`TRANSFERRED`, `DROPPED_OUT`, `GRADUATED`, `CANCELLED`, plus the system-written `COMPLETED`), database-constrained as a pair. Closing is one-way and preserves the person, the enrollment, and the attendance and activity history; a returning student is a new enrollment on the same identity. The academic year's close writes `COMPLETED`, and an in-school classroom transfer closes the superseded row as `CANCELLED`.

Enrollment closure (two-state status plus a separate reason), lookup-first registration with existing-identity reuse, and cross-school transfer with platform-wide active-enrollment integrity are complete. A destination school may now enroll a student whose source enrollment has been closed as `TRANSFERRED`; the one-running-enrollment-per-global-year rule is enforced by a database unique index and proven under concurrent raw inserts.

## Phase 4 — Schools and academic management

**Status:** Complete

- Implement school configuration and status.
- Implement academic years and transitions.
- Implement grades, subjects, and classrooms.
- Implement teacher memberships and classroom assignments.
- Add same-tenant composite constraints and indexes.
- Add school/academic management Zod schemas, queries, Server Actions, audit events, and authorization tests.

**Completed:** School configuration/status operations; guarded academic-year lifecycle; active grade/subject catalog; classroom creation; active same-tenant teacher assignment; assignment date-window and duplicate protection; tenant-scoped queries; audit coverage; admin UI routes/forms; inactive/archived filtering; batched classroom-assignment loading; persisted integration coverage.

**Exit criteria verification (2026-11-18):** A School Admin can configure an academic year and assign teachers to classrooms without cross-tenant relationships. Verified by passing unit tests, typecheck, lint, Drizzle check, production build, clean migration test, and isolated persisted Phase 4 integration tests (40 tests passed).

**Catalogue management and code integrity (2026-11-29):** grades, subjects, and classes are editable and deletable from their own tables. A duplicate code is refused by the unique index rather than a pre-flight read (which answers about a stale moment) and reported under the field it concerns; capacity bounds live once in `academics/validation.ts`. Delete is offered only where the service would accept it, and the service recounts inside its transaction — a grade by its classes, a subject by its timetable hours, a class by every enrollment and attendance session — so a class with history is refused a delete and offered archiving. Persisted coverage grew from 22 to 28 tests in `academics.integration.test.ts`.

Migration and persisted test commands: `corepack pnpm db:test-clean` and `corepack pnpm test:integration:phase4`.

**Exit criteria:** A School Admin can configure an academic year and assign teachers to classrooms without cross-tenant relationships.

## Phase 5 — Students, guardians, and enrollment

**Status:** Complete

- Implement school-local student records.
- Implement guardian contacts and student-guardian relationships.
- Implement enrollment into academic-year classrooms.
- Implement effective-dated classroom transfers with non-overlapping enrollment ranges.
- Add validation for active enrollment policy.
- Add effective-dated enrollment history and non-overlapping classroom transfer behavior.
- Add lifecycle and historical-record behavior.

**Exit criteria:** Students can be enrolled with multiple guardians and all relationships are tenant-safe and auditable. Verified by passing unit, authorization, and persisted integration tests (52 tests passed), and visual verification of tenant-scoped roster and student list.

## Phase 6 — Daily attendance

**Status:** In progress

**Completed slice:** Tenant/date-authorized roster, per-period session/record persistence, four-status upsert, same-day teacher restriction, correction audit events, Server Action wiring, data-backed attendance dashboard, and the Phase 6 integration wrapper.

**Completed scheduling foundation:** mandatory weekly hours per teacher per academic year (set in the approval dialog, editable from the teacher page — zero or missing means no timetable slots); weekly timetable with teacher/subject/class hour assignments; school operating days; a single ordered period list per school; shift configuration (morning, afternoon, or rotating weekly) with a rotation base date, edited on `/academics/periods`; a submission deadline after each period; the applicable shift for any date resolved from configuration and anchor; and attendance linked to classroom, enrollment, period, teacher, date. Non-operating days, mismatched weekdays, and periods outside the applicable shift are refused.

**Completed timetable assignment interface:** `/academics/timetable` draws one classroom's week as days by periods, each period as its two hours. Select cells → pick teacher + subject. A period whose two hours share teacher and subject renders as one joined "two hours" cell; differing hours render separately. `assignTimetableHours` refuses a clash elsewhere, an assignment past the teacher's mandatory hours, a teacher with no figure, and a non-operating day, counting a re-saved cell as no new hour. A class names no homeroom teacher; its teachers are the hours inside it.

**Completed split-period rotation:** when a period's two hours name two teachers they alternate weekly, the first-hour teacher taking the week the academic year opens, each recording the whole period in their week; the other is refused. Pure function of the date anchored on the year's start date in whole school weeks (no January reset). Rotation never changes teaching hours, which come from the timetable.

**Completed per-shift schedules and defaults:** a period carries times in each shift, resolved per date from that date's shift; the deadline follows the active shift's end plus the grace period. Operating days preselect Sat–Wed for a never-saved week; the rotation anchor defaults to the active year's start — both editable.

**Completed teacher workspace and window:** `/attendance` is the teacher's own day. One resolver, `resolveAttendanceWindow` (`attendance/window.ts`), yields `UPCOMING`/`OPEN`/`GRACE`/`EXPIRED`/`SUBMITTED`/`CLOSED` and drives both the UI badges and the service refusals. A teacher writes from the bell to the end of the grace period; a School Admin is exempt from the window (correction is their job, ADR-007) but not from scheduling rules. The register opens from what was recorded, marks only genuine edits, offers direct status selection with 44px targets and bulk "all present"/"all absent", and submits behind a two-step confirmation. Mobile-first.

**Completed role-based views and admin tooling:** the dashboard is two shapes from one route — an admin ledger (submitted/pending/missing over real counts) and a teacher's own day (assigned/submitted/pending/overdue, with no school-wide figure in the payload). The admin attendance page has URL-held class/period/status filters (status applied to resolved slots), a grade scope with no "all grades", an `active`/`day` view toggle, an `openSlotKey` separate from the filters, and per-record `admin_edited_at`/`admin_edited_by_membership_id` disclosure (first admin edit, never cleared; `recorded_by_membership_id` preserved). Catalog management (edit/delete with in-transaction dependency counts, archive-instead-of-delete where history exists), the searchable-picker sweep, per-column URL filters, and batch teacher-number authorization are all in place (ADRs 044–046).

**Remaining in Phase 6:** per-student attendance reports and broader audit-read coverage (assigned-hours reporting is done).

**Exit criteria:** Authorized staff can record and review daily attendance, while duplicate sessions, invalid enrollments, and cross-tenant access are rejected.

## Phase 7 — Classroom activities and reports

**Status:** Completed

**Completed — activity categories and classroom activities:** a fixed product vocabulary of three categories, each with its own result shape (`src/features/activities/policy.ts`), stored as codes in the existing `category`/`outcome`/`score` columns with Persian labels kept in code. Group work marks «شرکت کرد / شرکت نکرد», homework marks «عالی / خوب / متوسط / ضعیف / صفر», and an exam takes a 0–20 score in half points — one click for the first two, a slider for the third, never a dropdown. Activities are created, edited, read, archived, and restored; the school, academic year, and creator are derived from the verified context and the classroom row, never accepted from the client. A teacher may write only in classrooms their timetable reaches (the same rule the roster and register use) and may manage only their own activities. A School Admin reads every activity in the school and writes none: creating, editing, archiving, and marking are refused at the service, not merely hidden in the interface (ADR-077). The date must fall inside the year's frozen term and not in the future. Archiving is soft and reversible, is a dated fact (`archived_at`, `archived_by_membership_id`, with a pair check) and freezes edits. One school-wide `notifyOnActivity` switch is recorded, independent of the four attendance toggles. Migration `0028_phase7_activity_archive` is additive. Coverage: `activities.integration.test.ts` (14 tests) via `test:integration:phase7`, plus unit tests for the vocabulary and date rule.

**Completed — student-level activity outcomes:** an activity marked per student on the enrollment effective on the activity's date, in the shape its category defines — an outcome code for group work and homework, a 0–20 score (half points) for an exam. A submission whose shape does not match the activity's category is refused. A bulk grid saves only the rows the teacher changed, validates every row before the first write, and names the students who are ineligible. One outcome per student per activity, enforced by the unique key and an upsert, so a second save is a correction and concurrent saves converge. The original recorder is preserved, the last editor is stamped, and every genuine change writes an `ACTIVITY_OUTCOME_CORRECTED` event carrying the previous value and note; a no-op re-save writes nothing. Removal is an audited correction. Archived activities refuse writes and keep their outcomes; restoring duplicates nothing. Outcomes queue no notification and touch no attendance behavior. Migration `0029_phase7_activity_outcome_editor` is additive.

**Completed — daily and monthly attendance reports:** `/reports` with a daily and a monthly tab, filtered by school academic year, grade, and classroom in the URL. The daily view reports a day's statuses, its recorded-only percentage, unrecorded students, and scheduled-versus-recorded registers; the monthly view reports a Jalali month clamped to the year's frozen term, its operating-day count, per-student totals, and an audited-by-nature drill-down into one student's days. Percentages count `PRESENT` only, over recorded entries only, as `null` when nothing was recorded; unrecorded occurrences are shown separately and never counted. Scope is the school for an admin and the timetable-reached classrooms for a teacher. No schema change.

**Completed — classroom and student summaries:** two new tabs on `/reports`. A classroom summary shows the class, its grade and year, the enrolled count as of the period's end, the recorded-only attendance figures and unrecorded-occurrence tally from the report layer, activity counts (active, archived, with outcomes, total outcomes) and the outcome distribution, and the class roster with each student's attendance. A student summary shows the identity, every enrollment in the year with its own counts, the aggregated period figures, and how many activities the student was eligible for against how many carry an outcome; the chronological activity list is replaced by «مشاهده کارنامه کلاسی», which opens `/reports/performance` (below). Both reuse `countRecordedStatuses`/`attendancePercentage`, so a summary and a report cannot disagree. No schema change.

**Completed — student performance report:** `/reports/performance` prints one student's classroom-activity record for the selected year and Jalali month, as a document rather than another filter view. The table has one row per subject (`class_activities.subject_id`, read through `subjects` so a rename renames the row) and three columns: the arithmetic average of recorded exam scores (a recorded zero is a score; no score is «—»; no «از ۲۰» suffix), the five homework outcomes as compact colour-coded labels with their counts (zero counts kept, muted; no legend), and the group-work participation share — participated over every recorded outcome, both ways counted, rounded, and «—» when nothing was recorded. Scope is proven before any row is read: enrollment in this school and year, and for a teacher a class their timetable reaches. Printing is the browser's own dialog (`window.print()`) with print CSS that drops the shell's navigation and the action buttons and keeps colour; «ذخیره به‌صورت PDF» is the dialog's own destination, so no PDF library or endpoint exists. No schema change; no new dependency. Coverage: `performance.test.ts` (calculations), `student-performance-report.test.ts` (rendered markup), and new cases in `summaries.integration.test.ts`.

**Completed — activity notifications:** recording a result queues guardian messages through the existing transactional outbox, gated by the school-wide `notifyOnActivity` switch. Only the attention-worthy codes notify — «شرکت نکرد» in group work, «ضعیف» and «صفر» in homework; the positive outcomes and every exam score do not. The switch now lives on `/notifications` rather than under `/activities`. A first record queues one intent per SMS-eligible guardian, composed from the student, activity title, category, Jalali date, and Persian outcome label — never the note or description. A correction sends nothing further and a pending intent is withdrawn if the outcome is removed; an intent already attempted refuses the removal. Nothing calls a provider: delivery, claiming, retry, and `notification_logs` remain Phase 8. The four attendance toggles are never read on this path and no attendance intent is written. Coverage: `notifications.integration.test.ts` (21 tests) via `test:integration:phase7`, plus unit tests for the trigger rule, key, and message. No schema change (ADR-076).

**Completed — Phase 7 amendments (second set):** an activity now names the lesson it belongs to, chosen from the subjects the teacher's own timetable assigns to the chosen class and re-read under the tenant on every write; a teacher's activities are private to that teacher, enforced in the list, the detail read, the write resolver, and outcome entry, so a colleague in the same class sees none of them; the create form carries a Close button beside Submit on mobile; and the search/filter disclosure is one compact control labelled «جستجو و فیلتر» with a direction arrow. Migration `0031_phase7_activity_lesson` adds `class_activities.subject_id` (nullable, same-school composite FK) and its index. ADR-078 records the decisions.

**Completed — Phase 7 amendments (first set):** three categories with per-shape result entry (`GROUP_WORK` two-way buttons, `CLASSROOM_HOMEWORK` five-way buttons, `CLASSROOM_EXAM` slider); `activity_records.score numeric(4,2)` with `outcome` now nullable and the pair held to the category in the service; the activity detail page as the only place results are entered; the notification switch moved to `/notifications`; the date field above the category at full width in the create form; School Admin activity writes removed at the service (ADR-077); and the search/filter panel collapsed by default on mobile. Migration `0030_phase7_activity_result_shapes` is additive; the pre-amendment demo activity rows were cleared rather than remapped.

**Exit criteria:** Teachers can record activities for assigned classrooms and School Admins can access tenant-scoped reports.

## Phase 8 — Notification outbox and Mock SMS processing

**Status:** Complete

**Completed — SMS provider seam:** `src/lib/sms/` mirrors the OTP seam: one `SmsProvider` interface, a mock provider selected outside production and refused inside it at startup (`MOCK_PROVIDER_IN_PRODUCTION`, no override), and `SMS_PROVIDER=none` returning no provider so nothing is claimed. The mock's answer is fixed per run by `SMS_MOCK_OUTCOME` (`accept`/`transient`/`permanent`) rather than random, so retry tests are deterministic; it logs a masked number and the message length, never the body. 22 unit cases. No schema change (ADR-081).

**Completed — outbox processing engine:** one tick, started from `src/instrumentation.ts` every 60 seconds (`NOTIFICATION_PROCESSOR`, `NOTIFICATION_PROCESS_INTERVAL_SECONDS`): stop when no provider is configured, expire rows whose event's school-local day has ended, recover claims older than the 5-minute lease, claim a batch with `FOR UPDATE SKIP LOCKED` restricted to `ACTIVE` schools, revalidate guardian consent, call the provider with no transaction open, then record the result fenced on the claim. Five attempts with `[1,2,4,8]`-minute backoff; permanent provider failures fail immediately; consent withdrawal, an inactive guardian, a missing source, and expiry cancel the row with a stored reason. The attempt is charged at claim, so a worker that dies mid-send cannot retry forever, and a stale result cannot overwrite a recovered claim. Migration `0032_phase8_outbox_processing` adds `claimed_at`, `cancel_reason`, two checks, and the cross-tenant due index; validity is derived from the source at claim time, so no Phase 6 row was rewritten or backfilled. Coverage: 18 persisted cases via `test:integration:phase8` plus the pure retry/expiry unit tests (ADR-080, ADR-082, ADR-084).

**Completed — reliability, attempt history, and manual re-send:** every provider call now writes a `notification_logs` row with an attempt number that is unique per notification and correct under concurrent ticks; the row update, the attempt record, and any business audit event commit together fenced on the claim, so history cannot disagree with state. Expiry, consent withdrawal, an inactive guardian, a missing source, and a terminal provider failure each write a tenant-scoped audit event attributed to `notification_processor` — `audit_logs.actor_user_id` is now nullable and paired with a named system actor by a check. A School Admin can re-send a notification from `/notifications` after an explicit confirmation with a required reason: a new linked row is created, the original is untouched, the cap of two is enforced server-side against the root under a row lock, and an expired or in-flight original is refused. Migration `0033_phase8_attempt_logs_resend`. Coverage: 23 persisted cases in `reliability.integration.test.ts` via `test:integration:phase8` (ADR-085, ADR-086).

**Completed — notification visibility:** `/notifications` now lists the school's notifications newest-first with composable filters — status, event type, class, student, and a date range — held in the URL, 25 per page, each row naming the student and their number, the event's own date, the class, the delivery status, the attempt count, a masked recipient, and the re-send control. `/notifications/[id]` shows one notification: its snapshot, current status, cancellation reason, every provider call in order with the provider reference and sanitized error category, the linked original and any children, and the audit events that name it. Both routes are School Admin only and every read is scoped by the school id from the verified membership — a filter can only narrow rows the school already owns, and an id from another school reads as "not found". The page states in its own copy that provider acceptance is not handset delivery and never claims otherwise. Migration none. Coverage: 13 persisted cases in `visibility.integration.test.ts` via `test:integration:phase8`, plus a rendered check of both pages (list, filters, detail, and the re-send dialog's server refusal).

**Completed — school notification rules:** each school now decides what it is told. Attendance has a group switch, four status checkboxes, and independently selectable windows over the first N lessons — the options are the school's own period count, and each chip is labelled from its lesson count. When the register for a selected window's last lesson arrives, the student's statuses across those lessons are judged together and one message is written if any selected status occurred, naming each qualifying lesson. Activities have a group switch plus an independent switch and one result rule per category — all results or non-participation only for group work, all grades or strictly-below-ten for exams, all outcomes or weak-and-zero for homework — evaluated at intent creation. Turning a switch off stops its intents without erasing the selections beneath it. Settings ride on `school_settings` (migration `0034_phase8_school_notification_rules`, shape refined by `0035`–`0037`), so a saved change rewrites no queued row and the processor never re-reads them. An exam score can now be messaged, reversing ADR-076/077's no-score rule at the school's request, with the score rendered against its scale. Coverage: 37 persisted cases in `rules.integration.test.ts` plus rewritten unit cases (ADR-088).

**Remaining:** a per-period attendance rule (a status per lesson rather than one cumulative window),
an extension rather than a gap.

**Phase 9.1 close-out (2026-12-09):** the attendance-window chips are labelled from the school's own
period count instead of a fixed four-entry map (a fifth-period school rendered a blank option);
`GET /api/health` reports the provider state from the same selection the processor
uses (extended in 9.6 to add processor state and queue depth); and notification settings writes now
refuse a suspended or archived school, with
`/notifications` showing a locked panel in place of the form. Persisted Phase 8 coverage is 91 cases
via `test:integration:phase8` (18 processing, 23 reliability, 13 visibility, 37 rules).

**Exit criteria:** Attendance submission is independent of delivery, pending messages are retried safely, and duplicate sends are prevented.

The approved design, data model, lifecycle, and open decisions are in `docs/PHASE8_NOTIFICATIONS.md`.

## Phase 9 — Hardening and operational readiness

**Status:** In progress (9.1–9.6 complete)

**Completed — 9.1 close-out (2026-12-09):** attendance-window chips are labelled from the school's own period count rather than a fixed four-entry map, so a fifth-period school no longer renders a blank option; `GET /api/health` reports the provider state (extended in 9.6); notification-settings writes refuse a suspended or archived school and `/notifications` renders a locked panel in its place. Verified with `typecheck`, `lint`, `test`, `db:check`, `build`, and `test:integration:phase8` (91 cases). No schema change.

**Completed — 9.2 end-to-end testing (2026-12-10):** Playwright is a direct dev dependency with `playwright.config.ts` and `test:e2e`; one Chromium project, one worker, no retries. The suite runs against a throwaway `zangyar_e2e_*` database that the wrapper creates, migrates, seeds, and drops, and it refuses to start without a dedicated `E2E_DATABASE_URL` naming a local `e2e` database that is not the application's own. Ten tests cover five scenarios: authentication and the teacher/manager role boundary; a teacher recording today's register, asserted through the UI and the database; a correction that upserts the same session; a manager's correction carrying the office-edit tag; one qualifying absence writing exactly one `PENDING` intent that the delivery history shows; and an in-flight notification offering no re-send control and leaving the queue unchanged. No SMS is sent (`SMS_PROVIDER=none`, processor off). No schema change; no application behavior changed. Documented in `docs/DEVELOPMENT.md` and `docs/MIGRATION_TESTING.md`.

**Completed — 9.3 tenant isolation and authorization sweep (2026-12-10):** audited every report query and route, the classroom-activity reads and writes, and the notification list, detail, settings, and re-send paths. Three confirmed gaps, all of the same shape — a role check without the school's operational status, or an exported helper trusting its caller's authorization — and each fixed at its service boundary:

1. Manual re-send (`resend.ts`) refused only a teacher. A suspended or archived school could queue a re-send the processor would then hold, telling the administrator it was on its way. It now refuses a non-operational school before reading anything.
2. The legacy activity-notification switch (`setActivityNotificationEnabledForContext`) carried a comment declaring suspended schools allowed, contradicting the settings page that writes the same column. The exception is removed; both paths now answer the same way.
3. `countClassroomActivities` and `countEffectiveEnrollments` are exported and were reachable with any `classroomId`; only `buildClassroomSummary`'s prior check kept them honest. Both now prove the classroom under the tenant and the reader's role themselves.

No cross-tenant data leak was found: every audited read is scoped by `context.schoolId`, every join carries it, notification detail and re-send resolve by `(schoolId, id)`, and activity list/detail/resolver all apply creator privacy plus timetable access. Reports are read-only and carry no operational gate, consistent with suspended schools staying readable. `ARCHITECTURE.md`'s claim that any teacher holding an hour may mark an activity and a School Admin may correct any outcome was stale against ADR-077/078 and is corrected. Regression cases: one in `reliability.integration.test.ts`, one in `activities.integration.test.ts`, one in `summaries.integration.test.ts`. No schema change.

**Completed — 9.4 database constraints and transaction integrity (2026-12-10):** audited every foreign key across attendance, activities, enrollment, scheduling, memberships, and notifications, then tested the notification slice through raw SQL and real concurrent connections. No migration was needed: the audit found the schema already enforces what it should.

*Foreign keys.* Every relationship between tenant-owned tables is composite on `(school_id, …)`, so a cross-school reference is not representable — outbox to attendance record, activity record, guardian, and re-send root; logs to outbox; attendance and activity records to session, enrollment, classroom, and membership; timetable, periods, subjects, and teacher hours alike. The only plain keys point at `students` and `user`, which are deliberately not tenant-owned since migration `0021`. Seven cross-tenant refusals are now asserted by SQLSTATE and constraint name, so the test proves the composite key did the refusing rather than a plain one.

*Constraints.* Every CHECK on `notification_outbox` and `notification_logs` is exercised in both directions — including the ones that had no negative test at all: a PROCESSING row without a claim mark, a PENDING row with one, a SENT row carrying a cancel reason, a negative attempt count, a row naming itself as its own original, and an attempt number of zero.

*Concurrency.* Nine cases on two real `pg.Client` connections. `Promise.all` is never treated as proof of concurrency — two promises interleave without racing in PostgreSQL, so an assertion that passes against them could pass against a schema with no constraints. Where a race is deliberate the loser is observed failing (`23505`, zero rows updated); where it is not, an explicit `FOR UPDATE` pins the competing operation. No sleeps. Covered: one connection wins the claim, a claim refused while another transaction holds the row, a stale result updating zero rows, one of two concurrent attempt inserts refused, a rolled-back transaction leaving no history, three concurrent re-sends staying within the cap of two, a competing lock timing out rather than hanging, and two simultaneous ticks delivering once.

New command `test:integration:integrity` (30 cases), separate from `test:integration:phase8` because these tests are slower and hold row locks. No schema change, no new dependency, no business rule touched. Documented in `MIGRATION_TESTING.md`, `ARCHITECTURE.md`, and `DATA_MODEL.md`.

**Completed — 9.5 sensitive data and retention (2026-12-10):** audited where personal data is stored, exposed, and logged, then implemented the approved policy.

*Audit findings.* No message body or unmasked number is written to an application log — all 15 `console.*` call sites were checked, and both SMS and OTP providers mask the number and omit the body. One exposure was confirmed and fixed here: Drizzle's `DrizzleQueryError` embeds `params:` in its message, so a failed outbox insert put the body and number in a server log; `safeLogMessage` now reports a driver failure by its SQLSTATE, constraint, and table instead, strips any `params:` tail, and every log site in the scheduler and the health endpoint routes through it. The notification list and detail pages still pass the full `message` and `recipientMobile` into client components — the re-send dialog genuinely needs the body, so narrowing that payload is a separate change.

*Redaction.* Rows are kept forever; `message` becomes a fixed placeholder and `recipient_mobile` becomes the masked form 30 days after `processed_at`, for terminal rows only. `redacted_at` marks it and doubles as the idempotency key. Everything explanatory survives: status, attempts, timestamps, cancel reason, re-send links. Migration `0038` adds the nullable column and a partial index over the eligible predicate. The batch runs on the existing scheduler, one page per tick, picking and locking in one transaction and updating by id. `PENDING` and `PROCESSING` rows are never eligible at any age.

*Provider responses.* `notification_logs.response` is no longer written and no longer reaches a page. No surface read it, and a real gateway may echo the recipient back; `provider_message_id` and `error_category` carry the operational value. The column stays in the table so the change is additive.

*OTP.* Spent challenges (`CONSUMED`, `REVOKED`, or `PENDING` and expired a day ago) are deleted by the same tick, in bounded batches. The period is set by the rate-limit window, not by any need for history; a live pending challenge is never removed. Codes were already HMAC-hashed.

Coverage: 15 new cases in `retention.integration.test.ts` via `test:integration:integrity` (45 in that wrapper). No change to retry, expiry, re-send eligibility, or delivery semantics.

**Completed — 9.6 production logging and operational documentation (2026-12-10):** delivery is now diagnosable from three places, without new infrastructure.

*Logs.* `src/lib/logging.ts` formats one structured line per event: `[scope] event=<token> key=value …`. Every existing `console` call in the processor, scheduler, redaction batch, and OTP cleanup was converted. The gaps it closed: there was no tick-level aggregate at all, so "is the system working" required reading a scatter of per-row lines; no duration; no error category (a database failure and a provider rejection logged identically); and no redaction or cleanup outcome on the tick. `tick_completed` now carries every count plus `durationMs`, and a throw writes `tick_failed` with its `errorCode`. Per-row events remain, because following one stuck message is a real operator task — but they carry ids and categories, never content.

*Health.* `GET /api/health` gained a `notifications` object beside the liveness fields: whether the processor is enabled, whether a provider is configured, and the queue's depth and state. `state` (`idle`, `draining`, `stalled`, `unknown`) is computed from row timestamps, so it describes the queue rather than the process that happened to answer. The probe counts at most 501 due rows through the existing index and reports `null` beyond it, so a large backlog does not make the endpoint expensive. It never calls a provider. Liveness and readiness stay separate: only a liveness failure returns 503.

*Operations.* New `docs/OPERATIONS.md` — six diagnosis paths (backlog, provider outage, stopped processor, repeated failures, suspended schools, maintenance jobs), the log event catalogue, the safe actions and the forbidden ones, and the known limits. It states suspended-school behavior as intended rather than as a fault, and refuses to recommend editing rows.

Also repaired a latent E2E seed bug found while verifying: the fixture's period window was `now-60m .. now+120m`, which crosses midnight when the suite runs after 22:00 Tehran, producing `start_time > end_time` and failing the schema's own check. The window is now clamped to the day. No production code involved.

Coverage: 8 logging cases (`logging.test.ts`) and 8 health cases (`route.test.ts`).

**Remaining in Phase 9:**

- Review audit coverage and sensitive data access.
- Validate timezone and Persian-calendar behavior.
- Select and evaluate a real Iranian SMS provider only after requirements are confirmed.

**Exit criteria:** MVP security, data-integrity, workflow, and operational checks are documented and passing.

## Deferred scope

- Parent portal and parent authentication
- Native mobile applications
- Online payments and subscription billing
- Advanced analytics and data warehouse
- AI-based student performance analysis
- Microservices, Kubernetes, Redis, and external queue infrastructure
- Real SMS provider integration before provider selection
