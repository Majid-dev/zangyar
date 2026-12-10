# ZangYar Local Development

## Prerequisites

- Node.js LTS and Corepack (for `pnpm`)
- Docker (for local PostgreSQL)

## First run

```bash
corepack pnpm install
docker compose up -d postgres
cp .env.example .env.local
corepack pnpm db:migrate
NODE_ENV=development corepack pnpm db:seed:demo
corepack pnpm dev
```

`db:seed:demo` refuses to run unless `NODE_ENV` is `development`, so set it for the
seed command. The seed also refuses a non-local database and refuses production
under any setting, before any write.

Open http://localhost:3000. The root route redirects by authority: a Platform
Admin goes to `/platform`, everyone else to `/dashboard`, which redirects an
unauthenticated visitor to `/login`.

## Demo tenant

`corepack pnpm db:seed:demo` bootstraps a demo school and its School Admin so a
development environment is usable immediately.

| | |
|---|---|
| School | `مدرسه نمونه زنگ‌یار` (slug `demo-school`) |
| School Admin | `مدیر مدرسه آزمایشی` |
| Login | `09120000000` |
| Password | `ZangYar@12345` |

Login identity is the Iranian mobile number. Every common spelling is accepted
and normalized to `09XXXXXXXXX` (`+98…`, `0098…`, `9XXXXXXXXX`, and Persian or
Arabic digits).

### Seed rules

- **Development only.** The seed refuses to run when `NODE_ENV` is not
  `development`, when the database host is not local, or in production under any
  setting. The refusal happens before the first write.
- **Idempotent.** Running it repeatedly never duplicates a school, account, or
  membership. It never resets an existing password and never overwrites a
  profile value an operator changed. A suspended or revoked demo membership is
  restored to active rather than duplicated.
- **No platform privilege.** The seed creates no `platform_admins` row, and no
  School Admin path can grant platform-level access.
- The password is read from `DEMO_ADMIN_PASSWORD` when set. The value above is a
  local default only; it is never surfaced by an application route, printed by
  the seed, or written to production configuration.

## Classroom activities

`/activities` is available to both School Admins and Teachers. A School Admin sees and
manages every activity in the school; a Teacher sees the activities of the classes their
timetable reaches and may edit or archive only the ones they created. For a local walk
through, a teacher needs at least one timetable hour in a class
(`/academics/timetable`), because that hour is what grants the class.

An activity's detail page (`/activities/<id>`) carries the outcome grid: the class roster as it
was on the activity's date, with a picker and an optional note per student. Only rows whose
outcome or note changed are sent, and the button labels the count. A student who was not yet
enrolled on that date does not appear, because the grid and the service both read the same
date-effective roster. Archiving freezes the grid read-only; restoring brings the same outcomes
back unchanged.

## Attendance reports

`/reports` has a daily and a monthly tab, both filtered by school academic year, grade, and
classroom. The daily tab opens on the school's today for an administrator (a teacher's day
is their own); the monthly tab opens on the current Jalali month. Percentages are over
recorded entries only and show a dash when nothing is recorded; unrecorded registers are
reported separately and never counted as absences. A teacher's filters list only the classes
their timetable reaches. Clicking a student in the monthly table opens their day-by-day rows
for the same month.

## Class and student summaries

The same `/reports` page carries «خلاصه‌ی کلاس» and «خلاصه‌ی دانش‌آموز» tabs. Both use the month
selector and are scoped to the selected academic year. The classroom tab needs a class chosen
from the filter; a class a teacher does not teach renders the "not selected" explanation
rather than an error. The student tab is reached by clicking a student in the monthly table or
in a classroom summary's roster.

### Student performance report

«مشاهده کارنامه کلاسی» on the student tab opens `/reports/performance` with the same
`academicYearId`, `month`, and `studentId`, so the report covers the window the summary was
showing. It prints one row per subject with the exam-score average, the five homework outcome
counts, and the group-work participation share. The arithmetic is `performance.ts`; the
tenant- and timetable-scoped read is `buildStudentPerformanceReport` in `summary-queries.ts`.
There is no PDF pipeline and no export endpoint: the page carries a «چاپ کارنامه» button that
calls `window.print()`, and the `@media print` rules in `globals.css` drop the shell's
navigation and the page's actions while keeping the table's colour and its rows whole. The
browser's own print dialog offers «ذخیره به‌صورت PDF».

