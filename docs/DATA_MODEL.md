# ZangYar Data Model

## Design principles

- PostgreSQL is a shared database with shared tables.
- `schools` is the tenant root.
- Every school-owned entity has an explicit non-null `schoolId`.
- Users are global; school membership supplies school-level roles.
- Parents and guardians are contact records, not authenticated users.
- Composite foreign keys should enforce same-school relationships wherever practical.
- Historical records are archived or closed rather than deleted.
- Use UUID primary keys, `timestamptz` for instants, and PostgreSQL `date` for school-local business dates.

## Entity relationship diagram

```mermaid
erDiagram
    USERS ||--o{ SCHOOL_MEMBERSHIPS : belongs_to
    SCHOOLS ||--o{ SCHOOL_MEMBERSHIPS : has
    USERS ||--o| PLATFORM_ADMINS : may_be
    SCHOOLS ||--|| SCHOOL_SETTINGS : configures
    SCHOOL_MEMBERSHIPS ||--o| TEACHER_PROFILES : describes
    SCHOOL_MEMBERSHIPS ||--o{ TEACHER_REGISTRATIONS : authorizes
    SCHOOL_MEMBERSHIPS ||--o{ OTP_CHALLENGES : scopes

    SCHOOLS ||--o{ ACADEMIC_YEARS : owns
    SCHOOLS ||--o{ GRADES : defines
    SCHOOLS ||--o{ SUBJECTS : defines
    ACADEMIC_YEARS ||--o{ CLASSROOMS : contains
    GRADES ||--o{ CLASSROOMS : categorizes

    SCHOOLS ||--o{ SCHOOL_PERIODS : sequences
    SCHOOLS ||--o{ SCHOOL_OPERATING_DAYS : operates_on
    CLASSROOMS ||--o{ TIMETABLE_ENTRIES : scheduled
    SCHOOL_PERIODS ||--o{ TIMETABLE_ENTRIES : occupies
    SCHOOL_MEMBERSHIPS ||--o{ TIMETABLE_ENTRIES : teaches
    SUBJECTS ||--o{ TIMETABLE_ENTRIES : taught_in
    SCHOOL_MEMBERSHIPS ||--o{ TEACHER_WEEKLY_HOUR_REQUIREMENTS : owes
    ACADEMIC_YEARS ||--o{ TEACHER_WEEKLY_HOUR_REQUIREMENTS : scopes

    SCHOOLS ||--o{ STUDENTS : owns
    SCHOOLS ||--o{ GUARDIANS : owns
    STUDENTS ||--o{ STUDENT_GUARDIANS : has
    GUARDIANS ||--o{ STUDENT_GUARDIANS : linked_to
    STUDENTS ||--o{ ENROLLMENTS : has
    CLASSROOMS ||--o{ ENROLLMENTS : contains
    ACADEMIC_YEARS ||--o{ ENROLLMENTS : governs

    CLASSROOMS ||--o{ ATTENDANCE_SESSIONS : has
    SCHOOL_PERIODS ||--o{ ATTENDANCE_SESSIONS : occurs_as
    ATTENDANCE_SESSIONS ||--o{ ATTENDANCE_RECORDS : contains
    ENROLLMENTS ||--o{ ATTENDANCE_RECORDS : receives
    CLASSROOMS ||--o{ CLASS_ACTIVITIES : hosts
    CLASS_ACTIVITIES ||--o{ ACTIVITY_RECORDS : contains
    ENROLLMENTS ||--o{ ACTIVITY_RECORDS : receives

    ATTENDANCE_RECORDS ||--o{ NOTIFICATION_OUTBOX : triggers
    NOTIFICATION_OUTBOX ||--o{ NOTIFICATION_LOGS : records
    USERS ||--o{ AUDIT_LOGS : performs
    SCHOOLS ||--o{ AUDIT_LOGS : scopes
```

## Entities and ownership

### Platform and tenancy

| Entity | Ownership | Cardinality and lifecycle |
|---|---|---|
| `users` | Global | One account can have many school memberships. Managed with the authentication system. Login identity is the unique `phoneNumber` (canonical `09XXXXXXXXX`); `phoneNumberVerified` must be true for sign-in. `email` remains a required unique column because Better Auth identity rows still carry one. |
| `platform_admins` | Platform | Explicit platform authorization for a user; revoked by timestamp rather than deleted, so the account, its password, and its sessions survive and the grant can be restored. Exclusive with an **active** `school_memberships` row in both directions, enforced by two constraint triggers (ADR-064); a revoked or suspended membership does not conflict. Platform Admin is the only authority that creates schools and changes their lifecycle, and the only authority that grants or revokes platform access. |
| `schools` | Tenant root | The school is its own entity: it exists before its first manager and survives its last. `id` is stable and nothing on the row names a user. `slug` is the seed's natural key; `code` is the school's official Ministry of Education code (nullable until an operator supplies one, partial-unique when present): digits only, Persian and Arabic numerals translated to ASCII (ADR-070). Created, activated, suspended, and archived by Platform Admin; historical records remain linked. |
| `school_memberships` | School | Exactly one membership per user/school; each membership has exactly one role, either School Admin or Teacher. A school may have many managers and a user may belong to many schools; replacing every manager changes no row on `schools`. Status is `ACTIVE`, `SUSPENDED`, `REVOKED`, `PENDING_ADMIN_APPROVAL`, or `REJECTED`. Only `ACTIVE` grants school access, so teacher approval is the transition into it. |
| `school_settings` | School | One-to-one configuration record; created with or shortly after a school. |
| `teacher_profiles` | School | One-to-one with a School Membership. Holds teacher-only attributes that are meaningful within a single school: the personnel code (supplied by the teacher at registration, optional, unique per school when present) and the name. Retained when a teacher is deactivated. |
| `teacher_registrations` | School | An authorized mobile number. Exists before any account does, which is why it is not a membership: `school_memberships.userId` is required. Holds only the number: name and personnel code are the teacher's own details, recorded on the profile at registration. Status is `PENDING` (authorized, unclaimed) or `CLAIMED` (a membership was created); `REVOKED` remains in the enum for rows withdrawn under the earlier model. An unclaimed row is deleted outright when withdrawn, since nothing references it; a claimed row is durable — kept after registration as the record of who authorized what. |
| `otp_challenges` | School (when tenant-scoped) | One-time codes for mobile verification. Keyed by purpose and normalized number, with attempt count, expiry, and a single-pending rule per purpose and number. Only an HMAC-keyed hash of the code is stored. Separate from Better Auth's `verification` table, which the phone-number plugin fills with plaintext values. |

