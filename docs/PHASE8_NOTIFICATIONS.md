# Phase 8 — Notification outbox and SMS processing

**Status:** Complete. Every task in the 8.1 plan is implemented and covered by persisted tests:
8.2 (provider seam), 8.3 (processor), 8.4 (attempt logs, audit, re-send), 8.5 (visibility) and
8.6 (school rules). Decisions live in `docs/DECISIONS.md` ADR-080 … ADR-088; this file is the
working plan and the map from decision to code. Sections below describe the delivered behaviour
unless they are explicitly marked as the original plan.

## 1. Existing implementation (Phase 6 + Phase 7.5)

Stack: Next.js 16 App Router (Route Handlers and Server Actions), React 19, strict TypeScript,
Drizzle ORM 0.45, PostgreSQL 17, Better Auth, Vitest. pnpm + Node LTS, Docker Compose for local
PostgreSQL. There is still **no** separate background job runner, cron, or worker process: delivery
runs as an interval started from `src/instrumentation.ts` (ADR-082).

Already built:

- `src/features/attendance/services.ts` — inside the attendance transaction, writes one
  `notification_outbox` row per eligible guardian, per backfilled gap. Key
  `attendance:{attendanceRecordId}:{guardianId}:{status}`. Status gate: the four booleans on
  `school_settings`. Recipients: `student_guardians.receivesSms = true`, guardian `ACTIVE`,
  `normalized_mobile is not null`, every join school-scoped.
- `src/features/activities/notification-services.ts` + `notification-policy.ts` — inside the outcome
  transaction, one row per eligible guardian on a **first** record of `NOT_PARTICIPATED`, `WEAK` or
  `ZERO`, gated by `school_settings.notifyOnActivity`. Key `activity:{activityRecordId}:{guardianId}`.
  Corrections queue nothing. `removeActivityOutcome` deletes `PENDING` intents and refuses when one
  was already attempted.
- Tables `notification_outbox` and `notification_logs` (schema in `src/lib/db/schema.ts`), both fully
  migrated and constrained. At the time of writing nothing wrote `notification_logs` and nothing
  transitioned a row out of `PENDING`; Task 8.3 added the processor and Task 8.4 the attempt history.
- Settings: `/notifications` is a School Admin page. At the time of writing it held only the single
  activity switch, and the four attendance booleans were written by no UI — Task 8.6 closed that with
  the two rule cards.
- Audit: `writeAuditEvent` → `audit_logs`; rule changes already emit
  `SCHOOL_NOTIFICATION_POLICY_UPDATED`. `actor_user_id` is `NOT NULL` with an FK to `users`.
- Tenant: every read and write is scoped by `schoolId` from verified membership; source rows and
  recipients resolve through same-school composite FKs.
- School: `schools.status` (`ACTIVE`/`SUSPENDED`/`ARCHIVED`) and `schools.timezone` (default
  `Asia/Tehran`); `isOperationalSchool()` and `getSchoolBusinessDate()` already exist.

## 2. Data model changes (Task 8.3 — implemented)

`notification_outbox` gained two nullable columns (migration `0032_phase8_outbox_processing`):

| column | type | why |
|---|---|---|
| `claimed_at` | `timestamptz` | when the current delivery attempt took the row; cleared on the result and recovered after the lease |
| `cancel_reason` | `varchar(32)` | `CONSENT_WITHDRAWN` \| `GUARDIAN_INACTIVE` \| `EXPIRED` \| `SOURCE_WITHDRAWN` |

Checks: claim mark present exactly while `PROCESSING`; `cancel_reason` present exactly when
`CANCELLED`. Index: `notification_outbox_pending_idx` (`schoolId`, `status`, `nextAttemptAt`) is
replaced by `notification_outbox_due_idx` (`status`, `nextAttemptAt`), because a leading `schoolId`
cannot answer the processor's cross-tenant claim. `notification_outbox_created_idx` is unchanged.

No `expires_at`, no `claim_expires_at`, no `resend_of_id`, no `attempt_count` changes. Validity is
derived from the source at claim time (§4), which is why an existing pending row needs no backfill.

