# ZangYar Architecture Decisions

This file records product and architecture decisions for the initial MVP. Decisions marked **Proposed** require confirmation before schema implementation; those marked **Superseded** are kept for history and point at what replaced them.

Each ADR states **Decision / Rationale / Consequences**. Rationale is the durable part — it explains *why* a shape was chosen and what failed without it, so later changes do not reopen a question already settled. Where an ADR supersedes another, the earlier record is shortened to its decision and replacement reason rather than deleted, because the history is what explains the current shape.

## ADR-001: Use a shared database with explicit tenant ownership

**Status:** Accepted

**Decision:** Use one PostgreSQL database and shared tables. `schools` is the tenant root, and every school-owned entity has an explicit `schoolId`.

**Rationale:** This keeps the initial deployment simple while making tenant boundaries visible in every query, mutation, index, and relationship. Composite foreign keys can enforce same-tenant relationships.

**Consequences:** All queries need tenant predicates and all domain services need verified tenant context. Database-level tenant isolation is complemented by server authorization; frontend filtering is never sufficient.

## ADR-002: Keep users global and model school access through memberships

**Status:** Accepted

**Decision:** Authentication users are global. `schoolMemberships` connects a user to one or more schools and carries school-level authorization.

**Rationale:** A teacher or administrator may work with multiple schools while retaining one login identity. Better Auth remains responsible for identity/session concerns; domain membership remains the source of truth for school business access.

**Decision:** A membership has exactly one role: `SCHOOL_ADMIN` or `TEACHER`. A user cannot hold both roles through one school membership.

## ADR-003: Keep Platform Admin separate from school roles

**Status:** Accepted

**Decision:** Platform Admin authorization is an explicit platform-level assignment, not a special school membership role.

**Rationale:** Platform operations span tenants and must not be granted accidentally by a school-level role.

**Consequences:** Platform-wide queries and routes require a separate authorization check and should be auditable.

## ADR-004: Treat guardians as contact records in the MVP

**Status:** Accepted

**Decision:** Guardians are school-owned contact records associated with students through `studentGuardians`. They do not authenticate and do not have a portal.

**Rationale:** The MVP's parent-facing capability is SMS delivery, not self-service access.

**Decision:** A non-null normalized guardian mobile number is unique within a school. A guardian without a mobile number cannot receive SMS. Consent and retention rules remain open.

## ADR-005: Make students school-local

**Status:** Accepted

**Decision:** A student belongs to one school-local record. Cross-school identity matching is not implemented in the MVP.

**Rationale:** This avoids introducing a global person identity and complex privacy/merging rules before they are needed.

**Decision:** National ID is optional. When provided, it is normalized and unique within the school; platform-wide uniqueness is not enforced.

## ADR-006: Bind classrooms and enrollments to academic years

**Status:** Accepted

**Decision:** Classrooms belong to an academic year. Enrollments connect students to a classroom within that year. Historical records remain tied to their original year.

**Rationale:** Academic-year transitions must not rewrite historical class and attendance context.

**Decision:** Classroom transfers are supported during an academic year. Enrollments include an inclusive start date and exclusive end date; transfers close the previous enrollment and create a new non-overlapping enrollment. Attendance remains linked to the enrollment effective on its business date.

## ADR-007: Use a daily attendance session with future lesson extensibility

**Status:** Superseded in part by ADR-031

**Decision:** Attendance is represented by `attendanceSessions` and `attendanceRecords`. The MVP creates one daily session per classroom and school-local date; `sessionKind` leaves room for future lesson-level sessions.

*Superseded:* ADR-031 arrived at the lesson-level model this anticipated: a session is now one timetable entry on one date, `sessionKind` is dropped, and the school's period timeline is what defines the sessions a day produces. The record-level reasoning below still holds.

**Rationale:** The session/record split supports daily batch entry now and lesson or subject sessions later without changing student enrollment relationships.

**Decision:** No mandatory finalization step is included in the initial MVP. Teachers may correct same-day attendance for assigned classrooms; School Admins may correct attendance for any school date; every correction is audited. A later correction window or finalization workflow may be added without changing the core attendance model.

## ADR-008: Use a transactional notification outbox

**Status:** Accepted

**Decision:** Attendance transactions create notification outbox records in the same database transaction. A separate processor sends SMS and records provider attempts. School Admins configure which attendance statuses trigger SMS in the admin panel; the policy decision is snapshotted with each outbox item.

**Rationale:** Attendance submission must not wait for or fail because of an external SMS provider, while notification intent must not be lost after a successful attendance transaction.

**Consequences:** Outbox processing requires idempotency, retry classification, claiming behavior, and operational visibility.

## ADR-009: Start with a Mock SMS provider

**Status:** Accepted

**Decision:** Implement the provider boundary and Mock SMS Provider first. Do not select or integrate a real Iranian SMS provider until provider requirements are confirmed.

**Rationale:** Provider APIs, sender identity, delivery reports, pricing, and compliance requirements are not yet selected.

## ADR-010: Enforce same-tenant relationships in the database

**Status:** Accepted

**Decision:** Carry `schoolId` on school-owned join and dependent tables and use composite foreign keys where practical.

**Rationale:** Application checks can be bypassed by mistakes in query composition. Relational constraints provide a second line of defense against cross-tenant relationships.

**Consequences:** Schema definitions are more explicit and some foreign keys contain multiple columns. This is intentional for tenant safety.

## ADR-011: Store instants and business dates differently

**Status:** Accepted

**Decision:** Store instants as timezone-aware timestamps and school-local business dates as `date`. Resolve attendance day boundaries using each school's timezone, defaulting to `Asia/Tehran`.

**Rationale:** A daily attendance date is a school business concept, not a server-local timestamp. Separating the two prevents boundary errors.

**Decision:** User-facing forms may accept Persian-calendar dates, which are converted to Gregorian dates before storage.

## ADR-013: Tenant-safe student roster ownership

**Status:** Accepted

**Decision:** School Admins may manage all student, guardian, relationship, and enrollment records within their verified school. Teachers have read-only access through active, date-effective classroom assignments and receive projections without guardian mobile or national ID.

**Rationale:** Student records are school-owned, while classroom assignment is the teacher resource boundary. A student ID alone must never bypass assignment checks.

## ADR-014: Enforce non-overlapping enrollment ranges

**Status:** Accepted

**Decision:** Enrollment ranges use `[startDate, endDate)` semantics and are protected by a PostgreSQL exclusion constraint in addition to application validation. Relationship rows and enrollment history are retained through status/close transitions.

**Rationale:** Application checks provide useful domain errors, while the database constraint prevents concurrent classroom transfers from creating overlapping history.

## ADR-015: Coordinate academic-year closure with enrollment closure

**Status:** Accepted

**Decision:** Closing an academic year is one server-owned transaction. It changes the year to `CLOSED`, archives only active enrollments in that year at the year end, writes audit events, and leaves student global status, terminal enrollments, classes, and historical records unchanged. Closed/archived-year classrooms are hidden from operational lists and cannot be used for new class creation, teacher assignment, attendance, or enrollment.

**Concurrency and retries:** The status transition uses a compare-and-set guard. `CLOSED → CLOSED` remains a legal idempotent retry, but the enrollment sweep and its audit event run only on the real transition into `CLOSED`.

**Rationale:** Academic-year lifecycle and enrollment lifecycle stay separate data concepts while avoiding partial closure states and preserving historical reporting context.

## ADR-016: Reactivate profiles without reopening history

**Status:** Accepted

**Decision:** School Admins can explicitly reactivate `WITHDRAWN`, `GRADUATED`, or `ARCHIVED` student profiles after confirmation. Reactivation changes only `students.status`; it never reopens an enrollment, assigns a class, or changes historical records. The action remains tenant-scoped and uses the existing student transition service.

**Superseded by ADR-060.** `students` no longer has a status, and there is no reactivation operation: the enrollment is closed one-way and a returning student is registered anew. The part of this decision that survives is the one it was really about — reactivation never reopens an enrollment or rewrites history — which is now structural rather than a rule.

**Rationale:** A student's global profile lifecycle is distinct from academic-year enrollment history. Requiring explicit confirmation prevents accidental reactivation while keeping prior records immutable.

## ADR-017: Use a shared typed action/form boundary

**Status:** Accepted

**Decision:** Shared forms use `ActionResult`/`ActionState` for validation, safe server errors, field-level errors, pending state, duplicate-submit prevention, and success feedback. `ActionForm` supports caller callbacks for dirty-state and post-success UI updates. Relationship/contact edits that belong to one guardian profile submit through one existing edit action rather than separate relationship and contact saves.

**Rationale:** One submission boundary prevents partial UI saves, keeps server error details private, and makes form behavior consistent across the application.

## ADR-018: Keep visual controls reusable and dependency-free

**Status:** Accepted

**Decision:** Shared `Select` renders a branded accessible listbox while retaining a hidden native select for form submission. It uses rounded menus, Persian RTL alignment, primary selected state, and muted gray hover state. The Jalali picker and sidebar use dependency-free shared SVG/icon primitives rather than adding an icon package.

**Rationale:** Native option popup styling is OS/browser-controlled and inconsistent. A shared control gives ZangYar consistent radius, spacing, focus, hover, and selection treatment without introducing unnecessary dependencies.

## ADR-025: Register teachers by authorized mobile number, with admin approval

**Status:** Accepted (supersedes ADR-021)

**Decision:** A School Admin registers only a mobile number — no name, no account, no invitation. That row in `teacher_registrations` is a durable authorization: "this number may join us". The person then self-registers at a public page by entering the number, proving it with an OTP, and supplying their own name and password. Registration creates one global identity (reused if the number already has one) and, for every school that authorized the number, a `TEACHER` membership in `PENDING_ADMIN_APPROVAL` plus a `teacher_profile` carrying the supplied name. Access is granted only when the admin approves, which moves the membership to `ACTIVE`. Rejection moves it to `REJECTED`.

**Rationale:** Invitations inverted the wrong way round: the admin asserted a person's name before any account existed, and the delivery of a link was a manual step with nothing to send it. Registering the number instead means the school's only claim is the one it is actually entitled to make — that a number may join — and the person supplies their own identity. It also removes the invitation token entirely, along with the plaintext-link handling it required.

Placing the approval states on `membership_status` rather than a parallel column is what makes the gate trustworthy: every existing authorization path already filters `status = 'ACTIVE'`, so a pending or rejected teacher is denied everywhere without a single check being edited, and there is no path that could forget to consult a second table.

**Consequences:** `teacher_invitations` and its token helpers are removed; the drop is dependency-clean because nothing referenced that table. The registration row is durable rather than consumed, so an authorized-but-unclaimed number stays visible to the admin and the record of who authorized it survives. A number may be authorized once per school, enforced by a partial unique index; withdrawing an authorization on an unclaimed number deletes the row and frees the number to be re-added (see ADR-027). A mobile can be authorized by two schools, and registration then yields one identity with a pending membership at each. Mobile correction is allowed while the number is unclaimed and refused afterwards, because the number is the login identity once the person owns it. The personnel code is the teacher's to supply at registration rather than the admin's (see ADR-028). The registration OTP is verified before the completion transaction opens, so a wrong code's attempt counter is not rolled back with the transaction that rejects it.

## ADR-027: Treat teacher approval as the activation transition, not a separate workflow

**Status:** Accepted

**Decision:** Teacher management keeps exactly two storage axes and no more. `teacher_registrations.status` answers *authorization* — may this number register? — and runs `PENDING → CLAIMED`, terminal either way. `school_memberships.status` answers *access* — may this person use the school? — and carries `PENDING_ADMIN_APPROVAL`, `ACTIVE`, `REJECTED`, `SUSPENDED`. Because only `ACTIVE` grants access, approving a pending registration *is* activating the teacher, so approval, rejection, deactivation, and reactivation collapse into one service (`setTeacherStatus`) guarded by one transition matrix, with `ACTIVE → SUSPENDED` as deactivation and any return to `ACTIVE` as approval or reactivation. Withdrawing an unclaimed authorization deletes the registration row; withdrawing a claimed one is deactivation of the membership.

**Rationale:** Two columns exist because the two questions are genuinely different — an authorization can exist with no person attached to it, which is why the registration row and not the membership is the anchor — so merging them into one status column would conflate "may register" with "may access" and make an authorized-but-unclaimed number indistinguishable from a rejected teacher. The redundancy was not in storage but in vocabulary and code: three services (`approveTeacher`, `rejectTeacher`, `setTeacherMembershipStatus`) each re-derived the same legality question, three audit action names described one kind of event, and the UI offered a different control depending on which page you were on. One matrix means a state can only be reached by a move that was declared legal, and both surfaces render the actions that matrix derives instead of deciding for themselves.

Deleting rather than flagging an unclaimed authorization follows from what the row is: the admin's own assertion about a number nobody owns. There is no membership, profile, or account to orphan — verified by test rather than argued — so keeping a tombstone row would preserve nothing while still occupying the uniqueness slot. The audit event is written inside the same transaction, so the withdrawal outlives the row it describes. Once the number is claimed the row *is* the durable record of who authorized it, so it is retained and the access decision moves to the membership, consistent with ADR-012's archive-over-delete rule.

**Consequences:** `REJECTED` is reachable from `PENDING_ADMIN_APPROVAL` and recoverable through the same transition that approves a pending teacher; an `ACTIVE` teacher cannot be rejected, only deactivated, because rejection is a decision about a registration rather than a way to end access. `REVOKED` remains in the `teacher_registration_status` enum for rows withdrawn under the earlier model, and now only means "deletable but no longer correctable". Every write is a compare-and-set on the status just read, so concurrent decisions produce a reported conflict rather than a silent overwrite. The transition matrix is pure and unit-tested on its own, including that no transition ends where it started and that no loss of access is a one-way door.

## ADR-028: Keep the personnel code on the teacher's profile, supplied at registration

**Status:** Accepted

**Decision:** The personnel code is stored only on `teacher_profiles`, and it is supplied by the teacher in the public registration form rather than by the School Admin authorizing the number. `teacher_registrations` carries no name and no personnel code — only the number, its status, and the resulting membership. The field is optional, and a School Admin can correct it after registration from the teacher's page.

**Rationale:** The personnel code is a school-local employment attribute of the teacher, which is exactly what ADR-022 established `teacher_profiles` for. It was briefly duplicated onto `teacher_registrations` so the admin could set it while authorizing a number, but that row exists before any person does, and the admin is not entitled to assert a teacher's own employment details — the same reasoning that already kept the teacher's *name* out of the admin's form. Once the teacher supplies it, the registration copy has no reader left: both are written at the same moment, when registration creates the profile. Removing the column instead of leaving a dead duplicate is what keeps "the admin asserts only that a number may join" a property of the schema rather than a convention.

Leaving it optional matters because not every school issues personnel codes, and a required field would let such a school's configuration block its own teachers from registering. The per-school partial unique index still applies at registration, so a code already taken at one authorizing school surfaces as a conflict the person can resolve; that is the correct place for the check, because the code's uniqueness is a school-local fact.

**Consequences:** `teacher_registrations.personnel_code` is dropped, so a code that an admin had set on an *unclaimed* registration is discarded — it was an unconfirmed intent, not a fact, and nothing read it. Existing profiles keep their code, since it was already copied there at completion. Admin list search and sorting for the code now read the profile, which means an unregistered number no longer matches a personnel-code filter — it has no code yet. A wrong code is recoverable through the existing teacher edit form rather than requiring a database edit.

## ADR-026: Verify the registration OTP outside the completion transaction

**Status:** Accepted

**Decision:** `completeTeacherRegistration` verifies and consumes the OTP *before* opening its transaction, rather than inside it.

**Rationale:** The attempt counter must survive a rejected attempt, or the ceiling is meaningless. Attempting to write that counter from a second connection while the caller's transaction holds the row lock deadlocks, and writing it inside the transaction means the abort rolls it back. Verifying first is the only arrangement that both keeps the limit real and keeps the transaction short. The cost is that a code is consumed even when the subsequent transaction fails (for example, when no school authorized the number); that is acceptable because the failure mode is "the code is spent", which is the safe direction.

**Consequences:** A caller that verifies inside its own transaction still gets correct single-use behaviour, but the attempt ceiling holds only if that caller commits. Nothing in the application does this; the OTP service documents the constraint on `VerifyOtpOptions.tx`.

## ADR-021: Separate teacher invitation state from membership and identity state

**Status:** Superseded by ADR-025

**Decision (historical):** A teacher was provisioned by a School Admin, never by self-registration; provisioning created a `TEACHER` membership and issued a one-time activation invitation whose state lived on `teacher_invitations` (`PENDING`/`REVOKED`/`CONSUMED`, derived `EXPIRED`), deliberately apart from `school_memberships.status`. The account was created verified but with no credential, so activation was the only path that linked one.

**Why it was replaced:** ADR-025 inverted the flow — the admin authorizes a mobile number and the person self-registers — which removed the invitation token, the plaintext-link handling, and the admin's claim to a person's name. The separation principle survived: authorization state (may this number register?) stays distinct from access state (may this person use the school?).

## ADR-022: Model the teacher's school-local record separately from the membership

**Status:** Accepted

**Decision:** Teacher-specific attributes that only mean something within one school, currently the personnel code, live on a `teacher_profiles` row that is one-to-one with a school membership. The row carries an explicit `schoolId` constrained to the membership's school through a composite foreign key, and the profile's personnel code is unique within the school when present.

**Rationale:** The membership already expresses identity, role, and access, so adding teacher-only columns to it would put fields that are meaningless for a School Admin on every membership row. A separate record keeps each table's meaning unambiguous while preserving the invariant that the profile describes exactly one membership in exactly one school.

**Consequences:** Reads that show a teacher join the profile. Deactivation and reactivation continue to act on the membership, so the profile row is retained rather than deleted, consistent with the archive-over-delete rule. The database cannot express "this membership has the TEACHER role" through a foreign key, so that requirement stays enforced in the service layer, the same known gap already recorded for a timetable entry's teacher, which the database cannot prove is a `TEACHER` either.

## ADR-023: Make OTP challenges purpose-specific and store them keyed-hashed

**Status:** Accepted

**Decision:** One-time codes are held in `otp_challenges`, keyed by `purpose` (`TEACHER_ACTIVATION`, `LOGIN`, `PASSWORD_RESET`) as well as by normalized mobile number. Only a keyed hash of the code is stored: HMAC-SHA256 under a server-side secret, compared with `timingSafeEqual`. Challenges carry their own attempt ceiling, expiry, and resend cooldown, and may be linked to a school membership. Delivery goes through an `OtpProvider` interface selected by configuration, with a Development-only fixed-code provider for the MVP.

**Rationale:** Better Auth's phone-number plugin already implements OTP storage, but it stores the code in plaintext (`code:attempts` in the `verification` table), has no purpose concept, no resend cooldown, and no way to associate a challenge with a membership — so it cannot satisfy purpose-specific verification, per-purpose throttling, or tenant-scoped activation. Keeping a separate table also stops us depending on a third party's internal storage format.

The hash is keyed because the code space is small: a six-digit code has only 10^6 values, so an unkeyed digest would be exhaustible offline in milliseconds from a single leaked row. This is the opposite of the reasoning for invitation tokens in ADR-019's slice, which are 256-bit random values and therefore correctly stored under a plain SHA-256.

**Consequences:** Codes are never recoverable from the database, and the plaintext appears only in the provider's delivery call — in development, a single server-log line. Verification is single-use under a row lock, and a failed attempt commits its incremented counter on its own connection, because a counter written inside a transaction that then aborts would be rolled back and would allow unlimited guesses. Purposes are separated at the storage key, so a code issued for one flow cannot satisfy another.

## ADR-024: Refuse the fixed-code OTP provider in production

**Status:** Accepted

**Decision:** The Development OTP provider issues a configured fixed code. Provider selection is configuration-driven, and an unsafe configuration is refused before it can run: `development` in production throws unconditionally at startup, with no override; the reserved `sms` name throws rather than silently falling back; and a missing provider fails closed when a code is requested. When no provider is configured, the production default is `none`, which is tolerated at startup so an ordinary build and boot still succeed without OTP configuration.

**Rationale:** A fixed, publicly known verification code is exactly what makes local development workable and exactly what must never be reachable in production. The distinction between "unsafe configuration" (refuse at startup) and "no provider configured" (refuse at request time) is what keeps a production build honest without making it impossible to boot.

**Consequences:** `pnpm build` succeeds with no OTP variables set, while `OTP_PROVIDER=development` in production fails fast. Provider-specific settings — the fixed code, the hash secret — stay inside the OTP layer and never reach business logic or a lognable summary. Adding a real SMS provider means implementing `OtpProvider` and extending the selection function; no change to the OTP service, the activation flow, or the UI. This follows ADR-009's "provider boundary first, real provider only after requirements are confirmed" for the same reason.

## ADR-012: Preserve historical records through status and archive transitions

**Status:** Accepted

**Decision:** Close or archive schools, academic years, students, classrooms, notifications, and other historical entities rather than deleting records referenced by operational history.

**Rationale:** Reports, audits, and notification history require stable references.

**Decision:** Operational records use archive/status transitions instead of destructive deletion in the MVP. Detailed retention, export, privacy, and formal guardian-consent requirements remain deferred until before production launch.

## ADR-019: Use the Iranian mobile number as the login identity

**Status:** Accepted

**Decision:** The login identity is the user's Iranian mobile number, not an email address. Better Auth's phone-number plugin supplies password-based sign-in and the `phoneNumber` / `phoneNumberVerified` user fields. `src/lib/mobile.ts` is the single canonicalization point: all accepted spellings normalize to `09XXXXXXXXX` before storage and before lookup. A phone number must be verified to sign in.

**Rationale:** Schools know staff by mobile number, and mobile is the identifier SMS delivery already uses. One canonical format prevents the same person from existing twice because of how their number was typed.

