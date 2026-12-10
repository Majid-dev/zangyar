# ZangYar Product Specification

## Purpose

ZangYar (زنگ‌یار) is a Persian, RTL school-management SaaS for schools in Iran. It connects school staff with families by helping teachers record daily classroom activity and attendance and by sending eligible notifications to guardians through SMS.

The first release is a web application. Parents and guardians are contact records and SMS recipients; they do not authenticate in the MVP.

## Product goals

- Give school staff a simple, reliable workflow for daily attendance.
- Keep school data isolated across tenants.
- Give school administrators control over academic structure, people, reports, and notification settings.
- Preserve attendance, activity, notification, and audit history across academic-year transitions.
- Keep notification delivery independent from attendance submission.

## Personas and permissions

### Platform Admin

Platform-level operator who can manage schools, inspect platform statistics, and manage platform configuration. Platform Admin authorization is separate from school membership.

### School Admin

A staff member authorized within a school to manage school configuration, memberships, academic years, grades, classrooms, subjects, students, guardians, enrollments, reports, notifications, and audit history.

### Teacher

A school member who can access assigned classrooms, view enrolled students, record attendance, record classroom activities, and view records for assigned classrooms.

### Guardian

A school-owned contact record associated with one or more students. A guardian may be eligible for SMS notifications. Guardians do not have accounts or portal access in the MVP.

## Functional requirements

### School and membership management

- Register and configure a school. A school is its own entity: it exists independently of any manager or user, and nothing about it depends on a person's account or phone number.
- Maintain school status: active, suspended, or archived. Suspension and archival are Platform Admin decisions; a suspended or archived school is read-only and records no new enrollments or attendance, while its own people may still read its history.
- Give a school a platform-level code: an internal identifier quoted by operators, not an official education-authority number.
- Associate global user accounts with one or more schools through memberships. A school may have several managers, and one person may belong to several schools.
- Assign exactly one school-level role per membership: `SCHOOL_ADMIN` or `TEACHER`; a membership cannot hold both roles.
- Resolve active school context only from authenticated membership.
- Keep Platform Admin authorization outside school-level roles, and keep school administration (creating schools, their status) with Platform Admin.

### Academic management

- Define the platform's academic calendar: academic years are shared global records created once by Platform Admin, each with a platform-unique code, a title, canonical start and end dates, and a draft/published/archived lifecycle. Publishing a year does not activate it for any school; each school participates separately.
- Create and close a school's own academic years in the shared calendar. Each school's participation is independent: it starts unactivated, can be activated, can close registration while the term continues, and can be closed, without affecting any other school, and it preserves the school's original term dates against later corrections to the global calendar.
- Configure school-local grades and subjects.
- Create classrooms within an academic year.
- Assign a teacher and a subject to any set of a classroom's weekly teaching hours.
- Support a period taught whole by one teacher, a period holding a single-hour lesson, and a period split between two teachers with two different subjects.
- Close an academic year as one coordinated operation that archives active enrollments in that year, leaves student global status unchanged, rejects new operations for the closed year, and preserves all historical records.

### Student and guardian management

- Create global student identities, independent of any school: a mandatory student number (8–11 digits) and mandatory national ID (10 digits, Iranian checksum), both unique across the whole platform, plus optional father name and gender.
- Enroll an existing identity at a school for a school academic year with the school's admission number, unique within that school and year.
- Require a mandatory birth date placing the student under 19 at registration (exactly 19 is refused); the picker allows dates from 20 years ago to today.
- Create school-local guardian contact records.
- Associate multiple guardians with a student.
- Associate one guardian with multiple students.
- Identify primary, emergency, and SMS-recipient relationships.
- Enroll students into classrooms for an academic year.
- Support classroom transfers during an academic year while preserving the student's enrollment history and attendance context.
- Close an enrollment with a reason (transferred, dropped out, graduated, cancelled) and register a returning student as a new enrollment on the same identity; a closed enrollment is never reopened.
- Manage guardian contact details, relationship type, primary flag, SMS flag, and emergency flag through one profile edit submission.