Keep the five existing statuses. `SKIPPED`/`EXPIRED` are **not** new enum values: a row that was
decided against is `CANCELLED` plus `cancel_reason`, which answers "why" without an enum migration
and keeps the Phase 6 status model. `FAILED` means the retry ceiling was exhausted.

**Planned, then rejected in favour of columns.** Task 8.1 proposed two rule tables; Task 8.6 shipped
the same choices as columns on `school_settings` (ADR-088) and records the reason there. The plan is
kept for history:

```text
attendance_notification_rules
  schoolId, periodId, status            PK (schoolId, periodId, status)
  periodId  → school_periods (schoolId, id)   same-school composite FK, ON DELETE CASCADE
  status    = attendance_status enum
  -- presence = notify. No `enabled` column; removing a row turns it off.

activity_notification_rules
  schoolId, category, ruleKey           PK (schoolId, category, ruleKey)
  ruleKey   = an outcome code from policy.ts, or 'SCORE_BELOW'
  threshold numeric(4,2)                null unless ruleKey = 'SCORE_BELOW'
  check: (ruleKey = 'SCORE_BELOW') = (threshold is not null)
  check: threshold between 0 and 20
  check: scoreThreshold only for categories whose result shape is SCORE
```

**As built:** `school_settings` gained `notifyOnAttendance` (the event-selection gate required by
7.1), the four status flags stay and *are* the status selection, `attendanceNotifyPeriods` holds the
windows, and `notifyOnActivity` plus a switch and mode per category cover the activity half. The
columns the plan said would be retired were instead kept as the selection they already were, so no
data migration was needed and a school's existing choice survived.

No notification-status-history table. `notification_logs` is the attempt history (append-only, one row
per provider call); the current state is the outbox row; `cancel_reason` explains a cancellation; the
audit log records human decisions. That covers the requirement without a fourth table.

## 3. Provider seam (Task 8.2 — implemented)

`src/lib/sms/` mirrors `src/lib/otp/` (same shape, same gate, different payload):

```ts
export interface SmsProvider {
  readonly name: string;
  send(request: SmsSendRequest): Promise<SmsSendResult>;
}
export type SmsSendRequest = {
  mobile: string;          // canonical 09XXXXXXXXX; provider never normalizes
  message: string;
  idempotencyKey: string;  // the outbox key, for providers that support dedupe
  notificationId: string;  // correlation only
};
export type SmsSendResult =
  | { ok: true; providerName: string; providerMessageId?: string; response?: Record<string, unknown> }
  | { ok: false; providerName: string; errorCategory: string; retryable: boolean; response?: Record<string, unknown> };
```

Contract: `ok: true` means the **provider accepted** the message, never that a handset received it.
`retryable` is the provider's classification of a transient fault. Implementations must not throw for
a delivery failure; a thrown error is treated as retryable with category `provider_error` by the
processor (Task 8.4) — the seam itself does no retrying.

Implemented files: `provider.ts` (contract), `config.ts` (`SMS_PROVIDER`, `SMS_MOCK_OUTCOME`),
`environment.ts` (gate), `providers/mock.ts`, `selection.ts` (`selectSmsProvider`), `index.ts`.

Configuration, following `src/lib/otp/environment.ts`:

- `SMS_PROVIDER` = `mock` | `none` (default `mock` outside production, `none` inside). An unknown value
  falls back to the environment default, never to the mock.
- `mock` in `NODE_ENV=production` → `SmsConfigurationError('MOCK_PROVIDER_IN_PRODUCTION')`, thrown before
  any send, with no override flag. The check is called at import time from `lib/env.ts`, so the app
  fails to boot rather than failing at the first due message.
- `none` → `selectSmsProvider` returns `null`. The processor claims **nothing**, writes nothing, and
  health reports the gap (Task 8.4). Rows stay `PENDING`; nothing is marked `SENT`. `none` is tolerated
  rather than thrown so a production build boots without SMS configuration.
