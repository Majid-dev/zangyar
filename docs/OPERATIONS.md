# Operations guide

How to tell whether ZangYar's notification delivery is working, how to diagnose it when it is
not, and which actions are safe to take. Written for an operator with shell and SQL access to
the deployment — not for someone changing code.

Everything below describes what the system actually does today. Where a limit is deliberate, it
says so rather than suggesting a workaround.

## 1. Where the information lives

Three places, and they answer different questions:

| Source | Answers | Cost |
|---|---|---|
| `GET /api/health` | Is the process up? Is delivery configured and draining? | Cheap — one `select 1`, one bounded queue probe |
| Server logs | What did the processor do, tick by tick and row by row? | Grep-able, no retention of its own |
| The `/notifications` pages (School Admin) | What did this school send to this family, and what happened to each message? | Per tenant, per role |

Nothing in this guide requires editing a row. The application exposes the decisions; the
database is read to confirm them.

## 2. Logs: what to look for

Every operational line is structured:

```
[notifications] event=tick_completed claimed=3 sent=3 retries=0 failed=0 cancelled=0 expired=0 durationMs=412
```

`event=` is a stable token, so `grep 'event=tick_completed'` finds one kind of fact regardless
of wording. The notification events and what each means:

| Event | Level | Means |
|---|---|---|
| `processor_started` | info | The interval began, once per process, with its `intervalSeconds` |
| `tick_completed` | info | One tick finished; carries the counts below and `durationMs` |
| `tick_failed` | error | The tick threw — usually the database. Carries `errorCode` and `detail` |
| `tick_skipped_no_provider` | warn | No SMS provider is configured, so nothing was claimed |
| `expired` | info | Rows past their delivery day were cancelled (`count`) |
| `claims_recovered` | warn | Claims from a worker that died were returned to the queue (`count`) |
| `delivered` | info | One notification was accepted by the provider (`notificationId`, `provider`, `attempt`) |
| `retry_scheduled` | warn | A transient failure; the row will be tried again (`attempt`, `maxAttempts`, `delayMinutes`, `errorCategory`) |
| `permanently_failed` | error | The retry ceiling or a permanent refusal (`attempt`, `errorCategory`) |
| `cancelled` | info | Not sent: expiry, consent withdrawn, inactive guardian, or a missing source (`reason`) |
| `stale_result_ignored` | warn | A late provider answer for a claim another worker had already recovered |
| `redaction_batch` | info | Old message content was replaced (`redacted`) |
| `redaction_batch_failed` / `cleanup_batch_failed` | error | A maintenance batch threw; delivery is unaffected |

`tick_completed` is the line to watch. The per-row events explain *which* message did what; the
tick line answers *is the system working*, and its counts are what an alarm would key on.

**What is never in a log:** no phone number, no message body, no OTP code, no provider
credential, no raw provider payload. Notification ids appear because following one stuck row is
the point; nothing else identifies a person. A driver failure is reduced to its SQLSTATE,
constraint, and table, never its bound parameters.

## 3. A: the queue is backing up

### Is it actually backing up?

Ask the health endpoint:

```bash
curl -s http://127.0.0.1:3000/api/health | jq .notifications
```

```json
{ "processor": "enabled", "provider": "configured", "pending": 12,
  "oldestPendingAt": "2026-12-10T11:04:00.000Z", "state": "draining" }
```

`state` is computed from row timestamps, not from in-process state, so it is correct for every
instance behind a load balancer:

- **`idle`** — nothing is due. A backlog of future-dated rows is normal after a burst.
- **`draining`** — work is due and the oldest is inside the ten-minute stall threshold. A busy
  morning looks like this; it is not a fault.
- **`stalled`** — work is due and the oldest has not been picked up in over ten minutes. Three
  ticks' worth of nothing. Treat as a stopped processor (§5).
- **`unknown`** — the probe failed. The service may still be up; check the database.

`pending` counts due `PENDING` rows and stops at 500, reporting `null` beyond that rather than
an exact count — the endpoint must stay cheap. `null` means "more than 500", not "none".

### Normal delay or a stall?

The tick runs every 60 seconds (`NOTIFICATION_PROCESS_INTERVAL_SECONDS`). A message is normally
picked up within a minute of becoming due, plus up to five attempts with `[1,2,4,8]`-minute
backoff across roughly fifteen minutes.