**Consequences:** `email` remains required and unique because Better Auth identity rows and account provisioning still provide one; it is not a login credential on the product surface. Better Auth's own OTP endpoints remain disabled — its storage is plaintext, purpose-less, and has no cooldown — and self-service mobile verification for teachers is served instead by the OTP service in ADR-023, whose challenges are purpose-specific and keyed-hashed.

## ADR-020: Restrict the demo tenant bootstrap to development

**Status:** Accepted

**Decision:** The demo school and its School Admin account are created by a development-only operator tool, not by an application route, migration, or production code path. The environment gate runs before the first write and refuses production, any non-development `NODE_ENV`, and any non-local database. The seed is idempotent, never resets an existing password, and never overwrites a profile value an operator changed.

**Rationale:** A bootstrap that writes a known account with a known password is valuable in development and unacceptable in production. A hard precondition, checked before any write, is auditable in a way a documented convention is not.

**Consequences:** Demo credentials live only in development configuration and are never logged or exposed through an application route. Production tenant and account provisioning needs its own flow, which is deferred.

## ADR-029: Track the active school as a preference, not as authority

**Status:** Accepted

**Decision:** A user with memberships in several schools has one active school per request, resolved server-side. The selection is stored as an HttpOnly, SameSite=Lax cookie holding a school id, and it is read back only as a *preference* among the user's already-verified `ACTIVE` memberships. An explicit `schoolId` passed by a caller keeps the strict rule: no verified membership there is `SCHOOL_ACCESS_DENIED`. When no explicit id is passed, the resolver loads the user's active memberships in creation order, opens the one the preference names, and falls back to the first when the preference matches none.

**Rationale:** The alternative — treating a multi-school user as ambiguous and refusing them — makes a teacher who works at two schools unable to use the product at all, which is a legitimate and expected case for teachers (ADR-025 already anticipates one identity with a membership per authorizing school). But the selection cannot be authorization: a school id from the client is exactly the value ADR-001 forbids trusting. Splitting the two roles resolves it. Authorization is always "is there a verified, active membership for this user in this school", and the persisted value only picks among the schools that check already passed. That is why a forged or stale cookie is not a vulnerability: it can name a school the user cannot reach, and it is discarded rather than honored. Ordering the memberships gives determinism, so a user who has never switched always lands in the same school instead of whichever row a planner returned.

**Consequences:** `AMBIGUOUS_SCHOOL` is no longer reachable from the request path: the resolver always selects, either among a user's own memberships or within the single row an explicit `schoolId` can match (unique on `(schoolId, userId)`). The check remains in `selectActiveMembership` as a defensive invariant on a pure function, and the `AMBIGUOUS_SCHOOL` access state is removed. The school switcher is offered to a teacher with more than one school; School Admins never see it, and a single-school teacher does not either, though the server enforces the same rule regardless of what is rendered. Sign-out clears the cookie with the session, so a shared browser carries no school context forward. Persisted coverage lives in `src/features/account/account.integration.test.ts`, run through `corepack pnpm test:integration:account`, including a forged preference naming another user's school and a forged switch request from an unrelated user.

## ADR-030: Store the account's name pair instead of splitting the display name

**Status:** Accepted

**Decision:** `user` carries nullable `first_name` and `last_name` columns alongside the single `name` Better Auth requires. The account settings form loads its two fields from that pair, and `updateOwnProfile` writes the pair and `name` together. When the pair is unset — a legacy account, or one that has never saved its name — the form shows the whole `name` in the first-name field and an empty last name. No code splits a display name on whitespace.

**Rationale:** The form edits a first and a last name, but a global account stored only one `name`, so the fields had to be derived by splitting on the first space. That split is not reversible by any rejoining rule: "محمد رحیم رستمی" became "محمد" + "رحیم رستمی", and saving the untouched form wrote the reordered string back. A teacher never hit this because `teacher_profiles` already holds a real pair (ADR-022); the global account was the only place guessing. Storing the pair removes the guess at its source, and `name` remains for Better Auth, so the session and any existing reader are unaffected. The columns are nullable and rows are left null by the migration rather than filled by splitting `name`, because a migration-time split would permanently bake one interpretation of every existing multi-word name into the database — the same error, made once and irreversibly. Showing the whole name in one field is lossless: `joinDisplayName` of that pair is the original string, so an untouched save is a no-op and the user can split the fields themselves.

**Consequences:** A teacher's edits continue to write the school-local profile of the active school as well, so their account pair and that profile stay in step. Other schools that person belongs to are untouched, which is consistent with ADR-022. `splitDisplayName` is removed and replaced by `nameFieldsFor`, which never derives a split. Existing accounts appear with a combined first name until they save a corrected one; the account surface notes this rather than pre-splitting. Unit coverage is in `src/features/account/profile.test.ts`.

## ADR-031: Model the timetable as the source of teaching assignment, and attendance per period

**Status:** Accepted

**Decision:** A teacher's assignment to a class is the weekly timetable. The school's shift shape is two columns on its settings row (`shiftType`, plus `rotationBaseDate` when it rotates), its operating weekdays are `school_operating_days`, and its day is the single ordered list `school_periods`; `timetable_entries` joins a classroom to a weekday, period, subject, and the teacher or teacher pair responsible. The per-class `class_teachers` table is removed, and the one thing it held that is genuinely an attribute of the class — the homeroom teacher — becomes a single nullable column on `classrooms`. Attendance is recorded per period: `attendance_sessions` is unique on `(schoolId, timetableEntryId, businessDate)` and carries the subject, the responsible teacher, and the shift that actually ran, and `attendance_session_kind` is dropped. The hours an assignment consumes are stored on the assignment (`scope`, and the `hourCount` that follows), and mandatory weekly hours per teacher per academic year live in `teacher_weekly_hour_requirements`.

**Superseded in part (ADR-033):** the shift table and the per-shift period table described above were replaced by school-level settings, and the period's own `hourCount` moved onto the assignment.

**Superseded in part (ADR-034):** the assignment is now one teaching hour rather than one period, so the scope, the hours, and the second teacher are gone; and the class's homeroom teacher was dropped rather than kept as a column.

**Superseded in part (ADR-035):** the session is keyed on the period rather than on the timetable hour, so a split period is one register whose responsible teacher alternates weekly.

**Rationale:** `class_teachers` recorded that a teacher belonged to a classroom for a date range, which is not the question anyone actually asks. The school asks *when* a teacher teaches, whether the week adds up to their contract, and — where a single period is split between two teachers — whose hour a given week is. A date-ranged membership row can answer none of those: the first needs a weekday and a period, the second needs an hour worth, and the third needs a stated rule for alternating responsibility. It also described two different relationships in one row, because `subjectId` and `isPrimary` were independent ideas that happened to share a table, and its own partial unique index had already reduced the "primary" half to at most one row per classroom — the shape of a column, not of a relation.

Period-level attendance follows from the same fact. If a class meets six times a day, one daily session cannot say which lessons were registered; the daily model existed only because the MVP started there, and `sessionKind` was the placeholder for exactly this. Making the session belong to a timetable entry means "which periods are still unsubmitted" becomes a query rather than a computation, and the responsible teacher is recorded rather than re-derived.

Storing a period's hours rather than deriving them from its clock times is what makes the reporting rule expressible without special cases. "A two-hour period" and "two one-hour periods" are both just rows, a break is a row worth zero, and the assignment total is a sum. The clock times keep their own job — ordering the day and computing the submission deadline — and are not asked to double as an accounting unit.

**Consequences:** Teacher access to a roster, a timetable, and an attendance write is now decided by holding a slot in the classroom or being its homeroom teacher, declared once in `src/features/scheduling/policy.ts` and consulted by every path. All time-dependent resolution — the school week, the rotation index, which shift is in session, which of a shared slot's two teachers owes it, and the hours summary — lives in the pure `src/features/scheduling/week.ts`, which is unit-tested at the week and rotation boundaries. `attendance_sessions.submissionDeadlineAt` is computed once and stored so a deadline cannot move under a teacher when the timetable or the school's window is edited; a School Admin is exempt from it, because correction is their job (ADR-007), but not from the scheduling rules. Shifts and their entries are archived rather than deleted once they have run, consistent with ADR-012; a period, being configuration, is deletable until something references it. Migration `0010_phase6_scheduling` drops `class_teachers` and the session-kind enum and deletes attendance rows, which its NOT NULL columns could not otherwise accommodate — the task that owns the migration treats existing data as disposable, and that is the only reason it is safe.

## ADR-032: Make mandatory weekly hours the gate to scheduling, recorded at approval

**Status:** Accepted

**Decision:** A teacher's mandatory weekly hours are recorded in `teacher_weekly_hour_requirements` for the school's `ACTIVE` academic year, and a teacher whose figure is unset or zero cannot be given timetable slots. The figure is written as part of approval — the dialog collects it and `setTeacherStatus` writes both in one transaction — and corrected afterwards by `setTeacherWeeklyHours`, which is a separate service. The rule itself is the pure module `src/features/teachers/hours.ts`. An `ACTIVE` teacher with no usable figure is reported as `AWAITING_HOURS` rather than as `ACTIVE`.

**Rationale:** Approval previously granted access and left the teacher's workload unspecified, which the timetable then could not act on: giving a teacher slots without knowing how many they owe makes the assigned-hours report meaningless and lets a school overshoot or undershoot a contract by accident. Making the figure part of approval closes that gap at the moment the admin is already deciding about the teacher, rather than as a second task they might not realise they have.

Zero and missing are deliberately the same answer. A school that owes a teacher no hours has no reason to schedule them at all, so treating a recorded zero as "configured" would let a value that means nothing open the gate that exists to require a real number. The consequence to know is that a genuine zero is expressed by leaving the row absent.

The display status is derived rather than stored. `ACTIVE` with no figure is a real state — the teacher can sign in and cannot be scheduled — and reporting it as plainly active would overstate what they can do. Folding it into `membership_status` would add a fourth value to the one column every authorization check filters, and would make a statement about configuration look like a statement about access; deriving it instead needs no migration and cannot be reached for a pending, rejected, or deactivated teacher, because the flag only refines the active case.

The gate lives in the scheduling service, not the interface. `assertSchedulableTeacher` is what every timetable write passes through, so a hand-made request cannot schedule an unconfigured teacher and the UI only reflects the rule — the same arrangement ADR-010 describes for tenant scoping, applied to a configuration precondition.

**Consequences:** Approval requires an active academic year and fails with a sentence saying so when there is none, because the obligation belongs to a year and there is nowhere to record it otherwise. A reactivation does not ask for the figure again: it keeps what is on file, so re-entering it cannot silently change a number the admin did not come here to edit, and the dialog's hours field is driven by the action's `requiresWeeklyHours` flag — derived server-side like the rest of the action — rather than by the button that was pressed. Teachers approved before this rule exist in the `AWAITING_HOURS` state, which is what makes the backlog visible and gives the edit form something to clear; `src/features/teachers/hours.test.ts` and `status.test.ts` cover the boundaries, and `test:integration:teachers` covers approval-with-hours, refusal without them, the active-but-unconfigured state and its resolution, and the two status filters that now distinguish it.

## ADR-033: Put the shift on school settings, drop period kinds, and move hours onto the assignment

**Status:** Accepted (supersedes the shift and period parts of ADR-031; the assignment and split parts are superseded by ADR-034)

**Decision:** The school's shift is two columns on `school_settings` — `shiftType` (`MORNING`, `AFTERNOON`, `ROTATING`) and, when it rotates, `rotationBaseDate` — rather than rows in a `school_shifts` table. The school's day is the single ordered list `school_periods`, carrying only an `ordinal`, a `startTime`, and an `endTime`: no kind, no label, no hour count. Breaks are not modelled. `school_operating_days` loses `shift_id` and is keyed on `(schoolId, dayOfWeek)`. `timetable_entries` loses `shift_id` and gains `scope` (`FULL` or `SINGLE_HOUR`) with the `hourCount` derived from it, so a full assignment is a period's two hours and a split assignment is one hour to each of two teachers who alternate weeks. `attendance_sessions` gains `applicableShift`, recording the shift that actually ran.

**Rationale:** ADR-031 modelled a shift as a table because it assumed a school might run several, each with its own periods. That assumption stopped holding the moment a period acquired no kind and no label: with no way to say "this is a break" or "this is a morning period", a period is just a time range, and one time range list can only belong to one shift. A shift table would then have held exactly one row, or several rows sharing a single period list — a column dressed as a relation. Moving `shiftType` onto the settings row puts it next to the operating days, which it belongs with: which days a school is open is part of what kind of school it is, and saving them separately would let a date be briefly schedulable under a week that had already been replaced.

Dropping the period kind and the break rows is the same simplification seen from the other side. A break is not a thing the school schedules — it is the gap between two periods, already implied by their times, so a break row existed only to be skipped by everything that read the list. Removing it means the period list *is* the day, with nothing in it that has to be filtered out, and `ordinal` counts one kind of thing.

Moving the hours onto the assignment is what the two-hour period forces. A period is naturally two hours; sometimes one teacher takes both, and sometimes the school splits it into an hour each for two teachers who alternate. If the duration lived on the period, those would be two different periods with the same clock times, which is not a distinction the timetable can draw — the period is the same occasion either way. Putting the figure on the assignment lets one period be simultaneously "two hours of A's week" and "one hour of A's and one of B's", and makes the assigned-hours report a sum with no arithmetic on clock times. It also lets the database check the pairing: a `FULL` assignment is two hours, a `SINGLE_HOUR` one is one hour and necessarily has a partner and an anchor.

`applicableShift` on the session records what actually ran rather than re-deriving it. A rotating school's answer for a given date depends on the anchor, and an anchor is an editable setting; a register from last month must keep saying which shift it was submitted in even after the anchor moves.

**Consequences:** `db:migrate` on an existing database drops `school_shifts` and `school_shift_periods` after clearing their dependants, and migration `0011` deletes existing period, timetable, and attendance rows because the new columns are NOT NULL and carry meanings no existing row can supply — a period had no scope, a session had no shift, an entry's hours were the period's. The task that owns the migration treats current data as disposable. Two validations were added and are enforced in the service, not the UI: the school's operating week is checked before a period's own weekday so the refusal names the real cause, and reducing the operating days is refused while assignments or attendance depend on the removed days. A period cannot be edited onto times another period already occupies, because the submission deadline is measured from a period's end. The whole feature is configured from one page (`/academics/periods`, which replaces `/academics/shifts`), with the shift type as a radio group and the base date disabled unless the shift rotates, since the server refuses a base date on a fixed shift and a control that offers an impossible combination is a control that lies.

## ADR-034: Assign the timetable one teaching hour at a time, and drop the class's liable teacher

**Status:** Accepted (supersedes the assignment and split parts of ADR-031 and ADR-033; its attendance-granularity part is superseded by ADR-035)

**Decision:** A timetable assignment is one teaching hour rather than one period. `timetable_entries` gains `hour_index` (1 or 2, checked) and loses `scope`, `hour_count`, `partner_teacher_membership_id`, `rotation`, and `rotation_base_date`; `primary_teacher_membership_id` becomes `teacher_membership_id`, since there is no longer a secondary one. A period therefore holds two entries — its two hours — and each names its own subject and its own teacher. The unique guard moves from `(schoolId, classroomId, dayOfWeek, periodId)` to the same key plus `hourIndex`, so a class occupies each hour of a slot once. The service is `assignTimetableHours` (one teacher and one subject over a selected set of hours) and `clearTimetableHours` (archives the entries holding selected hours), replacing `upsertTimetableEntry` and `deleteTimetableEntry`. `classrooms.homeroom_teacher_membership_id` and its composite foreign key are dropped, and with them `setHomeroomTeacher` and the branch of `teacherClassroomAccessCondition` that consulted it. Assigned hours become a count of rows rather than a sum over a stored duration.

**Rationale:** ADR-033's model gave a period one row carrying a scope, a nullable partner teacher, and a rotation mode. That shape can express exactly one thing beyond a plain lesson — two teachers sharing *one* subject on alternating weeks — because the row has one `subjectId` and both teachers must name it. The product needs a period whose two hours are two different lessons with two different teachers, which that shape cannot hold at all: there is nowhere to put the second subject. The same limitation appears from the interface's side, where the requirement is "select the cells, then pick a teacher and a course": cells are hours, and a form that writes hours is what a grid of hours asks for.

Numbering the hour makes the scope, the partner column, and the rotation columns unnecessary rather than merely redundant. The scope and the hour count were derived from whether a partner was present; the partner was a second teacher kept in a column because there was only one row to keep them in; and the rotation described how that second teacher took their turn. Once a period has two rows, a second teacher is just the teacher of the other row, "how much of the period" is "which hour", and the three shapes the school uses — a full lesson, a single hour, a period split between two lessons — are all facts about which rows exist and what they name. Nothing stores the shape, so nothing can contradict it.

Dropping the hours count in favour of counting rows is what keeps the arithmetic honest. An assignment *is* an hour, so the assigned-hours report, the mandatory-hours comparison, and the clash check are counts with no clock arithmetic and no duration to disagree with the rows. Keeping a duration column would reintroduce the very question the hour-numbering answered — whether a period's two rows are one lesson or two — in the one place it cannot be answered.

The class's liable teacher goes because a column no interface can set is not a relationship to authorize on. The class-definition form no longer asks for one, and keeping it would have left teacher access to a roster resting on a value the product offers no way to write. Every teacher relationship a class has is now an hour inside it, which is one rule rather than two, and the access condition says so.

**Consequences:** Migration `0012` deletes existing timetable, attendance, outbox, and log rows before the reshape, because a single entry cannot be split into the two hour rows the new shape needs without inventing a second subject and teacher for a lesson that never had one; the task that owns it treats current data as disposable, which is the only reason it is safe. Teacher assignment is now checked against four conditions in one transaction: the teacher holds an active `TEACHER` membership here with a positive recorded figure, no selected hour is already theirs in another classroom, and the hours they would hold after the write do not exceed that figure. The last is a projection rather than a count — the cells being reassigned are deducted before the cells being given are added — so correcting a cell a teacher already owns is not refused as an overrun, which is the case a naive count would get wrong. The interface at `/academics/timetable` becomes a grid of days by periods with each period drawn as its two hours, and the assignment form moves below it: select cells, name a teacher and a lesson, save. A period whose two hours hold the same teacher and subject is drawn as one cell spanning both, and its label says "two hours", so a joined full period is distinguishable from a half-filled one at a glance. The form's teacher list is filtered to teachers with recorded hours and shows each one's remaining capacity, and conflicting cells are marked, but both are the interface reflecting a decision `assignTimetableHours` makes rather than making it. `resolveEntryTeacher` is deleted: responsibility is read from the row, so there is no rotation left to resolve for a date.

## ADR-035: One register per period, with weekly alternating responsibility for a split period

**Status:** Accepted (supersedes the attendance-granularity parts of ADR-031 and ADR-034)

**Decision:** Attendance is recorded per classroom period per business date. `attendance_sessions` loses `timetable_entry_id` and `subject_id` and gains `period_id`; the responsible teacher stays. Its uniqueness becomes `(schoolId, classroomId, periodId, businessDate)` and its reference follows to `school_periods`. `submitAttendance` takes a `classroomId`, a `periodId`, and a `businessDate`. When a period's two hours name two different teachers, the two alternate weekly and each owes the register for the whole period in their own weeks; the other is refused. The alternation is a pure function of the date — `resolveAttendanceRotationTeacher` in `src/features/scheduling/week.ts` — anchored on the academic year's `startDate` and counted in whole school weeks from the week that date opens.

**Rationale:** ADR-034 made attendance per teaching hour, which is right for a period one teacher holds and wrong for a split one. The product's rule for a split period is that one teacher owns the *whole* period for a given week and the two alternate — a fact about the period, not about either hour. Two per-hour registers cannot express it: there would be two sessions to hand between the teachers, two deadlines, and two places a register could disagree about whether the period had been taken. Keying the session on the period makes "who owes this" a single question with a single answer, and lets the two subjects of a split period stay where they belong, in the timetable, instead of forcing the session to name one of them.

Anchoring on the academic year's start date is what makes the alternation survive a year boundary. A rotation counted from a calendar week number resets in January, which would flip the parity mid-year and hand a period to the wrong teacher for the rest of the year; counting whole weeks from the year's own first day has no such reset, and needs no special case for leap years, month boundaries, or holidays, because none of them change how many weeks have elapsed since the anchor. The anchor is snapped to the school week it falls in, so a year that opens mid-week still changes over on a Saturday. The teacher holding the period's first hour takes the opening week.

Leaving the rotation out of storage is the same choice ADR-034 made about the shape of an assignment: the anchor is a date the school has already fixed, so a stored week-owner on each row would be a second source of truth for a fact already derivable from data on hand — and it would go stale the moment the year's start date were corrected. The interface asks the same pure function for any week it displays, past or future, so a teacher's history and a future forecast cannot disagree.

**Consequences:** Migration `0013` deletes existing attendance, outbox, and log rows: the new columns are NOT NULL and no per-hour row can say what a period-level register should. The task that owns it treats current data as disposable. The refusal order in `submitAttendance` is load-bearing and now explicit: the period must exist in this school, the school must be open on the date, and the date's weekday must be one the period is scheduled on — in that order, because "the school is closed" is the fact that explains the refusal where it applies, and a weekday filter applied during the read would collapse the first and third cases into one less useful "not found". Teaching hours are untouched: assigned hours are still counted from the timetable, so alternating responsibility changes who registers a period, never how much anyone teaches. `attendance_sessions` no longer names a subject, so a notification for a split period names both of its lessons together rather than picking one. The attendance workspace shows, for a rotating period, whose week it is and which week number of the year, so a teacher looking at a period they cannot submit sees why.

## ADR-036: Give a period both shifts' times, and default the rotation anchor and operating week

**Status:** Accepted (extends the period model of ADR-033 and ADR-035)