- Mock answers one fixed way per run, set by `SMS_MOCK_OUTCOME` = `accept` | `transient` | `permanent`
  (default `accept`). Never random: retry tests stay deterministic. It emits
  `[sms:mock] outcome=… mobile=0912***567 notification=<id> key=<key> length=<n>` — masked number,
  no message body — and returns `providerMessageId = mock-<notificationId>` for `accept`.

Same environment gate, so both seams degrade the same way. The OTP seam is untouched
(`OtpProvider` also *issues* codes; `SmsProvider` only sends — one seam would have served neither).

## 4. Processing (Task 8.3 — implemented)

Scheduler: an in-process interval, started from `src/instrumentation.ts` in the Node runtime, gated by
`NOTIFICATION_PROCESSOR=inline|off` (default `inline` outside tests, `off` under Vitest) and
`NOTIFICATION_PROCESS_INTERVAL_SECONDS` (default 60). This is the smallest thing that works with
`next start` and adds no infrastructure. Multiple instances are safe because the claim is atomic;
each instance simply runs its own tick. No HTTP endpoint and no external cron; one tick can be run
directly with `processNotifications()`.

One tick, in order (`src/features/notifications/processing.ts`):

1. **Provider check.** No provider configured → log once, claim nothing, write nothing. A
   deployment without a gateway must not charge attempts to rows it cannot send.
2. **Expire.** Rows whose event's school-local day is over become `CANCELLED` / `EXPIRED`. Expiry
   is derived from the source row at read time (see §2 note), not stored on the outbox row.
3. **Recover.** A row still `PROCESSING` with a `claimed_at` older than the 5-minute lease goes back
   to `PENDING` without charging another attempt (the attempt was charged at claim).
4. **Claim a batch** (default 20) with one `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`
   joining `schools` and requiring `ACTIVE`. The attempt count increments here.
5. **Per claimed row, outside any DB transaction:** revalidate the recipient, then call the provider.
6. **Record the result** with a fence: `WHERE id = $id AND status = 'PROCESSING' AND claimed_at = $claim`.
   Accepted → `SENT`. Retryable and `attempt_count < 5` → back to `PENDING` with the backoff delay.
   Fifth attempt, or any permanent failure → `FAILED`.
7. **Cancel** (no provider call) on: expired, consent withdrawn, guardian inactive, source missing.

`policy.ts` holds the pure rules: 5 attempts, `[1,2,4,8]`-minute backoff, the lease, and
`endOfSchoolDay()` which reuses `schoolLocalDateTimeToInstant` so the server clock never decides
when a school's day ends.

**Deviation from the Task 8.1 plan.** Delivery validity is not a stored `expires_at` column: the
processor derives the deadline from the source row's business date and the school's timezone at
claim time. Phase 6 and 7 intents stay byte-for-byte unchanged, no backfill invents a deadline, and
a school's timezone correction applies to pending rows. Only `claimed_at` and `cancel_reason` were
added (migration `0032_phase8_outbox_processing`). The rule tables were replaced by settings columns
(§2), and `resend_of_id` plus manual re-send landed in Task 8.4 (§4b), not later.

## 4b. Reliability, traceability, re-send (Task 8.4 — implemented)

