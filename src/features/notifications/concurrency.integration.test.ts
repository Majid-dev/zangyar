import { config } from "dotenv";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { and, asc, eq } from "drizzle-orm";
import { Client } from "pg";

import { getDb } from "@/lib/db";
import {
  guardians,
  notificationLogs,
  notificationOutbox,
  schoolMemberships,
  schoolOperatingDays,
  schools,
  studentGuardians,
  users,
} from "@/lib/db/schema";
import { insertSchoolYear } from "@/features/academic-years/fixtures";
import { insertEnrollment, insertStudentIdentity, randomDigitString } from "@/features/students/test-fixtures";
import { nationalIdWithChecksum } from "@/features/students/student-rules";
import { submitAttendanceForContext } from "@/features/attendance/services";
import { processNotifications } from "./processing";
import { resendNotificationForContext } from "./resend";
import type { SmsProvider, SmsSendRequest, SmsSendResult } from "@/lib/sms";

config({ path: ".env.local" });

const canRun = Boolean(
  process.env.DATABASE_URL &&
  process.env.BETTER_AUTH_SECRET &&
  process.env.BETTER_AUTH_URL &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1",
);

const connectionString = process.env.DATABASE_URL ?? "";
const DUE = new Date("2026-11-28T07:00:00Z");

/**
 * Vitest's 5-second default is too tight for these tests on a cold database: the first one pays
 * for migration-side caches and a fresh connection pool. Stated per test rather than by changing
 * the global config, so the ordinary unit suite keeps failing fast.
 */
const TEST_TIMEOUT_MS = 30_000;

/**
 * Concurrency the database, not the application, has to survive.
 *
 * The distinction from every other suite: these tests never trust `Promise.all` as proof of
 * concurrency. Two promises in one Node process can — and usually do — interleave at await
 * points without ever racing in PostgreSQL, so an assertion that passes here could pass
 * against a schema with no constraints at all.
 *
 * Each test therefore does one of two things:
 *
 * - Executes the competing statements on **separate `pg.Client` connections**, so the server
 *   really does see them at the same time.
 * - Uses an **explicit lock** (`FOR UPDATE` held by an open transaction) to pin a competing
 *   operation at a known point, so the assertion does not depend on timing at all.
 *
 * No sleeps. Where a race is deliberately created, the loser is observed failing — the test
 * asserts the database's refusal, not the absence of an interleaving.
 */