### Academic management

| Entity | Ownership | Cardinality and lifecycle |
|---|---|---|
| `global_academic_years` | Platform | The canonical calendar, one row per year for every school. No `schoolId`: the year is not tenant-owned. `code` is unique platform-wide; dates are canonical for future operations and frozen once `PUBLISHED`. Lifecycle is `DRAFT` → `PUBLISHED` → `ARCHIVED`, with `publishedAt` set exactly when it leaves draft. Publishing makes the year available to schools but activates it for none of them. |
| `school_academic_years` | School + global year | One school's participation in a global year. Unique on `(schoolId, globalAcademicYearId)`. `code` and the term snapshot (`originalStartDate`, `originalEndDate`, `snapshotAt`) are copied from the global year when the school adopts it and are never written on the school side afterwards (ADR-067); only `name` and the lifecycle `NOT_ACTIVATED`/`ACTIVE`/`REGISTRATION_CLOSED`/`CLOSED` are the school's. Every academic-year foreign key in the product points here. Closing atomically archives active enrollments in that year, does not alter student global status, and does not delete history. |
| `grades` | School | A school has many grade definitions; archive rather than delete when referenced. |
| `classrooms` | School and academic year | A classroom belongs to one academic year and grade; historical classrooms remain available for reporting. |
| `subjects` | School | School-local catalog; archive when no longer offered. |
| `school_settings` shift | School | The school's own timetable shape lives on its settings row: `shiftType` (morning, afternoon, or rotating weekly) and, for a rotating school, `rotationBaseDate`. One row per school, because a school has one period list and a period list belongs to one shift. |
| `school_periods` | School | One position in the school day: an `ordinal`, an opening `startTime`/`endTime`, and — for a rotating school — an `afternoonStartTime`/`afternoonEndTime`. No kind and no label: a period is identified by its place and described by its times, and breaks are not modelled at all. A period is naturally two hours. |
| `school_operating_days` | School | The weekdays the school runs on, one row per day, numbered 1 (Saturday) through 7 (Friday). Presence of the row is the fact. |
| `timetable_entries` | School, academic year, and classroom | One teaching hour: classroom, weekday, period, which hour of that period, subject, and the one teacher who holds it. Two entries per period are its two hours, so a period is a full lesson when both name the same teacher and subject and a split one when they differ. Unique per classroom hour, so a class cannot be double-booked. Archived rather than deleted once attendance references it. |
| `teacher_weekly_hour_requirements` | School and academic year | One mandatory weekly hour figure per teacher per academic year. This is the scheduling gate: a teacher with no row, or a row of zero, cannot be given timetable slots. Approval records the figure, and it can be corrected from the teacher's page. |

### Students and guardians