**Attempt logs.** `notification_logs` (created in Phase 6, written by nobody until now) records one
row per provider call: school, outbox id, `attemptNumber` (copied from the row's counter at claim),
provider name, `providerMessageId`, outcome (`SENT` / `RETRYABLE` / `PERMANENT`), provider response
when one is returned, short `errorCategory`, and `attemptedAt`. A retry writes a new record; a failed
attempt is never overwritten. `unique (schoolId, notificationOutboxId, attemptNumber)` plus the claim
fence make a duplicate record impossible, and `attemptNumber` is the only ordering that survives two
attempts in one millisecond. No message body and no phone number are stored — the row id resolves
both for an authorized reader. A cancellation writes **no** attempt record, because no provider was
called.

**Status history.** No new table. The outbox row is the current state, `notification_logs` is the
attempt history, `cancel_reason` explains a cancellation, and `audit_logs` records the business
decisions. A fourth structure would duplicate the first three.

**Audit events** (system, tenant-scoped, `system_actor = 'notification_processor'`):

| action | when |
|---|---|
| `NOTIFICATION_CANCELLED` | expiry sweep, or a send-time cancellation (consent, inactive guardian, missing source); metadata carries the reason and event type |
| `NOTIFICATION_FAILED` | a terminal failure — the retry ceiling or a permanent provider answer — once per notification, never per retry |
| `NOTIFICATION_RESENT` | a School Admin's re-send request, with actor user, membership, original id, root id, reason, and re-send number |

`audit_logs.actor_user_id` is now nullable, paired with a named `system_actor` by a check: a person
or a named process, never both and never neither. Delivery runs with nobody signed in, and borrowing
an account id would attribute a worker's decision to someone who never made it. No message body and
no phone number enter audit metadata.

**Manual re-send.** School Admin only, enforced in the service and again in the action; an explicit
confirmation dialog states the recipient and the consequence. A new row is inserted with the same
school, event type, source reference, guardian, mobile snapshot, message, and `resend_of_id` pointing
at the original; the original is never modified. Key `resend:{rootId}:{n}:{guardianId}`, cap 2
counted against the root inside the transaction with `FOR UPDATE` on the root, so concurrent requests
cannot exceed it. A PENDING/PROCESSING original is refused (a delivery is already in flight); a
teacher is refused; an id from another school resolves to nothing. The re-send inherits the
**original's** delivery window — an expired original is refused rather than given a fresh deadline —
and the processor still revalidates consent and school status on its next tick, so a re-send cannot
override a withdrawal.

**Idempotency limits.** Intent level: `unique (schoolId, idempotencyKey)` + `onConflictDoNothing`, one
intent per logical event, including re-sends (fresh key, new row). Attempt level: `SKIP LOCKED` + the
claim fence, one send per claim. Provider level: at-least-once. If the provider accepts and the
process dies before the result write, recovery re-sends once — duplicating. `idempotencyKey` is passed
to the provider so a gateway that dedupes on a caller id can collapse it; the mock cannot, and a real
provider's support varies. Exactly-once is not claimed.

**Deviation from the plan.** Attempt history was assigned to this task in the original breakdown but
the processing engine needed it to be correct under recovery, so it landed with the processor instead;
this task extended it with the ordering guarantee, the terminal-failure audit, and the UI/settings
surface. No status-history table exists (see above). `resend_of_id` is the only schema addition here
beyond the attempt number and the nullable audit actor (migration `0033_phase8_attempt_logs_resend`).

## 4c. Visibility: `/notifications` and `/notifications/[id]` (Task 8.5 — implemented)

**Access.** Both routes require a School Admin (`requirePageAccess`). Every read is scoped by the
school id from the verified membership — a `classroomId` or `studentId` in the query string filters
rows the school already owns and can never reach another tenant. A notification id from elsewhere
returns the same answer as a missing one, so the page never confirms an id exists in another school.
Teachers have no route and no query; the read layer takes `ActiveSchoolMembership` and always applies
`eq(notificationOutbox.schoolId, context.schoolId)`.

**List** (`src/features/notifications/queries.ts` → `listNotificationsForContext`). Newest first,
25 per page, each row: student name and number, event type, class, the **event's** date (not the
creation date), delivery status, attempt count, masked recipient (`0912***567`), next attempt while
pending, and the re-send control. Student and class resolve through the notification's own source
(`attendance_record → enrollment`, or `activity_record → enrollment`) with every join school-scoped;
a row whose source was removed still appears, because a delivery fact outlives its source.

**Filters** — status, event type, class, student, and a creation-date range, all in the URL and all
composable. A malformed parameter fails its own schema and the page degrades to the unfiltered list.
The class and student pickers are drawn from the school's own rows.

