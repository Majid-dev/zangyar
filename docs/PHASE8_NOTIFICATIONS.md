# Phase 8 — Notification outbox and SMS processing (plan)

**Status:** Planned. This document is the approved design for Phase 8; no code in it exists yet.
Task 8.1 produced it. Tasks 8.2 (provider seam), 8.3 (processor), 8.4 (attempt logs, audit, re-send) 8.5 (visibility) and 8.6 (school rules) are implemented. Decisions live in
`docs/DECISIONS.md` ADR-080 … ADR-085; this file is the working plan and the map from decision to code.

## 1. Existing implementation (Phase 6 + Phase 7.5)

Stack: Next.js 16 App Router (Route Handlers and Server Actions), React 19, strict TypeScript,
Drizzle ORM 0.45, PostgreSQL 17, Better Auth, Vitest. pnpm + Node LTS, Docker Compose for local
PostgreSQL. There is **no** background job runner, no cron, no worker process, no `instrumentation.ts`,
and no `after()` call anywhere in the repository.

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
  migrated and constrained. **Nothing writes `notification_logs` and nothing ever transitions a row
  out of `PENDING`.** There is no processor.
- Settings: `/notifications` is a School Admin page holding the single activity switch. The four
  attendance booleans exist in the schema and are read by attendance submission, but **no UI or
  service writes them** — a Phase 6 gap, closed by Task 8.5.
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

New tables (rules, Task 8.5 writes them, 8.3 migrates them):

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

`school_settings` gains `notifyOnAttendance boolean not null default false` — the event-selection gate
required by 7.1 — and retires `notifyOnPresent/Absent/Late/Excused` (backfill decision pending, §11).
`notifyOnActivity` stays as-is and becomes the activity half of the same choice.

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
added (migration `0032_phase8_outbox_processing`). The rule tables, `resend_of_id`, and manual
re-send remain future tasks.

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
- `attendance_notify_periods` (integer[]) is the set of cumulative windows that notify, by
  length: `[1,3]` means «زنگ ۱» and «زنگ ۱ تا ۳», each closing on its own lesson. The offered
  options are the school's own period count, read from `school_periods`; a window longer than
  the school's last lesson is refused rather than stored. Independent, not a prefix.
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

## 6. Rules model (Task 8.5)

Evaluation stays where Phase 6/7 put it: **at intent creation, inside the domain transaction**. No
matching event → no outbox row. Rows already queued are never rewritten by a later rule change; the
message, mobile, guardian, source reference and `policy_decision` are snapshots. This is already true
for both event types and needs no change beyond the rule lookup itself.

Event selection (7.1): attendance iff `notifyOnAttendance`; activity iff `notifyOnActivity`; both,
either, or neither by combining the two booleans. Never one global switch.

Attendance (7.2): an intent is written iff the record's session period has a row for that
`(periodId, status)` in `attendance_notification_rules`. The service resolves the period from
`attendance_sessions` (the record does not carry it), so the rule names a real period of this school
and nothing is hardcoded. Combinations like "absence in period 1", "late in period 2", "never for
present" are just rows. The four statuses are the existing `attendance_status` enum.

Activity (7.3): an intent is written iff the activity's `category` has a matching rule for the
record's outcome, or — for a scored category — a `SCORE_BELOW` rule with `score <= threshold`.
Outcome codes come from `policy.ts` (`outcomeCodesFor(category)`), so no second vocabulary exists.
Group work: one toggle for `NOT_PARTICIPATED`. Homework: toggles for `WEAK` and `ZERO`. Exam:
`SCORE_BELOW` with a configurable threshold (default 10, half-point steps). The fixed
`NOTIFIABLE_ACTIVITY_OUTCOMES` list becomes the **seed** for a new school's rules, not the policy —
that is the one place where Phase 7 behaviour is reinterpreted, and it is backward-compatible because
seeded rows reproduce it exactly (ADR-084 supersedes ADR-076 item 1's fixed list).

Settings surface: extend the existing `/notifications` page. It is already School Admin-only, already
the home of the activity switch, and already the page whose description says it answers "what do we
send to guardians". Sections: event selection, attendance matrix (rows = periods, columns = four
statuses), activity rules per category with the exam threshold. Validation is Zod at the action
boundary: period ids must belong to the verified school (resolved through `school_periods.schoolId`,
never trusted), status from the enum, category/outcome from `policy.ts`, threshold 0–20 in half steps;
`SCHOOL_ADMIN` is required in the service, not just in the page. Every write is one transaction and
emits `SCHOOL_NOTIFICATION_POLICY_UPDATED` with the changed section in metadata.

## 7. Consent, school status, expiry

