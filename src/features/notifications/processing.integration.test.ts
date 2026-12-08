import { config } from "dotenv";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import {
  classrooms,
  grades,
  guardians,
  notificationOutbox,
  schoolMemberships,
  schoolOperatingDays,
  schoolPeriods,
  schoolSettings,
  schools,
  studentGuardians,
  subjects,
  timetableEntries,
  users,
  type schools as SchoolTable,
} from "@/lib/db/schema";
import type { ActiveSchoolMembership } from "@/lib/auth/authorization";
import { insertEnrollment, insertStudentIdentity } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { submitAttendanceForContext } from "@/features/attendance/services";
import { createClassActivityForContext } from "@/features/activities/services";
import { recordActivityOutcomesForContext } from "@/features/activities/outcome-services";
import type { SmsProvider, SmsSendRequest, SmsSendResult } from "@/lib/sms";

import { processNotifications } from "./processing";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

type SchoolRow = typeof SchoolTable.$inferSelect;

/**
 * Which school the test currently drives.
 *
 * `processNotifications` deliberately sweeps every tenant — that is what makes one interval
 * per process enough. In a test file, though, a tick must not claim rows another test just
 * queued, so every call is scoped to the school the test built last.
 */
let currentSchoolId: string | undefined;


/**
 * A school with one class, one period, one student, and one SMS-eligible guardian, plus the
 * knobs the delivery rules care about: the school's status and timezone.
 *
 * The same fixture is reused for attendance and activity intents because Phase 6 and 7
 * write the same table; a processor test that only ever exercised one source would leave
 * the other's join chain unproven.
 */
async function buildDeliverySchool(options: { status?: "ACTIVE" | "SUSPENDED" | "ARCHIVED"; timezone?: string } = {}) {
  const db = getDb();
  const [school] = await db.insert(schools).values({
    slug: `deliver-${crypto.randomUUID()}`,
    name: "Delivery School",
    status: options.status ?? "ACTIVE",
    timezone: options.timezone ?? "Asia/Tehran",
  }).returning();
  currentSchoolId = school.id;
  const code = `D${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
  const year = await insertSchoolYear({ schoolId: school.id, code, name: "سال ارسال", startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE" }, db);
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({ schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف" }).returning();
  const [period] = await db.insert(schoolPeriods).values({ schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00" }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();

  const adminUser = `deliver-admin-${crypto.randomUUID()}`;
  const teacherUser = `deliver-teacher-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherUser, name: "دبیر", email: `${teacherUser}@example.com`, emailVerified: true },
  ]);
  const [admin] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE" }).returning();
  const [teacher] = await db.insert(schoolMemberships).values({ schoolId: school.id, userId: teacherUser, role: "TEACHER", status: "ACTIVE" }).returning();
  await db.insert(timetableEntries).values({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id,
    periodId: period.id, dayOfWeek: 1, hourIndex: 1, subjectId: subject.id,
    teacherMembershipId: teacher.id,
  });
  // Saturday, the weekday every fixture date falls on.
  await db.insert(schoolOperatingDays).values({ schoolId: school.id, dayOfWeek: 1 });

  await db.insert(schoolSettings).values({
    schoolId: school.id,
    notifyOnPresent: true,
    notifyOnAbsent: true,
    notifyOnAttendance: true,
    notifyOnLate: true,
    notifyOnExcused: true,
    notifyOnActivity: true,
    notifyGroupWork: true,
    notifyClassroomExam: true,
    notifyClassroomHomework: true,
  });

  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 9);
  const [student] = await insertStudentIdentity({
    studentNumber: `71${suffix.slice(1)}`,
    firstName: "آرین",
    lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix),
    birthDate: "2016-01-01",
  }, db);
  const [enrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "A-1",
    academicYearId: year.id, classroomId: classroom.id, startDate: "2026-09-23",
  }, db);

  const [guardian] = await db.insert(guardians).values({
    schoolId: school.id, firstName: "مریم", lastName: "احمدی",
    normalizedMobile: `09${crypto.randomUUID().replaceAll("-", "").replace(/[a-f]/g, "1").slice(0, 9)}`,
  }).returning();
  await db.insert(studentGuardians).values({
    schoolId: school.id, studentId: student.id, guardianId: guardian.id,
    relationshipType: "مادر", receivesSms: true, isPrimary: true,
  });

  return {
    db, school, year, classroom, period, admin, teacher, student, enrollment, guardian,
    adminContext: contextFor(school, admin.id, admin.userId, "SCHOOL_ADMIN"),
    teacherContext: contextFor(school, teacher.id, teacher.userId, "TEACHER"),
    subjectId: subject.id,
  };
}