**Detail** (`getNotificationDetailForContext`). The snapshot (message, masked recipient), current
status, the cancellation reason when there is one, every provider call in attempt order with provider,
provider reference, and sanitized error category, the linked original (if this is a re-send), the
children it has, and the audit events that name it. Reading writes nothing: no claim, no transition,
no provider call.

**Wording.** The status is «پذیرفته‌شده توسط سرویس» and an attempt is «پذیرفته شد» — accepted by the
gateway. The page states, in its own copy, that reaching the handset is not confirmed and that the
product does not claim it. No string says «تحویل» or «رسید».

**Re-send.** The control renders only when a re-send is possible (not in flight, cap not reached),
opens a confirmation dialog requiring a reason, and posts to the 8.4 action. It is presentation: the
cap, the window, consent, tenant, and role are all enforced server-side, and an error returned by the
service (for example «مهلت ارسال این پیام گذشته است») is shown in the dialog. A notification still in
flight offers no control, because a delivery is already on its way.

**No status UI beyond this.** There is no dashboard, no chart, and no per-day aggregate: the list and
one record are what an administrator asked for, and the queue is small enough that a table is the
right shape.

## 4d. School notification rules (Task 8.6 — implemented)

**Where.** The rules live on `school_settings` and are read by `src/features/notifications/rules.ts`
(pure predicates), saved through `settings-services.ts`, read for rendering by
`settings-queries.ts`, and edited on the existing `/notifications` page by
`components/notification-settings.tsx`. One form, one transaction, one audit event.

### Attendance

- `notify_on_attendance` is the group switch. With it off no attendance intent is written,
  whatever the status flags say. The four status flags are still stored, so turning the switch
  off and back on restores the selection.
- `attendance_notify_periods` (integer[]) is the set of windows that notify, by length: `[1,3]`
  means «زنگ ۱» and «زنگ ۱ تا ۳», each closing on its own lesson. The offered options are the
  school's own period count, read from `school_periods`; a window longer than the school's last
  lesson is refused rather than stored. Independent, not a prefix. The chip label is derived from
  the lesson count (`attendancePeriodLabel` in `rules.ts`), so a school with more than four
  periods gets a labelled option for every one it has.
- **Evaluation is a day aggregate, decided when the register for lesson N arrives.** The
  service collects the student's records in lessons 1..N for the class on that date, keeps the
  ones whose status is selected, and — if there is at least one — writes one message naming
  each qualifying lesson. `qualifiesForAttendance` is the shared statement of that rule.
- Consequences, stated because they follow from the chosen trigger rather than from a
  shortfall: a window longer than the day's lessons never closes and notifies nobody; a
  register corrected after the window closed does not re-message (the key is the day, not the
  status); a lesson outside the window produces nothing.

### Classroom activities

- `notify_on_activity` is the group switch; `notify_group_work`, `notify_classroom_exam`, and
  `notify_classroom_homework` are the independent category switches.
- Each category has one mode: `group_work_notification_mode` (`ALL_RESULTS` |
  `NON_PARTICIPATION_ONLY`), `exam_notification_mode` (`ALL_SCORES` | `SCORES_BELOW_10`),
  `homework_notification_mode` (`ALL_OUTCOMES` | `WEAK_AND_ZERO`). Modes are codes with check
  constraints; labels live in `rules.ts`.
- Evaluation is at intent creation, inside the outcome transaction — unchanged from Phase 7
  apart from reading the school's rules instead of a constant. `qualifiesForActivityOutcome` is
  the one predicate; a correction still never notifies.
- **Exam scores now carry a message.** ADR-076/077 held that a score with no context invites a
  conversation the channel cannot hold; the school now chooses, and «همه نمرات» reverses that
  (ADR-088). The message renders «۷ از ۲۰» rather than a bare number, so the scale travels with
  it. «فقط نمرات زیر ۱۰» is strict: exactly ten is passing and does not message.

### Rules apply to future events only

Intents are written at the event, with the message, mobile, guardian, source reference, and
`policyDecision` as snapshots. Changing the rules never rewrites a queued row, and the processor
never re-reads the rules — so a saved change leaves the delivery list's existing rows
byte-for-byte unchanged. Both behaviours are pinned by tests.