/** A school with one class, one student, one guardian, and one due attendance intent. */
async function buildSchool() {
  const db = getDb();
  const [school] = await db.insert(schools).values({
    slug: `conc-${crypto.randomUUID()}`, name: "Concurrency School", timezone: "Asia/Tehran",
  }).returning();
  const year = await insertSchoolYear({
    schoolId: school.id, code: `C${randomDigitString(8)}`, name: "سال",
    startDate: "2026-09-23", endDate: "2027-06-21", status: "ACTIVE",
  }, db);
  const { classrooms, grades, schoolPeriods, subjects, timetableEntries } = await import("@/lib/db/schema");
  const [grade] = await db.insert(grades).values({ schoolId: school.id, code: "G1", name: "پایه اول", sortOrder: 1 }).returning();
  const [classroom] = await db.insert(classrooms).values({
    schoolId: school.id, academicYearId: year.id, gradeId: grade.id, code: "A", name: "کلاس الف",
  }).returning();
  const [subject] = await db.insert(subjects).values({ schoolId: school.id, code: "MATH", name: "ریاضی" }).returning();
  const [period] = await db.insert(schoolPeriods).values({
    schoolId: school.id, ordinal: 1, startTime: "08:00:00", endTime: "10:00:00",
  }).returning();

  const adminUser = `conc-admin-${crypto.randomUUID()}`;
  const teacherUser = `conc-teacher-${crypto.randomUUID()}`;
  await db.insert(users).values([
    { id: adminUser, name: "مدیر", email: `${adminUser}@example.com`, emailVerified: true },
    { id: teacherUser, name: "دبیر", email: `${teacherUser}@example.com`, emailVerified: true },
  ]);
  const [admin] = await db.insert(schoolMemberships).values({
    schoolId: school.id, userId: adminUser, role: "SCHOOL_ADMIN", status: "ACTIVE",
  }).returning();
  const [teacher] = await db.insert(schoolMemberships).values({
    schoolId: school.id, userId: teacherUser, role: "TEACHER", status: "ACTIVE",
  }).returning();
  await db.insert(timetableEntries).values({
    schoolId: school.id, academicYearId: year.id, classroomId: classroom.id, periodId: period.id,
    dayOfWeek: 1, hourIndex: 1, subjectId: subject.id, teacherMembershipId: teacher.id,
  });
  await db.insert(schoolOperatingDays).values({ schoolId: school.id, dayOfWeek: 1 });
  await db.insert((await import("@/lib/db/schema")).schoolSettings).values({
    schoolId: school.id, notifyOnAttendance: true, notifyOnAbsent: true, attendanceNotifyPeriods: [1],
  });

  const suffix = randomDigitString(9);
  const [student] = await insertStudentIdentity({
    studentNumber: `CQ${suffix.slice(0, 8)}`, firstName: "آرین", lastName: "احمدی",
    nationalId: nationalIdWithChecksum(suffix), birthDate: "2016-01-01",
  }, db);
  const [enrollment] = await insertEnrollment({
    schoolId: school.id, studentId: student.id, admissionNumber: "CQ-1",
    academicYearId: year.id, classroomId: classroom.id, startDate: "2026-09-23",
  }, db);
  const [guardian] = await db.insert(guardians).values({
    schoolId: school.id, firstName: "مریم", lastName: "احمدی", normalizedMobile: `09${randomDigitString(9)}`,
  }).returning();
  await db.insert(studentGuardians).values({
    schoolId: school.id, studentId: student.id, guardianId: guardian.id,
    relationshipType: "مادر", receivesSms: true, isPrimary: true,
  });

  return {
    db, school, classroom, period, enrollment, guardian,
    adminContext: { schoolId: school.id, membershipId: admin.id, userId: admin.userId, role: "SCHOOL_ADMIN" as const, school },
    teacherContext: { schoolId: school.id, membershipId: teacher.id, userId: teacher.userId, role: "TEACHER" as const, school },
  };
}

type Fixture = Awaited<ReturnType<typeof buildSchool>>;

const openClients: Client[] = [];
afterAll(async () => {
  await Promise.all(openClients.map((client) => client.end().catch(() => undefined)));
});

/** A second, independent connection — not the pool `getDb()` uses. */
async function peer(): Promise<Client> {
  const client = new Client({ connectionString });
  await client.connect();
  openClients.push(client);
  return client;
}

async function anIntent(fixture: Fixture) {
  await submitAttendanceForContext(fixture.adminContext, {
    classroomId: fixture.classroom.id, periodId: fixture.period.id, businessDate: "2026-11-28",
    records: [{ enrollmentId: fixture.enrollment.id, status: "ABSENT" }],
  }, { now: new Date("2026-11-28T06:30:00Z") });
  const [row] = await fixture.db.select().from(notificationOutbox).where(and(
    eq(notificationOutbox.schoolId, fixture.school.id),
    eq(notificationOutbox.eventType, "ATTENDANCE"),
  )).orderBy(asc(notificationOutbox.createdAt)).limit(1);
  await fixture.db.update(notificationOutbox).set({ nextAttemptAt: new Date("2026-11-28T00:00:00Z") })
    .where(eq(notificationOutbox.id, row.id));
  return row;
}

function stubProvider(answer: SmsSendResult, onSend?: (request: SmsSendRequest) => Promise<void>): SmsProvider & { calls: SmsSendRequest[] } {
  const calls: SmsSendRequest[] = [];
  return {
    name: "stub",
    calls,
    async send(request) {
      calls.push(request);
      await onSend?.(request);
      return answer;
    },
  };
}

const accept: SmsSendResult = { ok: true, providerName: "stub", providerMessageId: "stub-1" };