function contextFor(school: SchoolRow, membershipId: string, userId: string, role: "SCHOOL_ADMIN" | "TEACHER"): ActiveSchoolMembership {
  return { schoolId: school.id, membershipId, userId, role, school };
}

type Fixture = Awaited<ReturnType<typeof buildDeliverySchool>>;

const SATURDAY = "2026-11-28";

/**
 * A provider whose answer the test decides, so every branch of the processing rules is
 * exercised without a gateway and without randomness.
 */
function stubProvider(answer: SmsSendResult | (() => SmsSendResult), onSend?: (request: SmsSendRequest) => void | Promise<void>): SmsProvider & { calls: SmsSendRequest[] } {
  const calls: SmsSendRequest[] = [];
  return {
    name: "stub",
    calls,
    async send(request) {
      calls.push(request);
      await onSend?.(request);
      return typeof answer === "function" ? answer() : answer;
    },
  };
}

const accept = (): SmsSendResult => ({ ok: true, providerName: "stub", providerMessageId: "stub-1" });
const transient = (): SmsSendResult => ({ ok: false, providerName: "stub", errorCategory: "timeout", retryable: true });
const permanent = (): SmsSendResult => ({ ok: false, providerName: "stub", errorCategory: "rejected", retryable: false });

/** An attendance intent at the given business date, through the real Phase 6 service. */
async function anAttendanceIntent(fixture: Fixture, businessDate = SATURDAY) {
  await submitAttendanceForContext(fixture.adminContext, {
    classroomId: fixture.classroom.id,
    periodId: fixture.period.id,
    businessDate,
    records: [{ enrollmentId: fixture.enrollment.id, status: "ABSENT" }],
  }, { now: new Date("2026-11-28T06:30:00Z") });
  const [row] = await fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id),
    eq(notificationOutbox.eventType, "ATTENDANCE"),
  )).orderBy(desc(notificationOutbox.createdAt), desc(notificationOutbox.id)).limit(1);
  await makeDue(fixture, row.id);
  return row;
}

/** An activity intent through the real Phase 7 services. */
async function anActivityIntent(fixture: Fixture, activityDate = SATURDAY) {
  const activity = await createClassActivityForContext(fixture.teacherContext, {
    classroomId: fixture.classroom.id,
    subjectId: fixture.subjectId,
    activityDate,
    category: "CLASSROOM_HOMEWORK",
    title: "تکلیف فصل دو",
  }, new Date("2026-11-28T06:30:00Z"));
  await recordActivityOutcomesForContext(fixture.teacherContext, {
    classActivityId: activity.id,
    records: [{ enrollmentId: fixture.enrollment.id, outcome: "WEAK" }],
  });
  const [row] = await fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id),
    eq(notificationOutbox.eventType, "ACTIVITY"),
  )).orderBy(desc(notificationOutbox.createdAt), desc(notificationOutbox.id)).limit(1);
  await makeDue(fixture, row.id);
  return row;
}

async function reload(fixture: Fixture, id: string) {
  const [row] = await fixture.db.select().from(notificationOutbox)
    .where(and(eq(notificationOutbox.id, id), eq(notificationOutbox.schoolId, fixture.school.id)))
    .limit(1);
  return row;
}

/**
 * Makes the school's queued rows due.
 *
 * The intent services default `nextAttemptAt` to `now()`, which is the real clock, while the
 * tests drive the processor with a fixed date inside the fixture's term. Backdating the due
 * time is what lets a tick at the fixture's date see the row — no test waits for real time,
 * and no assertion depends on when the suite runs.
 */
async function makeDue(fixture: Fixture, id: string) {
  await fixture.db.update(notificationOutbox).set({ nextAttemptAt: new Date("2026-11-28T00:00:00Z") })
    .where(and(eq(notificationOutbox.id, id), eq(notificationOutbox.schoolId, fixture.school.id)));
}