- **Consent withdrawal (approved):** revalidated after claim and before send; `CANCELLED` with
  `CONSENT_WITHDRAWN` (or `GUARDIAN_INACTIVE` when the guardian row itself is not `ACTIVE`). The
  reason is visible on the row; the attempt is *not* written to `notification_logs` because the
  provider was never called. Snapshot preserved, consent wins.
- **Suspended/archived school (approved):** the claim query joins `schools` and requires `ACTIVE`, so
  these rows are never claimed and cost nothing per tick. Reactivation resumes only rows whose
  `expires_at` is still in the future; the expiry sweep cancels the rest as `EXPIRED`. Attendance
  for earlier days is never delivered late.
- **Validity windows:** attendance `expires_at` = the end of the attendance event's school-local day
  (`businessDate` + the school's `timezone`, via `schoolLocalDateTimeToInstant`, never the server
  clock). Activity: see unresolved decision 2.
- Provider unconfigured: nothing is claimed, so there is no retry churn and `attempt_count` does not
  move. Observability: one log line per tick, `GET /api/health` gains
  `notifications: "ok" | "unconfigured" | "degraded"` (provider selection only — never message
  content or a mobile number).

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
- `expires_at` is renewed for the re-send (fresh window), because a human explicitly decided now.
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
history. `audit_logs.actor_user_id` is `NOT NULL`, so a system actor cannot be written; the worker
writes no audit rows. If system audit events are later required, the actor column needs a
representation for "system" — unresolved decision 5.

No status UI in Phase 8. A read-only per-school notification list is a Phase 9 candidate.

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
- Risks identified: `notification_logs.response` is `jsonb` and will hold provider payloads that may
  include the mobile number — retention and redaction are unresolved (decision 6); `notification_outbox`
  retains message text and recipient numbers indefinitely in Phase 8.
- Missing constraint found and to be added in 8.3: there is today no uniqueness preventing two manual
  re-sends from racing (solved by the derived key), and no `resend_of_id` relationship.

## 11. Unresolved decisions (need approval before 8.3/8.5)

1. **Homework "below 10".** This domain stores homework as a five-point quality code, not a number;
   only the exam carries 0–20. Recommended: no numeric threshold for homework (`WEAK` and `ZERO`
   are the toggles), threshold only for `CLASSROOM_EXAM`.
2. **Activity delivery window.** Activities are commonly dated yesterday. Recommended: `expires_at`
   on the **intent-creation** school-local day, not the activity date; otherwise backdated activities
   would be cancelled before they could ever send. Attendance keeps the event-day rule.
3. **Legacy attendance booleans.** Recommended: migrate them once into
   `attendance_notification_rules` (any true boolean → every period row for that status) and drop the
   four columns; `notifyOnAttendance` is seeded from "any boolean true". Alternative: keep them as
   school-wide defaults until the rule table is configured.
4. **Scheduler ownership.** Recommended: in-process interval from `instrumentation.ts` +
   `scripts/process-notifications.mjs` for operations. Alternative: external cron hitting an
   authorized route handler (needs a secret env and a new HTTP surface).
5. **System actor in `audit_logs`.** Needed only if worker-driven events must be audited; today
   `actor_user_id NOT NULL` makes that impossible.
6. **Retention.** Phone numbers, message text and student-linked history are retained indefinitely
   in Phase 8, as approved. Any cleanup — including provider payload redaction in
   `notification_logs.response` — must be a separate approved task.
7. Provider selection and any provider-specific idempotency support (Phase 9).

## 12. Task breakdown

| task | scope | status |
|---|---|---|
| 8.2 | `src/lib/sms/` seam, mock provider, production gate, env declarations, startup refusal; unit tests | Done |
| 8.3 | Migration `0032` (`claimed_at`, `cancel_reason`, claim/due index); processor (claim, recovery, expiry, consent revalidation, retry/backoff); inline scheduler + `instrumentation.ts`; 18 persisted integration tests via `test:integration:phase8` | Done |
| 8.4 | Attempt logs (`notification_logs`), system audit events, `resend_of_id`, manual re-send with cap 2, `/notifications` delivery list | Done |
| 8.5 | `/notifications` delivery list with filters and paging, `/notifications/[id]` detail with attempt history and audit events; tenant-scoped reads; 15 persisted visibility tests | Done |
| 8.6 | Settings columns for the attendance group switch, the 1–4 lesson window, and per-category activity switches and modes; rules predicates; evaluation at intent creation; the settings form on `/notifications`; 25 persisted rule tests | Done |

**Remaining (not gaps in 8.6):** a per-period attendance rule (a status per lesson rather than
one cumulative window), and a health signal for a deployment with no provider configured. Both
extend ADR-083/082.

Exit criteria unchanged: attendance submission stays independent of delivery, pending messages retry
safely, and duplicates are prevented at the intent boundary.