### Scheduling

- Configure the school's shift: morning, afternoon, or rotating weekly (morning/afternoon).
- For a rotating shift, configure a reference date that determines the rotation week, and calculate the applicable shift for any date from it.
- Configure the school's operating weekdays.
- Configure the school day as an ordered list of periods, each with a start and end time. A period is naturally two hours, and breaks are the gaps between periods rather than configured rows.
- For a rotating shift, give each period its own afternoon start and end time as well, so the two shifts run genuinely different daily schedules; a fixed shift shows and configures only its own times.
- Default the rotation reference date to the academic year's start date, editable by the admin.
- Preselect Saturday through Wednesday as the operating days for a school that has never saved a week, leaving Thursday and Friday unchecked.
- Assign a teacher and a subject to one teaching hour of a period, or to both of its hours at once.
- Support a period whose two hours are two different lessons with two different teachers and subjects.
- Record each teacher's mandatory weekly hours for an academic year, as part of approving them and editable afterwards.
- Report assigned against required hours.
- Refuse timetable assignment to a teacher whose mandatory hours are unset or zero, to a teacher who already teaches a selected hour in another classroom, and to an assignment that would take a teacher past their mandatory hours.
- Refuse attendance on a non-operating day, on a date whose weekday does not match the assigned period, outside the applicable school shift, and by a teacher the week's rotation does not name for a split period.
- Calculate attendance availability and submission deadlines from the period's times in the shift the school is actually in on the date, applying the grace period after that shift's period end.

### Attendance

- Record attendance per period, for a classroom and school-local business date. For a period split between two teachers, one teacher records the entire period, alternating weekly from the academic year's start date.
- Support statuses: `PRESENT`, `ABSENT`, `LATE`, and `EXCUSED`.
- Ensure at most one attendance session per classroom period and date.
- Ensure one attendance record per enrolled student per session.
- Permit same-day teacher corrections for periods they teach.
- Permit School Admin corrections for any school date.
- Enforce a submission deadline after each period.
- Audit every attendance correction.

### Classroom activities

- Create classroom activities with a date, category, title, and description.
- Offer a fixed product vocabulary of three categories — group work, classroom homework, and classroom exam — rather than a school-managed catalog.
- Match each category to its own result entry: a one-click «شرکت کرد / شرکت نکرد» for group work, a one-click «عالی / خوب / متوسط / ضعیف / صفر» for homework, and a 0–20 slider in half points for an exam. No dropdowns or multi-step pickers for a class roster.
- Record one outcome per student per activity, drawn from the fixed vocabulary, with an optional note; correcting a saved outcome updates it rather than adding another.
- Mark only students whose enrollment in the activity's classroom was effective on the activity's date.
- Remove a mis-marked student's outcome as an audited correction.
- Support outcomes such as participated, answered a question, completed homework, did not complete homework, positive performance, and needs attention.
- Date an activity today or earlier inside the academic year; refuse a future date.
- Let a teacher record activities only in classrooms they teach, and edit or archive only their own. A School Admin reads every activity in the school and creates, archives, or marks none — enforced in the services, not only by hiding controls.
- Archive softly and reversibly: keep every record, hide archived activities from the active list, and refuse edits while archived.
- Keep activity notification behavior configurable per school — a group switch plus a switch and one result rule per category (ADR-088) — separate from and independent of attendance notifications, and never send a message merely because an activity was recorded.
- Notify guardians when an attention-worthy result is first recorded — «شرکت نکرد», «ضعیف», or «صفر» — one message per eligible guardian, composed from the student, activity, category, date, and outcome, and never repeated for a later correction. Positive and neutral outcomes send nothing.

### Notifications