### Result entry

The activity's category decides how a result is entered on its detail page:
group work offers two one-click buttons per student, homework offers five, and an exam
offers a 0–20 slider in half points whose value is echoed in large digits beside it. All
three share one save model: untouched rows are not sent, and the button says how many rows
it will write. A row whose shape does not match the category is refused by the service, so
a hand-edited request cannot store a participation code on a homework activity.

## Activity notifications

The notification settings live at `/notifications`, beside the school's other decisions about
what it tells families; the delivery history is the separate `/notifications/history` page. There are two group switches — attendance and classroom activity — plus,
per activity category, an independent switch and one result rule. All of it is reachable by a
School Admin and refused to a teacher. When a category qualifies, recording a result for a
student for the first time queues one SMS per SMS-eligible guardian in `notification_outbox`
(`eventType = 'ACTIVITY'`), inside the same transaction that writes the result. The message is
`زنگ‌یار: {student} — {activity} ({category})، {Jalali date}: {outcome label}`; the teacher's
note and the activity description are deliberately excluded.

What does *not* queue a message: a correction or re-save of an existing result, an archived
activity, a result that does not match its category's rule, and a school with the switch off.
Enabling the switch does not re-notify outcomes already stored. Removing an outcome withdraws its
pending intent; if the intent was already attempted the removal is refused, because the message
cannot be unsent.

The outbox item stays `PENDING` until the processor's next tick, so a missing or failing SMS
provider cannot affect an outcome save — the write has already committed. The attendance
notification rules are separate, are read only by attendance submission, and are not touched by
anything on this path.

### Delivery setup (Phase 8 — complete)

Phase 8 is implemented; the design and the map from decision to code are in
`docs/PHASE8_NOTIFICATIONS.md`. The SMS provider seam, the outbox processor, school-level
notification rules, attempt history in `notification_logs`, manual re-send, and the
`/notifications/history` delivery list (with `/notifications/[id]`) all exist.

**SMS provider configuration**

- `SMS_PROVIDER=mock` (the default outside production) selects the mock provider. It sends
  nothing, opens no socket, and logs
  `[sms:mock] outcome=accept mobile=0912***567 notification=<id> key=<key> length=<n>` — a masked
  number and no message body.
- `SMS_MOCK_OUTCOME=accept|transient|permanent` fixes what the mock answers, so a retry test is
  deterministic. Default `accept`.
- `SMS_PROVIDER=none` returns no provider. A production deployment starts with this when
  nothing is configured.
- `SMS_PROVIDER=mock` with `NODE_ENV=production` is refused at startup: `getEnv()` throws
  `SmsConfigurationError` (`MOCK_PROVIDER_IN_PRODUCTION`). There is no override, because a
  provider that reports success while sending nothing must never run in production.

A real Iranian gateway is added by implementing `SmsProvider` in `src/lib/sms/providers/`,
adding its name to the `SmsProviderName` union, and constructing it in `selectSmsProvider` — no
change to anything that queues, claims, or records a message.

**Processing**

The processor is an interval started from `src/instrumentation.ts`. Watch `corepack pnpm dev` for:

```text
[notifications] event=processor_started intervalSeconds=60
[notifications] event=delivered notificationId=<id> provider=mock attempt=1
[notifications] event=retry_scheduled notificationId=<id> attempt=1 maxAttempts=5 delayMinutes=1 errorCategory=timeout
[notifications] event=cancelled notificationId=<id> reason=CONSENT_WITHDRAWN
[notifications] event=tick_completed claimed=3 sent=3 retries=0 failed=0 cancelled=0 expired=0 recovered=0 providerUnavailable=false redacted=0 otpDeleted=0 durationMs=412
```

Every line is `[scope] event=<token>` followed by `key=value` fields, so `grep 'event=tick_completed'`
finds one kind of fact regardless of wording. `src/lib/logging.ts` formats them and is the single
place to change the shape. No line carries a phone number, a message body, an OTP code, a
credential, or a provider payload.

- `NOTIFICATION_PROCESSOR=off` disables the interval; `inline` forces it on. It is off under
  Vitest so tests drive `processNotifications()` directly.
- `NOTIFICATION_PROCESS_INTERVAL_SECONDS` changes the interval (default 60).
- With no provider configured, a tick logs `event=tick_skipped_no_provider` and touches nothing —
  rows stay `PENDING` and no attempt is spent.

