# ZangYar Architecture

## Scope

ZangYar is designed as a modular monolith: one Next.js App Router application contains presentation, server-side application logic, domain modules, and database integration. The application uses a shared PostgreSQL database with shared tables and explicit tenant ownership.

This document describes the architecture implemented incrementally by the application. The repository currently includes the foundation, authentication/tenant authorization, academic management, student/enrollment workflows, and their committed migrations; later attendance, activity, and notification workflows remain in progress.

## Architectural boundaries

```text
src/
  app/           Routes, layouts, Server Actions, and Route Handlers
  components/    Shared UI and layout components
  features/      Domain modules and feature-specific schemas/services/queries/actions
  lib/           Server-only auth, database, tenant, validation, and utilities
docs/            Product, architecture, data-model, roadmap, and decision records
```

Login lives in the `(auth)` route group, which is public. Everything under `(app)` is authenticated and shares one layout: an unauthenticated visitor is redirected to `/login`, while an authenticated user without usable school context sees the matching access state.

### Presentation

`src/app` owns route composition, layouts, loading/error states, and HTTP boundaries. React components should not contain direct database access or authorization decisions that are relied on for security.

### Domain modules

`src/features` organizes business logic by domain, such as schools, students, classrooms, attendance, activities, and notifications. A feature should keep validation schemas, queries, services, actions, and feature components close together without introducing generic repositories prematurely.

### Infrastructure

`src/lib` contains server-only infrastructure: Better Auth integration, database connection and transaction helpers, active-school resolution, authorization utilities, input validation, date/time utilities, and provider abstractions.

## Tenant model

- `schools` is the tenant root and an independent platform entity: its id and lifecycle do not depend on any manager or user account, and nothing on the row names one.
- `users` are global accounts.
- `school_memberships` connects users to schools and determines school-level roles. A school may have several managers; a user may belong to several schools; replacing every manager changes no school row.
- Platform Admin is explicitly authorized outside school membership and is the only authority that creates schools and changes their lifecycle (suspend, archive).
- Parents/guardians are school-owned contacts and are not authenticated users in the MVP.

Every school-owned table has a non-null `schoolId`. Every query and mutation involving school-owned data must receive a verified tenant context from the authenticated session and membership, not from a client-supplied tenant ID.

## Student identity and enrollment

A student is a person, not a school record. `students` carries the platform-unique student number and national ID, the name, optional father name and gender, and the birth date — and no `schoolId` and no lifecycle status. Which school a person attends, in which year, under which admission number, and in what state is `enrollments`: one row per school per school academic year, referencing the global identity, the school, the school academic year, and the classroom. The admission number is the school's record and is unique per `(schoolId, academicYearId)` across non-archived rows, so a classroom transfer within a year can reuse it while another school or another year may independently hold the same one.

Because the identity is global, tenancy is proven through an enrollment rather than through a column on the person: a school may read or edit a student it has enrolled and no other (`assertStudentEnrolledAtSchool` in `src/features/students/services.ts`). The guardian link, the roster, the student list, the detail page, and the enrollment service all rely on that. Lifecycle decisions act on an enrollment, so closing a student's registration at one school leaves their record at another untouched. Attendance and activity records still reference the enrollment they were recorded against, so their history follows the student's schooling rather than their identity.

### Cross-school transfer and the active-enrollment invariant

A student may have at most one running enrollment per global academic year, platform-wide. The rule is enforced by a **unique index**, `enrollments_one_active_per_global_year_unique`, over `(student_id, active_global_year_id)` — a trigger-maintained copy of the enrollment's global year that is non-null while the row is `ACTIVE` and NULL once it is `CLOSED`. The copy exists only because a partial index cannot read through `academic_year_id → school_academic_years.global_academic_year_id`; the trigger `enrollments_sync_active_global_year` writes it on every insert and on any status or year change, so application code never touches it. Concurrency is the database's: a second simultaneous insert violates the index and its transaction rolls back.

An earlier attempt used a `DEFERRABLE INITIALLY DEFERRED` constraint trigger. It is correct for one writer but not under concurrent commit — each transaction checks in its own snapshot and both succeed — which a two-connection probe reproduced. ADR-063 records why the index replaced it.

The transfer itself is the approved three-step workflow, not a request/approval system: the source school closes its enrollment with `TRANSFERRED`; the destination resolves the same identity; the destination enrolls it in its own school year. The services also take a per-`(student, global year)` transaction advisory lock so a losing request *waits* and reports a sentence instead of surfacing a raw index error; the index remains the authority. `lookupTransferSummary` is the destination's only cross-school read — identity plus the source's name, year, grade, classroom, dates, and closure reason — and it is a separate service from the registration lookup so the narrower visibility rule cannot be loosened by accident. Nothing on the destination path updates the source row or the identity.

### Lookup-first registration

Registration starts by resolving the person, not by filling a form. `resolveRegistrationIdentity` asks the platform whether the typed national ID and student number exist and whether they agree; `lookupStudentForRegistration` reads the matching person *through the school's enclosure* — a platform match this school has never enrolled is reported as `found: true, visible: false`, so identifiers can be checked without exposing another school's record. Only `registerStudentWithLookup` writes, and it does so in one transaction: create the identity only when nobody matched, refuse a pair that names two people, refuse a duplicate running enrollment in the same school year, and refuse to attach an enrollment to a person this school has not previously enrolled (that is the cross-school transfer, which needs its own workflow). Reuse never rewrites identity fields; a correction goes through the explicit student-edit operation. Lookup is a school-management action (School Admin, operational school), and every step re-derives the tenant from verified membership rather than from the browser.