- Allow School Admins to configure which attendance events trigger SMS from the admin panel.
- Store notification policy per school; a school chooses its attendance statuses, the lesson windows that notify, and the activity result rule for each category (ADR-088).
- Let each school choose which event types notify — attendance, classroom activities, both, or neither — via a group switch per type.
- For attendance: which statuses (present, absent, late, excused) qualify, and a cumulative window of one to four lessons counted from the first; one message per student per day naming the qualifying lessons.
- For activities: an independent switch per category, and per category one result rule — all participation results or non-participation only; all exam grades or grades strictly below ten; all homework outcomes or weak and zero.
- Never apply a notification rule across school boundaries.
- Create notification outbox records transactionally with the source domain event and the policy decision in effect at submission time.
- Deliver SMS asynchronously through an abstract provider interface.
- Use a Mock SMS Provider during development and testing.
- Record attempts, provider responses, retry state, and delivery history.
- Let a School Admin search the school's notification history, open one notification's attempt history, and request a manual re-send within a fixed limit, without ever claiming handset delivery from a provider acceptance.
- Prevent duplicate delivery with an idempotency key.

### Reports and audit

- Provide basic daily and monthly attendance reporting: a day's statuses and registers, and a Jalali month's per-student totals, filtered by academic year, grade, and classroom.
- Calculate attendance percentages from recorded entries only, counting `PRESENT` as present-equivalent; report unrecorded registers separately and never as absences.
- Provide attendance summaries by classroom, student, and academic year.
- Preserve audit records for sensitive and significant actions.
- Do not expose data from another school.

## Core user stories

- As a School Admin, I can configure my school and academic year so staff can operate against the correct class structure.
- As a School Admin, I can invite or assign teachers to my school without changing their global identity.
- As a School Admin, I can create a classroom and fill its weekly timetable with teachers and subjects.
- As a School Admin, I can register a student, add multiple guardians, and enroll the student in a classroom.
- As a Teacher, I can open one of my assigned classrooms and record attendance quickly for the current school-local date.
- As a Teacher, I can record a classroom activity and mark outcomes for enrolled students.
- As a School Admin, I can review and correct attendance while retaining an audit trail.
- As a Guardian contact, I can receive an SMS when the school has enabled an eligible notification for my student.
- As a Platform Admin, I can manage schools without being granted access to school-level operations by implication.

## Core workflows

### School onboarding

1. Register a school.
2. Create or invite its first School Admin.
3. Configure school profile and timezone.
4. Create or activate an academic year.
5. Add memberships, grades, classrooms, subjects, students, and guardians.

### Academic-year setup

1. Create an academic year with start and end dates.
2. Create grades and subjects.
3. Create classrooms for the academic year.
4. Assign teachers.
5. Enroll students.
6. Process classroom transfers by closing the prior enrollment and creating a new effective-dated enrollment.
7. Close the year in one transaction: archive active enrollments at year end, hide closed-year classes from operational views, and preserve historical records without changing student global status.

### Daily attendance

1. Teacher or School Admin opens the attendance page, which lists the day's periods for the classes they may access, each with its status: not yet begun, open, inside its grace period, past its deadline, already registered, or closed.
2. The system loads or creates the single session for that period and the school-local date.
3. The operator records one status per currently enrolled student, starting from any statuses already recorded.
4. The transaction stores attendance and eligible notification outbox entries together.
5. A separate process sends SMS and records provider results.
6. Authorized corrections create audit events.

### Student and guardian management

1. Look up the person first, by national ID or student number, before anything is written. Both identifiers are normalized from Persian/Arabic numerals and validated on the server (national ID 10 digits with checksum, student number 8–11 digits).
2. If no identity matches, create the platform identity and then the school's enrollment. If one matches a person this school has already enrolled, reuse that identity and add only a new enrollment — never a duplicate person, and never an automatic overwrite of stored identity fields.
3. If the two identifiers name two different people, stop and report the conflict rather than merging them.
4. Create or reuse a guardian contact within the school, and link one or more guardians to the student with SMS eligibility and primary-contact flags.
5. Create the academic-year enrollment with grade, classroom, admission number (unique per school year), and dates. A running enrollment in the same school year is refused with a link to the existing record; closed academic years are never offered.
6. Display Persian/Jalali dates at the UI boundary while retaining Gregorian ISO dates in storage and form submission.

## Business rules