- Under ~2 minutes behind: normal.
- Growing over several minutes while `state=draining`: the batch is smaller than the arrival
  rate. Check `claimed` against arrivals in the logs.
- `state=stalled`, or `oldestPendingAt` frozen across two health checks a minute apart: the
  processor is not running (§5).

### Reading the queue directly

```sql
select status, count(*), min(next_attempt_at) as oldest_due
from notification_outbox
group by status;
```

- `PENDING` with a past `next_attempt_at` — waiting to be claimed.
- `PROCESSING` older than five minutes — a worker died mid-send; the next tick recovers it.
- `FAILED` — the retry ceiling or a permanent refusal; see §6.
- `CANCELLED` — never sent, with `cancel_reason` saying why.

One school, when the backlog is suspected to be theirs:

```sql
select n.status, s.name, count(*)
from notification_outbox n join schools s on s.id = n.school_id
group by n.status, s.name order by 3 desc;
```

### Before doing anything

Check, in order: the provider is configured (§4), the processor is enabled (§5), the database is
reachable, and whether the school is suspended (§7). A backlog whose rows all belong to one
suspended school is the system working correctly.

## 4. B: the SMS provider is unavailable

### How it shows up

- Health: `provider: "unconfigured"` and `state: draining` (rows wait, nothing moves).
- Logs: `event=tick_skipped_no_provider`, once per tick. Delivery stops cleanly rather than
  burning attempts.
- With a *configured* provider that is failing: `event=retry_scheduled` with an `errorCategory`
  such as `timeout` or `provider_error`, then `permanently_failed` after five attempts.

### Provider failure or something else?

`errorCategory` separates them, and none of these values carry provider prose:

| Category | Meaning |
|---|---|
| `timeout`, `provider_error` | The gateway or the network — transient, retried |
| `rejected` and similar | The gateway refused; permanent for that message |
| `postgres_23505`, `postgres_23503`, `postgres_23514` | A database constraint, not the provider |
| `application_error` | A bug on our side |

### During an outage

Nothing is lost and nothing is charged. A row stays `PENDING` until its event's school-local day
ends, then becomes `CANCELLED` with `EXPIRED` — a stale message is not delivered late. Attempts
are only consumed when the processor actually claims a row with a provider present, so an
unconfigured deployment does not churn counters.

### Verifying recovery

`provider: "configured"`, `state` moving to `draining` then `idle`, and `event=tick_completed`
lines with `sent` above zero. Then confirm with one message's attempt history on its
`/notifications/<id>` page.

## 5. C: the processor stopped or keeps failing

### Is it enabled?

`GET /api/health` → `notifications.processor`:
- `enabled` — the interval is running in this process.
- `disabled` — `NOTIFICATION_PROCESSOR=off`, or a test environment. Check the deployment's
  environment before changing anything.

At boot, `event=processor_started` with `intervalSeconds` appears once per process. Its absence
means the process never started the interval.

### Is it failing?

`event=tick_failed` with `errorCode` and `detail`. A `postgres_…` code is a database problem —
connectivity, permissions, a migration out of step — not a delivery one. Repeated identical
codes mean the database, not the queue.

The tick is written to survive a failure: it logs and the next interval retries. A single
`tick_failed` followed by `tick_completed` is a blip. A run of them with `state=stalled` is an
outage of delivery while the site itself keeps serving.

### Verifying it resumed

`event=tick_completed` should appear every interval. If `claimed` stays zero while `pending`
is above zero and `oldestPendingAt` is old, the claim is finding nothing — check the provider
(§4) and the school's status (§7) before assuming a fault.

## 6. D: one message keeps failing

Open the notification's page (`/notifications/<id>`), or read its attempts:

```sql
select l.attempt_number, l.status, l.provider, l.error_category, l.attempted_at
from notification_logs l
where l.notification_outbox_id = '<id>'
order by l.attempt_number;
```

- `RETRYABLE` — a transient failure; the row was scheduled again.
- `PERMANENT`, or `attempt_number = 5` — the ceiling. The family was not told, and the audit
  trail records `NOTIFICATION_FAILED` once for that notification.
- No attempt rows at all — the provider has not been called. The row is `PENDING`, `CANCELLED`
  (with a `cancel_reason`), or waiting for the next tick.

Attempt records hold no message body and no phone number; the recipient is on the outbox row.

### Investigating without editing rows