| Entity | Ownership | Cardinality and lifecycle |
|---|---|---|
| `students` | Platform | A person's identity, independent of any school: `studentNumber` and `nationalId` (both platform-unique), name, optional `fatherName`/`gender`, birth date. No `schoolId` and no lifecycle status; which school(s) they attend, and in what state, is the enrollment's fact. |
| `guardians` | School | Contact record; may link to many students in the same school. |
| `student_guardians` | School | Many-to-many association with relationship and notification flags. |
| `enrollments` | School, school academic year, classroom | A student's registration at one school in one year. Carries the school's `admissionNumber` (unique per school year), grade/classroom via the classroom, the placement dates, a two-state lifecycle `status` (`ACTIVE`/`CLOSED`), and a separate `closureReason` (`TRANSFERRED`/`DROPPED_OUT`/`GRADUATED`/`CANCELLED`, plus `COMPLETED` written by the year's close) present exactly when the row is closed. Multiple sequential enrollments per student/year support classroom transfers; ranges must not overlap. Closing never deletes the row or its history. |

### Attendance and activities

| Entity | Ownership | Cardinality and lifecycle |
|---|---|---|
| `attendance_sessions` | School, classroom, and period | One session per classroom period per business date, so a class has one register for each period it meets. Names the responsible teacher directly — for a split period, the teacher the week's rotation gives it to — and stores the submission deadline it was created under. |
| `attendance_records` | School and session/enrollment | One status per enrollment in a session; corrections update the record and create audit history. |
| `class_activities` | School and classroom | Classroom event with date/category/description; archived softly with the time and the membership that archived it, and restorable. Never physically deleted. |
| `activity_records` | School and activity/enrollment | One student outcome per activity/enrollment, with an optional note; corrected in place with the first recorder preserved and the last editor stamped. Removed only by an explicit correction, which is audited. |

### Notifications and auditing

| Entity | Ownership | Cardinality and lifecycle |
|---|---|---|
| `notification_outbox` | School | Created transactionally by a source event; pending, processing, sent, failed, or cancelled (with a reason). Claimed and delivered by the Phase 8 processor. Retained for delivery history. |
| `notification_logs` | School and outbox item | Many provider attempts per outbox item. Append-only delivery/provider history. |
| `audit_logs` | School or platform | Append-only security and business event history. Platform events may have a null school. |

## Recommended fields and constraints

### `users`

Global identity, managed with the authentication system. `phoneNumber` is the login identity and is unique across the platform; it is stored in the canonical Iranian mobile format `09XXXXXXXXX`. `phoneNumberVerified` must be true before the account can sign in. `email` stays required and unique because Better Auth identity rows and account provisioning still provide one. A user identity is never duplicated for joining another school — additional schools are added as additional memberships.

### `schools`

Identity, name, `code`, slug, status, timezone (default `Asia/Tehran`), contact fields, and created/updated timestamps. `slug` is globally unique and is the demo seed's stable natural key. `code` is the school's official Ministry of Education code: `varchar(32)`, nullable (existing schools were migrated without an invented value), digits only at the schema boundary with Persian/Arabic numerals translated to ASCII (ADR-070), and unique platform-wide through a partial unique index (`schools_code_unique WHERE code IS NOT NULL`). Rows stored before ADR-070 may still hold letters; the rule applies to new and edited codes. Nothing on this table names a manager: the school is independent of any user.

### `school_memberships`

`schoolId`, `userId`, role, status, created/suspended/revoked timestamps. Recommended unique constraint: `(schoolId, userId)`. The role is a single enum value and must be either `SCHOOL_ADMIN` or `TEACHER`; do not introduce a membership-role join table for the MVP. A Teacher assignment must reference a membership whose role is `TEACHER`.

### `teacher_profiles` and `teacher_registrations`

`teacher_profiles` is one-to-one with a school membership and carries `schoolId`, `membershipId`, `personnelCode`, `firstName`, and `lastName`. `(schoolId, membershipId)` is a composite foreign key into `school_memberships` (so a profile can never describe another school's membership) and `membershipId` is unique. The personnel code is unique per school when present via a partial unique index on `(schoolId, personnelCode) WHERE personnelCode IS NOT NULL`; the same code may exist in another school. It is optional and supplied by the teacher at registration; a School Admin can correct it afterwards. Deactivation suspends the membership and keeps the profile row.

`teacher_registrations` records a mobile number a School Admin has authorized: `schoolId`, `phoneNumber` (canonical `09XXXXXXXXX`), `status`, optional `membershipId`, and `claimedAt` / `revokedAt` / `createdByUserId`. It carries no name and no personnel code — those are the teacher's own details, recorded on the profile at registration. A partial unique index on `(schoolId, phoneNumber) WHERE status <> 'REVOKED'` allows one live authorization per number per school and lets a withdrawn number be authorized again. `(schoolId, membershipId)` is a composite foreign key tolerating a null membership while unclaimed. A number may be authorized by several schools; one identity then holds a membership at each.

Withdrawing an unclaimed number deletes the row (the admin's own assertion about a number nobody owns — nothing to orphan), recording the withdrawal as an audit event in the same transaction, which also frees the number to be re-authorized. Correcting or deleting is refused once `CLAIMED`, because the number is then the person's login identity (ADR-019); ending access is a membership decision. The row is durable rather than consumed: it is the record of who authorized which number, separate from membership state (may the person access the school) and identity (created only at registration).

### `otp_challenges`

`purpose`, `phoneNumber` (canonical `09XXXXXXXXX`), `codeHash` (HMAC-SHA256 hex), `status` (`PENDING`/`CONSUMED`/`REVOKED`/`EXHAUSTED`), `attemptCount`, `maxAttempts`, `expiresAt`, `consumedAt`, `revokedAt`, `provider`, and optional `schoolId`/`membershipId`.

Purpose and number together identify a challenge, so a code issued for one purpose cannot satisfy another, and a partial unique index on `(purpose, phoneNumber) WHERE status = 'PENDING'` allows at most one live challenge. Requesting a new code revokes the current pending row first, which is how a resend invalidates the previous code rather than leaving two usable. A composite foreign key on `(schoolId, membershipId)` into `school_memberships` means a tenant-scoped challenge cannot reference another school's membership. A check constraint keeps `attemptCount` within `maxAttempts`.

This table is deliberately not Better Auth's `verification`: that table has no purpose, attempt ceiling, cooldown, or membership link, and its phone-number plugin writes codes in plaintext.

### `school_settings` notification policy

Store the school-level attendance notification policy in the one-to-one school settings record. The initial policy should expose one admin-configurable boolean per attendance status: `notifyOnPresent`, `notifyOnAbsent`, `notifyOnLate`, and `notifyOnExcused`. Attendance submission reads this policy and snapshots the selected decision into each outbox item.

Activity notifications are a separate school-wide switch, `notifyOnActivity`, one boolean for the whole school and never per category. Activity recording never reads the four attendance columns, and attendance submission never reads `notifyOnActivity`; enabling one cannot turn the other on, and recording an activity — as opposed to an outcome — sends no message at all. The switch gates the outbox intent a first record of an attention-worthy outcome writes: `HOMEWORK_MISSING` and `NEEDS_ATTENTION` queue one `ACTIVITY` item per SMS-eligible guardian, keyed `activity:{activityRecordId}:{guardianId}`, with `policy_decision` snapshotted. A correction or re-save queues nothing, and removing an outcome withdraws its pending item while an already-attempted item refuses the removal. Nothing is delivered here; claiming, retries, and `notification_logs` are Phase 8 (ADR-076).

**Phase 8.6 (implemented, ADR-088 — supersedes the rule-table design below).** The rules are columns on `school_settings`, not tables, because each is a choice rather than a record: `notify_on_attendance` (group switch), the four status flags (the checkboxes), `attendance_notify_periods` (an `integer[]` of independently selectable lesson windows, whose valid values are bounded by the school's own `school_periods` ordinal maximum — migration `0037` replaced the fixed 1–4 shape), `notify_on_activity` (group switch), and per category `notify_group_work`/`group_work_notification_mode`, `notify_classroom_exam`/`exam_notification_mode`, `notify_classroom_homework`/`homework_notification_mode` (mode codes held by check constraints). Evaluation is in `src/features/notifications/rules.ts`. Queued rows are never rewritten; the processor never re-reads the rules. A suspended or archived school may not write these columns.

**Original Phase 8 plan (not built, kept for history).** The four booleans were to be replaced by two rule tables (per period and status; per category and outcome), with the whole-school choices as two gates:

- `school_settings.notifyOnAttendance` (new) and `notifyOnActivity` (existing). Both, either, or neither is a combination of these two; no global setting exists.
- `attendance_notification_rules (schoolId, periodId, status)` — composite PK, `periodId` a same-school composite FK to `school_periods(schoolId, id)` with `ON DELETE CASCADE`, `status` the existing `attendance_status` enum. A row's presence means "notify"; deleting it turns that combination off. Expressions such as "absence in period 1" or "late in period 2" are just rows.
- `activity_notification_rules (schoolId, category, ruleKey, threshold)` — composite PK. `category` is a `policy.ts` category code; `ruleKey` is an existing outcome code for that category's shape, or `SCORE_BELOW` with a `threshold numeric(4,2)` in 0–20 half steps, null for every other key. A check holds the threshold to `SCORE_BELOW` only.

Rules are evaluated where the intent is created, inside the domain transaction: no matching rule, no outbox row. Phase 7's fixed notifiable set (`NOT_PARTICIPATED`, `WEAK`, `ZERO`) becomes the seed for a new school, not the policy. Exam scores notify only through `SCORE_BELOW`. The four legacy booleans are migrated into the rule table and then dropped; that backfill is an open decision (`docs/PHASE8_NOTIFICATIONS.md` §11).

### `school_academic_years`

`schoolId`, `globalAcademicYearId`, the school's own `code` and `name`, the immutable term `originalStartDate`/`originalEndDate` with `snapshotAt`, the lifecycle `status`, and `activatedAt`/`registrationClosedAt`/`closedAt`/`createdAt`/`updatedAt`. Unique `(schoolId, globalAcademicYearId)` — one participation per school per global year — and unique `(schoolId, code)`. A partial unique index enforces one `ACTIVE` year per school. `originalStartDate < originalEndDate` is checked.

The snapshot columns are what every date rule in the school reads: enrollment-date bounds, the range an attendance date must fall in, the rotation anchor, the timetable header. They are written once — copied from the global year when the school adopts it (ADR-067) — and never rewritten by a change to the global calendar, nor by any school-side call: `updateAcademicYear` and `deleteAcademicYear` refuse. The global year is reachable through `globalAcademicYearId` for canonical future dates. Migration `0020` renames the previous `academic_years` table, backfills the snapshot from each school's own dates, links each row to a global year per code, and retypes the lifecycle enum. Dependent tables keep their `academic_year_id` values unchanged.

Closing is a coordinated transaction: the year becomes `CLOSED`, only its `ACTIVE` enrollments become archived at the year end, terminal enrollments and student status are unchanged, and repeating closure is a no-op. `REGISTRATION_CLOSED` stops new enrollments without ending the year.

### `global_academic_years`

The platform's calendar, one row per year, defined by Platform Admin. Columns: `code` (`varchar(32)`, unique platform-wide, `[A-Za-z0-9_-]`), `title`, Gregorian `startDate`/`endDate` (`start_date < end_date`), `status` (`DRAFT`/`PUBLISHED`/`ARCHIVED`), `published_at`, `archived_at`, and timestamps. A check keeps `published_at` null exactly while the year is `DRAFT`. There is no `schoolId`. A published year's code and dates are immutable — only its title may be corrected — so a calendar schools already run against cannot be silently re-dated. Overlapping ranges are refused by the service against the whole platform calendar; the table's check only enforces ordering, because overlap is a rule about two rows that needs a sentence naming the year in the way.

A school's *original* term survives date edits through the immutable start/end snapshot on `school_academic_years`. That snapshot is set from the global year at adoption and is not school-editable (ADR-067).

### `grades`, `subjects`, and `classrooms`

Use school-local codes. Recommended uniqueness:

- `grades(schoolId, code)`
- `subjects(schoolId, code)`
- `classrooms(schoolId, academicYearId, code)`

A classroom references an academic year and grade from the same school through composite foreign keys.

### `school_settings` shift, `school_periods`, and `school_operating_days`

The school's shift is two columns on its settings row rather than a table. `shiftType` is `MORNING`, `AFTERNOON`, or `ROTATING`, and `rotationBaseDate` is set exactly when the shift rotates — enforced by a check — because a fixed shift has no rotation to anchor. The week containing the base date is a morning week and each following week alternates, so which shift is in session on a date is reproducible from the row rather than from when it was configured. A school has one period list and a period list belongs to one shift, so a table of shifts would have held either a single row or a set of rows sharing one period list; putting the two columns here instead is what keeps the model honest.

`school_periods` carries `schoolId`, `ordinal`, `startTime`, `endTime`, and nullable `afternoonStartTime`/`afternoonEndTime`. Unique `(schoolId, ordinal)`, checked `startTime < endTime`, `ordinal > 0`, and — for the afternoon pair — both-set-or-both-null with start before end. There is deliberately no kind, no label, and no hour count: a period is a position in the day described by when it starts and ends, and the gap between one period's end and the next one's start *is* the break. A period is naturally two hours; how many an assignment consumes is the assignment's business.

The two time pairs exist because a rotating school runs a different daily schedule in each shift: the opening shift lives in `startTime`/`endTime` (all a fixed school has, and what every row carries), the afternoon shift in the optional pair. Which pair applies on a date is resolved from that date's shift (`resolveApplicableShift` → `resolvePeriodTimes`), never stored; a rotating school with no afternoon schedule falls back to the opening times. Overlap is checked per shift, since the two are separate schedules that may legitimately share clock times.

`school_operating_days` carries `schoolId` and `dayOfWeek`, primary keyed on both, 1 = Saturday through 7 = Friday enforced by a check. Rows rather than seven booleans keep it queryable and orderable like every other relationship.

A period is deleted only while no timetable assignment references it; operating days cannot be reduced while an assignment names a removed day or any attendance exists. Both are refusals with a sentence rather than a silent partial state.

### `timetable_entries`

Carries `schoolId`, `academicYearId`, `classroomId`, `periodId`, `dayOfWeek`, `hourIndex`, `subjectId`, `teacherMembershipId`, and `status`. Unique `(schoolId, classroomId, dayOfWeek, periodId, hourIndex)` is the double-booking guard. There is no `shiftId`: the school has one period list, so a period already implies its shift.

`hourIndex` is 1 or 2, checked. That single column replaced the `scope`, `hourCount`, `partnerTeacherMembershipId`, `rotation`, and `rotationBaseDate` columns of the previous shape, which all existed to describe how one row covered a period. A full lesson is two rows naming the same teacher and subject; a single hour is one row; a period split between two lessons is two rows that differ. Nothing records which of the three a period is, because the rows already say and cannot disagree.

Composite foreign keys pin the entry to one school throughout: classroom (school + year), period, subject, and teacher (a same-school membership). The teacher-role and mandatory-hours requirements are service-enforced, since a foreign key cannot express either. The mandatory-hours limit is checked against the hours the teacher *would* hold after the write, so re-saving a cell they already own is not a new hour.

This table absorbed `class_teachers` (date-range membership rows that could not answer when or how much a teacher teaches) and the brief `classrooms.homeroom_teacher_membership_id`: a class names no teacher of its own — every teacher relationship is an hour inside it, and that membership alone grants classroom access.

### `teacher_weekly_hour_requirements`

Carries `schoolId`, `academicYearId`, `teacherMembershipId`, and `requiredWeeklyHours`, unique on `(schoolId, teacherMembershipId, academicYearId)` and checked non-negative. Per year rather than per profile, because the obligation is agreed for a year. Assigned hours are never stored: they are counted from the year's active timetable entries, one hour per entry naming the teacher, so the report cannot drift from the schedule.

The figure is written by two services and each writes what the other cannot: `setTeacherStatus` records it inside the approval transaction (so approving cannot leave a teacher unconfigured), and `setTeacherWeeklyHours` corrects it later. Both require an `ACTIVE` academic year, because the obligation belongs to a year. Zero and missing are the same answer to the gate (`src/features/teachers/hours.ts`): a school that owes a teacher nothing leaves the row absent rather than recording a zero that reads identically while implying a decision. The figure is also the ceiling the assignment service enforces.

### `students`

The person. `studentNumber` (8–11 digits, the platform's person identifier) and `nationalId` (10 digits, checksum-validated) are mandatory and platform-unique, including people with no enrollment. Both are the registration lookup keys: the workflow resolves them against the platform before creating anything, so an identity is created only on a true miss. A school may inspect a matched person only when it has enrolled them; otherwise the lookup answers "found" without returning the record, and the write path refuses to attach an enrollment to a person another school owns. `firstName`, `lastName`, and `birthDate` are mandatory; `fatherName` and `gender` are nullable and never invented. There is no `schoolId` and no status — those belong to enrollment.

Both identifiers are platform-unique (`students_student_number_unique`, `students_national_id_unique`) and normalized from Persian/Arabic digits before validation and storage. Uniqueness applies to every person regardless of enrollment state — archiving an enrollment does not release the identifier. The national ID is checked against the Iranian checksum; the student number is 8–11 digits. The birth date must place the student under nineteen at registration (exactly nineteen is refused). Optional identity fields (`fatherName`, `gender`) stay null when not supplied and are never backfilled with invented values.

### `guardians` and `student_guardians`

Store a normalized mobile number for matching and delivery, plus an optional email address. A non-null normalized mobile number is unique within a school via `(schoolId, normalizedMobile)`; a guardian without a mobile number is not eligible for SMS. `student_guardians` requires a non-empty relationship type, is unique on `(schoolId, studentId, guardianId)`, and includes primary, emergency, and SMS-recipient flags. A partial unique index may enforce one primary guardian per student. Registration matches active guardians by normalized mobile within the school, then creates or updates the student relationship in the same transaction as the student profile and optional enrollment.

### `enrollments`

References a global student identity, a school, a school academic year, and a classroom, and carries the school's `admissionNumber`, `startDate`, `endDate`, `status`, and `closureReason`. The admission number is unique per `(schoolId, academicYearId)` across non-closed rows, so a transfer within a year may reuse it while two schools, or two years, may hold the same one. The student reference is a plain FK to the global identity — a person may be enrolled at several schools — while the classroom and year keep their same-school composite foreign keys. Composite foreign keys ensure all references are same-school and classroom/year-compatible. Multiple sequential enrollments are allowed for classroom transfers, but date ranges for the same student and academic year must not overlap. PostgreSQL enforces this with a range exclusion constraint.

### Platform-wide active enrollment

`enrollments.active_global_year_id` is a copy of the enrollment's global academic year, written by the trigger `enrollments_sync_active_global_year` and never by application code. It is non-null while the row is `ACTIVE` and NULL once the row is `CLOSED`, and the partial unique index `enrollments_one_active_per_global_year_unique` over `(student_id, active_global_year_id)` enforces the platform-wide rule that a student has at most one running enrollment in a given global year, regardless of school. Closed rows store NULL and therefore never conflict, which is what makes a transfer legal: the source row closes (its copy becomes NULL) and the destination row may take the key.

Lifecycle is a pair, not a single column: `status` is `ACTIVE` while the registration runs and `CLOSED` once it has ended, and `closureReason` says why — `TRANSFERRED`, `DROPPED_OUT`, `GRADUATED`, or `CANCELLED` when an operator closes one enrollment, and `COMPLETED` when the academic year's close ends every registration still running in it. A check constraint (`enrollments_closure_reason_check`) refuses an active row that carries a reason and a closed row that lacks one. Closing is one-way: a closed enrollment is never reopened, and a returning student receives a new enrollment on the same identity. A transfer closes the prior enrollment (`CANCELLED`, since the student has not left the school) and creates a new enrollment that carries the admission number forward; attendance remains linked to the enrollment that was effective on the attendance business date. Closing an academic year closes only active enrollments in that year as `COMPLETED`; the person's identity is untouched.

### `attendance_sessions`

References school, classroom, academic year, period, business date, responsible teacher membership, creator membership, and status, plus `submissionDeadlineAt`. Unique `(schoolId, classroomId, periodId, businessDate)`: a class registers a period once a day. A split period is one session, not two, because responsibility alternates weekly and the week names one owner for the whole period.

The session carries `teacherMembershipId` explicitly rather than deriving it from the timetable: which teacher owes a split period depends on the week, and the assignment can be re-pointed later, so the record of who owed the submission must not move. The subject is deliberately absent — a split period holds two, and the timetable already describes which hour is which. The session retains its academic year even if classroom configuration changes.

`submissionDeadlineAt` is computed at session creation from the school's `attendanceSubmissionMinutes` and the period's end time in the school's timezone, then stored: the deadline a teacher was working to must not shift when the timetable or policy is edited. A School Admin is exempt from the deadline (correction is their job) but not from the shift and weekday rules. There is no session-kind column — the daily/lesson enum was dropped once per-period sessions made it redundant.

### `attendance_records`

References school, session, enrollment, and classroom. Recommended unique `(schoolId, attendanceSessionId, enrollmentId)`. Composite constraints prevent a record for an enrollment from another school or classroom. Status is one of `PRESENT`, `ABSENT`, `LATE`, or `EXCUSED`. Teachers may correct same-day records for the periods they hold; School Admins may correct records for any school date. Corrections are audited.

### `class_activities` and `activity_records`

Activities reference school, classroom, academic year, date, lesson (`subject_id`), category, title, description, and creator. The lesson names the subject the class's timetable assigns; it is nullable only for rows written before the column existed, and the service requires one on every new or edited activity. Activity records reference the same-school activity and enrollment. Recommended unique `(schoolId, classActivityId, enrollmentId)`.

There are three categories and each has its own result shape. `GROUP_WORK` stores `PARTICIPATED` or `NOT_PARTICIPATED`; `CLASSROOM_HOMEWORK` stores `EXCELLENT`, `GOOD`, `AVERAGE`, `WEAK`, or `ZERO`; `CLASSROOM_EXAM` stores `score numeric(4,2)` — 0 to 20 in half points — and no outcome code. `activity_records.outcome` is therefore nullable and `score` sits beside it; the pairing is checked by the service against the activity's category, because the category lives on the parent row and a table check cannot read across tables.

`category` and `outcome` are plain `varchar` columns holding **codes** from a fixed product vocabulary (`src/features/activities/policy.ts`): six categories (`PARTICIPATION`, `CLASSWORK`, `HOMEWORK`, `BEHAVIOR`, `ASSESSMENT`, `OTHER`) and six outcomes (`PARTICIPATED`, `ANSWERED_QUESTION`, `HOMEWORK_DONE`, `HOMEWORK_MISSING`, `POSITIVE_PERFORMANCE`, `NEEDS_ATTENTION`). Persian labels live in that module and are never stored, so a wording change never rewrites history. The vocabulary is closed at the schema boundary — a client cannot send a value outside it — but the columns are not database-enumerated, so a future school-managed catalog can replace the list without migrating stored rows.

An activity's academic year is derived from its classroom (the composite foreign key already pins the pair), never accepted from the client; nor are the school or the creator. Its date must fall inside the year's frozen `[originalStartDate, originalEndDate)` term and must not be in the future relative to the school's business date — there is no same-day-only rule, because an activity has no bell or submission window.

Archiving is soft: `status` is `ACTIVE` or `ARCHIVED`, and `archived_at`/`archived_by_membership_id` are written together on archive and cleared together on restore, held to `status` by `class_activities_archive_pair_check`. An archived activity leaves the operational lists, refuses edits and new outcomes, keeps every record, and may be restored. `updated_by_membership_id` names the last editor of the activity's own fields, separately from `created_by_membership_id`; outcomes carry their own `recorded_by_membership_id`.

An outcome is written against the **enrollment**, not the student, exactly as attendance is: it names the student's registration in this classroom, so a transfer keeps the marking with the enrollment it happened under. Uniqueness is `(schoolId, classActivityId, enrollmentId)`, and the service upserts on that key, so a second save over the same student is a correction and two concurrent submissions converge on one row. `recorded_by_membership_id` is written once and never overwritten — it answers "who marked this student" — while `updated_by_membership_id` is stamped on creation and every correction, so the row itself shows it has moved since first written. The ordered history of each change, including the previous outcome and note, lives in `audit_logs`.

An outcome's eligibility is date-effective: the enrollment must satisfy `startDate <= activityDate < endDate` (or have no end), which is the same rule the roster read uses. The enrollment's own `ACTIVE`/`CLOSED` status is deliberately not filtered — a student who has since left was present on the activity's date, and their history must stay markable. Every row of a bulk submission is validated before the first write, so an ineligible student refuses the whole save rather than leaving a partial one.

### `notification_outbox`

Include school, event type, source attendance/activity reference, guardian reference, recipient mobile snapshot, message snapshot, notification-policy decision/snapshot, idempotency key, status, attempt count, next-attempt timestamp, error details, and processing timestamps. Phase 6 creates one pending attendance intent per eligible active SMS guardian in the same transaction as the attendance record; guarded by the school's rules, ineligible guardians create no row. Since Phase 8.6 an attendance intent is one per student per day, keyed by class, date, enrollment, guardian, and window rather than by attendance record; the row names the register that closed the window. Phase 7.5 creates one `ACTIVITY` intent per eligible active SMS guardian in the same transaction as a *first* qualifying outcome, keyed `activity:{activityRecordId}:{guardianId}` and holding `activity_record_id` with `attendance_record_id` null (the `notification_outbox_source_check` enforces the pair); a correction creates no row. Both event types are gated by the school's rules (ADR-088), which supersede Phase 7's fixed set (ADR-076). For the MVP, prefer concrete source foreign keys for attendance notifications over a generic polymorphic reference. Unique `(schoolId, idempotencyKey)`.

**Phase 8.3 (implemented, ADR-080/082/084).** Two nullable columns carry the delivery lifecycle: `claimed_at` (set at claim, cleared on the result; a row `PROCESSING` past a 5-minute lease is recovered) and `cancel_reason` (`CONSENT_WITHDRAWN`, `GUARDIAN_INACTIVE`, `EXPIRED`, `SOURCE_WITHDRAWN`). The five statuses are unchanged: `CANCELLED` plus a reason replaces `SKIPPED`/`EXPIRED` enum values, and `FAILED` means the retry ceiling (5 attempts, `[1,2,4,8]`-minute backoff) was exhausted. `attempt_count` is incremented at claim, so a crashed attempt is still spent. Checks hold the claim mark to `PROCESSING` and the reason to `CANCELLED`. `notification_outbox_due_idx (status, next_attempt_at)` replaces the school-leading pending index because claiming is a cross-tenant maintenance read. There is no stored expiry column: validity is derived at claim time from the source's business date and `schools.timezone`, so existing rows needed no backfill (migration `0032_phase8_outbox_processing`). `resend_of_id` and the attempt `status`/`response` were added by `0033`.

**Phase 9.5 — content retention (implemented).** Rows are kept indefinitely; the message body and the full `recipient_mobile` are replaced **30 days after `processed_at`**, and only for rows in a terminal state (`SENT`, `FAILED`, `CANCELLED`). `redacted_at` records when that happened and is the idempotency key — a second cleanup run touches nothing. Redaction is irreversible: the original message and number are overwritten in place, with no shadow column and no copy in audit metadata. Everything that explains the delivery survives: status, attempt count, attempt history, every timestamp, `cancel_reason`, and the re-send links.

The window is measured from `processed_at`, not `created_at`, because a message may sit in the queue through retries; "thirty days after we finished with it" is the rule an operator can reason about. A `PENDING` or `PROCESSING` row is never eligible, whatever its age: it may still be sent, and blanking it would lose a message that has not been delivered. `notification_outbox_redaction_idx` is a partial index on `processed_at` over exactly the eligible predicate, so it holds only rows still awaiting redaction and shrinks as the cleanup runs.

The masked form is produced by PostgreSQL from the stored value (`left(x,4) || '***' || right(x,3)`), matching `maskIranianMobile` so the value an operator sees after redaction is the one they saw before.

### `notification_logs`

Read by `/notifications` and `/notifications/[id]` for one notification's attempt history, always under the reader's school id; the visibility layer adds no columns and stores nothing. Reference outbox item and school. Store provider name, provider message ID, attempt status, error category, and timestamps. Keep logs append-only.

**Phase 9.5 (implemented).** The `response` column is no longer written. No surface ever read it, and a real gateway's payload may echo the recipient's number and the message text back, so storing it created a retention problem for no operational gain — `provider_message_id` already carries the gateway's own reference, and `error_category` the machine reason. The column stays in the table so the migration is additive and a future provider that genuinely needs a payload can be argued for separately; nothing populates it today. Attempt rows therefore hold no message body, no phone number, and no provider prose.

**Phase 8.4 (implemented, ADR-086).** One row per provider call, with `attempt_number` copied from the outbox counter at claim and `unique (schoolId, notificationOutboxId, attemptNumber)` so history cannot duplicate or reorder. `status` uses the existing attempt enum (`SENT`, `RETRYABLE`, `PERMANENT`). No message body and no phone number are stored. A cancellation writes no attempt record, because no provider was called. `notification_outbox.resend_of_id` is a same-school self reference `(schoolId, id)` naming the original a manual re-send repeats, capped at two children per root. `audit_logs.actor_user_id` is nullable and paired with `system_actor` by a check: a person or a named process, never both.

**Phase 9.4 — what the database itself guarantees.** Not every rule is a constraint, and the difference matters when a service is bypassed:

| Invariant | Enforced by |
|---|---|
| `claimed_at` present exactly while `status = 'PROCESSING'` | `notification_outbox_claim_check` |
| `cancel_reason` present exactly when `status = 'CANCELLED'` | `notification_outbox_cancel_reason_check` |
| An `ATTENDANCE` row names an attendance record and no activity record, and vice versa | `notification_outbox_source_check` |
| `attempt_count >= 0`; a row is not its own `resend_of_id` | `…_attempt_count_check`, `…_resend_not_self_check` |
| One attempt record per notification per attempt number | unique `(school_id, notification_outbox_id, attempt_number)` |
| `attempt_number >= 1` | `notification_logs_attempt_number_check` |
| An outbox row's source, guardian, and re-send root are all in its own school | composite `(school_id, …)` foreign keys |
| An attempt record's parent outbox row is in the same school | composite `notification_logs_school_outbox_fk` |
| Only one worker holds a claimed row | transaction: `FOR UPDATE SKIP LOCKED` + the claim fence |
| At most two re-sends per root | transaction: count under `FOR UPDATE` on the root |
| One intent per logical event | `unique (schoolId, idempotencyKey)` + `onConflictDoNothing` in the service |

Deliberately **not** database-enforced: the delivery window, consent revalidation, and the rule evaluation that decides whether an intent should exist. These belong to the processor and the services, and are tested there.

Plain (non-composite) foreign keys are the two to `students` and the one to `user`; those tables are not tenant-owned by design (migration `0021`), so a same-school rule cannot be expressed as a key. A `student_guardians` row may therefore name a student with no enrollment in that school — a known gap, not a cross-tenant read.

### `audit_logs`

Include nullable school, actor user, optional actor membership, action, entity type/id, structured metadata, request metadata, and occurrence timestamp. Platform-level actions may have no school. Tenant context must be explicit even if entity IDs are globally unique.

## Attendance reporting

Reports are reads over `attendance_sessions` and `attendance_records`; nothing is stored. Two rules govern every figure:

- **Recorded-only percentage.** The denominator is the attendance records inside the report's scope — the rows that exist — never a student count multiplied by a period count. `PRESENT` is the only present-equivalent status; `LATE` and `EXCUSED` are reported as their own counts. With no recorded entries the percentage is null, not zero.
- **Unrecorded is separate.** A scheduled occurrence with no session is counted in its own figure and never treated as an absence. The scheduled figure is derived from the current timetable, so on a past range it describes what today's timetable would have produced rather than a stored plan.

A report's scope is a Gregorian `[start, endExclusive)` range, a school academic year, and optional grade and classroom. The range is clamped to the year's frozen `originalStartDate`/`originalEndDate` snapshot, so a Jalali month that crosses a term boundary reads only the year's days. Teacher scope is the timetable-hour access condition, applied in the query.

### Class and student summaries

Summaries are reads over the same tables and reuse the attendance report's counting function, so the percentage on a summary is the same calculation as on `/reports`.

- A classroom summary reads the class under the tenant and, for a teacher, the timetable-hour scope; an unauthorized class returns nothing. Enrolled count is taken as of the period's last day (capped at the school's today), which is the roster that matches the attendance beside it.
- A student summary proves tenancy through an enrollment in the school and year, and reports every enrollment the student holds in that year — so a transfer shows its attendance under both classes instead of being merged.
- Activity figures are counts and outcome distributions only. The vocabulary has no grade, so no score, average, or performance percentage is derived.

## Tenant ownership matrix

| Entity | Explicit `schoolId` | Database protection |
|---|---:|---|
| `users` | No | Global identity. |
| `platform_admins` | No | Explicit platform authorization. Unique per user; no active row for a user who holds an active school membership (ADR-064). |
| `schools` | Root ID | Tenant root; platform-level `code` unique when present. |
| `school_memberships` | Yes | Unique school/user and user-to-school membership. |
| `school_settings` | Yes | One-to-one school foreign key. |
| `teacher_profiles` | Yes | Composite reference to the membership's own school; unique membership. |
| `teacher_registrations` | Yes | Composite reference to the membership's own school once claimed; one live authorization per number per school. |
| `otp_challenges` | Yes (nullable) | Nullable composite reference for tenant-scoped purposes; null for login and password reset, which are not tenant-bound. |
| `global_academic_years` | No | Platform calendar; unique platform-wide code, no tenant column. |
| `school_academic_years` | Yes | Same-school composite references from every dependent table; unique per global year. |
| `academic_years`, `grades`, `subjects` | Yes | School-scoped unique codes. |
| `classrooms` | Yes | Composite references to school/year/grade. |
| `school_periods`, `school_operating_days` | Yes | School-scoped period list keyed on `(schoolId, ordinal)`, and an operating-day set keyed on `(schoolId, dayOfWeek)`. |
| `timetable_entries` | Yes | Same-school classroom/year, period, subject, and teacher composite references. |
| `teacher_weekly_hour_requirements` | Yes | Same-school membership and academic-year composite references. |
| `students`, `guardians` | Yes | School-scoped identity and contact constraints. |
| `student_guardians` | Yes | Same-school student and guardian composite references. |
| `enrollments` | Yes | Same-school student/classroom/year composite references. |
| Attendance and activity entities | Yes | Same-school session, activity, enrollment, and classroom references. |
| Notifications | Yes | Same-school source, guardian, and outbox references. |
| `audit_logs` | Nullable | Explicit tenant context for school events; platform events may be null. |

Every school-owned join table carries `schoolId`, even when derivable. This keeps tenant scopes explicit and enables composite foreign keys.

## Important database rules

- Use restrictive foreign-key deletes for historical entities.
- Prefer status/archive transitions over deleting schools, students, academic years, attendance, notifications, or audit records.
- Normalize mobile numbers before uniqueness and delivery.
- Use partial unique indexes for one active academic year, one primary guardian, and other explicitly accepted singleton rules.
- Use a platform-wide unique index for the student number and the national ID; they identify a person across schools, so archived and withdrawn rows still hold their values.
- Store notification recipient and message snapshots so later contact edits do not rewrite delivery history.
- Do not destructively delete records referenced by operational history; use archive/status transitions.
- Use a pending-outbox index beginning with `(schoolId, status, nextAttemptAt)` or an equivalent partial index for the worker.

## Index strategy

Tenant-scoped indexes should normally begin with `schoolId`:

```text
schools(code) -- partial unique index where code is not null
school_memberships(school_id, user_id)
school_memberships(school_id, role, status)
teacher_profiles(school_id, last_name, first_name) -- partial unique on (school_id, personnel_code) where not null
teacher_registrations(school_id, status) -- partial unique on (school_id, phone_number) where not revoked
otp_challenges(purpose, phone_number, created_at) -- partial unique pending per purpose+number
otp_challenges(expires_at) -- for later cleanup of lapsed challenges
global_academic_years(status, start_date)
school_academic_years(school_id, status)
school_academic_years(global_academic_year_id) -- unique (school_id, global_academic_year_id)
classrooms(school_id, academic_year_id, grade_id)
school_periods(school_id, ordinal)
timetable_entries(school_id, teacher_membership_id, status)
timetable_entries(school_id, classroom_id, day_of_week)
teacher_weekly_hour_requirements(school_id, academic_year_id)
students(student_number) -- unique platform-wide
students(national_id) -- unique platform-wide
enrollments(school_id, academic_year_id, admission_number) -- unique where status <> 'CLOSED'
enrollments(student_id, active_global_year_id) -- unique where active_global_year_id is not null
  -- platform-wide: one running enrollment per student per global academic year
enrollments(school_id, student_id, academic_year_id, start_date) -- closed rows retained as history
guardians(school_id, normalized_mobile) -- partial unique index where normalized_mobile is not null
student_guardians(school_id, student_id)
student_guardians(school_id, guardian_id)
enrollments(school_id, academic_year_id, classroom_id)
enrollments(school_id, student_id, academic_year_id, start_date)
-- exclusion constraint prevents overlapping student/year enrollment ranges
attendance_sessions(school_id, classroom_id, business_date)
attendance_sessions(school_id, teacher_membership_id, business_date)
attendance_sessions(school_id, status, submission_deadline_at)
attendance_records(school_id, attendance_session_id)
attendance_records(school_id, enrollment_id)
class_activities(school_id, classroom_id, activity_date)
class_activities(school_id, academic_year_id, status, activity_date) -- list order
activity_records(school_id, class_activity_id)
activity_records(school_id, enrollment_id)
notification_outbox(school_id, status, next_attempt_at)
notification_logs(school_id, notification_outbox_id)
audit_logs(school_id, occurred_at)
audit_logs(actor_user_id, occurred_at)
```

## Confirmed design decisions

- A school is an independent platform entity with its own stable id and lifecycle; managers reach it only through memberships, so replacing them changes nothing on `schools`.
- A school has one platform-level `code`, unique when present, separate from the internal `slug` and from any official government identifier.
- Platform Admin is the sole authority for creating schools and for their suspension and archival; School Admin remains a per-school role.
- Academic years are global: one record per year, defined by Platform Admin, with a platform-unique code and a `DRAFT`/`PUBLISHED`/`ARCHIVED` lifecycle. A published year's dates are frozen, and publishing activates it for no school.
- A school participates in a global year through `school_academic_years`, which is the row every school-owned academic foreign key references and which carries the school's own lifecycle (`NOT_ACTIVATED`/`ACTIVE`/`REGISTRATION_CLOSED`/`CLOSED`) and an immutable snapshot of its original dates.
- A school membership has exactly one role: `SCHOOL_ADMIN` or `TEACHER`.
- Classroom transfers are supported through non-overlapping effective-dated enrollments.
- School Admins configure attendance SMS triggers in the admin panel and a separate per-category activity-notification rule set; both live on `school_settings` (ADR-088), which supersedes the earlier single-switch, fixed-outcome design (ADR-076).
- Non-null normalized guardian mobile numbers are unique within a school.
- Teachers may correct same-day attendance for assigned classrooms; School Admins may correct any school date; all corrections are audited.
- National ID is mandatory, normalized, checksum-validated, and unique platform-wide; the student number is mandatory, 8–11 digits, and unique platform-wide (see `students` above).
- User-facing Persian-calendar dates are converted to Gregorian dates before storage.
- Subject teachers belong to the weekly timetable, not to a classroom-level assignment record; a classroom names no teacher of its own.
- A period is naturally two hours and carries no kind, label, or duration of its own; breaks are gaps between periods rather than configured rows. It carries both shifts' times when the school rotates, and the shift a date falls in decides which pair applies.
- An assignment is one teaching hour: a period holds two of them, so a period taught whole is two rows naming the same teacher and subject and a period split between two lessons is two rows that differ.
- Attendance is per period, not per hour: a split period is one register whose responsible teacher alternates weekly between the two teachers who hold its hours. The rotation is derived from the academic year's start date, not stored, and it does not change any teacher's assigned hours.
- A rotating school's shift alternates weekly from a stored base date, and the shift that actually ran is recorded on each attendance session.
- A school's week runs Saturday (1) through Friday (7).
- Operational records use archive/status transitions instead of destructive deletion in the MVP.
- Formal guardian-consent workflows are deferred; SMS eligibility remains explicit on the student-guardian relationship.
- Enrollment lifecycle is two states, `ACTIVE` and `CLOSED`, with a separate closure reason (`TRANSFERRED`, `DROPPED_OUT`, `GRADUATED`, `CANCELLED`, and the system-written `COMPLETED`); the pair is database-constrained. A closed enrollment is never reopened — a returning student registers anew on the same identity — and closing preserves the enrollment, its dates, and the attendance and activity history. No global student status exists.
- Guardian mobile and student national ID are normalized at the application boundary before school-scoped uniqueness checks.
- Student-guardian relationship rows are retained; new links require a relationship type, and SMS eligibility requires a valid normalized mobile.
- Teacher registration state is separate from membership state: an authorization answers whether a number may register, a membership answers whether the person may access the school.
- A mobile number may be authorized once per school; withdrawing an unclaimed authorization deletes it and frees the number to be re-added.
- Approval is the transition into `ACTIVE`, so approving, rejecting, deactivating, and reactivating a teacher are one guarded operation rather than four; the legal moves from each membership status are declared once in the teacher status module.
- OTP codes are stored only as an HMAC-keyed hash and are single-use, scoped by purpose as well as by number; requesting a new code invalidates any outstanding one for the same purpose.
- PostgreSQL range exclusion enforces non-overlapping enrollment ranges; adjacent `[startDate, endDate)` transfers remain valid.

## Deferred design questions

These do not block initial schema implementation (also listed in `docs/PRODUCT_SPEC.md`): whether a formal attendance finalization workflow is introduced; detailed guardian-consent and regulatory retention requirements. Notification rules are no longer open — the per-category design is implemented (ADR-088).