1. A school is its own entity and the tenant root; it is independent of any manager or user account, and managers reach it only through memberships.
2. Users are global; school membership determines school-level access. A school may have several managers and a user may belong to several schools.
3. A membership has exactly one school-level role; School Admin and Teacher roles cannot coexist on one membership.
4. A client-supplied `schoolId` is never authorization evidence.
5. All school-owned reads and writes are tenant-scoped and server-authorized.
6. Teachers can access only assigned classrooms unless authorized as School Admin; a School Admin membership is not also a Teacher membership.
7. Historical academic-year records remain available after closure.
8. Classroom transfers create effective-dated enrollment history with no overlapping enrollments for the same student and academic year.
9. Attendance is unique by school, classroom, period, and local date.
10. Attendance records reference valid enrollments from the same school and classroom and must fall within the enrollment's effective period.
11. School Admins configure attendance notification triggers from the admin panel.
12. Attendance submission never waits for SMS delivery.
13. A teacher may submit a period's attendance only between the period's start and the end of its configured grace period, and only for a period the week's rotation names them for; a School Admin may correct any school date and is not held to that window, but a closed session refuses everyone.
13. Only eligible guardians with a valid normalized mobile number receive notifications; a normalized mobile number is unique within a school.
14. Outbox processing is retryable and idempotent.
15. Business dates use the school's timezone; stored timestamps are timezone-aware.
16. User-facing Persian-calendar dates are converted to Gregorian dates before storage.
17. Operational records are archived rather than destructively deleted in the MVP.
18. Formal guardian-consent workflows are deferred; SMS eligibility is controlled through the student-guardian relationship.
19. Closed-year classes and new enrollment/class operations are excluded from operational workflows, but historical records remain available.
20. A closed enrollment is never reopened; a returning student receives a new enrollment on the same identity, and closing preserves the enrollment, its dates, and its attendance and activity history.
22. A student may hold at most one running enrollment in a given global academic year, across every school. The source school ends a transfer by closing its enrollment with the reason `Transferred`; only then may the destination school register the same identity in its own school year. This is enforced by a database unique index, not by the application, so two concurrent registrations cannot both succeed.
23. A destination school that looks up a transferring student sees only the approved summary — identity, source school name, academic year, grade, classroom, dates, and closure reason. Guardians, attendance, notes, and audit history stay with the source school, and the source keeps full access to its own records. The system never reopens the source enrollment or writes into it on the destination's behalf.

21. Registration is lookup-first: a national ID or student number is resolved against the platform before any write, so an existing identity is reused rather than duplicated. Matching is platform-wide for existence, but a school may only read or register against a person it has enrolled; a person enrolled elsewhere is reported as restricted, not exposed. National ID and student number both identify a person platform-wide, so a pair naming two different people is refused as a data conflict and never merged.
21. A school's lifecycle (active, suspended, archived) is decided by Platform Admin, never by one of its own School Admins; a suspended or archived school is read-only and records no new enrollments or attendance, while its history stays readable to its own authorized staff.

## MVP exclusions

- Parent or guardian portal
- Native mobile applications
- Payments and subscription billing
- Advanced analytics
- AI-based performance analysis
- Microservices, Kubernetes, Redis, or external queue infrastructure
- Real SMS provider integration before provider selection

## Future product questions

The following items are intentionally deferred and do not block the initial schema:

- ~~Whether activity outcomes should later gain per-outcome or per-category notification settings~~ — **resolved in Phase 8.6:** each school chooses a group switch plus a per-category switch and one result rule (ADR-088), replacing the single switch and fixed alerting set (ADR-076).
- Formal guardian-consent workflow and detailed regulatory retention requirements. Phase 8 retains notification rows, phone numbers, and message text indefinitely and defers cleanup — still an open decision (`docs/PHASE8_NOTIFICATIONS.md` §11, item 6).
- Whether the attendance correction policy should later add a finalization or historical correction window.
- The "homework below 10" notification example has no numeric basis in this domain — homework is a five-point quality code and only an exam carries a 0–20 score. As implemented (ADR-088), homework notifies on `WEAK`/`ZERO` and a numeric threshold applies only to exams.