- Read the `cancel_reason`: `CONSENT_WITHDRAWN` (the family opted out — this is final),
  `GUARDIAN_INACTIVE`, `EXPIRED` (the event's day ended), `SOURCE_WITHDRAWN` (the attendance or
  activity record is gone).
- `EXPIRED` is the most common answer and is not a fault: a message about a past day is
  deliberately not delivered late.
- If a family genuinely needs the message again, use the re-send control on `/notifications`
  as a School Admin — it is logged, capped at two, and refused once the day has ended.

### When to escalate

Escalate to a developer when: the same `postgres_…` code repeats across ticks; a deploy or
migration changed behaviour; restarts do not resume the tick; or the queue is `stalled` for
longer than a working session with the provider configured and the processor enabled.

## 7. E: suspended and archived schools

Deliberate behavior, not a fault:

- Their notifications are **never claimed**. The claim joins `schools` and requires `ACTIVE`, so
  the rows sit and cost nothing.
- Their rows are **held**, not cancelled, while the school is suspended.
- On reactivation, rows still inside their delivery day are delivered; the rest are cancelled as
  `EXPIRED` by the normal sweep. Attendance for earlier days is never delivered late.
- An archived school never reactivates, so its backlog drains to `CANCELLED`/`EXPIRED` within a
  tick of the event days ending.
- A suspended school can still read its history and its settings, but cannot change notification
  rules or re-send: the service refuses both.

A backlog belonging to a suspended school is expected. Do not "fix" it by flipping the school to
active — that is a Platform Admin decision with consequences beyond notifications.

## 8. F: maintenance jobs

Two bounded batches run after delivery, one page per tick, once a minute:

**Content redaction.** Thirty days after a message finished (`processed_at`), a terminal row
(`SENT`, `FAILED`, `CANCELLED`) has its body replaced with a fixed placeholder and its number
with the masked form. Status, attempts, timestamps, cancellation reason, and re-send links are
untouched. Redaction is irreversible and runs once per row.

- Success: `event=redaction_batch redacted=N`, and `redacted=N` appears in `tick_completed`.
- Failure: `event=redaction_batch_failed` with `errorCode`. Delivery is unaffected — the batch
  is its own try/catch and the next tick retries it.
- Verify: a redacted row has `redacted_at` set and a body of "«متن این پیام پس از پایان مهلت
  نگهداری حذف شده است.»". A row older than thirty days with `redacted_at` still null means the
  batch is failing.

**OTP cleanup.** Challenges that were consumed, revoked, or left pending long enough to expire
are deleted a day after their last update. A live pending challenge is never touched.

- Success: `[otp] event=challenges_deleted deleted=N`, and `otpDeleted` in `tick_completed`.
- Failure: `[otp] event=cleanup_batch_failed`, delivery unaffected.
- The deletion cannot break sign-in: the code a user is holding is `PENDING` and unexpired, which
  the predicate excludes twice over.

## 9. What an operator may do

Safe, no developer needed:

- `GET /api/health` — as often as you like.
- Read `/notifications` and `/notifications/<id>` as a School Admin.
- Use the re-send control within its rules — capped at two, refused once the day has ended.
- Read the logs and the read-only queries in this guide.

Needs a developer:

- Restarting the process, changing `NOTIFICATION_PROCESSOR`, `NOTIFICATION_PROCESS_INTERVAL_SECONDS`,
  or `SMS_PROVIDER`.
- Anything that would change a row's `status`, `attempt_count`, `next_attempt_at`, or
  `processed_at`.
- Changing a school's status.

Never, as a troubleshooting step:

- Reset a `FAILED` row to `PENDING` to "retry" it. That bypasses the retry ceiling and the
  delivery window, and can deliver a stale message or a duplicate. Use the re-send control, which
  is audited and bounded.
- Delete notification rows or attempt records. The history is the accountability; the redaction
  batch is the supported way to age out personal content.
- Raise the retry ceiling, shorten a backoff, or claim rows by hand while the processor is
  running.
- Turn on the mock provider in production. It is refused at startup by design — it reports
  success while sending nothing.

## 10. Known limits

- Logs have no retention of their own; how long they survive is the platform's job.
- Queue depth is exact up to 500 and reported as `null` above it, by design.
- Only notifications are instrumented to this level. Other features log their own domain errors
  through the shared helper, but have no tick-level aggregate.
- There is no alarm wired to these events yet. `state=stalled` and a run of `tick_failed` are the
  two signals worth alerting on when that lands.