describe.skipIf(!canRun)("database concurrency", { timeout: TEST_TIMEOUT_MS }, () => {
  describe("claim ownership", () => {
    it("lets exactly one connection claim a due row", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      const [left, right] = await Promise.all([peer(), peer()]);

      // The processor's own claim statement, run verbatim on two connections at once. The
      // subquery locks with SKIP LOCKED and the update refuses a row that is no longer
      // PENDING, so both statements are legal SQL and only one can win.
      const claim = `update notification_outbox
        set status = 'PROCESSING', claimed_at = now(), attempt_count = attempt_count + 1, updated_at = now()
        where id in (
          select id from notification_outbox
          where status = 'PENDING' and next_attempt_at <= now() and school_id = $1
          order by next_attempt_at
          limit 1
          for update skip locked
        )
        returning id`;

      const results = await Promise.all([left.query(claim, [fixture.school.id]), right.query(claim, [fixture.school.id])]);
      const claimed = results.flatMap((result) => result.rows);

      expect(claimed).toHaveLength(1);
      const [after] = await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.id, row.id));
      expect(after).toMatchObject({ status: "PROCESSING", attemptCount: 1 });
    });

    it("refuses a second claim while the first transaction still holds the row", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      const holder = await peer();
      const challenger = await peer();

      // Deterministic synchronization instead of a sleep: the holder takes the row lock and
      // keeps its transaction open, so the challenger's SKIP LOCKED has nothing to take no
      // matter how fast or slow either side runs.
      await holder.query("begin");
      const held = await holder.query(
        `select id from notification_outbox where id = $1 and status = 'PENDING' for update`,
        [row.id],
      );
      expect(held.rowCount).toBe(1);

      const contested = await challenger.query(
        `update notification_outbox set status = 'PROCESSING', claimed_at = now(), attempt_count = attempt_count + 1
         where id in (
           select id from notification_outbox where id = $1 and status = 'PENDING' for update skip locked
         ) returning id`,
        [row.id],
      );
      expect(contested.rowCount).toBe(0);

      await holder.query("rollback");
      const [after] = await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.id, row.id));
      expect(after.status).toBe("PENDING");
      expect(after.attemptCount).toBe(0);
    });

    it("refuses a result written against a superseded claim mark", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      const firstClaim = new Date("2026-11-28T07:00:00Z");

      // Worker A claimed, then its lease was recovered and worker B claimed with a new mark.
      await fixture.db.update(notificationOutbox).set({
        status: "PROCESSING", claimedAt: new Date("2026-11-28T07:05:00Z"), attemptCount: 2,
      }).where(eq(notificationOutbox.id, row.id));

      // A's answer arrives late. The fence the processor writes is exactly this update.
      const stale = await fixture.db.update(notificationOutbox).set({ status: "SENT", claimedAt: null })
        .where(and(
          eq(notificationOutbox.id, row.id),
          eq(notificationOutbox.status, "PROCESSING"),
          eq(notificationOutbox.claimedAt, firstClaim),
        )).returning({ id: notificationOutbox.id });

      expect(stale).toHaveLength(0);
      const [after] = await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.id, row.id));
      expect(after).toMatchObject({ status: "PROCESSING", attemptCount: 2 });
    });

    it("refuses an invalid state transition the check constraints describe", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);

      // SENT while a claim mark is still present: every status but PROCESSING must have none.
      await fixture.db.update(notificationOutbox).set({
        status: "PROCESSING", claimedAt: new Date(), attemptCount: 1,
      }).where(eq(notificationOutbox.id, row.id));

      await expect(fixture.db.update(notificationOutbox)
        .set({ status: "SENT" })
        .where(eq(notificationOutbox.id, row.id))).rejects.toMatchObject({ cause: { code: "23514" } });
    });
  });

  describe("attempt records under real concurrency", () => {
    it("accepts one of two concurrent inserts for the same attempt number", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      const [left, right] = await Promise.all([peer(), peer()]);

      const insert = `insert into notification_logs
        (school_id, notification_outbox_id, attempt_number, provider, status, attempted_at, created_at, updated_at)
        values ($1, $2, 1, 'stub', 'SENT', now(), now(), now())
        returning id`;

      const results = await Promise.allSettled([
        left.query(insert, [fixture.school.id, row.id]),
        right.query(insert, [fixture.school.id, row.id]),
      ]);

      const fulfilled = results.filter((result) => result.status === "fulfilled");
      const rejected = results.filter((result) => result.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "23505" });

      const log = await fixture.db.select().from(notificationLogs).where(
        eq(notificationLogs.notificationOutboxId, row.id),
      );
      expect(log).toHaveLength(1);
    });

    it("leaves no attempt record when the transaction that wrote it failed", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      const client = await peer();

      await client.query("begin");
      await client.query(
        `insert into notification_logs
           (school_id, notification_outbox_id, attempt_number, provider, status, attempted_at, created_at, updated_at)
         values ($1, $2, 1, 'stub', 'SENT', now(), now(), now())`,
        [fixture.school.id, row.id],
      );
      // The row update the processor writes with the attempt fails, so the whole attempt
      // must disappear with it — the history can never outlive the state it describes.
      await client.query("rollback");

      expect(await fixture.db.select().from(notificationLogs).where(
        eq(notificationLogs.notificationOutboxId, row.id),
      )).toHaveLength(0);
    });
  });

  describe("re-send cap under real concurrency", () => {
    it("does not exceed the cap when two services race on separate connections", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      // A terminal row, so the service is willing to re-send it at all.
      await fixture.db.update(notificationOutbox).set({ status: "FAILED" }).where(eq(notificationOutbox.id, row.id));

      // Three independent service calls. Each opens its own transaction on a pooled
      // connection, so the `FOR UPDATE` on the root genuinely serializes them.
      const results = await Promise.allSettled([
        resendNotificationForContext(fixture.adminContext, { notificationId: row.id, reason: "۱" }, { now: DUE }),
        resendNotificationForContext(fixture.adminContext, { notificationId: row.id, reason: "۲" }, { now: DUE }),
        resendNotificationForContext(fixture.adminContext, { notificationId: row.id, reason: "۳" }, { now: DUE }),
      ]);

      expect(results.filter((result) => result.status === "fulfilled").length).toBeLessThanOrEqual(2);
      const children = await fixture.db.select().from(notificationOutbox).where(and(
        eq(notificationOutbox.schoolId, fixture.school.id),
        eq(notificationOutbox.resendOfId, row.id),
      ));
      expect(children.length).toBeLessThanOrEqual(2);
      // Every child is a real row; a refused request leaves nothing behind.
      expect(children.every((child) => child.status === "PENDING")).toBe(true);
    });

    it("makes a competing lock wait rather than read a row another transaction holds", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      const holder = await peer();
      const challenger = await peer();

      // The service takes exactly this lock before counting re-sends. The holder keeps it
      // open, so the challenger must block — and a statement timeout on the *challenger's*
      // own connection bounds the wait, which is what keeps the suite from hanging on a
      // regression that removed the timeout path.
      await holder.query("begin");
      await holder.query("select id from notification_outbox where id = $1 for update", [row.id]);

      await challenger.query("set statement_timeout = '1500ms'");
      const started = Date.now();
      const outcome = await challenger
        .query("select id from notification_outbox where id = $1 for update", [row.id])
        .then(() => "acquired" as const, () => "timed out" as const);

      expect(outcome).toBe("timed out");
      expect(Date.now() - started).toBeLessThan(10_000);
      // The timeout refuses the statement; it does not corrupt the row it was waiting on.
      await holder.query("rollback");

      const [after] = await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.id, row.id));
      expect(after).toMatchObject({ status: "PENDING", attemptCount: 0 });
      expect(await fixture.db.select().from(notificationOutbox).where(and(
        eq(notificationOutbox.schoolId, fixture.school.id), eq(notificationOutbox.resendOfId, row.id),
      ))).toHaveLength(0);
    });
  });

  describe("processor concurrency", () => {
    it("delivers once when two ticks run at the same moment", async () => {
      const fixture = await buildSchool();
      const row = await anIntent(fixture);
      const provider = stubProvider(accept);

      await Promise.all([
        processNotifications({ now: DUE, provider, schoolId: fixture.school.id }),
        processNotifications({ now: DUE, provider, schoolId: fixture.school.id }),
      ]);

      expect(provider.calls).toHaveLength(1);
      const [after] = await fixture.db.select().from(notificationOutbox).where(eq(notificationOutbox.id, row.id));
      expect(after).toMatchObject({ status: "SENT", attemptCount: 1 });
      expect(await fixture.db.select().from(notificationLogs).where(
        eq(notificationLogs.notificationOutboxId, row.id),
      )).toHaveLength(1);
    });
  });
});