## 5. Delivery semantics

- **Intent level: exactly once.** `unique (schoolId, idempotencyKey)` plus `onConflictDoNothing`
  means a retried submit, a duplicate form post, or a correction cannot create a second intent.
- **Processing level: exactly once per claim.** `SKIP LOCKED` + the lease fence prevent two workers
  from sending the same row concurrently.
- **Provider level: at-least-once.** A crash between provider acceptance and the result write leaves
  the row `PROCESSING`; lease recovery re-sends it. The mock cannot dedupe across processes, so the
  mock provides at-least-once with possible duplicates after a crash — never duplicates in the
  absence of a crash. A real provider may offer provider-side idempotency via the `idempotencyKey`
  (Iranian gateways vary; several support a caller-supplied message id) — that is the only thing that
  can upgrade this to effectively-once, and it depends on the selected provider.
- **Not claimed anywhere:** exactly-once SMS delivery. Not with SMS, not without provider dedupe.
- Consent withdrawal, expiry, and school suspension are decided before the send, so they are not
  duplicates — they are non-sends.

## 6. Rules model (as built — ADR-088)

Evaluation stays where Phase 6/7 put it: **at intent creation, inside the domain transaction**. No
matching event → no outbox row. Rows already queued are never rewritten by a later rule change; the
message, mobile, guardian, source reference and `policy_decision` are snapshots.

Event selection: attendance iff `notifyOnAttendance`; activity iff `notifyOnActivity`; both, either,
or neither by combining the two booleans. Never one global switch.

**Not the per-period rule table this section originally planned.** The delivered model is columns on
`school_settings`, because each choice is a setting rather than a record:

- Attendance: `notify_on_attendance` (group switch), the four status flags (the selected statuses),
  and `attendance_notify_periods` (an integer array of independently selectable windows). When the
  register for a selected window's last lesson arrives, the student's statuses across lessons 1..N are
  judged together and one message names each qualifying lesson (`qualifiesForAttendance`). The offered
  windows are the school's own period count; a window longer than the school's last lesson is refused.
- Activity: `notify_on_activity` (group switch) plus a switch and one mode per category —
  `ALL_RESULTS`/`NON_PARTICIPATION_ONLY`, `ALL_SCORES`/`SCORES_BELOW_10` (strictly below ten),
  `ALL_OUTCOMES`/`WEAK_AND_ZERO`. `qualifiesForActivityOutcome` is the one predicate. `WEAK`/`ZERO`
  is the seed the strict modes reproduce; there is no homework numeric threshold.

Settings surface: the existing `/notifications` page, School Admin-only, two cards with independent
saves. Validation is Zod at the action boundary, `SCHOOL_ADMIN` is required in the service, every
window must be a lesson the school has, every write is one transaction emitting
`SCHOOL_NOTIFICATION_POLICY_UPDATED`, and a non-operational school is refused.
emits `SCHOOL_NOTIFICATION_POLICY_UPDATED` with the changed section in metadata.

## 7. Consent, school status, expiry

- **Consent withdrawal (approved):** revalidated after claim and before send; `CANCELLED` with
  `CONSENT_WITHDRAWN` (or `GUARDIAN_INACTIVE` when the guardian row itself is not `ACTIVE`). The
  reason is visible on the row; the attempt is *not* written to `notification_logs` because the
  provider was never called. Snapshot preserved, consent wins.
- **Suspended/archived school (approved and implemented):** the claim query joins `schools` and
  requires `ACTIVE`, so these rows are never claimed and cost nothing per tick. Reactivation resumes
  only rows whose event day has not ended; the expiry sweep cancels the rest as `EXPIRED`. Attendance
  for earlier days is never delivered late. An archived school never reactivates, so its backlog
  self-drains through the same expiry sweep. Notification *settings* are also refused for a
  non-operational school (`saveAttendanceNotificationSettings` / `saveActivityNotificationSettings`
  check `isOperationalSchool`), and `/notifications` renders a locked panel instead of the form.