**Decision:** `school_periods` gains nullable `afternoon_start_time` and `afternoon_end_time` alongside the existing `start_time`/`end_time`. A fixed school keeps only the opening pair; a rotating school states the afternoon pair too, and which applies on a date is resolved from the shift that date falls in through `resolvePeriodTimes` rather than stored. The attendance submission deadline is measured from the period's end **in the active shift**, plus the configured grace period. Overlap between periods is checked per shift. In the interface, the operating days default to Saturday through Wednesday when the school has never saved a week, and the rotation anchor defaults to the active academic year's start date. The School Shifts and Periods page lays the settings panel out narrower than the periods panel, and the `/academics/shifts` link is corrected to `/academics/periods`.

**Rationale:** A rotating school alternates between two shifts week by week, and the two shifts do not have to begin and end at the same clock times — an afternoon session commonly starts later and runs later. With one pair of times on the period, the schedule could describe only one of them, and the deadline for an afternoon week was measured against a morning clock. Holding both pairs on the period is what makes the two shifts genuinely different schedules of the same day rather than the same schedule run twice. Keeping the opening pair in the original, non-null columns is what leaves a fixed school — and every existing row — unchanged and needs no backfill: the afternoon pair is null for them, and a rotating school that has not entered one falls back to the opening times rather than to a schedule nobody wrote, which is the same fallback the shift resolver itself uses. Resolving rather than storing the applicable pair keeps the anchor a single editable fact: correcting the year's start date or the rotation anchor moves every derived deadline with it, where a stored pair per date would go stale.

The deadline follows the active shift for the same reason it followed the period at all: a register a teacher is late for is late against the clock they were working to, and for a rotating week that is the afternoon's. Applying the grace period after that actual end time — not after the opening shift's — is what makes a late-afternoon submission neither wrongly accepted nor wrongly refused.

Overlap is per shift because the two shifts are separate schedules that may legitimately share clock times: a morning period and an afternoon period have no reason to avoid each other, and refusing a school's afternoon 13:00 because its morning also uses 13:00 would be refusing a conflict that does not exist.

**Consequences:** Migration `0014` is additive — two nullable columns and a check that the afternoon pair is all-or-nothing and ordered — so it deletes nothing and needs no data reset, unlike the migrations before it. `resolvePeriodTimes` is a pure function in `src/features/scheduling/week.ts`, unit-tested at the morning, afternoon, and no-afternoon-schedule boundaries, and consulted by the attendance deadline, the attendance slot list, and the timetable grid header so all three agree on what time a period runs. The deadline uses the shift-aware end time; the operating-week and weekday checks are unchanged. Two defaults are added without writing anything on the school's behalf: `DEFAULT_OPERATING_DAYS` is shown pre-checked only when the school has saved no week (the schema requires at least one day, so an empty set can only mean "never configured"), and the rotation anchor is prefilled from the active year's start date but remains the admin's to change and is stored only on their save. The `SchoolTimetableSettings` read reports `operatingDaysConfigured` separately from `operatingDays`, so a caller that needs to know whether the school is actually open is not satisfied by the default it is merely being shown. The settings and periods panels are given unequal widths — settings the narrower — because each period now carries two shifts' worth of times and an edit affordance while the settings hold a handful of choices; on a narrow screen they stack, settings first, so the day the periods are defined against is chosen before the periods themselves.

## ADR-037: Judge an occurrence's submission window with one pure resolver, and exempt the School Admin from it entirely

**Status:** Accepted (refines the correction policy of ADR-007 and the deadline of ADR-035 and ADR-036)

**Decision:** Whether a period's register may be written is decided by `resolveAttendanceWindow` in `src/features/attendance/window.ts`, a pure function taking the current instant, the period's start and end, the stored deadline, whether a session already exists and whether it is closed, and the asking role. It returns one of six states — `UPCOMING`, `OPEN`, `GRACE`, `EXPIRED`, `SUBMITTED`, `CLOSED` — plus `canSubmit` and a `blocker` sentence. Both the attendance page's badges and `submitAttendanceForContext`'s refusals call it, so the interface and the service cannot disagree about what is submittable. A teacher may write between the bell and the lapse of the grace period. A School Admin is exempt from the window entirely — the bell included — and only a closed session refuses them.

**Rationale:** The window was previously expressed twice: as a stored deadline the write path compared against, and as an ad-hoc `sessionId ? "ثبت شده" : "ثبت نشده"` badge on the page. Those two answer different questions, and neither could express the states a teacher actually experiences — a period that has not begun, one running now, one whose grace period is expiring, one gone cold. A single resolver that both sides call is what makes "the page offers it, so the server accepts it" a structural property rather than a coincidence of two conditions being written to match.

Exempting the School Admin from the *whole* window, rather than only the deadline, is what makes ADR-007's "any school date" literally true. The earlier reading held them to the bell, which quietly excluded the date an admin is preparing for — and a register for a period that has not happened yet is exactly what a school loads ahead of time. There is nothing to corrupt there: the freedom ADR-007 grants exists so a wrong status can be corrected, and a date with no register has no status to correct.

The state still reports the occurrence honestly whoever asks. An admin looking at tomorrow sees "در انتظار شروع" and one looking at last week sees "مهلت تمام شده"; `canSubmit` separately says whether *they* may act.

**Consequences:** The page derives its badges from the instants the query resolved, not from a pre-judged state word, so it re-judges as the clock moves without another read. The clock it compares is `useSyncExternalStore` over a shared 30-second ticker, whose server snapshot is the instant the server resolved the page — carried down as `serverNow` — so an occurrence sitting exactly on its bell or its deadline cannot render one state on the server and another on hydration. `getAttendanceWorkspaceForContext` now also returns the register's existing statuses, so a correction opens from what is on record instead of from a fresh row of "حاضر", and `getAttendanceSummaryForContext` reports `openPeriodCount` and `overduePeriodCount` — the periods a teacher could take now and the ones past their deadline unregistered — which the dashboard shows as a task rather than folding into a total. Two service defects are fixed by this work: the timetable rows a period's register is built from can span several weekdays, and were read ordered by hour alone, so the weekday check compared the submitted date against whichever day's row happened to come first — a period meeting twice a week refused its second day; the rows are now narrowed to the submitted weekday before the responsible teacher, subjects, and window are derived from them. Unit coverage is `src/features/attendance/window.test.ts`; the persisted suite covers a teacher before the bell, a teacher past the deadline, an admin correcting after it, and the two-weekday period.

## ADR-038: Let an already-Persian domain message reach the operator instead of collapsing to a generic failure

**Status:** Accepted (extends the error boundary of `src/lib/actions/messages.ts`)

**Decision:** `toUserMessage` maps English domain messages to Persian as before, and now also passes through a thrown message that is already written in Persian, treating it as known and safe to show. Untranslated English internals still collapse to the generic sentence.

**Rationale:** Two conventions had grown up side by side. Services about records that exist only inside the application — students, enrollments, teachers — raise English messages that this module translates, so the wording lives in one place. The scheduling and attendance services write the sentence directly, because a refusal like "the school does not operate on this day" is a statement about this school's configuration and routing it through an English key would be a longer path to the same words, with a second place for the two to disagree. The translator only knew the first convention, so every scheduling and attendance refusal — including the whole submission window — arrived at the operator as "انجام این عملیات ممکن نشد": a sentence that names nothing and suggests nothing, on the exact screens where the reason is actionable.

Recognising the script is what tells the two conventions apart without a registry of duplicated keys. A message written in Persian was written for a reader, so showing it is not a leak; an English internal that matches no key is still replaced by the generic sentence, so the set of things that can surface is widened by exactly the messages someone chose to phrase for an operator.

**Consequences:** A Persian refusal now reaches the teacher or admin verbatim, which is what makes "the grace period has expired" distinguishable from "this period is not yours this week". The guarantee that no unmapped internal detail leaks is unchanged, because the check is on the message's script rather than on its content, and `safeLogMessage` still records the original server-side for every failure. `src/lib/actions/execute.test.ts` continues to assert that an unmapped internal message collapses to the generic sentence.

## ADR-039: Split the dashboard by role at the query, and record administrator edits on the record itself

**Status:** Accepted (extends ADR-037 and the correction policy of ADR-007)

**Decision:** The dashboard is two shapes served from one route. `getDashboardDataForContext` resolves the reader's role and returns a union: a School Admin gets `overview` (active classrooms, students, teachers, and the day's occurrences counted as submitted / pending / missing) and attention items across the school; a teacher gets `teacherOverview` (their own classrooms, their students, and the periods the week handed them) and `teacherOverview` is null for an admin, `overview` null for a teacher — the absent shape is not fetched, not merely hidden. Both are built from `listAttendanceSlotsForContext`, which is already role-scoped.

Administrator edits to attendance are recorded on the record: `attendance_records` gains nullable `admin_edited_at` and `admin_edited_by_membership_id`, both null until a School Admin changes an already-recorded status, and never cleared afterwards. `recorded_by_membership_id` keeps its meaning — who took the register — and is no longer overwritten by a correction. Corrections made by an admin are audited as `ATTENDANCE_CORRECTED_BY_ADMIN` rather than `ATTENDANCE_CORRECTED`.

**Rationale:** The two roles open the same screen with different questions. An admin is asking whether the school's day is being recorded; a teacher is asking which of their own periods they owe. One read could not answer both without either showing a teacher school-wide figures they cannot act on — and should not be ranked against — or showing an admin a single classroom's worth of a school they are responsible for. Making the split at the query, and returning a union whose absent half is genuinely absent, is what makes "teachers never see school-wide data" a property of the payload rather than of a conditional in a component: there is no field for a teacher's response to carry.

Recording the admin edit on the record is what closes the gap the audit log left. `audit_logs` already said who changed a status to what, but nothing on the record said it had been touched, so a teacher opening a register they had submitted saw their own submission presented as untouched with the school's change invisible. A timestamp pair on the record answers the question where it is asked. Stamping only the *first* admin edit, and never clearing it, is what makes the tag mean "the office has been here" rather than "the last keystroke was the office's" — a correction followed by the teacher re-editing inside their window must not erase the fact that the school intervened. The timestamp and the administrator are a pair by check constraint, so a half answer cannot exist.

Leaving `recorded_by_membership_id` alone under correction is the same reasoning from the other side: an admin editing a teacher's submission must not destroy the evidence that the teacher submitted it, and "who took the register" and "who last touched it" are different facts that one column cannot carry at once.

**Consequences:** A teacher's dashboard payload has no `overview`, so a school-wide figure cannot be rendered from it by mistake; the authorization is that the figures were never read, which is tested by the role split in `getDashboardDataForContext` and the integration coverage of the tag. The attendance page's three filters — class, period, submission status — are URL parameters applied server-side; class and period narrow the query, while submission status is applied to the resolved slots because "missing" is a fact about a window, not a column. The filter applies to the *list* and never to the pickers, so choosing a status cannot make the class you were about to pick vanish. `window.ts`'s `resolveAttendanceWindow` is what the dashboard, the filters, the active-occurrence count, and the register all read, so none of them can disagree about an occurrence's state. Unit coverage is `src/features/attendance/window.test.ts`; the persisted suite covers the tag being raised on an admin edit, kept across later edits, the next-week teacher on a split period, and the filters' intersection.

## ADR-040: Address the open register separately from the filters, and scope the administrator's day by grade

**Status:** Accepted (extends ADR-039; amends the attendance filter contract)

**Decision:** Three pieces of state on the attendance page are now three separate query parameters rather than two overlapping ones.

- `gradeId` is the administrator's **scope**. It names exactly one grade and there is no "all grades" value; an absent `gradeId` means "the first grade with classes today", resolved by the query in the school's own grade order. The class picker offers only the chosen grade's classes.
- `classroomId`, `periodId`, `submissionStatus` are **filters**. They narrow within the scope and combine by intersection.
- `openSlotKey` (`classroomId:periodId`) is **which occurrence's register is open**. It is not a filter and is never written by a filter change.

A `view` parameter (`active` | `day`) selects between the periods in session at this instant and the whole day. `active` is the default. An opened occurrence is *added back* to the list when the reading would have hidden it, rather than suppressing the reading: the view toggle keeps saying what it says, and the card is on screen to be selected instead of open off-list. `isAttendancePeriodActive` — a new pure function beside `resolveAttendanceWindow` — answers "is this class in session right now" from the period's resolved instants.

**Rationale:** The card's link used to carry the filter pair, which meant clicking a tile silently rewrote the filters, and the list then came back describing only the card just clicked. Selection and filtering are different acts on different objects: one asks to look at a register, the other asks for a narrower list. They were conflated because the same two ids happen to name both, and a system where the same parameter means two things will keep re-deriving the wrong meaning.

Keeping `openSlotKey` separate is what makes "selected" survive a filtered list and a changed view, and what lets the empty state distinguish the three causes it can have. The card's own link writes only `openSlotKey`, built from the current query string, so neither opening a card nor leaving one changes a filter. Scoping the day by grade rather than offering "all grades" follows from the same reasoning from the other direction: a single-select whose unset value meant "everything" is a control with two meanings in one state, and it makes the class list ambiguous the moment two grades hold a class named "اول". A school's day is browsed a grade at a time, so the scope is stated rather than inferred.

`isAttendancePeriodActive` is separate from the window state because the state cannot answer "is a class in session": a register already taken reports `SUBMITTED` for the rest of the day, which is the right answer to what a teacher looking back wants, and the wrong answer to an administrator asking which class is happening now. It compares the instants the query resolved from the shift, the period schedule, and the week's rotation, so a rotating school's afternoon is read from the afternoon times and nothing is hardcoded.

**Consequences:** `listAttendanceSlotsForContext` takes an optional `gradeId` and joins `grades`, so every slot now carries its class's grade and grade order; the join is on an active grade, so a class in a retired grade cannot appear. `AttendanceSlot` gains `gradeId`, `gradeName`, and `gradeSortOrder`. `buildAttendanceFilterOptions` draws grades from the whole day — a picker offering only the grade you are already in is a dead end — and classes and periods from the chosen grade, before the other filters narrow, so a filter cannot hide the option you were about to switch to. The workspace also reports `daySlotCount` and `activeSlotCount` so the three empty states can be told apart, and `compareSlots` is exported and shared so the re-added occurrence lands in the day's order rather than in a second one. The filter count `totalSlotCount` is now the scoped count rather than the whole day's, since the grade is not something the clear action resets. `QuickActions` takes an `isAdmin` flag and omits "Add Student" for a teacher rather than hiding it, since a teacher's route is refused by `requirePageAccess(["SCHOOL_ADMIN"])` and the link only led to that refusal. Unit coverage of `isAttendancePeriodActive` is in `window.test.ts`; the persisted suite covers the default grade scope, the class list being restricted to it, a grade with no classes, opening a register without narrowing the list, the opened occurrence being restored under the active reading, and the active-period narrowing and widening.

## ADR-041: A class is deleted only when nothing depends on it, and archived otherwise

**Status:** Accepted (**supersedes** the archive-only rule this ADR originally recorded; extends ADR-017's catalog pattern and ADR-007's correction policy)

**Decision:** Class management offers two destructive-looking actions, and which one a class gets is decided by what it carries.

- **Delete** removes the class outright. It is permitted only when the class has **no enrollment rows of any status** and **no attendance session at all**. Between those gates it also removes what exists only because the class does: its timetable assignments, its class activities, and their records.
- **Archive** retires the class without removing anything: it leaves every list, picker, and attendance screen, while its enrollments, timetable, and registers stay where they are.

Both are enforced in the service, not in the interface. The row menu offers Delete only for a class delete would accept, and offers Archive for the rest, so the two are never both unavailable and never both meaningless.

**Rationale:** This replaces the earlier rule that a class is only ever archived. The argument for archive-only was that a class is referenced with `on delete restrict` by enrollments, timetable rows, attendance sessions, and class activities, so a real `DELETE` would either fail or — with cascades — destroy a school's attendance history to remove one row from a list. That argument is still correct about the cascade, and the design answers it directly rather than by refusing to delete at all: the destructive power is bounded by a gate instead of by the absence of the feature.

What the gate protects is asymmetric, and the two halves are not equally negotiable. An **enrollment** is a fact about a student's schooling; a class whose students have all since left still holds their enrollment rows, so the count is over every status and not only the active ones. An **attendance register** is the record the school sends home and the one thing here that cannot be reconstructed. So when either is present the answer is a refusal that names the obstacle, not a cascade that takes it. What remains after both gates is a class nobody was ever put in and nothing was ever recorded against: a duplicate or a mistake, which is exactly the case an administrator means by "delete", and keeping it as a retired row to accumulate was not what they asked for.

Archiving stays because the refusal needs somewhere to go. A class with history is one an administrator legitimately wants out of the list, and "you cannot delete this" with no alternative would be a dead end; archive is that alternative, and it is the reason the attendance gate can afford to be absolute.

The deletes are written out in dependency order rather than left to database cascades. The foreign keys referencing `classrooms` stay `on delete restrict` and keep acting as a safety net: a table this sequence forgets fails the delete loudly instead of silently losing rows — which is precisely how the attendance gate was caught, since attendance is the table the sequence deliberately no longer touches. Every statement is scoped by `schoolId` as well as by the classroom.

**Consequences:** `deleteClassroom` replaces the deletion path and `archiveClassroom` is retained beside it; both are reachable from the class table's row menu and both audit (`CLASSROOM_DELETED` carries the name and code, since the row is gone and the log is then the only place its identity survives; `CLASSROOM_ARCHIVED` as before). The class list becomes a table — one row per class, six columns, actions collapsed into a single menu — and its filters become one control per column (name, code, grade) that combine by intersection, held in the URL and matched in SQL; the older single term `q` still narrows the list so existing links keep working. `enrolledCount` counts every enrollment rather than only active ones, because it is the figure the delete rule turns on. Weekly Schedule is promoted to its own sidebar entry, since the class table's row menu and the sidebar both need a way into it and a primary destination does not belong only behind a row menu. Persisted coverage in `academics.integration.test.ts`: deletion of an unused class including its timetable rows, the enrolled-students refusal, the attendance-history refusal with the register surviving and archiving as the offered path, per-column filters and their combination, the older `q` search, and teacher refusal on all four classroom writes.

## ADR-042: One searchable picker for every choice, and row menus portalled out of the table