/** The moment just after the event's school-local day has ended. */
const AFTER_DAY = new Date("2026-11-29T06:00:00Z");

describe.skipIf(!canRun)("notification outbox processing", () => {
  describe("delivery", () => {
    // A fresh school per test, not one shared by the block: an assertion about how many rows
    // were claimed must not see the messages a previous case queued.
    let fixture: Fixture;
    beforeEach(async () => { fixture = await buildDeliverySchool(); });

    it("delivers a pending attendance notification and records the provider acceptance", async () => {
      const row = await anAttendanceIntent(fixture);
      const provider = stubProvider(accept);

      const summary = await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("SENT");
      expect(after.attemptCount).toBe(1);
      expect(after.claimedAt).toBeNull();
      expect(after.processedAt).not.toBeNull();
      expect(after.lastError).toBeNull();
      expect(summary.sent).toBe(1);
      // The provider is handed the snapshotted recipient and message, not re-derived ones.
      expect(provider.calls[0]).toMatchObject({
        mobile: row.recipientMobile,
        message: row.message,
        idempotencyKey: row.idempotencyKey,
        notificationId: row.id,
      });
    });

    it("delivers an activity notification through its own source chain", async () => {
      const row = await anActivityIntent(fixture);
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider: stubProvider(accept), schoolId: currentSchoolId });
      expect((await reload(fixture, row.id)).status).toBe("SENT");
    });

    it("schedules the first retry one minute out on a transient failure", async () => {
      const row = await anAttendanceIntent(fixture, "2026-12-05");
      const now = new Date("2026-12-05T07:00:00Z");
      const summary = await processNotifications({ now, provider: stubProvider(transient), schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("PENDING");
      expect(after.attemptCount).toBe(1);
      expect(after.lastError).toBe("timeout");
      expect(after.claimedAt).toBeNull();
      expect(after.nextAttemptAt?.toISOString()).toBe(new Date(now.getTime() + 60_000).toISOString());
      expect(summary.retries).toBe(1);
    });

    it("does not retry a permanent provider failure", async () => {
      const row = await anAttendanceIntent(fixture, "2026-12-12");
      await processNotifications({ now: new Date("2026-12-12T07:00:00Z"), provider: stubProvider(permanent), schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("FAILED");
      expect(after.attemptCount).toBe(1);
      expect(after.processedAt).not.toBeNull();
    });

    it("enforces the five-attempt ceiling with 1, 2, 4, 8 minute backoff", async () => {
      const row = await anAttendanceIntent(fixture, "2026-12-19");
      let now = new Date("2026-12-19T07:00:00Z");
      const provider = stubProvider(transient);
      const delays: number[] = [];

      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await processNotifications({ now, provider, schoolId: currentSchoolId });
        const after = await reload(fixture, row.id);
        expect(after.status).toBe("PENDING");
        delays.push(Math.round((after.nextAttemptAt!.getTime() - now.getTime()) / 60_000));
        now = after.nextAttemptAt!;
      }
      expect(delays).toEqual([1, 2, 4, 8]);

      // The fifth attempt is the last: it fails terminally rather than scheduling a sixth.
      await processNotifications({ now, provider, schoolId: currentSchoolId });
      const after = await reload(fixture, row.id);
      expect(after.status).toBe("FAILED");
      expect(after.attemptCount).toBe(5);
      expect(after.processedAt).not.toBeNull();
    });

    it("does not process a row before it is due", async () => {
      const row = await anAttendanceIntent(fixture, "2026-12-26");
      await processNotifications({ now: new Date("2026-12-26T07:00:00Z"), provider: stubProvider(transient), schoolId: currentSchoolId });
      const scheduled = await reload(fixture, row.id);

      // A tick before `nextAttemptAt` claims nothing, so the attempt count does not move.
      const provider = stubProvider(accept);
      const summary = await processNotifications({ now: new Date(scheduled.nextAttemptAt!.getTime() - 1000), provider, schoolId: currentSchoolId });
      expect(summary.claimed).toBe(0);
      expect(provider.calls).toHaveLength(0);
      expect((await reload(fixture, row.id)).attemptCount).toBe(1);
    });
  });

  describe("eligibility", () => {
    it("cancels when consent was withdrawn after the message was queued", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);
      await fixture.db.update(studentGuardians).set({ receivesSms: false }).where(and(
        eq(studentGuardians.schoolId, fixture.school.id),
        eq(studentGuardians.guardianId, fixture.guardian.id),
      ));

      const provider = stubProvider(accept);
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("CANCELLED");
      expect(after.cancelReason).toBe("CONSENT_WITHDRAWN");
      expect(provider.calls).toHaveLength(0);
    });

    it("cancels when the guardian is no longer active", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);
      await fixture.db.update(guardians).set({ status: "ARCHIVED" }).where(eq(guardians.id, fixture.guardian.id));

      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider: stubProvider(accept), schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("CANCELLED");
      expect(after.cancelReason).toBe("GUARDIAN_INACTIVE");
    });

    it("never sends an attendance notification after its school-local day has ended", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);
      const provider = stubProvider(accept);

      await processNotifications({ now: AFTER_DAY, provider, schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("CANCELLED");
      expect(after.cancelReason).toBe("EXPIRED");
      expect(provider.calls).toHaveLength(0);
      // No attempt was spent on a message that could never be sent.
      expect(after.attemptCount).toBe(0);
    });

    it("holds a suspended school's queue and resumes it once the school is active", async () => {
      const fixture = await buildDeliverySchool({ status: "SUSPENDED" });
      const row = await anAttendanceIntent(fixture);

      // While suspended, the claim's `schools` join excludes the row entirely.
      const provider = stubProvider(accept);
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: currentSchoolId });
      const held = await reload(fixture, row.id);
      expect(held.status).toBe("PENDING");
      expect(held.attemptCount).toBe(0);
      expect(provider.calls).toHaveLength(0);

      // Reactivation on the same day delivers it.
      await fixture.db.update(schools).set({ status: "ACTIVE" }).where(eq(schools.id, fixture.school.id));
      await processNotifications({ now: new Date("2026-11-28T08:00:00Z"), provider, schoolId: currentSchoolId });
      expect((await reload(fixture, row.id)).status).toBe("SENT");
    });

    it("does not deliver a held notification after reactivation if its day has passed", async () => {
      const fixture = await buildDeliverySchool({ status: "SUSPENDED" });
      const row = await anAttendanceIntent(fixture);
      await fixture.db.update(schools).set({ status: "ACTIVE" }).where(eq(schools.id, fixture.school.id));

      const provider = stubProvider(accept);
      await processNotifications({ now: AFTER_DAY, provider, schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("CANCELLED");
      expect(after.cancelReason).toBe("EXPIRED");
      expect(provider.calls).toHaveLength(0);
    });
  });

  describe("provider availability", () => {
    it("changes nothing when no provider is configured", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);

      const summary = await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider: null, schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(summary.providerUnavailable).toBe(true);
      // Nothing was claimed and no attempt was burned: an unconfigured deployment must not
      // churn the retry counters while it waits for a gateway.
      expect(after.status).toBe("PENDING");
      expect(after.attemptCount).toBe(0);
      expect(summary.claimed).toBe(0);
    });
  });

  describe("claims", () => {
    it("recovers a claim whose worker disappeared, without charging a second attempt", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);

      // Simulate a worker that claimed the row and then died: the row is PROCESSING with a
      // claim mark older than the lease.
      const stale = new Date("2026-11-28T06:00:00Z");
      await fixture.db.update(notificationOutbox).set({
        status: "PROCESSING",
        claimedAt: stale,
        attemptCount: 1,
        updatedAt: stale,
      }).where(eq(notificationOutbox.id, row.id));

      const provider = stubProvider(accept);
      const summary = await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: currentSchoolId });

      expect(summary.recovered).toBe(1);
      const after = await reload(fixture, row.id);
      expect(after.status).toBe("SENT");
      // One attempt for the crashed send, one for the recovery — the crashed one was charged
      // at claim, and recovery itself is not a delivery attempt.
      expect(after.attemptCount).toBe(2);
    });

    it("leaves a live claim alone", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);
      const live = new Date("2026-11-28T07:00:00Z");
      await fixture.db.update(notificationOutbox).set({ status: "PROCESSING", claimedAt: live, attemptCount: 1 })
        .where(eq(notificationOutbox.id, row.id));

      const provider = stubProvider(accept);
      const summary = await processNotifications({ now: new Date("2026-11-28T07:01:00Z"), provider, schoolId: currentSchoolId });

      // Not expired, not recovered, not claimable: a second worker leaves it to its owner.
      expect(summary.recovered).toBe(0);
      expect(summary.claimed).toBe(0);
      expect(provider.calls).toHaveLength(0);
      expect((await reload(fixture, row.id)).status).toBe("PROCESSING");
    });

    it("does not hand the same row to two concurrent ticks", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);

      // Two ticks racing the same queue. `FOR UPDATE SKIP LOCKED` plus the update's own
      // `status = 'PENDING'` predicate means one claims it and the other skips it.
      const provider = stubProvider(accept);
      await Promise.all([
        processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: currentSchoolId }),
        processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: currentSchoolId }),
      ]);

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("SENT");
      expect(after.attemptCount).toBe(1);
      expect(provider.calls).toHaveLength(1);
    });

    it("ignores a stale result once its claim was recovered by another worker", async () => {
      const fixture = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);

      // The provider accepts, but by the time it answers the lease has been recovered by a
      // newer attempt: the row is PROCESSING again under a different claim mark. The stale
      // answer must not overwrite the newer attempt's state.
      const provider = stubProvider(accept, async () => {
        await fixture.db.update(notificationOutbox).set({
          status: "PENDING",
          claimedAt: null,
          attemptCount: 2,
          nextAttemptAt: new Date("2026-11-28T00:00:00Z"),
        }).where(eq(notificationOutbox.id, row.id));
        await fixture.db.update(notificationOutbox).set({
          status: "PROCESSING",
          claimedAt: new Date("2026-11-28T07:00:01Z"),
        }).where(eq(notificationOutbox.id, row.id));
      });

      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: currentSchoolId });

      const after = await reload(fixture, row.id);
      expect(after.status).toBe("PROCESSING");
      expect(after.attemptCount).toBe(2);
    });
  });

  describe("tenant isolation", () => {
    it("processes each school's rows with that school's own recipient and timezone", async () => {
      const alpha = await buildDeliverySchool({ timezone: "Asia/Tehran" });
      const beta = await buildDeliverySchool({ timezone: "UTC" });
      const alphaRow = await anAttendanceIntent(alpha);
      const betaRow = await anActivityIntent(beta);

      const provider = stubProvider(accept);
      // One tick per tenant, the same way an operator would run a scoped pass. A single
      // unscoped tick would prove less: it could deliver both rows without ever asking which
      // school each belonged to.
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: alpha.school.id });
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: beta.school.id });

      expect((await reload(alpha, alphaRow.id)).status).toBe("SENT");
      expect((await reload(beta, betaRow.id)).status).toBe("SENT");
      const byId = new Map(provider.calls.map((call) => [call.notificationId, call]));
      expect(byId.get(alphaRow.id)!.mobile).toBe(alphaRow.recipientMobile);
      expect(byId.get(betaRow.id)!.mobile).toBe(betaRow.recipientMobile);
      expect(alphaRow.recipientMobile).not.toBe(betaRow.recipientMobile);
    });

    it("cancels a row whose guardian link was removed, rather than resolving another school's guardian", async () => {
      const fixture = await buildDeliverySchool();
      const other = await buildDeliverySchool();
      const row = await anAttendanceIntent(fixture);
      await fixture.db.delete(studentGuardians).where(and(
        eq(studentGuardians.schoolId, fixture.school.id),
        eq(studentGuardians.guardianId, fixture.guardian.id),
      ));

      const provider = stubProvider(accept);
      // Both schools are swept: the second one has nothing queued, which is the point — it
      // must not resolve the first school's row or its guardian.
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: fixture.school.id });
      await processNotifications({ now: new Date("2026-11-28T07:00:00Z"), provider, schoolId: other.school.id });

      expect((await reload(fixture, row.id)).cancelReason).toBe("CONSENT_WITHDRAWN");
      // No provider was called at all, so the other school's guardian with a similar
      // relationship was never even a candidate.
      expect(provider.calls).toHaveLength(0);
      expect(other.guardian.id).not.toBe(fixture.guardian.id);
    });
  });
});