An enrollment's lifecycle has exactly two states, `ACTIVE` and `CLOSED`, and a separate `closureReason` answers *why* it ended: `TRANSFERRED`, `DROPPED_OUT`, `GRADUATED`, or `CANCELLED` when an operator closes one enrollment, and `COMPLETED` when closing the school academic year ends every registration still running in it. Keeping the two facts apart is what lets a report ask "how many left this year" without counting every normal year rollover as a departure. The database holds the pair together (`enrollments_closure_reason_check`): an active row cannot carry a reason and a closed row cannot lack one. Closing is one-way — there is no reactivation operation, because a returning student is a new registration on the same identity, never a reopened row — and closing never deletes the enrollment, its dates, or the attendance and activity records that reference it. An in-school classroom transfer closes the superseded row as `CANCELLED`, because the student has not left; the replacement carries the same admission number.

## Academic calendar

Academic years are a platform record, not a school one. `global_academic_years` is defined by Platform Admin and carries no tenant column: the calendar is shared, its lifecycle is `DRAFT` → `PUBLISHED` → `ARCHIVED`, and a published year's code and dates are frozen so a calendar schools already run against cannot be silently re-dated.

A school participates in that calendar through `school_academic_years`. That row is what every academic-year foreign key in the product references — classrooms, timetable hours, enrollments, attendance sessions, class activities, and teacher weekly hours all point at its `id` — so tenancy and the school's lifecycle live there, not on the global record. Its lifecycle is `NOT_ACTIVATED` → `ACTIVE` → `REGISTRATION_CLOSED` → `CLOSED`, independent of the global year's; a school's transition touches only its own row, and a global year can be adopted by several schools without any of them affecting the others. The school's term is frozen in `originalStartDate`/`originalEndDate` at creation, and every date rule reads the snapshot rather than the global dates, so a platform-side correction to the global calendar cannot rewrite a term a school already ran. Creating a school year requires an existing **published** global year for its code; an unpublished or unknown code is refused.

A school does not compose its year. The school-side surface has no creation form and no edit or delete: a School Admin *adopts* published global years (`adoptPublishedAcademicYears`), and the participation row's code and term are copied from the global year at that moment, so the two cannot disagree (ADR-067). Only a term that has not ended may be newly added — to any school — because an ended one is history rather than a calendar to adopt; years a school already holds stay readable (ADR-071). What a school does own is the row's lifecycle — activation, closing registration, closing. Each page that lists year-scoped data resolves its own default year on the server (the running year, or for classes the latest unactivated one) and keeps its existing `?academicYearId=` filter; there is no cross-page year preference (ADR-068).

The platform's `/platform/academic-years` surface defines, edits, publishes, and archives global years. It is the only place an academic year's code and dates are written. Every school year is created against an existing published global year, so the link `school_academic_years.global_academic_year_id` is non-null by schema and there is no partially migrated state to audit: the read-only conflict-report page and its classification module were removed once that became true. The school term itself is never rewritten by a later global-calendar correction — it stays in the frozen `originalStartDate`/`originalEndDate` snapshot.

## Platform surface

`/platform` is the Platform Admin's own surface and is deliberately outside the `(app)` group, because `(app)` resolves a school membership and a Platform Admin is not a school role and holds no membership at all. It is guarded by `requirePlatformPageAccess`, which authorizes the platform grant directly rather than through `getSchoolContext`.