**Status:** Accepted (extends ADR-040's filter contract; replaces the native `<Select>` across the product)

**Decision:** Every single-choice control in the interface is now `SearchPicker` (`src/components/ui/search-picker.tsx`), and the native `<Select>` export has been removed from `src/components/ui/field.tsx` so nothing can reintroduce one by accident. The component works in two modes — controlled (`value` + `onChange`) and uncontrolled (`defaultValue`, holding its own state) — so it drops into a server-rendered `ActionForm` without forcing the page above it to become a client component.

Two details make it a replacement rather than a prettier control:

- **It submits the value, not the label.** When given a `name` it renders a hidden input holding the real value beside the visible one, so a form reading `formData.get("gradeId")` receives the uuid a select would have sent rather than the grade's name.
- **`required` is reported, not enforced by the browser.** A hidden input is barred from constraint validation, so `required` becomes `aria-required` and the empty case is left to the server's schema.

Row actions are `RowMenu` (`src/components/ui/row-menu.tsx`), which portals its panel to `document.body` and positions it `fixed` from the trigger's measured rectangle, flipping upward when the space below is short and capped to the space on the side it opens towards.

**Rationale:** A native select cannot be searched, cannot be styled to match the page's typography and direction, and draws its options in an OS list that ignores both. The school's own lists — classes, grades, subjects, years, teachers, statuses — are exactly the lists where typing part of a name is faster than scanning, which is why the class and period filters had already grown a picker while the forms beside them had not. Leaving both meant the product had two ideas about what choosing a thing looks like.

The hidden-input detail is the whole reason the sweep was safe to do in one pass: without it the change from a select to a text field would have silently submitted display text where every schema expects a uuid, and the failure would have surfaced as a validation error on a form that looked correct.

Portalling the row menu answers a bug the layout otherwise guarantees: a table that scrolls sideways must clip its overflow, so a menu rendered inside a row is cut off at the container's edge, and a row near the bottom of a long table had its menu drawn under the content below it. A portal leaves the row's stacking and overflow context entirely, so no ancestor's `overflow` or `z-index` can clip or cover it — and the placement is measured per render, so a flip or a resize re-lays it out from the trigger's current rectangle rather than the one it had when it opened.

**Consequences:** Nineteen selects across eleven files migrated — the class table and its filters, the new-class form, the requirement form, the timetable picker, the student and teacher status filters, the class and year filters in the student table, the enrollment form, the registration wizard, and the guardian relationship field with its free-text escape hatch. `SearchPicker` gained `allLabel` as the clearable option, `disabled`, `required`, `align`, and the uncontrolled mode. Grades and subjects can now be edited and deleted: `updateGrade`, `deleteGrade`, `updateSubject`, `deleteSubject`, each auditing with before and after values, and each delete gated in the service — a grade by a count of every class filed under it, a subject by a count of every timetable hour teaching it — with the count taken inside the transaction that deletes, so a concurrent write cannot slip between the check and the act. `listCatalogUsageForContext` supplies the counts the row menus decide from. Weekly Schedule gained a distinct `timetable` nav icon rather than reusing the open book that means the structure page. Persisted coverage in `academics.integration.test.ts` covers the grade and subject edits with their audit records, both delete refusals, the unused cases deleting, and teacher refusal on all four writes.

## ADR-043: A completion claim is counted from registers, and an activity feed is read from the log

**Status:** Accepted (corrects the dashboard feed introduced with ADR-039; extends ADR-007's audit boundary)

**Decision:** Three related corrections, all of them the same principle — a screen may only state what was actually recorded.

- **Recording completion is counted from `attendance_records`,** not from period states, the timetable, or assignments. `TeacherOverview` gains `recordedPeriodCount`, and the rule that turns two counts into a claim lives in `src/features/dashboard/attendance-completion.ts` as a pure function returning `EMPTY | NONE | PARTIAL | COMPLETE`.
- **A first submission is audited.** `submitAttendanceForContext` writes `ATTENDANCE_SUBMITTED` when no record existed, alongside the existing `ATTENDANCE_CORRECTED` and `ATTENDANCE_CORRECTED_BY_ADMIN`. A re-submission that changes nothing writes nothing.
- **The dashboard's activity feed is a query over `audit_logs`,** narrowed to the viewer as actor, with no string composed for an operation that did not happen.

**Rationale:** The dashboard's day panel reported completion by comparing a count of periods *still owed* against zero. That is the wrong quantity, and it failed in the worst direction: a teacher who had recorded nothing, on a day whose periods had not yet begun, saw "every one of today's registers is complete". The count of what is owed says what the clock is doing; only a saved register says what the teacher did. The two are different facts and the panel was rendering one as the other.

`recordedPeriodCount` is derived from records for the same reason the union in ADR-039 is derived from role: a claim about work should be read from the work. It is counted per period rather than per record — a class of thirty produces thirty rows and one recorded period — and it excludes a session with no records, because a register with nobody on it is not a register. It also cannot be reached from the timetable, so no assignment or scheduled hour can be mistaken for the act of recording.

The audit gap is what made the feed unfixable as written. Only a *change* to an existing record was logged, so "the register was taken" — the one fact a feed about recording needs — left no trace anywhere, and a feed built from the log could only ever have reported corrections. Logging the first submission is the change that lets the feed be honest rather than a presentational one. A re-submission whose values are all identical still writes nothing, so the feed cannot fill with entries for operations that altered no record.

The feed being a query is the property that matters, not the wording: there is no code path that composes a sentence from a comparison, so there is no path by which an entry can appear for something that did not happen. The empty state is the honest rendering of a log with nothing in it.

**Consequences:** `AttendanceFeed` takes resolved activities instead of a count and a date; `getRecentActivities` supplies them, ordered newest first and limited to attendance and enrollment actions because those are what a teacher's dashboard is about. `TeacherDayPanel` renders `attendanceCompletionLabel` and `attendanceCompletionBadge`, so the empty, none, partial, and complete cases are one function with direct unit tests instead of ternaries that only a live clock could exercise. `submittedPeriodCount` keeps its meaning — a window state — and is no longer used for a completion claim. The rule is tested in `attendance-completion.test.ts`; the evidence underneath it is tested in `attendance.integration.test.ts` with a school that operates every day, so the dashboard's date-less "today" is not a function of the calendar in tests either.

## ADR-044: Duplicate codes are caught by the index and attributed to a field

**Status:** Accepted (extends the catalogue writes of ADR-041 and ADR-042; adds field-scoped refusals to the action boundary)

**Decision:** A duplicate catalogue code is detected from the database's unique violation rather than from a read taken before the write, and it is reported as a sentence about the input the administrator typed.

- `src/lib/db/errors.ts` owns the driver-error reading — `UNIQUE_VIOLATION`, `postgresErrorCode`, `postgresErrorDetail` — so the `cause`-chain walk exists once rather than in each feature that needs to match a constraint.
- `src/lib/actions/conflict.ts` defines `FieldConflictError` (an `Error` carrying a `field`) and `fieldConflictFromConstraint`, which maps a flattened driver detail onto the constraint that names the rule.
- `executeAction` (`src/lib/actions/execute.ts`) translates a `FieldConflictError` into an ordinary validation failure whose `fieldErrors` name that field, so it renders under the input through the existing `FieldErrors` slot.
- The capacity bounds and the duplicate test live in `src/features/academics/validation.ts` as pure functions, read by both the Zod schema and the client forms, and the messages are translated in `lib/actions/messages.ts` like every other service message.

**Rationale:** A pre-flight "is this code free" read is the obvious implementation and it is wrong: it answers about a moment that has passed by the time the insert runs, so two administrators saving the same code concurrently both pass their own check and one of them meets the index anyway. Letting the index decide means the duplicate is caught exactly when it exists, and the constraint mapping only decides *which field to blame* for a rule the database already enforced.

The attribution is the part worth a decision record. A duplicate that reaches the generic handler is still refused, so the database is never wrong — but the administrator is shown a banner saying an error occurred, over a sentence naming the input they have to change. Carrying the field on the error type rather than parsing the message keeps the routing explicit: the action layer asks the error what it is, rather than guessing from wording which failures are field-shaped.

**Consequences:** `createGrade`, `updateGrade`, `createSubject`, `updateSubject`, `createClassroom`, and `updateClassroom` wrap their writes in a constraint mapping; `classrooms_school_year_code_unique` is scoped to the year, so two academic years may each hold a room called "A". `CodeField` and `CapacityField` (`src/features/academics/components/classroom-fields.tsx`) check the same rules in the browser and disable the submit while a rule is broken, which is what makes a frontend check validation rather than a warning on a form that submits regardless — the server remains the authority. Persisted coverage in `academics.integration.test.ts` asserts the field each refusal names, that a rename onto an existing code is refused while re-saving a record's own code is not, that the same class code in a different year is allowed, and that zero and over-ceiling capacities are refused with nothing written. `validation.test.ts` covers the pure rules directly, including the Persian and Arabic digit and separator spellings.

## ADR-045: A batch of numbers is one operation that reports per entry

**Status:** Accepted (extends the teacher authorization of ADR-012 and the registration model of ADR-028)

**Decision:** A School Admin may authorize several mobile numbers in one request, and the operation is per-entry in its outcome rather than all-or-nothing.

- `src/features/teachers/bulk.ts` holds the pure parsing and classification: `splitMobileInput` separates on Latin and Persian commas, semicolons, and all whitespace; `classifyMobileInput` returns every entry with either its canonical number or a reason (`INVALID`, `DUPLICATE_IN_BATCH`), and never throws.
- `registerTeacherMobiles` (`services.ts`) adds the third reason the pure layer cannot know — `ALREADY_REGISTERED`, from one school-scoped read of the batch — and writes the survivors in a single transaction with one audit event naming both counts.
- The action is typed to its own payload rather than to `unknown`, because the counts and the per-entry reasons *are* the interface.

**Rationale:** A school onboards teachers in a batch — a column out of a spreadsheet, a line from a message — and entering them one form field at a time is the whole reason the feature exists. The governing rule is that a bad entry is reported rather than fatal: one mistyped number must not cost the administrator the other nineteen. That is why the schema validates only that the text is non-empty and each entry is classified separately, and why nothing in the parsing throws.

The duplicates are judged twice, and the two are different questions. Within the batch it is a statement about the source list the administrator pasted — either they have a duplicate worth knowing about or they mistyped — so the first occurrence is kept and the later ones reported. Against the school's rows it is a statement about this tenant only: the same number may legitimately be authorized at two schools, so the read is scoped by `schoolId` and a number held elsewhere does not block this school.

One transaction rather than a loop of single registrations, because a batch that failed partway would leave some numbers registered and some not with no record the caller can act on, and because the "already registered here" check then costs one read instead of one per number. The `teacher_registrations_school_phone_unique` index stays the final authority, so two concurrent batches racing on the same number are decided by it; the loser meets the generic duplicate refusal rather than a clean per-entry rejection, which is the correct trade against serializing every batch.

**Consequences:** `BulkAddMobileDialog` sits beside the single-number link on the teachers table. It reads the pasted text back as counts while typing — deliberately not classifying, since that verdict is the service's — and renders the result as both counts plus a list of each refused entry with its reason, so the administrator knows exactly which numbers did not go and why. `teacher-row-actions.tsx` was rebuilt around the same `RowMenu` the class table uses, with the access decision left as a visible button and the occasional actions behind the trigger; the unregistered-number correction became `EditMobileDialog` in place of a link to the teacher's page. Persisted coverage in `teachers.integration.test.ts` asserts the added and refused sets with their reasons, that one bad entry does not cost the batch, that tenancy scopes the already-registered check, that the audit event carries both counts, and that a batch with no survivors writes nothing at all.

## ADR-046: The attendance summary is a panel of its own, and it never leaves the page

**Status:** Accepted (corrects the empty state of ADR-039's workspace; adds `AttendanceSummaryPanel`)

**Decision:** The administrator's attendance page renders a summary panel on every path, including when the filters leave no occurrence to open.

- `AttendanceSummaryPanel` counts the day rather than the open register: the occurrences the filters left, the grade's whole day, how many are in session now, and which register is open if any.
- When the filters empty the list it states that plainly, names the count it started from, and says that no partial statistics are shown — and the filter bar above it is the way out.

**Rationale:** The register's own `SubmissionAside` counts the rows of the class whose register is open, so it cannot exist when no register is open; the panel was drawn from it and therefore disappeared exactly when the administrator narrowed the day to nothing. That is the moment the figure is most needed, because an empty list and a filtered-away list look identical and the summary is what tells them apart.

The old path also risked the worse failure of the two: rendering the register's counts with no register would have produced zeros for a day nobody asked about, which reads as "nothing was recorded" rather than "nothing matched". The panel therefore shows nothing numeric when there is nothing to count, and says so, rather than filling the space.

**Consequences:** `AttendanceWorkspace` renders the panel on both paths, in the same aside column, so the layout does not shift when a filter is applied. The empty-state copy names the count the grade holds, which is the one figure that makes the emptiness legible. Nothing about the register, the filters, or the window logic changed.

## ADR-047: Numeric identity fields hold digits and nothing else

**Status:** Accepted

**Decision:** Every field whose value is an identifier rather than prose accepts digits and nothing else.

- `src/lib/digits.ts` gains `toDigitsOnly`, the companion to `toAsciiDigits`: it translates Persian and Arabic numerals and then drops everything that is not an ASCII digit. `toAsciiDigits` is unchanged and keeps non-digits, because its callers translate values that legitimately hold them — a capacity string, a pasted list of numbers.
- `src/components/ui/digit-input.tsx` is the one input for those fields: mobile numbers, one-time codes, personnel codes, admission numbers, national IDs, capacities, and weekly hours. It translates on input, refuses a keystroke that is not a digit, and filters a paste through the same path.
- The personnel code becomes digits-only, which changes what is stored: an existing code holding letters keeps them until it is next edited. Its unique index is unchanged, so a code that becomes a collision through the translation is still refused by the database.

**Rationale:** An identifier is searched and looked up as an exact string, so it must have exactly one spelling. A mobile number typed on a Persian keyboard produces `۰-۹`, which are different code points from the ASCII the account was stored under, and a lookup for one does not find the other. Translating at the input edge is what makes every later comparison work without each reader having to know about localized numerals.

Rejection happens at the keystroke rather than after the fact, so a letter never appears in the field. It applies to a single typed character only: a paste is filtered instead, because a number copied out of a message routinely arrives with a trailing space or dash from the sentence around it, and discarding the whole paste over a formatting character loses the number the person was entering.

**Consequences:** The fields on login, registration, and password reset are `DigitsInput`s, so a number typed on a Persian keyboard arrives in the same canonical spelling the account is stored under and a letter cannot be typed into them at all. Unit coverage is `src/lib/digits.test.ts`.

## ADR-048: A password is ASCII, checked against one shared rule list, and never transformed

**Status:** Accepted

**Decision:** `src/lib/password.ts` holds the requirements as data — minimum length, ASCII only, no whitespace, at least one letter, one ASCII digit, and one special character — and is read by both the field that displays them and the schemas that enforce them.

- `PasswordField` renders the list from the same array and marks each requirement as it is met. An empty value satisfies none of them, so an untouched field shows no checkmarks.
- The value is submitted exactly as typed. Nothing is trimmed, translated, or otherwise rewritten.
- The rules apply where a password is *chosen*: teacher registration, the public reset, and the signed-in password change. The current password is excluded, because it is whatever the account already has.
- Every password field the product renders has a reveal control, including the ones that are not choosing a new password.

**Rationale:** A password typed on a Persian keyboard can pick up characters visually identical to Latin ones but different in code point, and such a password cannot be typed again from a keyboard that renders the other glyph — the account is locked out by a secret its owner believes they know. Requiring ASCII removes that whole class of problem.

It is refused with a sentence rather than transformed, because silently rewriting what somebody chose for a secret makes it a secret they cannot reproduce. That is the same reasoning as ADR-047 applied in the opposite direction: there the value is not secret and normalizing it is what makes it usable, here it is secret and any change is a lockout.

The empty-value rule is stated explicitly rather than left to the regexes, because two of the six requirements are vacuously true on no input and a checklist showing them as satisfied before anything was typed would be a claim about a password that does not exist.

Publishing the requirements is what makes the rule actionable. The alternative — a submission refused with no indication of which of six conditions failed — leaves the person guessing at the shape the field wants, and a rule nobody can satisfy is indistinguishable from a broken form.

**Consequences:** The reset endpoint checks the rules before consuming the code, so a mistyped secret does not cost the person their one-time code. `AccountPasswordForm` keeps a plain revealed field for the current password, since a checklist beside an existing password would tell someone their working password fails rules it was never asked to satisfy. Coverage: `src/lib/password.test.ts` for the rules including the empty and boundary cases, and `teachers/schema.test.ts` for the policy through the registration schema.

## ADR-049: A year's management status and its dates are separate facts, and its range is exclusive per school

**Status:** Accepted

**Decision:** A school's academic years may not overlap, their codes are unique within it, and whether today falls inside a year's range is presented as something distinct from whether the year is active.

- `src/features/academics/academic-year-rules.ts` holds the pure rules: `rangesOverlap` (closed at both ends, so a shared boundary day is an overlap), `isDateActive` (`startDate <= today <= endDate`, display only), `isEditableAcademicYear` (draft and active), and the Jalali default range of 1 Mehr to 31 Khordad of the following year.
- `createAcademicYear`, `updateAcademicYear`, and `deleteAcademicYear` each take a transaction-scoped advisory lock keyed on the school before reading the set they validate against, so the read and the write cannot interleave with another writer.
- Migration `0016_academic_year_range_overlap` adds an `EXCLUDE USING gist` constraint on `(school_id WITH =, daterange(start_date, end_date, '[]') WITH &&)`. Its SQLSTATE `23P01` is mapped like a unique violation, so the end-date field carries the overlap sentence.
- Only draft and active years may be edited or deleted. A closed or archived year's dates already bounded enrollments and registers.

**Rationale:** Overlap and duplicate-code are facts about two rows, so a check followed by a write is a race: two requests can each read a consistent set and each write a row the other did not see. The advisory lock closes that window inside this application; the exclusion constraint closes it for every writer, including a script or a future service that forgets the lock. The constraint is the authority, and the service's own check is what turns a violation into a sentence rather than a driver error.

Status and dates are kept apart because they answer different questions and disagreeing is the normal case. A school builds next year's structure while this year runs, so a draft year is not inactive because of its dates; and a year that was activated but has since expired is a real state an administrator needs to notice. Deriving "active" from the calendar would make a draft year selectable for classes merely because its range happened to include today.

Deletion is gated on six counted dependencies — enrollments, attendance sessions, classrooms, timetable entries, class activities, and teacher weekly hours — and issues no cascade of its own. Each is refused with a sentence naming what holds it, and the foreign keys stay `on delete restrict` as a backstop for any table the list does not know about.

**Consequences:** The years page shows both layers per row and flags only the disagreements — an active year outside its range, and a dated year that is not active — because those are the cases worth acting on. Its create and edit forms run the overlap rule live against the school's other years with the edited row excluded, which is what makes re-saving an untouched form an ordinary save rather than a reported self-collision. Errors appear beneath the button that was pressed, and nothing is cleared until the value changes or the form is resubmitted.

Coverage: `academic-year-rules.test.ts` for the pure rules including both boundary cases, and the `academic year rules` suite in `academics.integration.test.ts` for the persisted behaviour — duplicate code attributed to the code field, every shape of overlap including a single shared day, editing without a self-collision, deletion of an eligible and an ineligible year, refusal to edit or delete a closed year, and cross-tenant refusal.

## ADR-050: Vazirmatn ships with the application

**Status:** Accepted

**Decision:** The font is self-hosted from `public/fonts` through `next/font/local`, declared once in `src/lib/fonts.ts`, with `Tahoma, Segoe UI, system-ui, sans-serif` as the declared fallback chain.

- Three variable woff2 subsets are committed: `arabic` (the Persian glyphs), `latin`, and `latin-ext`. Each covers the full 100–900 weight range.
- `display: "swap"`, so text paints in the fallback immediately and is replaced when the font arrives.
- The CSS variable is still `--font-vazirmatn`, so `globals.css`, `tailwind.config.ts`, and the theme token are untouched.

**Rationale:** `next/font/google` downloads at *build* time, which makes internet access to `fonts.googleapis.com` a build dependency of a school product built for a market where that host is routinely unreachable. The failure is worse than a missing font: a build without access either fails outright or emits an `@font-face` pointing at a host the browser cannot reach, so every page silently renders in whatever the fallback happens to be. Committing the bytes removes the network from the equation entirely.

The fallback chain is ordered for the platforms this actually runs on: Tahoma first because Windows is where a school office machine is and it has the fullest Persian coverage of the candidates, then Segoe UI, then `system-ui` for Android and iOS, whose system fonts already render Persian correctly.

**Consequences:** `public/fonts/` carries ~102 KB of font data in the repository, and the built CSS references only `/_next/static/media/*.woff2` — verified by asserting zero occurrences of `fonts.googleapis` or `fonts.gstatic` in the rendered HTML and in the built CSS. A future licence or version change has to update the committed files rather than a version string.

## ADR-051: The password requirement list is rendered once per form

**Status:** Accepted

**Decision:** `PasswordRequirements` is exported separately from `PasswordField`, and `PasswordField` takes `showRequirements` (default `true`). The account password form and the teacher registration form pass `showRequirements={false}` on both fields of a new/confirm pair and render the list once beneath the confirmation field.

**Rationale:** Two identical checklists stacked between the confirmation field and the submit button is noise: the person reads one, and the second only adds height. The requirement text describes the password being chosen rather than the individual field, so it belongs at the end of the pair.

The list is *not* simply removed from the second field and left on the first, which is what the instruction's wording ("below the new password confirmation field") rules out and what the layout argues for anyway — the confirmation is the last thing typed before submitting.

**Consequences:** The account form now holds both new-password values in state, because the match between the two is a fact about the pair that neither field can see alone, and the single checklist renders from the confirmation field's text. Its submit is disabled on a mismatch, which was previously only reported by the server after a round trip. The login form's existing-field password input is unchanged: it is not choosing a password, so it shows no list at all.

## ADR-052: A class's name is a field, and the year filter is its own control

**Status:** Accepted

**Decision:** The create-class form has a `name` field, and the class table has an academic-year filter beside its name, code, and grade filters.

- The year filter defaults to the school's active year, resolved on the server. `?academicYearId=all` is the explicit "every year" value; the parameter being absent means "the default", so the two are distinguishable.
- A concrete year admits that year's classes whatever its status; the DRAFT/ACTIVE exclusions apply only to the unfiltered list.
- The create form's year picker still offers only years a class can be created in (not CLOSED or ARCHIVED), matching the service's own gate.

**Rationale:** The name column was in the table while the field that sets it was not, so the form could not produce the record it sat beside. The name is plain text with no rule the browser can check, so it is a field like any other.

The year filter earns its own control because the academic year is the coarsest way a school divides its classes: rolling over to next year leaves both years' rooms in one table, and "show me this year's" is the question asked most often. Defaulting to the active year is what makes the page open on current work; the explicit `all` value is what keeps the other years reachable, since an absent parameter cannot mean both "default" and "everything".

**Consequences:** The class count and empty state describe the rows on screen, so they account for the year filter; the "clear filters" control drops every filter including the year, returning the page to the way it opens. The filter's clear control is suppressed when the year value came from the default rather than the address — otherwise it would appear on a page nobody had filtered and appear to do nothing when pressed. Filtering to one year re-reads the code-collision set across *all* operational years, because a filter must not change what the school is allowed to create.

## ADR-053: A second active year is refused with the year in the way named

**Status:** Accepted

**Decision:** `transitionAcademicYear` checks for an existing ACTIVE year before writing, and raises `Another academic year is already active: {name}`. The message is translated by prefix in `lib/actions/messages`, so the year's own name reaches the operator. `mappingDuplicates` also maps the `academic_years_one_active_per_school_idx` violation, so a request that loses the race still reports the rule rather than the index.

**Rationale:** At most one year per school may be active, enforced by a partial unique index. That index is the authority and stays so, but on its own it reports itself as a driver error — `duplicate key value violates unique constraint ...` — which is not a sentence an administrator can act on. Stating the rule in the service is what makes it actionable: naming the year that is already active tells the operator to close that one first, where "another year is active" would send them hunting.

The check cannot replace the index, and does not try to: two tabs activating two different years at the same moment both pass a read taken before either writes. The index decides that race, and the constraint mapping is what keeps the loser's failure legible.

**Consequences:** The activation control owns its own message line, positioned absolutely beneath the button it belongs to so a refusal appearing cannot reflow the row it is about — the first attempt reserved a line inside the row's flow, which the row's own wrapping then re-laid out around the message, pushing the button the administrator had just pressed sideways. `executeAction` surfaces the sentence as the action's failure; `execute.test.ts` asserts both the named and unnamed forms reach the operator rather than collapsing to the generic failure. The draft year's status is unchanged by the refused attempt.

## ADR-054: Six reported interface defects, and the shared cause where there was one

**Status:** Accepted

**Decision:** Six fixes, three of which were one root cause apiece rather than the symptom reported:

- **The mobile drawer draws no brand of its own.** `SidebarChrome` takes `showBrand`, and `MobileNav` passes `false` — the same switch it already passed for the account control. The drawer had its own lockup in its header *and* rendered the chrome beneath it, so the mark and "زنگ‌یار" appeared twice in one panel.
- **The sidebar's scrollbar is a gesture, not furniture.** `SidebarScroll` sets `data-scrolling` from a timer re-armed on each scroll event, and `globals.css` changes only the thumb's colour between the two states — the gutter width is identical in both, because a bar that appears by *reserving* a strip would shift every menu label sideways under the reader's hand. Firefox and Chromium transition `scrollbar-color`; WebKit engines use the pseudo-elements.
- **The navigation's section labels are headings.** `.nav-section-label` in `globals.css`, rendered as `<h2>`: the small-caps scale the product's other eyebrows use, the palette's navy rather than the muted grey of body text, and a hairline rule stating where the group begins without adding a container. They were the smallest, faintest text in the sidebar while being the only thing that said how the menu is grouped.
- **The register's status buttons fill the row instead of collapsing to their letters.** The group was `grid shrink-0 grid-cols-4` inside a `flex-wrap` row: wrapping removed its width constraint, so four columns divided whatever the labels happened to measure. It is now a flex item with a basis that claims the name's slack and gives it back as the screen narrows, the row no longer wraps (the name truncates instead, keeping every row one line tall), and the full words are shown at every width — the `ح`/`غ` abbreviations only existed because the group could not afford the words.
- **The picker's open state is one state machine, not two refs.** `pickerTransition` in `search-picker-behavior.ts`, with tests. A press on the field focuses it and *then* clicks it; the old code opened on the focus event and toggled on the click behind it, so one gesture opened and closed the list and the field appeared to need two clicks. Only a page whose form re-rendered between the two events escaped it, which is why the manager attendance page looked correct and the rest did not. One flag — "this gesture has already opened the list" — separates the completing half of a gesture from a genuine second click, and the field still reopens on a click after a choice, which is the state that leaves focus on it.
- **The weekly timetable treats the year as its scope.** `TimetableScopeForm` navigates on the year's own choice and drops `classroomId` with it; the page resolves the year server-side, defaulting to the school's active one, and reads that year's classes before rendering. `?academicYearId=all` is the explicit every-year value, following ADR-052's rule for the same control on the class table. A plain visit previously offered every year's classes at once with nothing selected and no active-year default.

**Rationale:** Four of the six were reported as layout problems and were not layout problems: the duplicate brand was two components rendering the same thing, the narrow buttons were a wrapping row removing the width constraint the buttons were sizing against, the missing first click was a race between two event handlers, and the stale timetable class list was two `method="get"` fields with no relationship between them. Fixing the reported pixel in each case would have left the cause in place.

The two genuine presentational changes — the scrollbar and the headings — were kept in `globals.css` rather than expressed in utility classes, because both depend on state (`data-scrolling`) or on a repeated role (`.nav-section-label`) that a class list would restate at every call site.

**Consequences:** `search-picker.tsx` now owns one `PickerState` instead of a `useState` and a `useRef` that could disagree, and the rule that connects them is unit-tested without a DOM — six cases covering both event orderings of a click, a real second click, the third click that reopens, keyboard focus, blur, and the timer's close. The drawer's vertical fill moved to the panel so the nested scroll region still gets a resolved height with the lockup gone. The timetable page's empty state now distinguishes "the school has no years" from "this year has no classes", since the picker alone cannot tell them apart and the two have different fixes. No schema, service, or query changed; `academicYearId=all` names a state the page can render because the class read was already year-scoped.


## ADR-055: A student's number and national ID identify a person, not a school record

**Status:** Accepted

**Decision:** The student number (8–11 digits) and the national ID (10 digits, Iranian checksum) are mandatory and unique **platform-wide**, and the birth date is mandatory and must place the student under nineteen at registration. The previous rule — a school-scoped national-ID uniqueness with a nullable column, explicitly documented as *not* platform-wide — is reversed.

- `src/features/students/student-rules.ts` holds the pure rules once: the student-number and national-ID patterns, the national-ID checksum, calendar-accurate age, and the twenty-year birth-date window. The browser forms and the Zod schema both read it, so the same sentence is shown before and after submission.
- Migration `0017_student_identity_unique` backfills any pre-existing null national ID (a `9` prefix plus a row number, so the values are unique), sets `national_id` and `birth_date` `NOT NULL`, drops the school-scoped national-ID index, and adds `students_admission_number_unique` and `students_national_id_unique`.
- `services.ts` maps both global unique violations to the field that caused them (`admissionNumber`, `nationalId`) through `FieldConflictError`, so a duplicate is a sentence under the input rather than a banner.
- The date picker grew `min`/`max` bounds; the registration and edit forms pass the birth-date window, and out-of-range days are shown but refused with a reason (and refused again on typed input).

**Rationale:** A school's admission number is the school's own record, but the national ID is the natural key of a real person, and the same person attending two schools — or re-registering after withdrawal — is exactly the case a school-scoped index lets through as two rows. The request was explicit that duplicates must be refused platform-wide, including archived rows and rows in other schools. Making the columns mandatory is what lets a unique index mean what it says: a partial index over `where national_id is not null` allows any number of rows without one, which would leave the rule unenforceable for precisely the rows most likely to be wrong.

The age rule is checked by calendar comparison rather than year subtraction because subtraction reports a nineteen-year-old as eighteen on their birthday, and the request requires exactly nineteen to be refused. The picker's floor (twenty years) is deliberately wider than the rule (under nineteen) so the boundary is a stated refusal rather than days that silently cannot be clicked.

**Consequences:** Existing data must be clean before the migration applies; the backfill gives a null national ID a placeholder value an operator is expected to correct, and a null birth date is set to today (which the registration rule would then refuse, so those rows surface as a task rather than passing silently). Composite and direct-insert test fixtures now carry checksum-valid national IDs and dates, generated by `nationalIdWithChecksum` rather than hand-picked constants. Coverage: `student-rules.test.ts` for the pure rules, the `student schemas` and `edit schema` suites for required-ness and normalization, and the clean-migration script asserts both columns are `NOT NULL` and both global indexes exist while the school-scoped one is gone.

## ADR-056: The school is its own platform entity, with a platform code and a Platform Admin lifecycle (code rule narrowed by ADR-070)

**Status:** Accepted (settles the owner question ADR-002 and ADR-005 left implicit; platform creation and status supersede the school-level `updateSchoolStatus` path)

**Decision:** A school exists independently of every user and manager. `schools` keeps its stable `id` and gains a nullable, platform-unique `code`; no column on the row names an owner. Managers and teachers reach the school only through `school_memberships`, so a school can have several managers, a user can belong to several schools, and replacing every manager changes no row on `schools`. Platform Admin — not a School Admin — is the sole authority to create a school and to change its lifecycle (`ACTIVE`/`SUSPENDED`/`ARCHIVED`); the school-level `updateSchoolStatus` service and action are removed. The operational/read-only distinction lives in one rule, `isOperationalSchool` in `src/features/schools/policy.ts`, consulted by every write path.

**Rationale:** The tenant root was already manager-independent in the schema, but two things said otherwise in behaviour: there was no product path to create a school at all (only the development seed inserted one), and a School Admin could change their own school's status. The first meant a real platform had no way to register a school; the second made a school's lifecycle something one of its own members could vote on. Both are answered by giving the platform its own surface and its own authority, which is what `requirePlatformAdmin` had been waiting for since ADR-003. A separate platform `code`, rather than reusing `slug`, is deliberate: the slug is an internal handle the seed derives and a URL may carry, while the code is the identifier an operator quotes, so the two have different rules (the code is constrained and visibly operator-owned; the slug stays a uniqueness key). The column is nullable because a migration that invented codes would either collide or fill the platform with identifiers nobody chose — a code is a school operator's decision, and the partial unique index enforces it for every school that has one.

**Consequences:** `/platform` sits outside `(app)` because `(app)` resolves a school membership and a Platform Admin is not a school role; it is guarded by `requirePlatformPageAccess`, and `/` plus the `(app)` layout route a platform admin with no membership there instead of to the `NO_SCHOOL` state. Suspension and archival are read-only: the school's people still sign in and read their own history, while new enrollment and attendance are refused (the Phase 6 write gate now consults `isOperationalSchool`). Nothing about a school's records changes on suspension or archival — no enrollment, register, or membership is closed. Adding a membership connects an existing account by its mobile login identity and never provisions one, which keeps "the platform does not create accounts" true. Persisted coverage is `src/features/schools/schools.integration.test.ts` via `test:integration:schools`: creation with no owner, duplicate code refused as a field conflict, multiple managers, manager replacement leaving the school unchanged, one user in two schools, suspension making the school read-only while reads still resolve, and a School Admin refused the platform boundary.

## ADR-057: The academic year is a platform calendar with three states and a frozen published range

**Status:** Accepted (settles the ownership block noted at `academic_years`; supersedes the school-owned definition as the long-term home, but leaves the existing table and its foreign keys in place for a later migration)

**Decision:** The academic year is a platform record, `global_academic_years`, defined by Platform Admin and carrying no `schoolId`. Its code is unique platform-wide and its dates are canonical for future operations. The lifecycle has exactly three states — `DRAFT`, `PUBLISHED`, `ARCHIVED` — and no `CLOSED`, because closing is what one school does to its own participation and will live on `school_academic_years` in a later phase. A draft may have every field rewritten; a published year may have its title corrected and nothing else, so its code and dates are frozen. Publishing makes the calendar available to schools and activates it for none of them. The existing school-owned `academic_years` table, and every table whose foreign key points at it, are unchanged in this phase.

**Rationale:** Defining the same year three times in three schools was the reason two schools could disagree about when 1405 began. One record removes the disagreement by construction. Three states rather than four is the same reasoning the school enum already used from the other side: `CLOSED` is meaningful only relative to a participation, and putting it on the global record would let one school's closure read as the platform's decision. Freezing dates at publication is what makes requirement 8 structural rather than a convention — a calendar a school has enrolled and recorded against cannot be re-dated by an edit, only by archiving it and defining a new one, and *that* is visible. Leaving the school table in place, rather than reshaping it in the same migration, keeps this phase additive: the re-homing of classrooms, timetable, enrollments, and attendance onto `school_academic_years` is the risky part and belongs in its own migration with its own tests.

**Consequences:** `/platform/academic-years` defines and manages the calendar; the school-level year page continues to work exactly as before, because its table is untouched. A read-only audit, `buildGlobalYearConflictReport`, was the mandatory first step of any future promotion: it grouped school rows by code and reported `MATCH` (safe), `DATE_MISMATCH` and `AMBIGUOUS` (need a decision), and `NO_GLOBAL_YEAR`. **Superseded:** that audit and its page were removed once every school year became structurally linked to a published global year, so there is no partially migrated state left to classify — see ADR-065. Migration `0019` creates the enum and the table only. The immutable school-term snapshot remains a requirement on `school_academic_years`, recorded in ADR-056's context and in `docs/DATA_MODEL.md`.

## ADR-058: A school year is a participation row, renamed in place, with a frozen term and a four-state school lifecycle

**Status:** Accepted (implements the school-year relationship ADR-057 left open; supersedes the school-owned `academic_years` lifecycle)

**Decision:** The school-owned academic-year table is renamed from `academic_years` to `school_academic_years`, not duplicated. It gains a required `globalAcademicYearId`, an immutable term snapshot (`originalStartDate`, `originalEndDate`, `snapshotAt`), and a four-state school lifecycle — `NOT_ACTIVATED`, `ACTIVE`, `REGISTRATION_CLOSED`, `CLOSED` — replacing `DRAFT`/`ACTIVE`/`CLOSED`/`ARCHIVED`. The old `start_date`/`end_date` columns are dropped, so there is one source of truth for the term, and every date rule reads the snapshot. Dependent tables are unchanged: their `academic_year_id` values are the same ids, because the rename preserved them. Creating a school year requires a **published** global year for its code; a draft or unknown code is refused. `REGISTRATION_CLOSED` is a new state in which the year still runs but no new enrollment may be created.

**Rationale:** Every dependent table already held a foreign key to the school-owned year row. Building a *parallel* relationship would have meant re-pointing six foreign keys and copying every existing id, which is exactly the kind of migration that loses a relationship silently. Renaming in place makes the participation row the existing row: the composite foreign keys that enforce "the same school, the same year" keep working untouched, and migration `0020` can be verified by checking that the ids are unchanged. The snapshot columns are the requirement from ADR-057 made structural. Keeping the old `start_date`/`end_date` beside them would have been two sources of truth for one term, and the first reader to pick the global dates would have reintroduced the silent re-dating the snapshot exists to prevent — so the old columns are dropped after the backfill, with the school's exact dates preserved in the snapshot. The four-state lifecycle answers a gap the three-value one had: "stop admitting students but keep running the term" was previously expressible only by closing the year. `REGISTRATION_CLOSED` is that state, and it is the school's, not the platform's. Requiring a published global year is what makes the calendar authoritative: a school adopts a code only when the platform has settled it.

**Consequences:** Migration `0020` is the first non-additive migration in this refactor, and it is written to preserve data: the rename keeps ids, the snapshot is backfilled from each row's own dates, a global year per code is created from the ranges the schools use, the enum is retyped by meaning (`DRAFT→NOT_ACTIVATED`, `ARCHIVED→CLOSED`), and only then are the redundant columns and the old enum dropped. It was verified on a scratch copy with two schools holding the same code but different dates: both kept their exact snapshots, both linked to one global year, and the cross-school foreign key still refused a classroom pointing at another school's year. The dev database's 18 classrooms, 18 timetable entries, and 2 teacher-hour rows survived with correct same-school links. Every dependent service reads `originalStartDate`/`originalEndDate`; `acceptsEnrollments`, `isEditableAcademicYear`, and `isOperationalAcademicYear` live in `src/features/academics/policy.ts` and are consulted by the enrollment gate, the year page, and the pickers. The platform conflict audit then compared against real `global_academic_years` rows; that audit has since been retired (ADR-065). Coverage: `school-academic-years.integration.test.ts` via `test:integration:school-years` (independent participation, one-per-school, cross-school lifecycle isolation, global-date correction leaving the snapshot unchanged, unpublished/unknown code refusal, tenant isolation on writes, dependent classroom joining the right year) and `school-academic-year-policy.test.ts`.

## ADR-059: The student is a person; the enrollment is the schooling

**Status:** Accepted (supersedes the school-local student of ADR-005 and the status-on-profile model of ADR-016)

**Decision:** `students` becomes a platform identity: the student number and national ID (both platform-unique), the name, optional father name and gender, and the birth date, with no `schoolId` and no lifecycle status. Everything school-specific moves onto `enrollments`: the admission number (unique per school and school academic year across non-archived rows), the classroom and year already there, and the lifecycle `status` (`ACTIVE`/`WITHDRAWN`/`GRADUATED`/`ARCHIVED`), which was the two-valued `record_status`. Tenancy for identity edits, guardian links, rosters, and lists is proven through an enrollment, not a column on the person. A school year adopts a **published** global year and keeps an immutable term snapshot; that snapshot is what every date rule reads.

**Rationale:** A student attending two schools, or moving between them, is one person. Leaving identity school-owned made that impossible without duplicating the person and splitting their history, and it put the school's lifecycle (withdrawn, graduated) on the person rather than on their schooling — so a withdrawal at one school read as a fact about the student everywhere. Renaming the existing school-owned year row rather than adding a parallel table, and keeping the person's id in place rather than creating new identity rows, is what kept the change from re-pointing every attendance, guardian, and activity record; the migration only moves *fields* between two rows that already existed. Keeping the admission number on the enrollment, scoped to the school year, is what lets two schools hold the same admission number without either being wrong.

**Consequences:** Migration `0021` renames the identity columns, moves the admission number and status to enrollment, drops the school-owned columns and the `student_status` enum, and re-points the guardian link's student FK from a same-school composite to a plain FK. It deletes no row: each person's id is unchanged, so their history stays attached; an admission number on a person with no enrollment is carried into an archived enrollment created in their school's earliest year, so nothing is lost. Two composite foreign keys that named the student as school-owned are dropped and replaced by a plain FK plus the service-level `assertStudentEnrolledAtSchool`, which the guardian-link test exercises as a cross-tenant refusal. The student list joins through enrollment, so admission number and status in the table are the enrollment's; filters on status narrow enrollments. Transfer carries the admission number forward within the year. A school with a person it never enrolled cannot edit that person, which is the intended tenancy rule, not a limitation. Coverage: `identity-enrollment.integration.test.ts` via `test:integration:identity` and the persisted phase4/5/6 suites.

## ADR-060: Enrollment is running or closed, and the reason it ended is a separate fact

**Status:** Accepted (supersedes ADR-016's reactivation model; narrows the enrollment status introduced by ADR-059)

**Decision:** `enrollments.status` has exactly two values, `ACTIVE` and `CLOSED`, and a separate `closureReason` column says why a closed row ended: `TRANSFERRED`, `DROPPED_OUT`, `GRADUATED`, `CANCELLED`, or the system-written `COMPLETED`. A check constraint holds the pair together — an active row carries no reason and a closed row must — and `COMPLETED` is refused by the operator-facing schema so only the academic year's close writes it. There is no reactivation: closing an enrollment is one-way, and a student who returns receives a new enrollment on the same identity. An in-school classroom transfer closes the superseded row as `CANCELLED` and carries the admission number forward. Closing the academic year closes its still-active enrollments as `COMPLETED` in the same transaction that closes the year.

**Rationale:** The previous four-value status encoded *why* an enrollment ended inside *that* it ended, and the four values were not the same kind of fact: `WITHDRAWN` and `GRADUATED` are departures an operator chooses, while `ARCHIVED` was a storage state written by the year's close and by classroom transfers. That made "how many students left this year" impossible to ask without excluding rows that were never departures, and it left the closure reasons the product asks for by name with nowhere to live. Splitting the two lets an active/closed filter answer about the registration and a reason filter answer about the departure, and keeps a normal year rollover from being counted as a withdrawal. Making reactivation impossible is the same separation from the other side: reopening a closed row to register a student again would rewrite the end date and reason of a registration that really did end, so a returning student gets a new row and the old one keeps what happened to it. The check is a database constraint rather than a service convention because the pair can be written by more than one path — the closure service, the transfer, the year's sweep — and a half-written pair would be a row that lies about itself.

**Consequences:** Migration `0022` narrows the enum and adds the reason column, mapping the old values by meaning (`WITHDRAWN→DROPPED_OUT`, `GRADUATED→GRADUATED`, `ARCHIVED→COMPLETED`). The `ARCHIVED→COMPLETED` mapping is a deliberate judgement: archived rows were written by both the year's close and classroom transfers, and in the stored data the two are indistinguishable, so the dominant case (a year ending) names the mapping and post-migration transfers record `CANCELLED` explicitly. The admission-number partial index moves its predicate to `status <> 'CLOSED'`, which keeps the transfer-reuse rule. The student list's status filter now shows the row that matches the filter — the running enrollment normally, the latest closed one when `status=CLOSED` is chosen — so the badge in each row always explains why it was selected. The profile page offers one closure control (reason plus date) instead of a status menu, and the reason is displayed beside a closed enrollment. The already-closed-row behaviour the year's sweep relied on is preserved: it closes only `ACTIVE` rows and never rewrites a row that had its own reason. Coverage: `identity-enrollment.integration.test.ts` (operator close, one-way refusal, new enrollment on return, in-school transfer as `CANCELLED`), the updated `students.integration.test.ts` lifecycle test, and `academics.integration.test.ts` (year close writes `COMPLETED`, leaves an already-closed row's reason alone, and stays idempotent).

## ADR-061: Registration resolves the person before it writes, and reuse stops at the school boundary

**Status:** Accepted (fills in the lookup/reuse behaviour the identity split in ADR-059 left open; the cross-school case is deferred to the transfer phase)

**Decision:** Registration begins with a server-side resolution of the national ID and student number against the platform, in three separate steps that each re-derive the tenant from verified membership: `resolveRegistrationIdentity` (do these two identifiers name nobody, one person, or two different people?), `lookupStudentForRegistration` (read that person through the school's own enrollment), and `registerStudentWithLookup` (the single transaction that creates the identity only on a miss, reuses it on a hit, and writes exactly one enrollment). A pair naming two different people is refused and never merged. Reuse never rewrites the stored identity fields. A person this school has not previously enrolled is reported as found-but-not-visible and cannot be attached to a new enrollment here; that is the cross-school transfer, deferred.

**Rationale:** The identity is platform-global, so a "does this person exist?" query is cheap and correct — but exposing the *record* on that answer would let any school read another school's student by typing a national ID, and creating an enrollment against it would be a cross-school transfer performed silently by whichever school typed it first. Splitting existence from visibility keeps the usable half (do not duplicate a person, tell the operator it exists) without handing out the other school's data or performing the transfer. The three steps are separate Server Actions rather than one because lookup must be read-only: an operator typing into the search box should never create a row, and a conflicting pair must be caught before a single identity field is filled in. Refusing to overwrite on reuse follows from what the row is — a person's name and birth date are already somebody else's recorded fact, and a registration form is not the place to correct it; the explicit student-edit operation is. The write-path tenancy check is deliberately redundant with the read-path visibility check: the read decides what the operator *sees*, the write decides what the school may *attach*, and only the write is what stops a crafted request from skipping the lookup entirely.

**Consequences:** The wizard gains a first step that resolves the identifiers and then shows one of five states — new, existing, restricted, conflict, or unchecked — and locks the identity fields when reusing. The identity payload is optional in `registerStudentWorkflowSchema` and required by the service only on a true miss, so an existing person submits no identity at all. Conflict and duplicate-enrollment sentences are Persian and name the next action (fix the identifiers; open the existing record). The notification-outbox and audit trail record `STUDENT_REGISTERED_EXISTING` versus `STUDENT_REGISTERED` with a `reusedIdentity` flag, so a later review can tell a new person from a new enrollment. A duplicate running enrollment in the same school year is refused with a sentence before the database's range exclusion would catch it, because the sentence can tell the operator which record to open. Coverage: `lookup-schema.test.ts` (normalization, format refusals, optional payload) and `registration.integration.test.ts` via `test:integration:registration` (new identity, reuse across years, conflict refusal with no rows created, another school's person reported but not exposed, own person's identity and history returned, duplicate enrollment refused, cross-school attach refused).

## ADR-062: The cross-school transfer attempt is withdrawn, and its artifacts go with it

**Status:** Accepted (reverts an unshipped attempt; no accepted decision is superseded)

**Decision:** An abandoned Phase 8 implementation of cross-school transfer is removed rather than carried forward. Its database footprint — `student_transfers`, `transfer_status`, `enrollments.global_academic_year_id`, `enrollments_one_active_per_global_year_unique`, and the widened `enrollments_school_academic_year_fk` / `school_academic_years_school_id_global_id_unique` pair — is dropped by migrations `0023` and `0024`; its application code and route are deleted. The enrollment returns to the Phase 4 year reference, a composite `(school_id, academic_year_id)` FK, and the pointer to the platform calendar stays on `school_academic_years` alone.

**Rationale:** Half of a transfer workflow is worse than none. The denormalized global year existed only to support a platform-wide "one running enrollment per student per global year" index, and that index is exactly the concurrency guarantee the transfer phase was meant to introduce — carrying the column and index forward without the workflow would enforce a rule the product cannot yet satisfy for real users, and would leave a second, redundant path to a year's calendar that every future query could pick by accident. Dropping them restores one source of truth (the school year row) and leaves the transfer workflow free to be designed as a whole. The removal is safe because the column was a copy: `0024` refuses to run if any row's copy disagrees with its school year, so the drop can never discard information that was not already reachable.

**Consequences:** Two rollback migrations, both written to be no-ops on a database that never applied the withdrawn work — every ephemeral test database is built from the committed history and has neither object, so `db:test-clean` passes from scratch. `scripts/test-clean-migration.mjs` now asserts the artifacts are *absent* and that the Phase 4 year relationship is intact, which is the inverse of the assertions the withdrawn attempt had added. `enrollments` keeps every Phase 5/6 object: the admission-number partial index, the closure-reason pair check, and the range exclusion. No data was deleted: the deployed table held zero rows, and the dropped column held no fact that is not also on `school_academic_years`. The transfer workflow remains unbuilt, and the cross-school attach path in registration still refuses with a sentence rather than performing one (ADR-061).

## ADR-063: The active-enrollment invariant is a unique index, and the transfer is a three-step workflow

**Status:** Accepted (supersedes the `DEFERRABLE` constraint-trigger approach `0025` tried and `0026` removed)

**Decision:** "One running enrollment per student per global academic year" is enforced by a partial unique index, `enrollments_one_active_per_global_year_unique`, over `(student_id, active_global_year_id)`. `active_global_year_id` is a trigger-maintained copy of the enrollment's global year: non-null while the row is `ACTIVE`, NULL once it is `CLOSED`. The cross-school transfer is the approved workflow, not a request/approval system: the source closes with `TRANSFERRED`, the destination resolves the identity and enrolls it. The destination's cross-school read is a separate service, `lookupTransferSummary`, limited to identity, source school name, year, grade, classroom, dates, and closure reason.

**Rationale:** The rule spans tables, so a unique index cannot express it directly; the trigger-maintained copy is what lets an index do so. An index is the primitive that is actually safe under concurrency — PostgreSQL serializes conflicting unique-key insertions, so one of two simultaneous writes fails and rolls back. A `DEFERRABLE INITIALLY DEFERRED` constraint trigger, which `0025` introduced, is *not* safe there: it is checked in each transaction's own snapshot, and a two-connection probe showed both transactions committing and leaving two active rows. A unique index has no such window. The copy is deliberately one-directional and small: application code never writes `active_global_year_id`, the trigger owns it, and closed rows carry NULL so history and transfers coexist with the key. The advisory lock the services also take does not enforce the rule — the index does — it only makes a loser wait and read a sentence rather than a raw index error. Keeping the destination's read in its own service, rather than widening registration lookup, is what stops the visibility rule from being relaxed by a later change to a different feature.

**Consequences:** Migration `0025` added the deferred trigger; migration `0026` removes it and adds the column, the sync trigger, and the index, backfilling only running rows. `docs/ARCHITECTURE.md` and `docs/DATA_MODEL.md` describe the mechanism. Any new enrollment-creating path must take the advisory lock to get the friendly refusal, but only the index is required for correctness. Coverage: `transfer.integration.test.ts` via `test:integration:transfer` — the approved transfer, refusal while the source is running, same-school duplicate, close-then-open in one transaction, destination visibility (no source-school leak, no identity overwrite, source row untouched), and two concurrent **raw** inserts that bypass the service layer entirely; the last proves the index alone admits exactly one, and it was verified to fail when the index is dropped, so the test is sensitive to the mechanism rather than to the lock.

## ADR-064: Platform authority and school membership are mutually exclusive

**Status:** Accepted

**Decision:** An account may not hold an active `platform_admins` row and an active `school_memberships` row at the same time. The rule holds in both directions: a school member cannot be granted platform access, and a platform administrator cannot be added to a school. It is enforced by two `BEFORE INSERT OR UPDATE` constraint triggers, `platform_admins_require_no_school` and `school_memberships_require_no_platform_admin` (migration `0027`), and checked first by every application writer (`assertNoActiveSchoolMembership`, `assertNotPlatformAdmin`) so the operator reads a sentence rather than a raw trigger error. Revoked and suspended memberships do not conflict: they grant nothing, so a former teacher who becomes an operator, or a former operator who later joins a school, remains a legal state.

The platform surface renders in the shared `AppShell` — same sidebar, same profile menu — rather than a separate chrome, with `brandHref` and `contextNote` carrying the two differences and `/platform/profile` standing in for the school-scoped `/settings`. Platform administrators are managed at `/platform/admins`: create from an existing or new mobile number, edit name and login number, revoke authority. Revocation is `revoked_at`, never a delete, and the caller cannot revoke their own grant.

**Rationale:** ADR-003 already said platform authority is separate from school roles, but only as a convention: the two tables were independent, so nothing stopped one account holding an active row in each, and the demo seed did exactly that — it created a `SCHOOL_ADMIN` membership for a number later granted platform access. The conflict is not cosmetic. An operator who is also a school member is authorized on both surfaces, so the two authorizations stop being separately auditable, and a request cannot be attributed to "the platform" rather than to "a school" by looking at the account alone. A trigger rather than a `CHECK` because each side of the rule lives in a different table; a trigger rather than more application checks because a script, a manual correction, or a future service would otherwise be able to leave the state behind.

Borrowing the school `AppShell` is the consequence the design principles ask for: a platform administrator is a signed-in person in this product, and two navigation structures for two surfaces would drift apart in spacing, active-item behaviour, and account controls. Two named optional fields on `AppShellContext` are cheaper than a second shell component and keep the differences visible where they are decided.

**Consequences:** Migration `0027` adds both triggers and a unique index on `platform_admins.user_id`. `updateOwnProfile` and its platform counterpart are separate services because the school one resolves a membership and writes a school-scoped audit event. The `(app)` layout's `NO_SCHOOL` branch still routes an operator to `/platform`, now as a convenience rather than the only guard. The local bootstrap `scripts/make-platform-admin-only.mjs` moves an operator's identity and revokes any membership it still holds. Coverage: `test:integration:platform-admins` — grant to a new and an existing account, both directions of the separation refusal, listing, edit, login-number collision, revoke, re-grant restoring one row, self-revocation refusal, and non-operator denials.

## ADR-065: The academic-year conflict report is retired

**Status:** Accepted (supersedes the audit described in ADR-057)

**Decision:** Remove `/platform/academic-years/conflicts`, its page, `getGlobalYearConflictReport`, and the pure `conflict-audit.ts` module with its tests. Nothing in the school-year data is touched: `school_academic_years`, its `originalStartDate`/`originalEndDate` snapshot, its `global_academic_year_id` relationship, and every dependent foreign key stay exactly as they are. No migration is added or removed.

**Rationale:** The audit existed for one job — a promotion that never happened. It was written when school rows still lived in the school-owned `academic_years` table and had to be classified by code against a *proposed* global year before any of them could be mapped, because schools could disagree about the same code. That job is gone: migration `0020` renamed the table to `school_academic_years` and added a **non-null** `global_academic_year_id`, with a unique `(schoolId, globalAcademicYearId)` constraint, and the school-year creation service (`createSchoolYear` → `resolveGlobalYearId`) refuses to create a year without an existing published global year. So an unlinked school year is unrepresentable rather than merely absent, which makes `NO_GLOBAL_YEAR` and `AMBIGUOUS` unreachable in any real database, and `DATE_MISMATCH` unreachable because the snapshot the audit compared is now the school's own frozen term rather than a claim about the platform's calendar. A page that reports three impossible classifications is not a safety net; it is a migration-era tool kept past its migration, and it invites an operator to read a green "no conflict" badge as a check that no longer runs.

Removing the read path cannot weaken a write rule. The integrity the audit was pointing at is enforced where it matters and stays: the non-null relationship, the per-school uniqueness, the published-year requirement in `resolveGlobalYearId`, the date-order and overlap checks, and the immutable snapshot. None of those live in the audit module.

**Consequences:** The academic-years page keeps only the calendar table and its summary figures. `docs/ARCHITECTURE.md` no longer describes the audit. `academic-years.integration.test.ts` keeps its global-year lifecycle cases and the "publishing activates the year for no school" assertion, and drops the two audit-specific cases; the persisted proof that a published global year creates no school row is retained because it is about activation, not about the report. `src/features/academic-years/fixtures.ts` is untouched — `insertSchoolYear` and `ensureGlobalYear` are still used by the academics, attendance, scheduling, students, and teachers suites. Verified on this deployment: one global year (`1405`, `PUBLISHED`) and three school years all linked to it, no rows with a null link, and no legacy `academic_years` table present.

## ADR-066: School users are managed from the platform on their own page, and an authorized number may already have an account

**Status:** Accepted

**Decision:** `/platform/users` is the platform's page for the people connected to schools, separate from `/platform/admins`. Its unit is the account, not the membership: the memberships sit under the name, each with a suspend/restore control, because a manager may run several schools and replacing them at one must not read as two people. The platform can create a manager (a verified account plus a `SCHOOL_ADMIN` membership at a chosen school), reuse an existing account for a number it already knows, edit a name and login number, suspend one membership, and remove a person's school access. Removal has two outcomes: a used account (any session, audit row, or teacher profile) has its memberships revoked and is kept, because deleting it would erase history; an account that was created here and never used is deleted together with the memberships it was created for, so a mistyped number can be corrected.

Separately, `registerTeacherMobile` now reports the account a number already belongs to (`{ userId, name }`), and `registerTeacherMobiles` reports the same per batch entry. The teacher list joins that account by phone number and shows its name for an unregistered row, while the display status remains `PENDING_REGISTRATION` until the person registers and the manager approves.

**Rationale:** Platform administrator and school user are different account kinds by construction — a platform administrator cannot hold an active membership (ADR-064) — so grouping them under one "users" list would present a rule the database refuses as if it were a choice. Keeping the memberships under the account rather than as flat rows matches the question the page answers ("who runs schools"), and it makes the per-school decision still one row.

The teacher half is a gap the original flow left open: an admin authorizing a number that already has an account saw only a number, while the platform already knew the person. Reporting the name at authorization time is read-only — no account is created, no membership is created, and the person's other schools are untouched — and it does not weaken the approval rule, because the row is still `PENDING_REGISTRATION` and no membership exists until the person registers. Writing the name into the registration row would instead have made this school assert a name it did not receive, and duplicating the account would have split one person's history.

**Consequences:** `executeAction` messages cover the new refusals; the platform pages revalidate `/platform/users` and the school shell. No migration: the name is read from `users` by phone number, and every rule (platform/school separation, one membership per school, approval-before-access) already lives in the schema. Coverage: `test:integration:school-managers` (create, reuse, platform-admin refusal, duplicate membership, filtered listing, non-operator denial, edit and collision, per-school suspension isolated from another school, cross-school id refusal, removal revoking access while keeping a used account, removal deleting a never-used account, teacher list scoping) and three new cases in `test:integration:teachers` (existing account named in the list, batch naming without duplication, and completing registration for an existing account across two schools with no duplicate identity and no change to the other membership).

## ADR-067: A school does not compose its calendar — it adopts published years, and its own year row is read-only

**Status:** Accepted (supersedes the school-side create/edit/delete of `school_academic_years` described in ADR-058)

**Decision:** The school-side academic-year surface offers no creation form, no edit, no delete, and no archive. A school *adopts* published global years: `adoptPublishedAcademicYears` inserts a participation row per published global year the school does not yet have, and `createAcademicYear` does the same for one named code. The participation row's `code`, `originalStartDate`, and `originalEndDate` are always copied from the global year — the dates in the request are ignored — and it starts `NOT_ACTIVATED`. `updateAcademicYear` and `deleteAcademicYear` now refuse unconditionally (`SCHOOL_YEAR_IMMUTABLE_MESSAGE`, `SCHOOL_YEAR_DELETE_FORBIDDEN_MESSAGE`); they are kept as the named refusal rather than removed so no caller can quietly reintroduce the path.

Each page keeps the year default it already had — classes fall back to the running year or the latest unactivated one, students and attendance to the running year — and the existing `?academicYearId=` filter on the class and student lists still names a year explicitly. No cross-page year preference is introduced: an earlier revision added one with a header switcher, and it was removed (ADR-068) as unnecessary surface.

**Rationale:** The platform already owns the calendar (ADR-057) and a school year's row is its *participation* in one. Letting the school retype the code and term was the last place the two could disagree — a row could claim to belong to the 1405 calendar while holding 1406's dates, and nothing would catch it because the dates were the school's own field. Copying them at adoption removes the disagreement by construction. The delete path is dropped for the same reason: the participation row is the only link between a school's enrollments, registers and classrooms and the calendar they were recorded under, and removing it would orphan them rather than tidy up; the honest end of a year is closing it, which keeps its history readable.

Reading history and changing it are different acts, and `transitionAcademicYear` remains the only way a status moves: browsing an older year's data never closes or reactivates anything.

**Consequences:** `updateAcademicYear`/`deleteAcademicYear` are refusals, so the range-overlap and edit/delete tests were replaced with tests for the refusals, adoption idempotency, date-copying, and cross-tenant isolation of both. `AcademicYearCreateForm`, `AcademicYearRowActions`, and their edit/delete dialogs are removed; `academic-year-forms.tsx` keeps the activation, registration, and closing controls. `createAcademicYearAction` now calls adoption, and `adoptPublishedAcademicYearsAction` is an alias of it. Pages that show year-scoped data keep their own server-resolved default year and their existing `?academicYearId=` filter; closed years stay readable and their operational writes remain refused by the existing rules. The switcher and its cookie described in an earlier revision were removed (ADR-068). No migration: every column the change needs already existed.

## ADR-068: The academic-year switcher is removed from the class, student, and attendance pages

**Status:** Accepted (supersedes the switcher described in ADR-067)

**Decision:** Remove `AcademicYearSwitcher`, `resolveAcademicYearForContext` / `resolveAcademicYearFromHeaders`, `selectAcademicYearAction`, and `lib/auth/active-academic-year.ts` (the `zangyar.academic_year` cookie). The class, student, and attendance pages go back to resolving their own default year on the server and to the `?academicYearId=` parameter they already accepted. Everything ADR-067 decided about *writing* years is untouched: adoption, the read-only participation row, the refusals on edit and delete.

**Rationale:** The switcher was a second mechanism for a choice the product already expressed. Each page had a working default, and the class and student lists already took `?academicYearId=`; adding a header control and a persisted cookie meant two sources of truth for "which year", a write path that revalidated every page on each change, and a header control on three pages that the rest of the product does not have. None of that was required to read history — following a link, or using the page's own filter, is enough — so the extra surface was cost without a matching capability.

**Consequences:** The three pages are byte-for-byte what they were before the switcher was added. `resolveAcademicYearForContext` had no other caller, so its tests are removed with it; the adoption, read-only, and isolation cases from ADR-067 remain in `school-academic-years.integration.test.ts`. No migration, no schema change, no change to any service that reads or writes a school year.

## ADR-069: A school user is an account; membership is the school's decision, and a teacher added as a member needs a registration row

**Status:** Accepted (supersedes the account-plus-membership shape of ADR-066)

**Decision:** `/platform/users` creates *accounts* and nothing else: no school, no role. Connecting a person to a school — with a role — happens on that school's page, which already owned the operation. That page's row actions are Edit and Delete only; suspension, activation and removal are the school page's, where the membership is visible beside the rest of that school's people. Deletion is allowed only when the account has **no** membership row at any school, whatever its status; otherwise the refusal names the schools to resolve first.

`addPlatformSchoolMembership` now writes the rows every teacher surface reads: for a `TEACHER` membership it also writes a `teacher_profiles` row (name copied from the person's profile at another school, else from the account) and a `teacher_registrations` row (`CLAIMED`, pointing at the new membership, or claims a live invitation for the same number instead of inserting a second).

**Rationale:** The creation form mixed two decisions that belong to different pages. A person's identity is platform-wide; which school they belong to, and in what role, is a per-school fact — and a person may hold different roles at different schools. Making the account carry an implied school forced an undo at the first such case, and it meant the platform's user list could only ever show people who were already members.

The missing teacher was the same mistake in the other direction: every teacher surface is anchored on `teacher_registrations`, because that row is what exists before an account does. Writing only `school_memberships` produced a teacher who existed in the database, authorized access correctly, and was invisible in the one list an administrator looks at. The fix writes the same rows a completed registration writes, so reads, approval, and hours behave identically — no filtering rule needed to change.

Deletion became strict rather than adaptive. The previous version revoked memberships and silently kept used accounts; "delete" that sometimes suspends is the outcome a confirmation exists to prevent. Refusing while any membership exists also keeps a school's roster a school decision, and keeps revoked rows — which history and a possible re-grant both need — from being erased by a platform delete.

**Consequences:** `createSchoolManagerSchema` drops `schoolId`; `createSchoolManager` writes only the account (still reusing a known number). `setSchoolManagerMembershipStatus` is removed from the feature; suspension is `setPlatformSchoolMembershipStatus` on the school page. `updateAcademicYear`-style refusal constants (`USER_HAS_MEMBERSHIP_MESSAGE`, `USER_HAS_HISTORY_MESSAGE`) are translated in `lib/actions/messages.ts`. The list query no longer requires a membership, so unconnected accounts are listable; the role and school filters still require one. No migration. Coverage: `test:integration:school-managers` (account-only creation, idempotent reuse, platform-admin refusal, delete refusal while any membership exists including revoked, school-page suspension isolated per school) and a new case in `test:integration:teachers` proving a platform-added teacher appears in that school's list with their name.

## ADR-070: The school code is the Ministry of Education number, and a school's member list offers suspension only

**Status:** Accepted (narrows the code rule stated in ADR-056)

**Decision:** `schools.code` is the school's official Ministry of Education code, so `createSchoolSchema` and `updateSchoolIdentitySchema` accept digits only: Persian and Arabic numerals are translated to ASCII, and everything else — letters, separators, spaces, punctuation — is refused with a sentence rather than stripped. The create and edit forms use `DigitsInput`, so a letter cannot be typed at all, and the field is labelled «کد مدرسه» everywhere, including the platform school page, whose identity block is now right-to-left and no longer forces the code, timezone, and phone into LTR runs.

A school's member list offers suspension and reactivation only; the "revoke access" move is removed, because suspension already is the reversible way to stop a membership's access and a second control that ends the same thing in a less reversible spelling was a duplicate the operator had to choose between. `setPlatformSchoolMembershipStatus` still accepts `REVOKED` for the paths that need it (the removal flow and its history), and existing revoked rows still render with their status.

**Rationale:** The earlier rule allowed `A-Za-z0-9_-` because the code was described as the platform's own handle. Treating it as the authority's number changes what correctness means: a code that can hold a letter is a code that will disagree with the paperwork it is copied from, and stripping a mistyped letter would store a *different* valid number from the one typed — the one failure mode an identifier must not have. Translating localized digits is kept because the keyboard here produces them and the mapping is unambiguous.

Removing "revoke" is the same reasoning applied to a control: two buttons whose difference is a status name, in a list where the reversible one already says what happens, is a decision the interface should not hand back to the operator.

**Consequences:** `slugBase` upper-cases nothing and needs no change — a digits-only code derives a clean slug. Test fixtures that used letter codes (`PLAT-…`, `NOPE-1`, `HONAR-01`) now use digit codes, and `schema.test.ts` covers the numeric rule, the Arabic/Persian translation, and the refusals. Existing rows are untouched: codes already stored with letters (the demo seed's `demo-school`, for instance) keep them, and only new or edited codes are held to the rule. No migration.

## ADR-071: Only current or upcoming years may be newly added, and the transfer menu entry is removed

**Status:** Accepted (supersedes the conditional, new-school-only form of this rule)

**Decision:** `adoptPublishedAcademicYears` and `createAcademicYear` refuse to add a published global year whose end date is earlier than the school's business date — for **every** school, not only a yearless one. The rule is `endDate >= businessDate` in the school's own timezone, stated once as `isAdoptableAcademicYear` (`academic-year-rules.ts`), and the years page filters its list by the same function so the button's promise matches what the service will do. Nothing is removed or hidden: years already belonging to a school — including closed and ended ones — stay in its list and stay readable for historical records.

The main sidebar no longer lists «انتقال‌ها». `/transfers` and the whole student-transfer feature are untouched and still reachable; only the menu entry is gone.

**Rationale:** A past term is history, not a calendar a school can adopt: adding one creates a participation for a period the school never ran, which can never be activated because it is over, and it would present an empty closed page as if it were the school's own record. The earlier revision applied this only to schools with no years at all, on the reasoning that an established school might need to add a term it ran offline — but that case is served by the platform publishing the year (which the school then had) and by the row already existing, not by re-adopting an ended term. A single unconditional rule is simpler to reason about than one that depends on whether the school happens to be empty, and it is the rule the requirement states.

The restriction governs *addition* only. Every read path is unchanged, so a school's existing years, their enrollments, registers, and the closed years a manager browses all behave exactly as before.

**Consequences:** An empty `notInArray` list is not expressible against a uuid column, so the page passes `undefined` when the school has adopted nothing — a bug this work surfaced as a 500 and a live check caught. `PAST_ACADEMIC_YEAR_MESSAGE` is worded for the general case and translated in `lib/actions/messages.ts`. Coverage in `school-academic-years.integration.test.ts`: an ended year refused to a yearless school and to one that already holds years, adoption skipping it while still taking the current year, and an already-held ended year remaining listed and unchanged. No migration; no existing row is modified.

## ADR-072: Classroom activities use a fixed code vocabulary, are dated in the past, and archive without deleting

**Status:** Accepted (Phase 7)

**Decision:** Five coupled choices for classroom activities, each closing a question the audit left open.

1. **Categories and outcomes are a fixed product vocabulary, stored as codes.** Six categories (`PARTICIPATION`, `CLASSWORK`, `HOMEWORK`, `BEHAVIOR`, `ASSESSMENT`, `OTHER`) and six outcomes (`PARTICIPATED`, `ANSWERED_QUESTION`, `HOMEWORK_DONE`, `HOMEWORK_MISSING`, `POSITIVE_PERFORMANCE`, `NEEDS_ATTENTION`) live in `src/features/activities/policy.ts` with their Persian labels. The existing `class_activities.category` and `activity_records.outcome` columns hold the code; the label is display only. No catalog table and no CRUD surface are introduced.
2. **An activity is dated today or earlier, inside the school year.** The date must satisfy `yearStart <= date < yearEnd` from the school year's frozen term and `date <= businessDate` in the school's timezone. There is no same-day-only rule — unlike a register, an activity has no bell and no submission window, and writing up yesterday's lesson is ordinary.
3. **Editing and archiving belong to the creator or a School Admin.** Reading is wider: a teacher sees every activity in a class their timetable reaches, because a colleague's record of a shared lesson is part of that class's history. The permission rule is `canManageActivity` in the pure policy module; the service refuses with a sentence.
4. **Archiving is soft, dated, and reversible.** `status` becomes `ARCHIVED` while `archived_at` and `archived_by_membership_id` are written together; restore clears both. The pair is held to `status` by a check constraint. Archived activities leave the operational list, refuse edits and new outcomes, and keep every record. Repeating the same direction is a no-op rather than an error.
5. **One school-wide activity-notification switch, independent of attendance.** `school_settings.notify_on_activity` is a single boolean, never per category, and gates only the outbox intent a later task will write. Activity recording does not read the four attendance toggles and attendance submission does not read this one.

**Rationale:** A code from a small list keeps the stored value stable while the Persian label can be reworded, and a closed schema at the request boundary stops a client inventing a category the interface cannot render. Avoiding a catalog table is the same reasoning the product applies elsewhere — a vocabulary with no editor has no business being a table with foreign keys — while the plain `varchar` retains the freedom to grow into one later without migrating history. The date rules come from what an activity *is*: an observation of something that happened, bounded by the year the class belongs to. The split between reading and managing follows attendance: authority to see a class is not authority to overrule a colleague's record of it. A reversible, dated archive is what preserves history while letting the operational list stay honest, which is the same reasoning the product applies to academic years and classrooms.

**Consequences:** `class_activities` gains `archived_at`, `archived_by_membership_id`, `updated_by_membership_id`, a paired check constraint, two same-school composite foreign keys, and an index on `(school_id, academic_year_id, status, activity_date)`; `school_settings` gains `notify_on_activity boolean not null default false`. All are nullable or defaulted, so no existing row is rewritten (migration `0028_phase7_activity_archive`). Static route and navigation tests were updated because `/activities` stopped being a disabled placeholder. The notification switch deliberately sends nothing; activity outcomes (the next task) are where an outbox intent would be written, and delivery stays Phase 8.

## ADR-073: An outcome belongs to the enrollment, and marking is wider than authoring

**Status:** Accepted (Phase 7.2)

**Decision:** Four choices for student-level activity outcomes.

1. **An outcome is written against the enrollment, not the student.** The row names the student's registration in the activity's classroom, so a transfer keeps the marking with the enrollment it happened under — the same shape attendance uses, and the reason `activity_records.enrollment_id` already existed.
2. **Eligibility is date-effective and ignores the enrollment's current status.** The enrollment must satisfy `startDate <= activityDate < endDate` (or have no end). A student who joined the class later, or another class's enrollment, is refused; a student who has since left is not, because they were present on the date the activity records.
3. **Marking is wider than managing the activity's own text.** Every teacher holding a timetable hour in the class may record and correct outcomes, and a School Admin may correct any of them. Authoring the activity remains the creator's or an administrator's. Two predicates state the difference: `canManageActivity` and `canRecordActivityOutcomes`.
4. **A bulk save is all-or-nothing, and the audit keeps the previous value.** Every row is validated before the first write, so an ineligible student refuses the whole submission with a sentence naming them rather than leaving a partial grid. Each genuine change writes `ACTIVITY_OUTCOME_CORRECTED` with the previous outcome and note; a no-op re-save writes nothing. The first recorder is preserved; `updated_by_membership_id` is the last editor.

**Rationale:** The enrollment is what a school actually holds — the student's placement in one class for a period — and marking a lesson is a statement about that placement, not about the person in the abstract. Date-effective eligibility is the same rule the roster and the register use, so a teacher marking a lesson can never see a student the grid did not show them. Splitting marking from authoring follows the register: authority to take the class's attendance is a teacher's, and restricting it to whoever wrote the activity would mean a colleague covering the lesson could not mark it. All-or-nothing saves are what make the bulk grid trustworthy — a partially written class is the failure a two-step confirm exists to prevent — and carrying the previous value into the audit is what makes a correction answerable later without a second history table.

**Consequences:** `activity_records` gains `updated_by_membership_id` with a same-school composite foreign key (migration `0029_phase7_activity_outcome_editor`); the existing `(school, activity, enrollment)` unique constraint carries the one-outcome rule and lets the upsert be safe under concurrency. Removal deletes the row but writes `ACTIVITY_OUTCOME_REMOVED` with the value first, so the removal is answerable even though the row is gone. The detail page renders the roster with recorded/unrecorded states and saves only changed rows. No outbox row is written and no attendance behavior changes. Coverage: 15 outcome cases in the Phase 7 integration suite plus policy and schema unit tests.

## ADR-074: An attendance percentage is over recorded entries, and only PRESENT counts as present

**Status:** Accepted (Phase 7.3)

**Decision:** Three rules for the attendance reports, stated once in `src/features/reports/attendance-policy.ts` and read by both the daily and monthly views.

1. **Recorded-only denominator.** The percentage is `present-equivalent recorded entries / recorded entries`, where the denominator is the attendance records that exist in the report's scope. It is never a student count times a period count, which would be a guess about a timetable that may have changed, and it is never inflated by periods nobody registered.
2. **`PRESENT` is the only present-equivalent status.** `LATE` and `EXCUSED` are reported as their own counts. The report does not decide that a late arrival was present or that an excused absence was absent; those are judgements the register already made by recording a specific status.
3. **No recorded entries shows no percentage.** `attendancePercentage` returns `null`, and the interface renders a dash. Reporting 0% would state that everybody was absent, which is the opposite of "nobody has recorded anything".

Unrecorded occurrences are counted separately: `occurrenceTally(scheduled, recorded)` yields `unrecorded`, and the scheduled figure is derived from the current timetable per operating weekday. The tasks's wording — never treat an unrecorded session as an absence — is the reason this is a separate figure rather than the remainder of a percentage.

**Rationale:** A recorded-only percentage is the only one the data supports. The alternative needs an expected-occurrence figure that the product does not store: the timetable is current state, an enrollment is effective-dated, and a period can meet on one weekday and not another, so "every student every period" is a number that can be computed but not defended. Reporting `PRESENT` alone keeps the report consistent with the register, which writes exactly four statuses and attaches no present-equivalent meaning to any but the first. Returning `null` rather than `0` is the same principle the dashboard's activity feed follows — a screen may only state what was actually recorded.

**Consequences:** `src/features/reports/` holds `attendance-policy.ts` (pure arithmetic), `month-range.ts` (Jalali month to Gregorian range and the clamp to the year's term), `queries.ts` (tenant-scoped aggregation), `report-data.ts` (page assembly), and the two components. `/reports` is one route with daily and monthly tabs, both filtered by year, grade, and classroom through the URL. The monthly per-student table is paginated over enrollments and reads counts for a page of ids, so a class of forty costs three statements. Teacher scope reuses `teacherClassroomAccessCondition`, so the report cannot reach a class the register refuses. No schema change: the existing session and record indexes serve these reads. Coverage: 19 persisted cases under `test:integration:reports` and 31 unit cases for the percentage, occurrence tally, month range, and month options.

## ADR-075: Summaries reuse the report's counting, report activity by count, and prove tenancy by enrollment

**Status:** Accepted (Phase 7.4)

**Decision:** Three choices for the classroom and student summaries.

1. **The attendance figures are the report layer's, not a second implementation.** A summary calls `countRecordedStatuses` and `attendancePercentage`; it does not recount or recompute. A summary and `/reports` therefore cannot disagree, and the recorded-only rule — denominator is recorded entries, only `PRESENT` is present-equivalent, `null` when nothing was recorded — is stated once.
2. **Activity figures are counts, never a score.** A classroom summary reports activities (active, archived), activities holding outcomes, total outcome records, and the outcome distribution. A student summary reports how many activities the student was eligible for and how many carry an outcome. The outcome vocabulary records what happened and holds no grade, so any average or performance percentage would be a rule the product does not have.
3. **Tenancy is proven the way the register proves it.** A classroom summary resolves the class under the school and, for a teacher, `teacherClassroomAccessCondition`, returning nothing for a class they do not teach. A student summary requires an enrollment in the school and year, and reports *all* of that student's enrollments in the year so a mid-term transfer shows under both classes rather than being merged.

Both summaries cover the Jalali month selected on the monthly report, clamped to the year by the same `summaryRange`/`clampMonthToYear` path, so switching tabs describes one window. Activity history is bounded in SQL (`limit`), so a long history sends a page rather than a year.

**Rationale:** Reusing the counting function is the only way the figures stay trustworthy across pages; a summary with its own arithmetic is a second source of truth that drifts the first time one of them changes. Counting activity outcomes rather than scoring them follows directly from the approved vocabulary: a set of "مشارکت کرد / تکلیف را انجام نداد" labels has no ordinal meaning, and inventing one would be the exact academic-grading rule this task excludes. Proving tenancy through an enrollment, and reporting every enrollment in the year, keeps historical membership visible instead of silently picking one class.

**Consequences:** `src/features/reports/summary-queries.ts` holds the reads; `report-data.ts` gains `summaryRange`, `buildClassroomTab`, and `buildStudentTab`; `components/summary-views.tsx` renders both tabs, reached from the existing `/reports` tabs and linked from the monthly table's student names and a classroom summary's roster. `ReportScope` gains an optional `studentId` so one predicate serves the student drill-down and the student summary. Archived activities are excluded from a student's eligible/recent list and counted separately on the classroom side, because archive is a visibility decision. No schema change. Coverage: 12 persisted cases in `summaries.integration.test.ts` (run with `test:integration:reports`) and unit cases for `summaryRange` and the operating-day counter.

## ADR-076: Only attention-worthy outcomes notify, only on a first record, and only through the outbox

**Status:** Accepted (Phase 7.5)

**Decision:** Four choices for activity notifications.

1. **Two of the six outcomes notify.** `HOMEWORK_MISSING` and `NEEDS_ATTENTION` reach a guardian; `PARTICIPATED`, `ANSWERED_QUESTION`, `HOMEWORK_DONE`, and `POSITIVE_PERFORMANCE` do not. The set lives in `src/features/activities/notification-policy.ts` as `NOTIFIABLE_ACTIVITY_OUTCOMES`, written as a positive list rather than "everything except…" so a seventh outcome forces the decision instead of silently inheriting delivery.
2. **A first record notifies; a correction does not.** Recording an outcome for the first time queues the intent. A later correction — a different outcome, a changed note — sends nothing, and neither does removing the outcome. Corrections remain fully audited in `audit_logs`; what they do not do is re-message a family about a row the teacher is still working on.
3. **The intent is written in the recording transaction and delivered by nobody yet.** `queueActivityOutcomeNotification` runs inside `recordActivityOutcomesForContext`'s transaction, inserting a `PENDING` `notification_outbox` row with `eventType = 'ACTIVITY'`, the record's id, the guardian, the mobile snapshot, the composed message, `policyDecision = true`, and key `activity:{recordId}:{guardianId}`. No provider is called. Claiming, retries, and `notification_logs` are Phase 8, unchanged.
4. **One message shape, and it excludes free text.** Student name, activity title, category label, Jalali date of the activity, and the Persian outcome label, prefixed `زنگ‌یار`. The optional teacher note and the activity description are excluded: both are free text written for the school's own record, not composed for a family's phone, and an SMS cannot be retracted.

**Rationale:** A notification channel is only worth having if it is trusted, and a message for every "مشارکت کرد" trains a family to ignore the two messages that actually ask something of them — so the split is a product decision about signal, not a delivery preference. Scoping the message to the first record answers the task's own requirement to avoid repeated notifications for corrections, and it is what makes the idempotency key honest: keyed to the outcome record and the guardian, it holds no outcome value, so a correction that changed one cannot produce a second row. Writing the intent in the same transaction as the outcome is ADR-008 applied unchanged; calling a provider there would make a teacher's save depend on an SMS gateway.

**Consequences:** `notifyOnActivity` now gates a real intent instead of a recorded decision, and the settings page says so. Recipient selection reuses the register's rule — `receivesSms`, guardian `ACTIVE`, a non-null normalized mobile — resolved through `activity_record → enrollment → student_guardians → guardian`, every link `schoolId`-scoped, so a recipient is a database fact rather than a request parameter. `removeActivityOutcome` deletes pending intents, because `notification_outbox.activity_record_id` is `ON DELETE RESTRICT`: without this a removal would fail with a foreign-key error the moment an intent existed. An intent that has already been attempted refuses the removal with a sentence, since a message a family received cannot be unsent by deleting a row. A school with the switch off, an ineligible outcome, a correction, or a student with no eligible guardian all change nothing and raise nothing — the save succeeds in every case. No schema change; the Phase 7.1 columns and the pre-existing outbox tables carry it. Coverage: 21 persisted cases in `notifications.integration.test.ts` (run with `test:integration:phase7`) and unit cases for the trigger rule, the idempotency key, and the composed message.

## ADR-077: Three categories with their own result shapes, and administration is read-only over activities

**Status:** Accepted (Phase 7, amendment; supersedes ADR-072 items 1 and 3 and ADR-073 item 3, and narrows ADR-076's notifiable set)

**Decision:** Six changes to the classroom-activity slice, taken as one amendment.

1. **Three categories, each with its own result shape.** `GROUP_WORK`, `CLASSROOM_HOMEWORK`, and `CLASSROOM_EXAM` replace the six-category vocabulary. Group work marks `PARTICIPATED`/`NOT_PARTICIPATED`; homework marks `EXCELLENT`/`GOOD`/`AVERAGE`/`WEAK`/`ZERO`; an exam stores a score. `ACTIVITY_CATEGORY_RESULT_SHAPE` and `outcomeCodesFor` are the single statement of which shape a category uses.
2. **A result is an outcome code *or* a score, held to the activity's category.** `activity_records.outcome` became nullable and `score numeric(4,2)` was added. A participation or quality row still always carries a code; a scored row carries only `score`. The pairing is checked by `resultShapeIssue` against the activity that was read under the tenant — not by a table constraint, because the category lives on the parent row and a check cannot read across tables.
3. **Scores are 0–20 in half points.** `SCORE_MIN`/`SCORE_MAX`/`SCORE_STEP` and `isValidScore` are the rule; the slider produces exactly those values and the schema refuses anything else rather than rounding it. `numeric(4,2)` holds every value exactly and leaves room for a finer step later.
4. **A School Admin reads activities and writes none.** `canRecordActivityOutcomes` is true only for `TEACHER`, and `canManageActivity` requires the teacher to be the creator. Every write service — create, edit, archive, record, remove — refuses an administrator, so the restriction is a service rule and not a hidden button. A teacher's classroom scope is unchanged from ADR-073.
5. **The notification switch moved to `/notifications`.** It is the same single school-wide boolean and the same service; only its home changed, so the school's choices about what it tells families sit together instead of under a feature page.
6. **The activity page's search and filters collapse on a phone.** Closed by default below `lg`, opened from one labeled control, unchanged on desktop. The applied filters stay in the URL either way, so a shared link still describes the narrowed list.

**Rationale:** One flat outcome list for three different classroom events asked a teacher marking a group exercise to choose between codes that describe homework. The three shapes are not a convenience but a correction: each category now offers only the answers that question has. A read-only administrator follows the amendment's own split between administering the school and recording what happened in a lesson — the same line ADR-072 drew when it made reading wider than managing, taken one step further. Nothing here changes what an existing row means except that a scored row keeps its result in a new column; the pre-amendment demo rows were cleared rather than remapped, because the only data affected was hand-seeded development data.

**Consequences:** `policy.ts` is the vocabulary and the shape map; `schema.ts` gains `activityScoreSchema` and `resultShapeIssue`; `outcome-services.ts` writes `outcome ?? null` and `score` and refuses a shape mismatch before the first write; `summary-queries.ts` gains `scoredCount` and `scoreAverage` so a classroom summary reports an exam average while still refusing to score the categorical outcomes. The notifiable set narrows to `NOT_PARTICIPATED`, `WEAK`, and `ZERO`; a scored record never notifies, because an SMS quoting one number with no context invites a conversation the channel cannot hold. `activity_records.outcome`'s dropped `NOT NULL` is the one non-additive-looking change, and it is safe: no row is rewritten, and the service keeps the column non-null for the two categorical shapes. Migration `0030_phase7_activity_result_shapes` is additive apart from that constraint drop. Coverage: `policy.test.ts`, `schema.test.ts`, `notification-policy.test.ts`, and the persisted activity and notification suites, extended with exam-score writes, off-grid refusals, cross-shape refusals, and the administrator's four refused writes.

## ADR-078: An activity names its lesson and is private to its author

**Status:** Accepted (Phase 7, second amendment; narrows ADR-072 item 3 and ADR-073 item 3)

**Decision:** Three coupled changes.

1. **An activity names the lesson it belongs to.** `class_activities.subject_id` points at `subjects`, so the lesson is a reference rather than a copied name. The picker offers only subjects the teacher's *own* timetable assigns to the chosen *class* — the same rows `teacherClassroomAccessCondition` counts — and `assertLessonAssigned` re-reads that pair under the tenant on every create and edit, so a subject from another school, a colleague's lesson, or one this class is not taught is refused. Changing the class clears the chosen lesson rather than carrying a stale subject across.
2. **An activity is private to the teacher who created it.** The list, `getActivityForContext`, `resolveActivityForContext`, and therefore every write and outcome path filter on `createdByMembershipId` for a teacher. A colleague who teaches the same class — even one with an hour in it — resolves nothing, and the detail page's "not found" says so without confirming the id. A School Admin keeps the school-wide read and no write (ADR-077).
3. **The activity page's disclosure and form controls are compact.** The search/filter toggle is one control labelled «جستجو و فیلتر» with an arrow that flips with the state, and the create form carries a Close button beside Submit on a phone so dismissing it does not mean scrolling past the form.

**Rationale:** An activity is a teacher's note about a lesson they taught, not a shared class artefact, and the amendment says so explicitly. Making the read filter carry that rule — rather than adding an authorship check to each write — means "not found" is the answer a colleague or a guessed id gets everywhere, and no future service can forget it. The lesson is part of what the note is *about*: two activities in one class on one day were previously distinguishable only by their titles, and the lesson is the field that makes the record answer "which subject". Nullable rather than required at the column because the rows written before it existed have no lesson to name, and inventing one would be worse than admitting it.

**Consequences:** `listActivityLessonsForContext` is the single statement of "which lessons may this teacher pick", grouped one-per-class-and-subject so a subject taught twice a week is still one choice. Migration `0031_phase7_activity_lesson` adds the nullable column, its same-school composite foreign key, and an index; no row is rewritten and no service can produce a new null. `activityInput` in the persisted suites gained a `subjectId`, and the activity suite covers the unassigned lesson, another school's lesson, and a colleague's refused read and write. The attendance page's active-period reading needed no change: `onlyActivePeriod` is already preserved when a slot is opened, which the existing Phase 6 test asserts.

## ADR-079: The student performance report is a page of its own, printed by the browser

**Status:** Accepted (Phase 7, student performance report)

**Decision:** Four coupled choices.

1. **The report is a route, not a fifth tab.** `/reports/performance` is a printable document with a title block, a period, and one table, reached from «مشاهده کارنامه کلاسی» on the student summary with the same `academicYearId`, `month`, and `studentId` in the URL. The summary tabs are views of one filtered page; a report a parent is shown or a school keeps is not, and folding it in as a tab would have made the print stylesheet responsible for hiding the filter bar the tab sits in.
2. **The table is the record, not a score.** One row per subject, three columns: the average of recorded exam scores, the five-store homework counts, and the participation share of recorded group-work outcomes. The exam average reports numbers the teacher already chose; the other two are counts of recorded codes. No composite mark, rank, or comparison is derived — the vocabulary was chosen to avoid exactly that, and ADR-076's amendment already said so.
3. **Printing is `window.print()` and print CSS.** `@media print` in `globals.css` drops the shell's navigation and the page's action controls, keeps colour (`print-color-adjust: exact`, because the homework tags carry meaning in colour as well as in text), repeats the table header across pages, and keeps each row whole. «دریافت PDF» is not a separate action: the dialog's «ذخیره به‌صورت PDF» produces the file, with the same authorization and the same data the page rendered. No PDF library, endpoint, or template exists, because the page the reader is looking at already is the document.
4. **A teacher's report is scoped by the class, not by authorship.** The read is the same enrollment-and-timetable proof the student summary uses; it is *not* narrowed to activities the teacher authored, because a report about a student is about the student's record in the classes the reader reaches, and the summary beside it already prints the same set.

**Rationale:** The alternative to a browser-printed page is a second renderer, and a second renderer for a Persian RTL table is where fonts, digits, and direction go wrong. The report's three columns are deliberately not one number: an average of exam scores and a share of participation are different questions asked of different vocabularies, and merging them would invent a grading system the product does not have.

**Consequences:** The arithmetic lives in `src/features/reports/performance.ts` (`buildSubjectPerformance`, `participationPercent`, `formatAverage`, with `activity_records` rows as input) and the tenant-scoped read in `buildStudentPerformanceReport` in `summary-queries.ts`. The student summary loses its chronological activity list — its `recentActivities` and the `activityLimit` parameter — because the report replaced it; `countEligibleActivities` and `countRecordedOutcomes` stay and are still shown beside the button. A subject with no activity in the period is not a row, and a subject with no exam shows «—». No migration and no dependency: the columns existed.

## ADR-080: Phase 8 extends the existing outbox in place, with an additive migration

**Status:** Accepted (Phase 8, Task 8.1)

**Decision:** The Phase 6/7 outbox stays the single delivery queue. Task 8.3 added two nullable columns — `claimed_at` and `cancel_reason` — and the five existing statuses (`PENDING`, `PROCESSING`, `SENT`, `FAILED`, `CANCELLED`) are kept. No new status enum values: a decided-against message is `CANCELLED` plus `cancel_reason` (`CONSENT_WITHDRAWN`, `GUARDIAN_INACTIVE`, `EXPIRED`, `SOURCE_WITHDRAWN`), and `FAILED` means the retry ceiling was exhausted. No separate history table: `notification_logs` is the attempt history, the outbox row is the current state, `cancel_reason` explains a cancellation, and `audit_logs` records human decisions.

**Rationale:** The existing model already holds the source reference, recipient and message snapshots, idempotency key, attempt count, next attempt, last error, and processed timestamp — every field the lifecycle needs. What was missing is a deadline, a lease, a link between an original and its re-send, and a reason for a cancellation; all four are columns, not tables. New statuses would have split one fact ("this will not be sent") into three enum values that every query and page would then have to know.

**Consequences:** `notification_outbox_due_idx` replaces the school-leading pending index, since claims are cross-tenant maintenance reads rather than per-school pages; `notification_outbox_created_idx` stays. Checks enforce a claim mark exactly while `PROCESSING` and a cancel reason exactly when `CANCELLED`. Both columns are nullable, so no Phase 6 row is rewritten (migration `0032_phase8_outbox_processing`). The expiry deadline, a claim lease column, and the re-send link from the original plan were **not** added: validity is derived at claim time (ADR-082), the lease is measured against `claimed_at`, and re-send is Task 8.6. Full design: `docs/PHASE8_NOTIFICATIONS.md`.

## ADR-081: The SMS seam mirrors the OTP seam, and the mock cannot exist in production

**Status:** Accepted (Phase 8, Task 8.2 — implemented)

**Decision:** `src/lib/sms/` defines one `SmsProvider` interface — `send(request) → SmsSendResult` — where `ok: true` means the provider *accepted* the message, never that a handset received it; a delivery failure is a returned result, not a thrown error. `SMS_PROVIDER` selects `mock` or `none`, with the same startup gate as `src/lib/otp/environment.ts`: `mock` under `NODE_ENV=production` throws `MOCK_PROVIDER_IN_PRODUCTION` before any send, with no override. `none` is the production default: `selectSmsProvider` returns `null`, so the processor claims nothing and keeps rows `PENDING`. The production check is invoked at import time from `lib/env.ts`, so an unsafe deployment fails to boot. The mock's answer is fixed per run by `SMS_MOCK_OUTCOME` (`accept`/`transient`/`permanent`) rather than random.

**Rationale:** The mock is a development convenience with exactly one dangerous failure mode — being mistaken for a live gateway — so the gate is the design, not an add-on. A separate `SmsProvider` is justified where `OtpProvider` is not: an OTP provider issues codes as well as sending them, while an SMS provider only sends, with a different payload and a different retry classification. The two seams share a shape and a gate, not an interface.

**Consequences:** Provider requests carry the canonical `09XXXXXXXXX` mobile, the composed message, the outbox idempotency key (for providers that dedupe), and the notification id for correlation. Provider credentials never reach the UI; provider payloads are logged into `notification_logs.response` without credentials. A future real provider is a new case in the selection function and nothing else. In `none`, the decision not to throw is deliberate: refusing it at boot would make an ordinary production build fail, so the gap is reported by the health endpoint and the processor instead (Task 8.4). The mock logs a masked number and the message *length*, never the body, because a composed message names a student. Coverage: `environment.test.ts` and `providers/mock.test.ts` (22 unit cases: defaults, unknown-value fallback, the production refusal, retryable versus permanent answers, determinism, no network call, log redaction). No migration — the seam is stateless.

## ADR-082: The processor is an in-process interval over `FOR UPDATE SKIP LOCKED`, not a worker service

**Status:** Accepted (Phase 8, Task 8.3 — implemented)

**Decision:** Delivery is a periodic tick started from `src/instrumentation.ts` in the Node runtime, controlled by `NOTIFICATION_PROCESSOR` (`inline` outside tests, `off` under Vitest) and `NOTIFICATION_PROCESS_INTERVAL_SECONDS` (default 60). One tick: stop immediately if no provider is configured; cancel rows whose event's school-local day is over; return claims older than a 5-minute lease to `PENDING` without charging an attempt; claim a batch with one `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` joining `schools.status = 'ACTIVE'` and incrementing `attempt_count`; send outside any transaction after revalidating consent; record each result fenced on `status = 'PROCESSING' AND claimed_at = $claim`. Retry ceiling is 5 attempts with `[1,2,4,8]`-minute backoff; permanent failures fail immediately. Abandoned claims are recovered by clearing `claimed_at`.

**Rationale:** The repository has no scheduler, no worker, no cron, and no queue, and the MVP's exclusion list forbids introducing queue infrastructure. `next start` runs one Node process per instance, so an interval there is the smallest reliable option; horizontal safety comes from `SKIP LOCKED` and the claim fence, not from the scheduler. Holding a transaction across a network call would let a slow gateway block a connection pool and a teacher's save.

**Consequences:** Every instance sweeps independently; the claim makes the work disjoint. The suspended-school rule is a join rather than a status write, so those rows cost nothing while the school is held. A row whose claim was abandoned is re-sent at most once more, which is at-least-once and is documented as such. An authorized HTTP endpoint is deliberately not built; a cron-driven route is the alternative if an external scheduler is later required. **Deviation from the Task 8.1 plan:** validity is derived at claim time from the source's business date and the school's timezone rather than stored as `expires_at`, so Phase 6/7 intents need no backfill and a timezone correction applies to pending rows. In the same vein only `claimed_at` and `cancel_reason` were added, not a lease column or a re-send link. Coverage: `processing.integration.test.ts` (18 persisted cases via `test:integration:phase8`) plus `policy.test.ts` for backoff, attempts, and the day boundary.

## ADR-083: Rules are evaluated at intent creation, and per-school rules replace the fixed notifiable set

**Status:** Accepted (Phase 8, Task 8.1; supersedes ADR-076 item 1's fixed outcome list and its single-switch item where they conflict)

**Decision:** An intent is written only if the school's rule matched the event, evaluated inside the domain transaction — no match, no row. Two additive tables carry the rules: `attendance_notification_rules (schoolId, periodId, status)` where a row's presence means "notify", and `activity_notification_rules (schoolId, category, ruleKey, threshold)` where `ruleKey` is an existing outcome code from `policy.ts` or `SCORE_BELOW` with a 0–20 threshold used only by scored categories. One new boolean, `school_settings.notifyOnAttendance`, gates the attendance half; `notifyOnActivity` remains the activity half, so both/either/neither is a combination of two booleans and never a global switch. Queued rows are never rewritten by a later rule change; the effective decision is snapshotted on the row. Seed a new school's rules from today's fixed set (`NOT_PARTICIPATED`, `WEAK`, `ZERO`) so existing behaviour is reproduced exactly.

**Rationale:** The product requirement is per-period, per-status attendance rules and per-category, per-outcome activity rules, which the four attendance booleans and the one activity boolean cannot express. Presence-as-enabled keeps the table minimal — deleting a row is the off switch — and reusing `periods.id` and the `policy.ts` outcome codes means there is no second vocabulary to drift. Evaluating at creation (already the Phase 6/7 behaviour) preserves the line between what the school decided then and what it decides later.

**Consequences:** `NOTIFIABLE_ACTIVITY_OUTCOMES` stops being policy and becomes a seed. Rule rows carry same-school composite foreign keys, so another school's period cannot be named. The exam threshold is a column, not a constant, and a leave of absence for homework below 10 is refused because this domain has no numeric homework score (unresolved decision 1). Settings live on the existing `/notifications` page; every change is audited as `SCHOOL_NOTIFICATION_POLICY_UPDATED`. The four legacy booleans are migrated into the rule table and dropped once the unresolved backfill decision is approved.

## ADR-084: Consent, school status, and expiry are revalidated before every send

**Status:** Accepted (Phase 8, Task 8.3 — implemented)

**Decision:** After a row is claimed and before the provider is called, the processor re-reads the recipient through the row's own source and requires `receivesSms`, an `ACTIVE` guardian, and a non-null mobile; a failure cancels the row with `CONSENT_WITHDRAWN` or `GUARDIAN_INACTIVE`, calls no provider, and writes no `notification_logs` row. Rows for a school that is not `ACTIVE` are never claimed and resume when it is reactivated, limited to those still inside their validity window. `expires_at` is the end of the event's school-local day for attendance (`businessDate` resolved with `schools.timezone`), never the server clock; expired rows are cancelled as `EXPIRED` and never sent.

**Rationale:** A snapshot exists so the message a school decided to send stays stable, but a snapshot must not outrank a guardian who has since said no, and a suspended school must not keep texting families. Both are cheaper and safer to decide per row before a send than to unwind after one.

**Consequences:** A suspended school's backlog is held at no per-tick cost and is pruned by the expiry sweep on the day it reactivates; a late attendance message for a previous day is impossible by construction. **Activity expiry remains open** (unresolved decision 2): the implemented rule uses the activity's own business date, like attendance, so an activity written up the next morning after its date may be cancelled before delivery. This is reported as a dependency rather than invented around, per the task's instruction. A null mobile is treated as a withdrawal, because there is nowhere to send and it is not a provider fault. Cancellations write no `notification_logs` row (the provider is never called) and consume no attempt.

## ADR-085: Manual re-send creates a linked new row, capped at two per original

**Status:** Accepted (Phase 8, Task 8.4 — implemented)

**Decision:** A School Admin may re-send a notification that is not currently in flight, after an explicit confirmation. The original row is never modified: a new row is inserted with the same school, event type, source reference, guardian, recipient mobile, message, and `resend_of_id = original.id`, keyed `resend:{originalId}:{n}:{guardianId}` where `n` counts existing re-sends of that original. At most two re-sends per original, counted before insert inside the transaction. The action requires a reason and writes `NOTIFICATION_RESENT` with actor, membership, original id, resend id, and reason.

**Rationale:** Resetting the original would destroy the evidence that the first attempt happened and could re-open a row a worker had already reported on; a linked child keeps both facts. The cap bounds both a mis-click and the cost against a paid gateway, which is the future this must stay compatible with. The derived key makes a double submit lose the unique constraint instead of sending twice.

**Consequences:** A `PENDING` or `PROCESSING` original is refused. Re-sends queue through the same claim-and-retry path as everything else, so the processor revalidates consent and school status when it handles them. **Deviation from the original plan:** a re-send inherits the *original's* delivery window rather than getting a fresh one — the implementation refuses an expired original instead of reviving it, because repeating yesterday's absence today is the stale message the processor exists to block; a future paid-provider policy that wants a fee for a fresh window would be a separate approved decision. The cap is counted against the root inside the transaction with `FOR UPDATE` on the root, so concurrent requests serialize. The reason is required and stored in the audit metadata, not on the row. Coverage: `reliability.integration.test.ts` (23 persisted cases) — linked child, untouched original, cap of two, concurrent requests, teacher refusal, cross-tenant refusal, in-flight refusal, expiry refusal, and consent still winning on the next tick.

## ADR-086: Delivery history is attempts plus a reason, not a status-history table

**Status:** Accepted (Phase 8, Task 8.4 — implemented)

**Decision:** Record one `notification_logs` row per provider call — school, outbox id, `attemptNumber`, provider, `providerMessageId`, outcome (`SENT`/`RETRYABLE`/`PERMANENT`), sanitized `errorCategory`, provider response when returned, `attemptedAt` — with `unique (schoolId, notificationOutboxId, attemptNumber)`. Record no status-history table. The outbox row is current state, the attempt log is delivery history, `cancel_reason` explains a non-send, and `audit_logs` holds the business decisions. Terminal failures (`NOTIFICATION_FAILED`) and every cancellation (`NOTIFICATION_CANCELLED`) write a tenant-scoped audit event with `system_actor = 'notification_processor'`; intermediate retries do not.

**Rationale:** The three questions a reader has are "what is the state now" (row), "what did the gateway say each time" (attempt log), and "did somebody decide not to tell this family" (audit). A fourth table restating row transitions would duplicate the row and the attempt log while drifting from both. A terminal failure differs from a retry because it is a fact a school may be asked about; a timeout on attempt two is not. The attempt number comes from the claim-time counter rather than a query, which is what keeps ordering correct when two attempts land in the same millisecond, and the unique key makes the record idempotent under a recovered write.

**Consequences:** `audit_logs.actor_user_id` became nullable with a paired named `system_actor` and a check that exactly one is set — a worker's decision must not be attributed to a person, and a fabricated actor id would be worse than no row. Attempt records carry no message text and no phone number; the outbox row id resolves both for an authorized reader. `notification_logs` is append-only by convention (no update path exists) and is excluded from every tenant-external query. Retention remains undecided and no cleanup runs (ADR-085 note). Migration `0033_phase8_attempt_logs_resend` is additive; the attempt number defaults to 1, which is safe because nothing had ever written to the table. Coverage: `reliability.integration.test.ts` — success, transient, permanent, separate records per retry, unique numbers under concurrent ticks, no secrets in the record, no attempt record for a cancellation, one failure audit per notification, and school scoping.

## ADR-087: Delivery status is read from the queue, and the interface never claims handset delivery

**Status:** Accepted (Phase 8, Task 8.5 — implemented)

**Decision:** `/notifications` lists the school's outbox newest-first with composable, URL-held filters (status, event type, class, student, creation-date range) and 25-row pages; `/notifications/[id]` shows one notification's snapshot, status, cancellation reason, provider attempts in attempt order, re-send linkage, and named audit events. Both routes are School Admin only and every read is scoped by the school id from the verified membership. The list resolves the student and class through the notification's own source with every join school-scoped. The status vocabulary says «پذیرفته‌شده توسط سرویس» for `SENT` and «پذیرفته شد» for an accepted attempt, and the page states in its own copy that reaching the handset is unconfirmed.

**Rationale:** A provider's acceptance is the strongest fact the integration has; a gateway that returns 200 has told us it queued a message, not that a phone rang. Labelling that "delivered" would let a school treat an unproven claim as evidence in a dispute it may later be asked about — which is the one thing a notification trail must not do. Filtering and paging live in the URL because that is what turns a view into a link a manager can send, the pattern the attendance and activity pages already follow. Reads never write because a page load is not a delivery event; letting one claim or retry a row would make an ordinary visit indistinguishable from the worker.

**Consequences:** No schema change: the surface is reads over `notification_outbox`, `notification_logs`, `audit_logs`, and the source chains. A notification whose source no longer resolves still appears, because its delivery is a fact the school may need. An id from another school reads as "not found", the same answer a missing id gets, so the detail route never confirms an id exists elsewhere. The re-send control is drawn only when the server's rules would allow it, and every refusal the service returns (expired window, in-flight row, cap) is shown in the dialog rather than pre-empted in the browser. `maskedMobile` lives in a shared, non-`server-only`, non-client module because both the server page and the client control render it. Coverage: 13 persisted cases in `visibility.integration.test.ts` — list isolation, both source chains, every filter, malformed parameters, re-send linkage, detail isolation, cancellation and audit visibility — plus a rendered review of the list, filters, detail, and the dialog's server-side refusal.

## ADR-088: A school chooses its own notification rules, and an exam score may be messaged

**Status:** Accepted (Phase 8, Task 8.6 — implemented; supersedes ADR-076 items 1 and 4's fixed outcome set and narrows ADR-083's "fixed notifiable set" note)

**Decision:** Four choices.

1. **Two groups, each with a main switch.** `notify_on_attendance` and `notify_on_activity` gate their own half; turning a group switch off stops its intents without erasing the selections beneath it, and turning it on does not change them. The existing four attendance status flags remain the checkboxes, written as a set.
2. **Attendance is one day-level decision over a cumulative window.** `attendance_notification_periods` (1–4) counts lessons from the first; when the register for lesson N is submitted, the student's statuses in lessons 1..N are judged together and one message is written if any selected status occurred. The message names each qualifying lesson.
3. **Activity rules are per category.** Each of group work, exam, and homework has its own switch and one mode: all results vs non-participation only; all grades vs below ten (strict); all outcomes vs weak-and-zero. `qualifiesForActivityOutcome` is the single predicate.
4. **An exam score can be messaged.** «همه نمرات» sends every recorded score, rendered «۷ از ۲۰»; «فقط نمرات زیر ۱۰» sends only scores strictly below ten.

**Rationale:** The alternative to configurable rules is a product that decides for every school what is worth a message, and Task 8.1's own open question said the threshold "belongs with the school rather than in a hard-coded constant here". The day aggregate follows from what a family experiences: one morning is one story, and a message per bell is the noise that trains people to ignore the channel. Advertising a *cumulative* window while notifying per register would leave the setting doing nothing in the case it was designed for.

**Consequences:** `notification_outbox` is unchanged; the rules ride on `school_settings` (migration `0034_phase8_school_notification_rules`, with the window shape refined by `0035`–`0037` into an independently selectable array bounded by the school's own period count), so changing them rewrites no queued row and the processor never re-reads them. The attendance intent is now written once per student per day, keyed by class and date rather than by record, and the message shape is the day summary. The Phase 7 `NOTIFIABLE_ACTIVITY_OUTCOMES` constant becomes `DEFAULT_NOTIFIABLE_ACTIVITY_OUTCOMES`, the seed the strict modes reproduce. A window longer than the day's lessons never closes — the honest answer to "cover lessons 1 to 4" on a three-bell day — and is documented rather than special-cased. Reversing the no-score rule was weighed and accepted: the school chooses, and the message now carries the scale so a number is not read alone. A non-operational school may read these settings but not change them. Coverage: 37 persisted cases in `rules.integration.test.ts` (both group switches, every window, multi-status selection, per-category modes, the ten boundary, windows bounded by the school's period count, the operational-school refusal, future-only effect, isolation, role refusal, audit) plus the rewritten `notification-policy.test.ts` unit cases.

## ADR-089: The sidebar is a tree, and notification history has its own page

**Status:** Accepted (Phase 9, navigation refactor — implemented)

**Decision:** Two changes to the School Admin surface, no data or permission change.

1. **The sidebar is a two-level tree.** `NavItem` gained an optional `children`; items with children render as an expand/collapse button, top-level order is داشبورد · مدیریت مدرسه · ساختار آموزشی · حضور و غیاب · فعالیت کلاسی · اطلاع‌رسانی · گزارش‌ها, and role filtering runs over children too, so a group whose children are all hidden disappears with them. Expand state is overrides only and derives from the current path, so the group holding the open page is always expanded and cannot be collapsed. The active entry is still the longest matching href, now query-aware: `/reports?view=monthly` outranks `/reports`.
2. **Settings and history are separate pages.** `/notifications` is «تنظیمات اطلاع‌رسانی» — the two rule cards and their margin note, nothing else. `/notifications/history` is «سابقه ارسال» — the filters, list, and pagination that had been below the settings. `/notifications/[id]` stays where it was and now breadcrumbs back through history. Both routes keep the same `requirePageAccess(["SCHOOL_ADMIN"])` and every read still goes through the same tenant-scoped query functions; re-send and settings actions revalidate both paths.

**Rationale:** The settings and the history answer different questions — what will we tell families, and what did we tell them — and stacked on one page the second was reachable only after scrolling past the first. The nested menu matches how the pages actually relate: a School Admin thinks in "structure", "notifications", "reports", not in seven flat siblings. A query-aware active rule is what lets three report views be three menu entries without all three lighting up.

**Consequences:** No route was removed and no URL changed outside the notification pair; `/notifications` kept its URL and now owns only settings, so an old link still lands on a real page. `/academics` (the section index) is no longer a menu entry because each of its children is now one; the route and its cards remain, and it is still where every `/academics/*` back link points. The nav item icons for the academic children reuse the glyphs `/academics` already draws, so a menu entry and its page do not show two different shapes. Coverage: `src/components/layout/app-nav.test.ts` — exact top-level order, both notification children with their hrefs, the three report views, teacher filtering (including the now child-only گروه مدیریت مدرسه and اطلاع‌رسانی), no empty group, query-aware active href, and nested and partial-segment matching.