`GET /api/health` reports liveness (`status`, `database`) and notification readiness
(`notifications.processor`, `.provider`, `.pending`, `.oldestPendingAt`, `.state`) as separate
fields, because the second can be degraded while the first is fine. `docs/OPERATIONS.md` explains
how to read them and what to check next.

One tick can also be run without the server:

```bash
DOTENV_CONFIG_PATH=.env.local corepack pnpm tsx -r dotenv/config --conditions=react-server \
  -e "import('./src/features/notifications/processing.ts').then(m=>m.processNotifications()).then(r=>{console.log(r);process.exit(0)})"
```

**Delivery history and re-send**

Every provider call leaves a row in `notification_logs` (attempt number, provider, outcome,
sanitized error category), and expiry, consent withdrawal, and terminal failures leave an
`audit_logs` event attributed to `notification_processor`. A School Admin can request a re-send
from the delivery list on `/notifications`: a confirmation dialog asks for a reason, a new linked
row enters the queue, the original is untouched, and at most two re-sends are allowed per
notification. An expired or still-queued original is refused. If a re-send is queued and the
guardian then opts out, the next tick cancels it like any other message.

**Notification rules**

`/notifications` is where a School Admin decides what the school is told. Attendance: a group
switch, the four status checkboxes, and independently selectable windows over the first N lessons
— the options are the school's own period count and each chip is labelled from its lesson count.
The message is decided when the register for a selected window's last lesson arrives and covers
that window; a window longer than the day's lessons never closes, so nothing is sent. Activities:
a group switch and, per category, a switch and one result rule. Changing any of it affects future
events only — rows already in the queue keep their decision and text.

A suspended or archived school can still read this page and its history, but the settings form is
replaced by a locked panel and every settings write is refused by the service.

**Where to look**

`/notifications/history` is the School Admin's delivery screen: a filtered, paged list, and
`/notifications/<id>` for one message's attempt history and audit events. The settings that decide
what gets sent live on `/notifications` itself (ADR-089). «پذیرفته‌شده توسط
سرویس» means the SMS gateway took the message; the product does not claim it reached a handset,
and no screen says otherwise. Reading a page never claims a row or calls a provider.

The persisted suites run against a throwaway database: `corepack pnpm test:integration:phase8`.

**Database integrity regressions.** `corepack pnpm test:integration:integrity` runs the suites that
go around the services: raw SQL against the CHECK constraints and composite foreign keys, two
real connections racing the claim and the re-send cap, and the retention cases (redaction
eligibility, idempotency, batch bounds, and OTP cleanup). Kept separate from the Phase 8 wrapper
because they are slower and hold row locks. See `docs/MIGRATION_TESTING.md`.

**Retention behavior.** Message content and the full recipient number are replaced 30 days after
`processed_at` (`NOTIFICATION_CONTENT_RETENTION_DAYS` in `src/features/notifications/policy.ts`);
the scheduler runs one bounded redaction batch per tick. A local database can be brought to the
redacted state without waiting by calling `redactExpiredNotificationContent({ now: <a future
date> })`, which is what the tests do. Spent OTP challenges are removed a day after their last
update by the same tick. Neither job logs a message body or an unmasked number.

**Authorization regressions.** Phase 9.3's authorization sweep added its cases to the suites that
own each feature rather than a separate harness: a refused re-send for a non-operational school
(`test:integration:phase8`), a refused activity-notification switch for one
(`test:integration:phase7`), and the exported report count helpers proving their own classroom
(`test:integration:reports`). `docs/MIGRATION_TESTING.md` lists them under "Phase 9.3 authorization
sweep".

## Platform Admin in local development

The demo seed deliberately creates no `platform_admins` row, so the demo account
is a School Admin only. Grant platform authority explicitly for an existing
account:

```bash
node scripts/grant-platform-admin.mjs 09120000000
node scripts/grant-platform-admin.mjs 09120000000 --revoke
```

The account must already exist. Granting writes only `platform_admins` and never
touches the password or school memberships; re-granting restores a revoked row.
Any accepted mobile spelling works (`+98…`, `0098…`, Persian digits).

This is platform-wide authority — the grant creates, suspends, and archives
schools. Development database only.

A platform administrator must not also belong to a school (ADR-064). To make a
local account platform-only — move its number and name, revoke any active school
membership it still holds, and keep its platform grant:

```bash
node scripts/make-platform-admin-only.mjs 09189721030 "مجید کریمی"
```

A membership is revoked rather than deleted, so school history keeps naming the
person who made each decision. The platform surface is `/platform` — schools,
global academic years, platform administrators, and the account page
`/platform/profile`.

Override any demo value for a local scenario with the matching environment
variable (`DEMO_SCHOOL_NAME`, `DEMO_SCHOOL_SLUG`, `DEMO_ADMIN_NAME`,
`DEMO_ADMIN_MOBILE`, `DEMO_ADMIN_PASSWORD`, …).

### OTP and SMS

Mobile sign-in is password-based or by one-time code. A phone number must be
verified before it can sign in; verification state is set by an authorized
provisioning path such as the development seed or teacher provisioning.

One-time codes are delivered by the **Development** provider, which issues a
configured fixed code instead of sending an SMS. **The code is written to the
server log, not to the browser** — watch the `corepack pnpm dev` terminal for a
line like:

```text
[otp:development] purpose=TEACHER_REGISTRATION mobile=0912***789 school="..." code=123456 expiresIn=120s
```

The default code is `123456`. Override it with `OTP_DEV_FIXED_CODE`. Tune the
lifetime, attempt ceiling, resend cooldown, and per-number rate limit with
`OTP_TTL_SECONDS`, `OTP_MAX_ATTEMPTS`, `OTP_RESEND_COOLDOWN_SECONDS`, and
`OTP_REQUEST_MAX`.

This provider is refused in production: an application booted with
`NODE_ENV=production` and `OTP_PROVIDER=development` fails at startup, and with
no provider configured it refuses to issue codes rather than inventing them.
Selecting `OTP_PROVIDER=sms` is reserved and also refused, because no SMS provider
is implemented yet. Better Auth's own phone-number OTP routes stay disabled; the
product's OTP surface is `/otp/*`.

## Adding a teacher

Sign in as the School Admin and open **دبیران** (`/teachers`).

1. **افزودن شماره همراه دبیران**, the page's primary action, opens a dialog that takes
   one or more mobile numbers — the whole list a school onboards from, pasted as one
   blob. No name and no personnel code: a number is authorized before anybody owns it.
   Persian digits, `+98`, and `0098` spellings are all accepted and normalized to
   `09XXXXXXXXX`, and commas, semicolons, spaces, and newlines all separate entries.
   The dialog reads the list back as it is typed and, after submitting, reports what
   became of every entry — a bad number is refused on its own rather than costing the
   rest of the batch.
2. Submitting only *authorizes the number*: no account, no membership, and nothing
   is sent. There is no invitation link, because there is nothing to send and no
   SMS provider. The admin's registration of the number is the invitation.
3. The teacher goes to **ثبت‌نام** (`/register`) — linked from the login page —
   enters that number, receives a code (read it from the server log, below),
   proves it, and supplies their own name, optional personnel code, and password.
4. Their registration lands in **در انتظار تأیید مدیر**. They can sign in, but reach
   no school resource until the admin approves.
5. The teacher detail page (`/teachers/[id]`) shows the number, the details the
   teacher supplied, and the verification state. The access decision — approve,
   reject, deactivate, or reactivate — is the same control here and in the
   teachers table, since both render the actions the transition matrix derives
   for the teacher's current status; in the table the row's three-dot menu holds
   every action, including that decision and the way into this page. Before the
   teacher registers, both offer to correct or delete the number instead.

Registration codes expire after `OTP_TTL_SECONDS` (default 120). A School Admin
never sets a teacher's password and cannot change a teacher's role. The personnel
code is the teacher's own detail: they supply it (optionally) at registration, and
an admin can only correct it afterwards. A mobile number may be authorized once per
school; deleting an unclaimed authorization frees the number to be re-added, while a
claimed one can no longer be corrected or deleted and ends through deactivation.

## Signing in with a one-time code

The login page offers two paths: mobile + password, and mobile + one-time code.
Choose **کد یک‌بارمصرف**, enter the mobile number, press **ارسال کد تأیید**, then read
the code from the server log. The request response is identical whether or not the
number has an account, so it cannot be used to discover which numbers are
registered.

**بازیابی گذرواژه** (`/reset-password`) uses the same code flow to set a new
password; a successful reset also revokes that account's other sessions.

## Verification