- **Validity windows (as built, not as first planned):** there is **no** stored `expires_at` column.
  Validity is derived at claim time from the source: the end of the event's school-local day
  (`businessDate` for attendance, the activity's date for activities), resolved with the school's
  `timezone` via `schoolLocalDateTimeToInstant`, never the server clock. That is why Phase 6/7 rows
  needed no backfill and a timezone correction applies to pending rows.
- Provider unconfigured: nothing is claimed, so there is no retry churn and `attempt_count` does not
  move. Observability: one `tick_completed` line per tick carrying the counts and duration, and
  `GET /api/health` reports notification readiness — processor enabled/disabled, provider
  configured/unconfigured, queue depth, and `idle`/`draining`/`stalled`/`unknown` — from the same
  `selectSmsProvider()` call the processor makes. Presence only: never a provider name, credential,
  message, or recipient. Phase 9.6 added the structured shape; `docs/OPERATIONS.md` is how to read it.

## 8. Manual re-send (Task 8.6)

School Admin only, service-enforced; a confirmation step in the UI before the action; the original
row is never modified or reset.

- New row, same `schoolId`, `eventType`, source reference, `guardianId`, `recipientMobile`, `message`,
  `policyDecision = true`; `resend_of_id = original.id`.
- Key `resend:{originalId}:{n}:{guardianId}` with `n = max(existing resend keys for this original) + 1`,
  computed inside the transaction; the unique `(schoolId, idempotencyKey)` makes a concurrent double
  click lose cleanly.
- Cap 2 per original, enforced by counting children before insert (`n > 2` → refused).
- Only an original in `SENT`, `FAILED`, or `CANCELLED` may be re-sent; a `PENDING` or `PROCESSING` row
  is already in flight.
- **As built:** the re-send inherits the *original's* delivery window; an expired original is refused
  rather than given a fresh one (ADR-085 records this as a deviation from the plan above).
- Audit `NOTIFICATION_RESENT` with `{ originalId, resendId, reason }`, actor user and membership.
  The reason is required (≤ 500 chars) and stored in audit metadata only.
- Cost: each re-send is one more billable provider call; the cap keeps a mis-click bounded.

## 9. Audit and visibility

| event | where |
|---|---|
| claim, attempt, provider accept/reject, retry scheduling, terminal failure | `notification_logs` (one row per call) + outbox counters |
| current status, attempt count, next attempt, cancel reason | `notification_outbox` (operational read surface) |
| consent withdrawn / guardian inactive / expired / source withdrawn | `cancel_reason` on the row |
| rule changes | `audit_logs`, `SCHOOL_NOTIFICATION_POLICY_UPDATED` |
| manual re-send | `audit_logs`, `NOTIFICATION_RESENT` + reason |
| suspended-school hold | no row change; school status is the fact |

Operational attempts stay out of `audit_logs`: they are high-volume and belong with the message
history. This was planned before the implementation: `audit_logs.actor_user_id` was later made
nullable and paired with a named `system_actor` (migration `0033`), so the processor does write
tenant-scoped audit rows for terminal failures and cancellations, attributed to
`notification_processor` — never to a person.

The read-only per-school delivery list that this plan deferred is implemented: `/notifications` and
`/notifications/[id]` (Task 8.5, ADR-087).

## 10. Tenant isolation and integrity

- Every runtime path is school-scoped: intent creation (verified membership), recipient resolution
  (source FK + `schoolId` on every join), rule reads (school id from the session's settings row),
  revalidation (source joins), manual re-send (original resolved by `(schoolId, id)`).
- The only global statements are the processor's claim/expiry/recovery, which are system maintenance
  over `notification_outbox` and join `schools` — they expose no cross-tenant data and are authorized
  by being process code, not by a request.
- Rule rows carry same-school composite FKs (`periodId → school_periods(schoolId,id)`), and rule
  codes are validated against `policy.ts`, so a hand-edited request cannot name another school's
  period or an invented outcome.
- Snapshots (`recipient_mobile`, `message`) are immutable after creation; a guardian or student rename
  never rewrites a queued message; consent withdrawal still wins over the snapshot.
- Risks identified, both closed in Phase 9.5: `notification_logs.response` is no longer written
  (the column stays for compatibility but nothing populates it), and `notification_outbox` message
  text and recipient numbers are replaced after 30 days.
- Resolved during implementation: the rule tables and `resend_of_id` were not needed as planned — the
  rules are columns on `school_settings` (ADR-088) and `resend_of_id` shipped in migration `0033`.

## 11. Unresolved decisions

Two remain open; the rest were decided and implemented in Phase 8.

1. ~~**Homework "below 10".**~~ **Decided (ADR-088):** no numeric threshold for homework; `WEAK` and
   `ZERO` are the modes, and only `CLASSROOM_EXAM` has a threshold.
2. **Activity delivery window.** Activities are commonly dated yesterday. Recommended: the
   **intent-creation** school-local day, not the activity date; otherwise a backdated activity is
   cancelled before it could send. **Still open — deliberately unchanged in Phase 9.1.** The shipped
   rule uses the activity's own date, so a result recorded the next morning can be cancelled as
   `EXPIRED` before its first tick (ADR-084 note).
3. ~~**Legacy attendance booleans.**~~ **Superseded:** the rules stayed as columns on `school_settings`
   (ADR-088), and the four status flags are the status selection rather than a separate rule table.
4. ~~**Scheduler ownership.**~~ **Decided (ADR-082):** in-process interval from `instrumentation.ts`.
   There is still no `scripts/process-notifications.mjs`; `docs/DEVELOPMENT.md` documents the one-off
   `tsx` invocation instead.
5. ~~**System actor in `audit_logs`.**~~ **Decided (ADR-086):** `actor_user_id` is nullable and paired
   with a named `system_actor`.
6. ~~**Retention.**~~ **Resolved in Phase 9.5.** Notification rows are kept indefinitely; the
   message body and the recipient's full number are replaced 30 days after `processedAt`, once the
   row is terminal (`SENT`, `FAILED`, `CANCELLED`). Status, attempts, timestamps, cancel reason,
   and re-send links are untouched, so delivery accountability survives redaction. Raw provider
   responses are no longer stored at all. See `docs/DATA_MODEL.md` and `docs/ARCHITECTURE.md`.
7. Provider selection and any provider-specific idempotency support (Phase 9). **Still open.**

## 12. Task breakdown

| task | scope | status |
|---|---|---|
| 8.2 | `src/lib/sms/` seam, mock provider, production gate, env declarations, startup refusal; unit tests | Done |
| 8.3 | Migration `0032` (`claimed_at`, `cancel_reason`, claim/due index); processor (claim, recovery, expiry, consent revalidation, retry/backoff); inline scheduler + `instrumentation.ts`; 18 persisted integration tests via `test:integration:phase8` | Done |
| 8.4 | Attempt logs (`notification_logs`), system audit events, `resend_of_id`, manual re-send with cap 2, `/notifications` delivery list; 23 persisted tests | Done |
| 8.5 | `/notifications` delivery list with filters and paging, `/notifications/[id]` detail with attempt history and audit events; tenant-scoped reads; 13 persisted visibility tests | Done |
| 8.6 | Settings columns for the attendance group switch, the independently selectable windows (a set, bounded by the school's own period count), and per-category activity switches and modes; rules predicates; evaluation at intent creation; the settings form on `/notifications`; 37 persisted rule tests | Done |

Persisted suites total 91 cases via `test:integration:phase8` (18 + 23 + 13 + 37), plus the pure
unit cases in `policy.test.ts`, `attendance-period-label.test.ts`, and `src/lib/sms/` (22).

**Remaining (extensions, not gaps):** a per-period attendance rule (a status per lesson rather than
one cumulative window). The health signal for a deployment with no provider was closed in Phase 9.1
(and extended in 9.6 to report processor state and queue depth).

Exit criteria unchanged: attendance submission stays independent of delivery, pending messages retry
safely, and duplicates are prevented at the intent boundary.