The surface renders in the *same* `AppShell` as the school product — one sidebar, one mobile drawer, one profile menu — under `src/app/platform/layout.tsx`, which resolves a platform `AppShellContext` from `getPlatformShellContext`. Two optional fields on that context carry the differences: `brandHref` (the platform brand leads to `/platform`) and `contextNote` (the sidebar's context block names the surface instead of a school year). The menu comes from `platformNavigation()`, and the account menu's settings link points at `/platform/profile` instead of the school `/settings`, which resolves a membership the operator does not have. Pages render only their document; the frame and account control are no longer per-page.

The platform surface manages schools, the global academic calendar, and platform administrators. It grants no school-level access, and a Platform Admin cannot obtain any (ADR-064). `/` and the `(app)` layout route a Platform Admin to `/platform`; the platform layout refuses a school member who is not an operator.

Platform administrators are managed at `/platform/admins` (`src/features/platform-admins/`): an operator may create one from an existing or a new mobile number, edit a name and login number, and revoke authority. Revocation is a timestamp, not a delete — the account, its password, and its sessions survive, and a re-grant restores the same row. The caller cannot revoke their own grant. Every operation re-authorizes through `requirePlatformAdmin`.

School users are managed at `/platform/users` (`src/features/school-managers/`), deliberately separate from the platform administrator page: a platform administrator belongs to no school (ADR-064), so one list of "all users" would mix two account kinds the product keeps apart. The list is keyed by account, because a person may belong to several schools; the memberships sit under the name as a read-only summary. The platform creates *accounts* here — no school, no role — corrects a name and login number, and deletes an account that belongs to no school. Connecting a person to a school, and suspending or removing that membership, is the school page's operation (ADR-069). None of it grants operational school access, and the school-facing teacher list stays scoped to its own school. Adding a teacher as a member writes the profile and registration rows every teacher surface is anchored on, so the person appears in that school's teacher list immediately (ADR-069).

## Request authorization flow

A protected server operation follows this order:

1. Establish the authenticated user from the Better Auth session.
2. Resolve the active school from a verified membership. Reject missing or inactive membership context; when the user has several, select among them as described under **Active-school selection** below.
3. Check the membership role or required permission.
4. Load the target resource with the active `schoolId` in the query.
5. Verify resource-specific ownership, such as teacher assignment or classroom enrollment.
6. Perform the mutation in a transaction where multiple records must remain consistent.
7. Write an audit event for sensitive or significant actions.

The application must not use frontend role state, hidden navigation, or an unverified URL/query `schoolId` as authorization. Because a membership has exactly one role and `(schoolId, userId)` is unique, a user cannot hold both school-level roles in the same school in the MVP.

## Database tenant isolation

Tenant isolation is implemented in application queries and reinforced by relational constraints:

- All school-owned queries include `schoolId` predicates.
- All create operations derive `schoolId` from verified server context.
- Updates and deletes include both resource identity and tenant identity.
- Composite foreign keys include `schoolId` to prevent cross-tenant relationships.
- Join tables carry explicit `schoolId` even when it is derivable.
- Platform-wide queries are available only through explicit Platform Admin paths.

PostgreSQL Row Level Security may be considered later as defense in depth. It should not be enabled until transaction-scoped tenant context, pooled connections, migrations, and operational behavior are designed and tested together.

## Server boundaries

- Use Server Actions for internal application mutations where they provide a direct, typed application boundary.
- Use Route Handlers for health checks, external HTTP integrations, and future public/API endpoints.
- Validate every external input with Zod before domain logic runs.
- Keep database access in server-only modules.
- Keep SMS provider calls outside the attendance transaction.
- Server Actions return the typed `ActionResult` union (`ok`, error kind, safe message, and optional field errors) instead of exposing thrown database or implementation errors to the UI. Domain services remain presentation-neutral; translation and safe logging happen at the action boundary.

### Shared application shell

Authenticated routes use one shared `(app)` layout for the persistent sidebar, responsive mobile drawer, school context, and role-filtered navigation. Navigation visibility is presentation only; every destination retains its own server-side authorization. Back links use explicit parent routes rather than `router.back()`, so direct URL entry cannot create history loops or ambiguous navigation.

The layout also resolves the account control: the signed-in name, school-level role, and the schools the user may enter. It is assembled from the same verified membership context every other server read uses, so the menu cannot offer a school the request was not authorized for. Its panel is a popover on desktop and a bottom sheet on mobile; the sheet is portalled to the document body because the mobile header is a `backdrop-filter` element, which would otherwise become the containing block for its `position: fixed` layer.

### Active-school selection

A user with several memberships needs exactly one active school per request. The selection is resolved in `requireSchoolAccess`:

1. Load the user's verified, `ACTIVE` memberships, ordered by creation.
2. If the caller passed an explicit `schoolId`, hold it to the strict rule in `selectActiveMembership`: no verified membership there means `SCHOOL_ACCESS_DENIED`, never a fallback.
3. Otherwise read the persisted preference (`lib/auth/active-school`) and pass it to `selectPreferredMembership`, which selects among the already-verified rows and falls back to the first when the preference matches none.

The preference is therefore not authorization. It is an HttpOnly, SameSite=Lax cookie whose value is validated as a UUID before it is used, and it can only ever narrow which of the user's *own* memberships is opened: a stale value, or one hand-edited to name another tenant's school, matches no row and is discarded. Switching is a Server Action that authorizes the target school the strict way and then writes the cookie; the form is only rendered for a teacher with more than one school, but the server's check is what enforces it. Sign-out clears the cookie together with the session, so a shared browser carries no school context into the next session.

### Transaction boundaries

### Attendance

Attendance submission and its notification intent must be atomic:

1. Verify session, membership, classroom assignment, enrollment, and business date.
2. Create or load the unique attendance session.
3. Upsert or insert attendance records according to the correction policy.
4. Create eligible notification outbox records in the same database transaction.
5. Commit without waiting for an SMS provider.

A failed SMS call must not roll back a successful attendance transaction.

### Notifications

A separate processor claims pending outbox items, sends through an `SmsProvider`, and records attempts in `notificationLogs`. Temporary failures are retried using an idempotency key. Provider responses are persisted without exposing provider credentials to the UI. School Admins configure the school's SMS triggers from `/notifications`, the delivery history is `/notifications/history` (ADR-089); the effective policy decision is captured in each outbox item. Activity notifications are a separate switch on the same page and write `ACTIVITY` items through the same outbox.

**Phase 8 (complete; `docs/PHASE8_NOTIFICATIONS.md`, ADR-080…088).** The SMS seam lives in `src/lib/sms/`: one `SmsProvider` interface, a mock selected outside production and refused inside it at startup, and `none` returning no provider. Delivery is an interval tick started from `src/instrumentation.ts`, not a separate worker: cancel rows whose event's school-local day has ended, recover claims older than the lease, claim a batch with `FOR UPDATE SKIP LOCKED` restricted to `ACTIVE` schools, revalidate guardian consent, send with no transaction open, then record the result fenced on the claim. Retries are capped at 5 attempts with `[1,2,4,8]`-minute backoff; permanent provider errors and withdrawn consent end a row immediately. Each provider call writes an attempt record in `notification_logs` (attempt number, provider, outcome, sanitized error category) in the same fenced transaction as the row update, and terminal failures and non-sends write tenant-scoped audit events attributed to a named system actor. A School Admin may re-send a notification from `/notifications`; it creates a linked new row, never touches the original, and is capped at two per original. The same page lists the school's delivery history with URL-held filters and paging (moved to `/notifications/history` in Phase 9, ADR-089), and each notification has a detail route showing its snapshot, attempt history, re-send linkage, and audit events; both are School Admin only and every read is tenant-scoped, and the interface reports provider acceptance without ever claiming handset delivery. Notification rules are per school and live on `school_settings` (ADR-088): a group switch and independently selectable lesson windows for attendance, and a group switch plus an independent switch and result mode per activity category. They are evaluated at intent creation — a day aggregate for attendance when a selected window's last register arrives, a per-result check for activities — so an unmatched event never reaches the outbox, and a saved change rewrites no queued row. A non-operational school may read this page and its history, but its notification rules cannot be changed (the service refuses, and the page renders a locked panel). `GET /api/health` reports notification readiness (processor, provider, queue depth and state).

**Database-enforced invariants (Phase 9.4).** Three classes, kept distinct because they fail differently:

- *Constraint-enforced.* `notification_outbox` holds two states by CHECK: a claim mark (`claimed_at`) exists exactly while the row is `PROCESSING`, and `cancel_reason` exists exactly when the row is `CANCELLED`. Two more hold the source pair (`event_type` names exactly one of the two source columns) and refuse a negative attempt count or a row naming itself as its own original. `notification_logs` holds `attempt_number >= 1` and unique `(schoolId, notificationOutboxId, attemptNumber)`. Every tenant-owned relationship is a composite `(school_id, …)` foreign key — outbox to attendance record, activity record, guardian, and its own re-send root; logs to outbox; attendance and activity records to session, enrollment, classroom, and membership — so a cross-school reference is not representable. Proven by raw-SQL negative tests in `test:integration:integrity`.
- *Transaction-enforced.* The claim fence is an atomic `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` plus a result write fenced on `status = 'PROCESSING' AND claimed_at = $claim`; the re-send cap is a count taken inside a transaction holding `FOR UPDATE` on the root. Neither is a constraint, and both are proven with two real connections, not two promises.
- *Application-enforced.* Idempotency keys, delivery windows, consent revalidation, and the edit rules live in services. No database rule backs them, and none could cheaply; they are listed here so nothing claims otherwise.

**Content retention (Phase 9.5).** The outbox keeps its rows forever and loses only its personal content. Thirty days after `processed_at`, a terminal row (`SENT`, `FAILED`, `CANCELLED`) has its `message` replaced with a fixed placeholder and its `recipient_mobile` replaced with the masked form; `redacted_at` records when. Status, attempt counts and history, every timestamp, `cancel_reason`, and the re-send links are untouched — the record still explains what was sent, to which guardian, when, and what happened. Redaction is irreversible: no shadow column, no copy in audit metadata.

This is **redaction, not deletion**. A deleted row would take the school's delivery accountability with it, which is the thing `/notifications/history` exists to provide; masking removes the personal content and leaves the accountability. `PENDING` and `PROCESSING` rows are never eligible at any age, because they may still be sent.

The batch runs on the existing in-process scheduler, after delivery, one bounded page per tick. It picks and locks its page in one transaction and updates by id, so two instances cannot take the same rows: the selection holds `FOR UPDATE SKIP LOCKED` and the update repeats the `redacted_at is null` predicate. Its failure is contained — a redaction problem must not stop messages going out.

`notification_logs.response` is no longer written. No surface read it, and a real gateway may echo the recipient's number back; `provider_message_id` and `error_category` are the parts with operational value. The column remains for a future provider that genuinely needs a payload, but nothing populates it today.

OTP challenges are cleaned separately: spent rows (`CONSUMED`, `REVOKED`, or `PENDING` and long expired) are deleted a day after they were last touched. The period is set by the rate-limit query, which counts rows from the last ten minutes, not by any need to keep history — a live pending challenge is never removed, because that would break sign-in. OTP codes themselves were already hashed with an HMAC key; nothing in the cleanup path touches a code value.

**Failure logging.** Nothing that writes a log prints an error object whole. `safeLogMessage` reduces a driver failure to its SQLSTATE, constraint, and table, and strips the `params:` tail Drizzle appends to a query error — that tail is the bound row, and for a failed outbox write it is the message body and the guardian's number. A domain refusal keeps its message, which is the useful part and carries no values. The scheduler, the server-action boundary, and the health endpoint all route through it; adding a new `console.error(error)` anywhere else would reintroduce the leak.

**Operational visibility (Phase 9.6).** `src/lib/logging.ts` is the one place an operational line is formatted: `[scope] event=<token> key=value …`. The token is stable so a log query can find one kind of fact regardless of wording, and fields are counts, durations, states, short machine codes, and ids — never a phone number, message body, OTP code, credential, or provider payload. The processor writes one `tick_completed` line per tick carrying the summary counts and `durationMs`; per-row events (`delivered`, `retry_scheduled`, `permanently_failed`, `cancelled`, …) exist only where a single message needs following, and the maintenance batches report their own outcome inside the same tick line. A tick that throws writes `tick_failed` with its `errorCode` rather than a raw error.

`GET /api/health` separates two questions that fail differently. `status` is liveness — config parses, database answers — and a failure is a 503. `notifications` is readiness, reported inside a 200: whether the processor is enabled, whether a provider is configured, and the queue's depth and state. `state` is computed from row timestamps (`idle`, `draining`, `stalled`, `unknown`), not from in-process state, so it is correct for any instance behind a load balancer. The probe counts at most 501 due rows through the existing index and reports `null` beyond that rather than scanning a large backlog; it never calls a provider. `docs/OPERATIONS.md` is the operator's guide to all of it.

`students` and `user` are deliberately not tenant-owned, so `enrollments.student_id`, `student_guardians.student_id`, and `school_memberships.user_id` are plain foreign keys. The consequence is recorded as a known gap: a `student_guardians` row in school A can name a student with no enrollment in school A. No trigger enforces it today.

## Date and time

- Store instants in PostgreSQL timezone-aware types (`timestamptz`).
- Store school-local business dates as PostgreSQL `date` values after resolving them in the school's timezone.
- Default school timezone is `Asia/Tehran`, but retain it as school configuration.
- Display dates using Persian-friendly formatting in the UI without changing stored instants.
- Do not derive attendance day boundaries from the server's local timezone.

User-facing forms may accept Persian-calendar dates and convert them to Gregorian dates at the application boundary. The reusable Jalali picker submits a hidden Gregorian ISO date while displaying Persian month names, digits, and weekday labels; date-only conversion uses UTC components to avoid timezone day shifts. Student, guardian, relationship, and enrollment mutations are owned by `src/features/students` and derive tenant identity from verified membership context. Teachers read students only through active, date-effective classroom assignments; teacher projections omit sensitive guardian contact data. Enrollment transfers use effective date ranges: close the previous enrollment and create the next one without overlapping ranges for the same student and academic year. PostgreSQL exclusion enforcement protects this invariant under concurrent writes.

Academic-year closure is one server-owned transaction: transition the year to `CLOSED`, archive only its active enrollments at the year end, retain terminal enrollments and student profile status, and write audit events. A compare-and-set status update prevents stale concurrent decisions; repeated `CLOSED → CLOSED` requests are legal idempotent no-ops. Operational classroom queries hide closed/archived-year rooms while historical rows remain queryable by explicit history paths. New classroom and enrollment services reject closed/archived years server-side.

## Authentication and roles

Better Auth manages global identity and secure sessions. Application domain tables remain the source of truth for school membership and school business authorization.

The login identity is the Iranian mobile number. The phone-number plugin supplies password-based sign-in and the `phoneNumber` / `phoneNumberVerified` user fields, and `src/lib/mobile.ts` is the single canonicalization point: every accepted spelling (`09…`, `+98…`, `0098…`, bare `9…`, Persian or Arabic digits) normalizes to `09XXXXXXXXX` before storage and before comparison, so input from one path always matches a lookup from another. A phone number must be verified to sign in. OTP delivery is not implemented because no SMS provider exists yet, so the OTP endpoints are disabled rather than left reachable in a non-functional state; verification state is set by an authorized provisioning path. Email/password remains enabled for existing accounts and tests, but the product login surface is mobile-only.

Initial school-level roles are `SCHOOL_ADMIN` and `TEACHER`. Each school membership has exactly one role; a member cannot hold both roles through one membership. Platform Admin authorization is a separate explicit assignment and must never be inferred from a school role. Membership creation accepts only the school-level roles, so a School Admin cannot grant or create platform-level access.

Parent authentication is outside MVP scope.

The demo tenant bootstrap (`src/features/auth/bootstrap/`) is a development operator tool, not an application route. Its environment gate runs before any write and refuses production and non-local databases; it is idempotent, preserves existing credentials and profiles, and creates no platform administrator. See `docs/DEVELOPMENT.md`.

### Teacher registration and approval

A School Admin registers only a mobile number (`src/features/teachers/`). That row in `teacher_registrations` is a durable authorization — "this number may join us" — and is deliberately separate from identity and membership, because a membership requires a `userId` and no account exists until the person registers. No name and no personnel code is asked for: those are the person's own details, so asking the admin for them would record something nobody has confirmed, and the personnel code is a teacher-school attribute that belongs on the profile (ADR-022). Nothing is sent: no invitation link, no SMS. The admin's registration of the number *is* the invitation.

The person then self-registers at the public `/register` page: they enter the number, prove it with an OTP, and supply a name, an optional personnel code, and a password. Eligibility is decided server-side from the authorization rows — the client supplies no school, so a registration cannot be steered at a tenant the person is not authorized for. If two schools authorized the same number, registration produces one global identity with a `PENDING_ADMIN_APPROVAL` membership and a `teacher_profile` at each. The whole completion is one transaction, so a failure cannot leave a half-registered identity. The personnel code is applied to each authorizing school's profile, so that school's partial unique index still governs whether it is free there; a clash surfaces as a conflict the person resolves by choosing another code. A School Admin can later correct the code on the teacher's page, since a typo should be recoverable without a database edit.

Approval is the gate, and it is also where the teacher's mandatory weekly hours are recorded — the dialog asks for the figure as part of approving, because an active teacher with no obligation cannot be scheduled (see the mandatory-hours section below). The states live on `membership_status` (`PENDING_ADMIN_APPROVAL`, `ACTIVE`, `REJECTED`, `SUSPENDED`), and because every authorization path already filters `status = 'ACTIVE'`, a pending or rejected teacher is denied everywhere without any check being edited. Approval, rejection, deactivation, and reactivation are one operation — `setTeacherStatus`, guarded by the transition matrix in `src/features/teachers/status.ts` — because only `ACTIVE` grants access, so approving a pending registration *is* activating the teacher and undoing a rejection is the same transition. Keeping them as separate services meant three copies of the same guard and three places for the rules to drift apart; the matrix is now the single home for "from here, these moves are legal," and both the detail page and the teachers table render the actions it derives rather than deciding for themselves. A registered but unapproved teacher can authenticate — they have a credential — but reaches no school resource and sees the `NO_SCHOOL` access state. Password recovery works for them and deliberately grants nothing: it changes a password, not an approval.

Registration writes identity rows inside the same transaction as the domain rows, using a Better Auth instance bound to that transaction (`authOptions(tx, { transaction: false })` in `src/lib/auth/auth-options.ts`). Without that binding the adapter would check out a separate pooled connection and a rollback would leave an orphan identity holding the mobile number. The registration OTP is verified *before* that transaction opens, so a rejected attempt's counter is not rolled back with it (see ADR-026).

Deactivation suspends the membership rather than deleting anything: access ends immediately while the teacher record and history are retained. A registration whose number was never claimed is deleted outright, because at that point the row is nothing but the admin's own assertion about a number nobody owns — no account, membership, or profile exists to orphan, and the audit event is written inside the same transaction so the record of the withdrawal survives the row. Once the number is claimed, the row becomes the durable record of who authorized it and is retained; ending that teacher's access is deactivation, not deletion.

### OTP verification

`src/lib/otp/` is a provider-independent layer for one-time codes. Business logic depends only on the `OtpProvider` interface — `issueCode()` plus `send()` — and the concrete provider is chosen by configuration in `selection.ts`, the single place that knows which providers exist. A real SMS provider is added later by implementing that interface and extending the selection function, with no change to the OTP service, the activation flow, or the UI. There is no separate `SmsProvider`: an SMS provider is an implementation of `OtpProvider`.

The MVP ships one provider: a Development-only fixed-code implementation that issues a configured constant and writes it to the server log. It is never rendered to a browser, and it cannot be selected in production — the gate in `src/lib/otp/environment.ts` runs from `authOptions()`, so an unsafe production configuration fails at startup rather than on first use. A missing provider is not a startup failure; it is refused when a code is actually requested, which is what lets a production build and boot succeed with no OTP configuration.

Challenges live in `otp_challenges`, keyed by purpose and normalized number, with only an HMAC-keyed hash of the code stored. This is deliberately separate from Better Auth's `verification` table, whose phone-number plugin stores codes in plaintext and has no purpose, attempt ceiling, cooldown, or membership link; those `/phone-number/*` routes stay disabled. Verification is single-use under a row lock, and a failed attempt commits its incremented counter on its own connection — a counter written inside a transaction that then aborts would be rolled back and would permit unlimited guessing.

`/otp/request`, `/otp/verify`, `/otp/login`, and `/otp/reset-password` are Better Auth plugin endpoints (`src/lib/auth/otp-plugin.ts`) rather than Server Actions, because login must set the session cookie and that needs an endpoint context. For login and password reset the request response is uniform whether or not an account exists, so it cannot enumerate members. Purposes are `TEACHER_REGISTRATION`, `LOGIN`, and `PASSWORD_RESET`.

Better Auth's own OTP paths stay closed and `sendOTP` stays a no-op; the plugin's `requireVerification` remains in force, so a phone still has to be verified to sign in with a password.

### Known authorization gaps

These are recorded, not yet closed, and are outside the current slice:

- School status is enforced on write and admin paths (`requireOperationalAdmin`, `requireStudentManagementAccess`, `requireTeacherManagementAccess`, `requireSchedulingAdmin`, attendance submission, activity outcomes, notification-settings writes, the legacy activity-notification switch, and manual re-send — the last three closed in Phase 9.3) but not on every read path; a suspended school's reads stay open by design, but not every read route has been audited for it yet.
- There is no last-admin protection: a School Admin can suspend or revoke every other admin of their school. Platform Admin can always re-establish one, but nothing prevents the state existing in between.
- A number authorized by several schools yields a pending membership at every one of them, and the person cannot decline an individual school. Accepting a subset would need a per-authorization decision the UI does not yet offer.
- `timetable_entries.teacher_membership_id` enforces same-school membership at the database level, but the teacher-role requirement is enforced in the service layer only. The same applies to `teacher_profiles.membership_id`: a foreign key cannot express "this membership has the TEACHER role".
- `/sign-up/email` remains enabled because several existing integration suites depend on it. It creates a user with no membership, which `getSchoolContext` refuses as `NO_SCHOOL`, so it is not a tenant bypass — but it is an unauthenticated account-creation surface and should be reviewed before production.
- OTP login mints a session for any account with a verified mobile number, including one with no school membership. That holder then sees the `NO_SCHOOL` access state, which is consistent with how a memberless session is already treated — but it does mean a session can exist for a user with no school.
- A failed verification's attempt counter is committed on a separate connection from the caller's transaction. That is deliberate (see above), but it means the counter write is not atomic with the caller's own rollback.
- Account settings has no email field and no mobile change: the mobile number is the login identity, and correcting it is an authorized path (a teacher's unclaimed number by a School Admin, or a re-registration), not a self-service edit. Changing a *verified* number would need its own verification flow, which does not exist yet.
- A teacher's display name is stored twice — on the global account and on the school-local profile of the active school. `updateOwnProfile` writes both for the active school only, so a teacher in two schools can show a different name in each; the teacher list reads the school-local copy, and the shell reads whichever school is active. Reconciling them is not desirable (ADR-022 makes them per-school records), but the duplication is worth noting.
- `user.firstName` / `user.lastName` are nullable and only filled once an account saves its name through `/settings`. An account that never has shows its whole `name` in the first-name field, so the form is lossless but the two fields stay combined until the user splits them. A migration deliberately does not guess a split for existing rows.
- The `user` pair and `teacher_profiles` are still written together for a teacher, so a teacher's edits through `/settings` update their account pair as well as the active school's profile. Nothing propagates a name change to the other schools they belong to.
- `/settings` is reachable by any role, and its password form is offered whenever the account exists. An account with no password credential (none is currently creatable through the product flows) would get a mapped refusal rather than a form that explains itself up front.
- `updateSchoolConfiguration` deliberately lets a suspended school correct its own profile — name, timezone, phone, address — because those describe the school rather than add an operational record. Every other settings write refuses a non-operational school. The distinction is intentional but written down in two places that could drift.
- A re-send's free-text reason (up to 500 characters) is stored in audit metadata and is not filtered. It is admin-supplied text inside the school's own tenant, but it is the one place arbitrary text enters the audit trail.
- The `/notifications/history` and classroom-summary drill-downs answer a foreign id with an empty result rather than a null or "not found". Nothing leaks; the response shape is simply weaker than the detail route's, so a caller cannot distinguish "not yours" from "nothing here".


## Audit architecture

Audit logs are append-only records with actor, action, target, school context, timestamp, and structured metadata. They should cover membership changes, attendance corrections, enrollment changes, notification configuration changes, and platform-level school operations. Sensitive metadata must be minimized and access to audit data must itself be authorized.

## Reporting architecture

Reports use tenant-scoped database queries over attendance sessions and records, aggregated by PostgreSQL. There is no warehouse, analytics service, or precomputed aggregation table; the daily and monthly attendance reports read the registers directly.

The percentage rule is stated once in `src/features/reports/attendance-policy.ts` and is **recorded-only**: the denominator is the attendance records that exist in the report's scope, never a student-count times a period-count, and `PRESENT` is the only present-equivalent status. `LATE` and `EXCUSED` are reported as themselves; nothing folds a late arrival into present or an excused absence into absent. `attendancePercentage` returns `null` when nothing was recorded, which the interface renders as a dash rather than as 0%. Unrecorded occurrences — scheduled registers with no session — are counted separately (`occurrenceTally`) and never enter the percentage.

Report scope is a range plus a school academic year, always clamped to the year's frozen term (`clampMonthToYear`): a Jalali month is converted to `[start, endExclusive)` once and intersected with `originalStartDate`/`originalEndDate`, so a month that straddles a term boundary reports only the days the year covers. Teacher scope is the same `teacherClassroomAccessCondition` the register uses, applied in every report query, so a report cannot show a class the teacher could not open.

Classroom and student summaries (`summary-queries.ts`) sit on the same layer: they call `countRecordedStatuses` and `attendancePercentage` rather than computing attendance again, so a summary and a report cannot disagree, and their activity figures are counts only — the outcome vocabulary carries no grade, so no score or performance percentage is produced. A classroom summary resolves its class under the tenant and the teacher's timetable scope (returning `null` for a class the reader may not see); a student summary proves tenancy through an enrollment, and covers *every* enrollment the student holds in the year so a mid-term transfer is reported rather than silently merged. Both list activity history with a SQL `limit`.

Query shape follows the data: `countRecordedStatuses` groups by status in SQL, `listDailySessionTallies` groups by session, and the monthly per-student table paginates a page of enrollment ids then fetches their grouped counts — three statements for a class of forty, not one per student. `attendance_sessions` is indexed on `(school_id, classroom_id, business_date)` and `(school_id, teacher_membership_id, business_date)`, and `attendance_records` on `(school_id, attendance_session_id)` and `(school_id, enrollment_id)`, which is what these reads and the drill-down use; no new index was needed.

## Risks and safeguards

| Risk | Safeguard |
|---|---|
| Cross-tenant resource access | Verified membership context, tenant predicates, composite foreign keys, negative tests. |
| Attendance and SMS inconsistency | Transactional outbox. |
| Duplicate SMS delivery | Idempotency key and provider attempt logs. |
| Cross-tenant reference in SQL | Composite `(school_id, …)` foreign keys on every tenant-owned relationship; proven by raw-SQL negative tests. |
| Historical data loss | Restrictive deletes and archive/close states. |
| Incorrect day boundary | School timezone and explicit business-date storage. |
| Overloaded domain modules | Feature-oriented organization and direct, concrete services. |
| Unsafe platform queries | Separate Platform Admin authorization path. |

## Implementation status

Per-phase completion history and verification dates live in `docs/ROADMAP.md`; decision rationale lives in `docs/DECISIONS.md`. This section states only what is currently in the code.

- **Authorization (Phase 3):** `src/lib/auth/authorization.ts` / `authorization-core.ts` resolve the session, load the verified `ACTIVE` membership, and treat a requested `schoolId` as a selector only. Membership mutations are Zod-validated, tenant-scoped, transactional, and audited.
- **Global academic years:** `src/features/academic-years/` defines the platform calendar and its lifecycle, with a platform-unique code, service-enforced non-overlapping ranges, and a published-year date freeze.
- **School academic years:** `school_academic_years` (migration `0020`, renaming `academic_years`) is the participation row every dependent table already referenced. It adds the global link, the immutable term snapshot, and the four-state school lifecycle; dependent `academic_year_id` values were preserved by the rename, so classrooms, timetable, attendance, enrollment, and teacher-hour foreign keys needed no change. `src/features/academics/policy.ts` owns the lifecycle transitions and the `acceptsEnrollments` / `isOperationalAcademicYear` predicates the services share.
- **Student identity / enrollment:** migration `0021` splits the person from the registration: `students` loses `school_id`, `status`, and its admission number, and gains optional `father_name`/`gender`; `enrollments` gains the admission number and takes the lifecycle `status`. The person's id is unchanged, so every enrollment, guardian link, attendance record, and activity record keeps pointing at the same person; a student with no enrollment is given an archived enrollment in its school's earliest year so its admission number survives.
- **Enrollment closure:** migration `0022` narrows `enrollments.status` to `ACTIVE`/`CLOSED` and adds `enrollment_closure_reason` with a paired check. The old values map by meaning (`WITHDRAWN→DROPPED_OUT`, `GRADUATED→GRADUATED`, `ARCHIVED→COMPLETED`), no row is deleted, and the admission-number index's predicate moves from `status <> 'ARCHIVED'` to `status <> 'CLOSED'`. `src/features/students/schema.ts` owns the closure vocabulary and the operator rule that `COMPLETED` is written only by the year's close.
- **Withdrawn transfer work:** migrations `0023` and `0024` remove an abandoned cross-school transfer attempt: its `student_transfers` table and `transfer_status` enum, and the denormalized `enrollments.global_academic_year_id` column with the platform-wide active-enrollment index built on it. The enrollment still reaches its global year through `academic_year_id` → `school_academic_years.global_academic_year_id` (Phase 4), so nothing is lost; `0024` aborts rather than dropping the column if any stored value disagreed with its school year.
- **Platform schools:** `src/features/schools/` gives the school entity its own platform identity and lifecycle. `requirePlatformAdmin` now has callers: `/platform` creates schools (with their Ministry of Education code, digits only), edits their identity, suspends/reactivates/archives them, and adds or changes memberships for existing accounts. School status is read through one rule (`isOperationalSchool`) by every operational write path, so a suspended school is read-only uniformly. The school-level `updateSchoolStatus` that previously let a School Admin change their own school's status is removed; only Platform Admin decides a school's lifecycle.
- **Account settings:** every user has a shell account control and `/settings`, which edits only display name and password — not mobile (the login identity), role, or access status. The name is written to the account pair and to the active school's teacher profile only; the form loads from the pair so an untouched save cannot reorder a name (ADR-030). Password change delegates to Better Auth `/change-password` without `revokeOtherSessions`, because a Server Action cannot write the replacement cookie.
- **Teacher registration / OTP:** authorized-number registration, public `/register`, and one guarded approve/reject/deactivate transition are complete; OTP is provider-independent, purpose-specific, keyed-hashed, and refuses the fixed-code provider in production. Known limits: no real SMS provider (the registration code is the development fixed code in the server log); a number authorized by several schools yields a pending membership at each; the teacher-role requirement on a profile membership is service-enforced only.
- **Academic management (Phase 4)** and **students / guardians / enrollments (Phase 5):** complete — tenant-scoped, operational-school-restricted, audited, with effective-dated non-overlapping enrollments and one-way enrollment closure that never rewrites history.
- **Attendance (Phase 6):** per-period sessions with effective-roster validation, status upsert, weekday/operating-day and shift rules, weekly alternating responsibility for split periods, the submission window, correction audits, and transactional notification intent. Delivery is Phase 8 (complete): see the notification paragraph above.
- **Classroom activities (Phase 7):** `src/features/activities/` creates, edits, lists, archives, and restores a classroom activity. Three categories — group work, homework, exam — each with its own result shape: a two-way status, a five-point quality, or a 0–20 score in half points. The vocabulary, the shape map, and the score bounds live in `policy.ts`, with Persian labels kept in code; the school, academic year, and creator are derived from the verified context and the classroom row, never accepted from the client. Writing is a teacher's work: a teacher's write is gated by the same timetable-access rule the register uses and only the creator may edit or archive, while a School Admin reads every activity and writes none — every write service refuses one (ADR-077). A teacher's activities are also private to that teacher (ADR-078): the list, the detail read, and the write resolver all filter on `createdByMembershipId`, so a colleague teaching the same class resolves nothing. Each activity names a lesson drawn from the teacher's own timetable for that class, re-read server-side on every write. The date is bounded by the year's frozen term and by the school's own today. Archiving is soft and dated (`archived_at`/`archived_by_membership_id`, held to `status` by a check), leaves every record in place, and is reversible. A record of an activity result queues one `ACTIVITY` intent per SMS-eligible guardian inside the recording transaction (`notification-services.ts`) when the school's rule for that category qualifies the result, composed from the student, activity title, category, Jalali date, and Persian outcome label — never the note or description. A correction sends nothing; removing an outcome withdraws a pending intent and refuses when one was already attempted. Delivery is Phase 8 (complete).

Student outcomes are recorded per student through the activity (`outcome-services.ts`), one row per enrollment per activity, upserted on `(activity, enrollment)`. A bulk save validates every row before writing anything, so an ineligible student refuses the whole submission with a sentence naming them; eligibility is the enrollment being effective in the activity's classroom on the activity's date, which is the same date rule the roster uses. Reading is scoped to the activity — which is itself scoped to the school and, for a teacher, to a class their timetable reaches — so an enrollment or activity id from elsewhere resolves to nothing. Writing is narrower than the class: only the activity's author may mark it, so a colleague holding an hour in the same class cannot correct another teacher's activity, and a School Admin reads every outcome and writes none (ADR-077/078). The first recorder is preserved, the last editor is stamped, and each genuine change writes an audit event carrying the previous value; removing an outcome is audited too. Archived activities refuse marks and keep what was recorded, and restoring duplicates nothing. Reports and delivery are both implemented.

Persisted coverage runs through the `test:integration:*` wrapper scripts (auth, account, teachers, otp, schools, academic-years, school-years, identity, phase4, phase5, phase6, scheduling), each in an ephemeral migrated database. Unit tests cover the pure policy modules. See `docs/MIGRATION_TESTING.md` for what each suite asserts.

### Phase 6 scheduling model

Decision rationale is in ADR-031 through ADR-037; the schema shape is in `docs/DATA_MODEL.md`. The structure, in brief:

- `src/features/scheduling/` is the single source of when a class meets. Shift shape (`shiftType`, `rotationBaseDate`) and operating days live on the school settings row; the day is the ordered list `school_periods`; `timetable_entries` joins a classroom to a weekday, a period, one of its two hours, a subject, and the single teacher who holds that hour.
- An assignment is **one teaching hour**. A period therefore holds two entries, so a full lesson, a single-hour lesson, and a period split between two teachers/subjects are all facts about which rows exist — no mode column.
- A teacher's claim to a classroom is the hours they teach in it (`scheduling/policy.ts`); a class names no homeroom teacher. `class_teachers` is gone.
- `teacher_weekly_hour_requirements` (per teacher per academic year) is the scheduling gate: no figure or zero means no slots. `assignTimetableHours` refuses a clash in another classroom and a write that would exceed the figure, counting a re-saved cell as no new hour. `src/features/teachers/hours.ts` is the pure rule; enforcement is in the service, not the UI.
- `src/features/scheduling/week.ts` is the single pure resolver for the school week (Sat=1…Fri=7), operating days, the rotation index and applicable shift of a date, the split period's responsible teacher, and the assigned-hours summary.
- A period carries both shifts' times; which pair applies on a date is resolved from that date's shift, never stored. The attendance deadline is measured from the period's end **in the active shift** plus the grace period, and stored on the session so later timetable or policy edits cannot move it.
- Attendance is per period: `submitAttendance(classroomId, periodId, businessDate)` derives the year and responsible teacher server-side, refuses a non-operating day, a weekday the period is not scheduled on, a period outside the applicable shift, and — for a teacher — a submission outside the window or in a week the rotation does not name them. A School Admin is exempt from the window (correction is their job) but not the scheduling rules.
- `attendance_sessions` stores the period, the responsible `teacherMembershipId`, and `applicableShift`, but not the subject (a split period holds two). The window itself is one pure resolver, `attendance/window.ts` (`UPCOMING`/`OPEN`/`GRACE`/`EXPIRED`/`SUBMITTED`/`CLOSED`), read by both the UI badges and the service refusals.

For a split period the two teachers alternate weekly, anchored on the academic year's `startDate` in whole school weeks (no calendar reset), so past and future dates resolve without a job having run. Alternation never changes assigned hours, which are counted from the timetable, not from who registers.

## Remaining sequence

Steps 1–6 (decisions, data model, auth/tenant context, academic management, students/enrollment, attendance/audit) are complete, Phase 7 is complete (classroom activities, daily and monthly attendance reports, classroom and student summaries, the printable student performance report), and Phase 8 is complete: the notification outbox, Mock SMS processing, attempt history, manual re-send, the `/notifications` delivery list, and per-school notification rules (`docs/PHASE8_NOTIFICATIONS.md`). Phase 9 is in progress — hardening: Phase 9.1 closed the Phase 8 loose ends, 9.2 added the Playwright end-to-end suite, and 9.3 swept the reports, activities, and notification routes for tenant and role authorization (three gaps closed, see the known-gaps list). Remaining: database constraint and transaction tests, retention decisions, and operational documentation. See `docs/ROADMAP.md` for phase detail.