```bash
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm db:check
corepack pnpm build
```

Integration suites run inside an ephemeral, freshly migrated database so they
never touch local development data:

```bash
corepack pnpm db:test-clean            # migrations apply cleanly to an empty database
corepack pnpm test:integration:auth    # auth, demo seed, and tenant isolation
corepack pnpm test:integration:teachers # teacher registration, approval, and tenant isolation
corepack pnpm test:integration:otp     # OTP issuance, verification, and the production gate
corepack pnpm test:integration:account # account settings, school switching, and name/tenant scoping
corepack pnpm test:integration:phase4        # academic management
corepack pnpm test:integration:phase5        # students, guardians, enrollments
corepack pnpm test:integration:phase6        # attendance
corepack pnpm test:integration:scheduling    # timetable assignments
corepack pnpm test:integration:schools       # platform school entity
corepack pnpm test:integration:academic-years # global academic years and their lifecycle
corepack pnpm test:integration:school-years  # school participation and lifecycle
corepack pnpm test:integration:identity      # student identity vs enrollment
corepack pnpm test:integration:registration  # lookup-first registration and reuse
corepack pnpm test:integration:transfer      # cross-school transfer and concurrency
corepack pnpm test:integration:platform-admins # platform administrators and school separation
corepack pnpm test:integration:school-managers # school users: managers, access, and removal
```

Persisted tests run only when `RUN_DB_INTEGRATION_TESTS=1` is set; the wrapper
scripts above set it themselves. Unit tests run by default.

## End-to-end tests (Playwright)

The browser suite drives the real application against a real PostgreSQL database. It is
the only suite that proves a workflow through the interface rather than through the
service layer.

```bash
corepack pnpm test:e2e
```

That one command creates a throwaway database named `zangyar_e2e_<random>` on the server
`DATABASE_URL` already points at, applies every migration, seeds the fixture, builds the
application, starts it on `http://127.0.0.1:3100`, runs the scenarios, and drops the
database. Nothing it does touches the development database.

**Why a separate variable.** The suite resets a schema, so it refuses to run without
`E2E_DATABASE_URL` — a variable of its own, never a fallback to `DATABASE_URL`. The guard
in `src/lib/e2e-database.ts` refuses a database that is not local, whose name does not
contain `e2e`, or that is the same database the application itself uses. The wrapper sets
that variable for you; only run the suite by hand if you are pointing it at a database you
are willing to erase.

**Browsers.** `corepack pnpm exec playwright install chromium` installs the browser the
config expects. A machine that already has Google Chrome can use it instead with
`E2E_BROWSER_CHANNEL=chrome corepack pnpm test:e2e`, which skips the download entirely.

**What it covers.** Five scenarios over ten tests — authentication and the teacher/manager
role boundary, the teacher's register and its correction, the manager's correction of a
recorded register, the attendance→notification intent handoff, and the refusal to re-send
a notification still in flight. The fixture is a small school whose single period brackets
the current school-local time, because a teacher may only submit today's register and a
register is only open inside its window. Each scenario reseeds the database first, so the
tests do not depend on each other's order.

**SMS.** The suite runs with `SMS_PROVIDER=none` and `NOTIFICATION_PROCESSOR=off`: nothing
is sent, and a queued intent stays `PENDING`, which is the "in flight" state the re-send
scenario is about. The mock provider is deliberately not used — a production build refuses
it at startup, and weakening that gate for a test would be the wrong trade.

**Seeing what failed.** A failing scenario writes a screenshot and a trace under
`test-results/`; open the trace with `corepack pnpm exec playwright show-trace <path>`.
`E2E_KEEP_DATABASE=1 corepack pnpm test:e2e` leaves the database in place and prints its
name, which is what you want when a persistence assertion disagrees with the screen.

**CI.** No workflow file exists in this repository, so nothing is wired up. The pieces a
job would need are: a PostgreSQL service, `E2E_DATABASE_URL` pointing at a migrated
database on it (the wrapper can create one itself), `corepack pnpm exec playwright install
--with-deps chromium`, and `corepack pnpm test:e2e`.

## Legacy bootstrap scripts

`scripts/create-local-admin.mjs` and `scripts/seed-local-academics.mjs` predate
the demo seed. They resolve an account by email and therefore only apply to
existing email-based accounts. Prefer `corepack pnpm db:seed:demo` for a new
environment.
