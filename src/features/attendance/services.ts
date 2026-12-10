import "server-only";

import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import { requireSchoolAccess, type ActiveSchoolMembership } from "@/lib/auth/authorization";
import { isOperationalSchool } from "@/features/schools/policy";
import { getDb } from "@/lib/db";
import { addMinutes, formatPersianDateShort, getSchoolBusinessDate, schoolLocalDateTimeToInstant } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";
import {
  schoolAcademicYears,
  attendanceRecords,
  attendanceSessions,
  classrooms,
  guardians,
  notificationOutbox,
  schoolOperatingDays,
  schoolPeriods,
  schoolSettings,
  studentGuardians,
  subjects,
  timetableEntries,
} from "@/lib/db/schema";
import { listEffectiveClassroomStudentsForContext } from "@/features/students/queries";
import { resolveApplicableShift, resolveAttendanceRotationTeacher, resolvePeriodTimes, schoolDayOfWeek } from "@/features/scheduling/week";

import { submitAttendanceSchema, type SubmitAttendanceInput } from "./schema";
import { resolveAttendanceWindow } from "./window";
import { qualifiesForAttendance, windowEnabled, type NotificationRules } from "@/features/notifications/rules";
import { readNotificationRules } from "@/features/notifications/settings-queries";

type AttendanceTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

type AttendanceStatus = SubmitAttendanceInput["records"][number]["status"];

/**
 * Why this occurrence's attendance may not be written now, or null when it may.
 *
 * Two rules answer "is this period submittable", and they are combined here
 * because a caller that applied one and forgot the other would be wrong in a way
 * that is hard to see. The first is the school's operating week: a date the school
 * is closed has no occurrence at all. The second is the occurrence's window —
 * between the bell and the lapse of the grace period, with a School Admin exempt
 * from the deadline because correction is their job (ADR-007).
 *
 * The window itself is `resolveAttendanceWindow`, the same call the attendance
 * page renders its badges from, so a slot the interface draws as submittable is
 * exactly one this function allows, and the two cannot drift apart by being two
 * restatements of one rule.
 */
function occurrenceBlocker(
  context: ActiveSchoolMembership,
  input: {
    operatingDays: readonly number[];
    periodStartAt: Date;
    periodEndAt: Date;
    submissionDeadlineAt: Date;
    hasSession: boolean;
    sessionClosed: boolean;
    now: Date;
  },
): string | null {
  if (input.operatingDays.length === 0) {
    return "روزهای فعالیت مدرسه تنظیم نشده است؛ ابتدا تنظیمات شیفت و روزها را کامل کنید.";
  }
  return resolveAttendanceWindow({
    now: input.now,
    periodStartAt: input.periodStartAt,
    periodEndAt: input.periodEndAt,
    submissionDeadlineAt: input.submissionDeadlineAt,
    hasSession: input.hasSession,
    sessionClosed: input.sessionClosed,
    role: context.role,
  }).blocker;
}


/**
 * The message a family receives about a school day.
 *
 * One line per covered lesson that qualified, so a child absent in the first lesson and
 * late in the second is one message naming both rather than two messages about the same
 * morning. The status words are the register's own.
 */
function attendanceDayMessage(input: {
  studentName: string;
  businessDate: string;
  entries: readonly { ordinal: number; subjectNames: readonly string[]; label: string }[];
}) {
  const parts = input.entries.map((entry) => {
    const subject = entry.subjectNames.length > 0 ? ` (${entry.subjectNames.join(" / ")})` : "";
    return `زنگ ${toPersianDigits(entry.ordinal)}${subject}: ${entry.label}`;
  });
  return `زنگ‌یار: وضعیت حضور ${input.studentName}، تاریخ ${formatPersianDateShort(input.businessDate)} — ${parts.join("؛ ")}`;
}

const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: "حاضر",
  ABSENT: "غایب",
  LATE: "تأخیر",
  EXCUSED: "موجه",
};

/**
 * Queues the day's attendance messages, once, when the last covered lesson is submitted.
 *
 * The product's rule is one message per child per morning, not one per bell. The school
 * chooses how many lessons from the first that message covers (`attendanceNotificationPeriods`,
 * 1–4), and the statuses it cares about; a student qualifies for the day if *any* covered
 * lesson holds a selected status. The message is written when the register for lesson N
 * arrives — the last lesson in the window — because that is the first moment the day is
 * complete enough to judge.
 *
 * Consequences worth stating, because they follow from that choice rather than from a
 * shortcut:
 *
 * - A window longer than the day's lessons never closes, so it notifies nobody. That is the
 *   honest answer to "cover lessons 1 to 4" on a day with three bells.
 * - A register corrected later does not re-message: the key is the day, not the status, so
 *   the same decision cannot produce a second message. Corrections stay audited.
 * - A lesson outside the window produces nothing, because the school asked to be told about
 *   the first N lessons, not about every lesson.
 *
 * A school with no rules row, the group switch off, or no statuses selected writes nothing —
 * the predicates make that a single answer rather than three checks repeated here.
 */
async function queueAttendanceDayNotification(
  tx: AttendanceTransaction,
  context: ActiveSchoolMembership,
  input: {
    classroomId: string;
    businessDate: string;
    windowPeriods: number;
    /** Which enabled window this submission closes; part of the idempotency key. */
    windowLessons: number;
    /** The register just submitted; it is the trigger and the window's last lesson. */
    triggerRecords: readonly (typeof attendanceRecords.$inferSelect)[];
    roster: ReadonlyMap<string, { student: { id: string; firstName: string; lastName: string } }>;
  },
  rules: NotificationRules,
) {
  if (!rules.attendance.enabled || rules.attendance.statuses.size === 0) return;
  if (input.triggerRecords.length === 0) return;

  const dayRows = await tx.select({
    enrollmentId: attendanceRecords.enrollmentId,
    status: attendanceRecords.status,
    ordinal: schoolPeriods.ordinal,
    subjectName: subjects.name,
  }).from(attendanceRecords)
    .innerJoin(attendanceSessions, and(
      eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
      eq(attendanceSessions.schoolId, context.schoolId),
    ))
    .innerJoin(schoolPeriods, and(
      eq(schoolPeriods.id, attendanceSessions.periodId),
      eq(schoolPeriods.schoolId, context.schoolId),
    ))
    // A split period holds two hours and therefore two subjects; the left join keeps the
    // register readable even if the timetable row has since moved, which is why the name is
    // collected rather than assumed.
    .leftJoin(timetableEntries, and(
      eq(timetableEntries.schoolId, context.schoolId),
      eq(timetableEntries.classroomId, attendanceSessions.classroomId),
      eq(timetableEntries.periodId, attendanceSessions.periodId),
      eq(timetableEntries.dayOfWeek, schoolDayOfWeek(input.businessDate)),
      eq(timetableEntries.status, "ACTIVE"),
    ))
    .leftJoin(subjects, and(
      eq(subjects.id, timetableEntries.subjectId),
      eq(subjects.schoolId, context.schoolId),
    ))
    .where(and(
      eq(attendanceRecords.schoolId, context.schoolId),
      eq(attendanceSessions.classroomId, input.classroomId),
      eq(attendanceSessions.businessDate, input.businessDate),
      lte(schoolPeriods.ordinal, input.windowPeriods),
    ));

  // One entry per (enrollment, lesson). The timetable join can yield two rows for a split
  // lesson, so the subjects are collected per ordinate rather than read off each row.
  const byEnrollment = new Map<string, Map<number, { status: AttendanceStatus; subjectNames: Set<string> }>>();
  for (const row of dayRows) {
    const lessons = byEnrollment.get(row.enrollmentId) ?? new Map();
    const lesson = lessons.get(row.ordinal) ?? { status: row.status, subjectNames: new Set<string>() };
    if (row.subjectName) lesson.subjectNames.add(row.subjectName);
    lessons.set(row.ordinal, lesson);
    byEnrollment.set(row.enrollmentId, lessons);
  }

  for (const record of input.triggerRecords) {
    const lessons = byEnrollment.get(record.enrollmentId);
    const rosterStudent = input.roster.get(record.enrollmentId);
    if (!lessons || !rosterStudent) continue;

    const qualifying = [...lessons.entries()]
      .filter(([, lesson]) => rules.attendance.statuses.has(lesson.status))
      .sort(([left], [right]) => left - right);

    // `qualifiesForAttendance` is the shared statement of the same rule the entries above
    // filter for; asking it keeps the answer in one place even though the list is needed here.
    if (!qualifiesForAttendance({
      rules,
      statusesInWindow: qualifying.map(([, lesson]) => lesson.status),
    })) continue;

    const studentName = `${rosterStudent.student.firstName} ${rosterStudent.student.lastName}`;
    const message = attendanceDayMessage({
      studentName,
      businessDate: input.businessDate,
      entries: qualifying.map(([ordinal, lesson]) => ({
        ordinal,
        subjectNames: [...lesson.subjectNames],
        label: ATTENDANCE_STATUS_LABELS[lesson.status],
      })),
    });

    const recipients = await tx.select({ guardian: guardians }).from(studentGuardians)
      .innerJoin(guardians, and(
        eq(guardians.id, studentGuardians.guardianId),
        eq(guardians.schoolId, context.schoolId),
        eq(guardians.status, "ACTIVE"),
      ))
      .where(and(
        eq(studentGuardians.schoolId, context.schoolId),
        eq(studentGuardians.studentId, rosterStudent.student.id),
        eq(studentGuardians.receivesSms, true),
        sql`${guardians.normalizedMobile} is not null`,
      ));

    for (const { guardian } of recipients) {
      if (!guardian.normalizedMobile) continue;
      await tx.insert(notificationOutbox).values({
        schoolId: context.schoolId,
        eventType: "ATTENDANCE",
        // The trigger record, which is the window's last lesson. The row's source is a real
        // register rather than an invented aggregate, and the message describes the day.
        attendanceRecordId: record.id,
        guardianId: guardian.id,
        recipientMobile: guardian.normalizedMobile,
        message,
        policyDecision: true,
        // Keyed by the day, not by the status: one message per child per guardian per school
        // day, so a corrected register cannot produce a second message about the same morning.
        idempotencyKey: `attendance-day:${input.classroomId}:${input.businessDate}:${record.enrollmentId}:${guardian.id}:w${input.windowLessons}`,
      }).onConflictDoNothing({ target: [notificationOutbox.schoolId, notificationOutbox.idempotencyKey] });
    }
  }
}

export async function submitAttendanceForContext(
  context: ActiveSchoolMembership,
  rawInput: SubmitAttendanceInput,
  options: { now?: Date } = {},
) {
  const input = submitAttendanceSchema.parse(rawInput);
  const now = options.now ?? new Date();
  const expectedDate = getSchoolBusinessDate(context.school.timezone, now);
  if (context.role === "TEACHER" && input.businessDate > expectedDate) {
    throw new Error("Teachers cannot record attendance for a future date.");
  }

  return getDb().transaction(async (tx) => {
    // The period's hours are read together, because the register is for the period
    // and the responsible teacher is a property of the two of them: one teacher
    // owns the whole period whichever week it is theirs, and a split period hands
    // between its two teachers. Reading only one hour could not tell a split period
    // from a single-teacher one.
    //
    // The rows are read without filtering on the submitted date's weekday, so the
    // refusals below can be ordered the way they read: whether the period exists at
    // all, then whether the school is open that day, then whether the period is
    // scheduled on it. Filtering by weekday here would collapse the first and third
    // into one "not found", which is the least useful of the three answers. The
    // weekday is applied in memory immediately afterwards, once the "does it exist"
    // question has been answered and before anything else is decided from the rows.
    const rows = await tx.select({
      entry: timetableEntries,
      period: schoolPeriods,
      classroom: classrooms,
      academicYear: schoolAcademicYears,
    }).from(timetableEntries)
      .innerJoin(schoolPeriods, and(
        eq(schoolPeriods.id, timetableEntries.periodId),
        eq(schoolPeriods.schoolId, context.schoolId),
      ))
      .innerJoin(classrooms, and(eq(classrooms.id, timetableEntries.classroomId), eq(classrooms.schoolId, context.schoolId)))
      .innerJoin(schoolAcademicYears, and(eq(schoolAcademicYears.id, timetableEntries.academicYearId), eq(schoolAcademicYears.schoolId, context.schoolId)))
      .where(and(
        eq(timetableEntries.classroomId, input.classroomId),
        eq(timetableEntries.periodId, input.periodId),
        eq(timetableEntries.schoolId, context.schoolId),
        eq(timetableEntries.status, "ACTIVE"),
      ))
      .orderBy(asc(timetableEntries.hourIndex));
    // Any row answers "does this period exist here at all": they all name the same
    // period, classroom, and year, which are the three facts read off them below.
    const [anyRow] = rows;
    if (!anyRow) throw new Error("زنگ انتخاب‌شده برای این مدرسه در دسترس نیست.");

    const row = { classroom: anyRow.classroom, academicYear: anyRow.academicYear, period: anyRow.period };
    if (row.classroom.status !== "ACTIVE" || row.academicYear.status === "CLOSED") {
      throw new Error("کلاس یا سال تحصیلی انتخاب‌شده برای ثبت حضور در دسترس نیست.");
    }
    if (input.businessDate < row.academicYear.originalStartDate || input.businessDate >= row.academicYear.originalEndDate) {
      throw new Error("تاریخ ثبت حضور در بازه سال تحصیلی نیست.");
    }
    const operatingDays = await tx.select({ dayOfWeek: schoolOperatingDays.dayOfWeek }).from(schoolOperatingDays)
      .where(eq(schoolOperatingDays.schoolId, context.schoolId));
    const operatingDayList = operatingDays.map((day) => day.dayOfWeek);
    const submittedDayOfWeek = schoolDayOfWeek(input.businessDate);

    // The hours of the period *on the day being registered*. A period can be
    // scheduled on more than one weekday — a class that meets twice a week holds two
    // sets of rows for the same period id — so the rows read above, which are ordered
    // by hour alone, mix the weekdays together and their first row can belong to
    // another day. Narrowing to the submitted weekday before anything is decided from
    // them is what keeps "does this period meet today" a real question and stops the
    // weekday check below from comparing the date against a row for a different day.
    const dayRows = rows.filter((entryRow) => entryRow.entry.dayOfWeek === submittedDayOfWeek);

    // The operating week is checked before the period's own weekday: "the school is
    // closed that day" is the fact that explains the refusal, and reporting a
    // weekday mismatch instead would send the admin looking at the timetable for a
    // problem that is really in the school's calendar.
    if (!operatingDayList.includes(submittedDayOfWeek)) {
      throw new Error("این تاریخ در روزهای فعالیت مدرسه نیست.");
    }

    // The period must actually meet on the date's weekday, or a Tuesday's register
    // could be written into a Thursday's period.
    if (dayRows.length === 0) {
      throw new Error("این زنگ در روز انتخاب‌شده برگزار نمی‌شود.");
    }

    const [settings] = await tx.select().from(schoolSettings).where(eq(schoolSettings.schoolId, context.schoolId)).limit(1);
    // The shift the school is actually in on this date, resolved from the
    // configuration and the rotation anchor rather than assumed.
    const applicableShiftValue = resolveApplicableShift(input.businessDate, {
      shiftType: settings?.shiftType ?? "MORNING",
      rotationBaseDate: settings?.rotationBaseDate ?? null,
    });

    // Who owes this period this week, judged from the day's own hours rather than
    // from the whole week's: a period split on Saturday need not be split on
    // Wednesday, so the pair that alternates is a property of the day.
    const teacherIds = [...new Set(dayRows.map((entryRow) => entryRow.entry.teacherMembershipId))];
    const rotates = teacherIds.length === 2;
    const responsibleTeacherId = resolveAttendanceRotationTeacher(
      rotates ? { baseTeacherMembershipId: teacherIds[0], partnerTeacherMembershipId: teacherIds[1] } : null,
      row.academicYear.originalStartDate,
      input.businessDate,
    ) ?? teacherIds[0];
    // A teacher may submit only the week the rotation names them for. The other
    // teacher in a split period is refused while it is not their week, which is
    // what makes the alternation a rule rather than a convention.
    if (context.role === "TEACHER" && responsibleTeacherId !== context.membershipId) {
      throw new Error(rotates
        ? "این زنگ در این هفته به شما تخصیص نیافته است؛ ثبت حضور آن با دبیر مسئول همین هفته است."
        : "این زنگ به شما تخصیص نیافته است.");
    }
    const teacherMembershipId = responsibleTeacherId;

    // The deadline is measured from the end of the period *in the shift this date
    // falls in*: a rotating school's afternoon period can end at a different time
    // from its morning one, and a late register must not be judged against the other
    // shift's clock. The grace period is applied after that actual end time.
    const periodTimes = resolvePeriodTimes(row.period, applicableShiftValue);
    const periodStartAt = schoolLocalDateTimeToInstant(input.businessDate, periodTimes.startTime, context.school.timezone);
    const periodEndAt = schoolLocalDateTimeToInstant(input.businessDate, periodTimes.endTime, context.school.timezone);
    const submissionDeadlineAt = addMinutes(periodEndAt, settings?.attendanceSubmissionMinutes ?? 0);
    // Whether this occurrence already has a register is read before the window is
    // judged, because it is what distinguishes inventing a register from correcting
    // one — and a correction is refused with a sentence about editing, not about a
    // first submission.
    const [existingSession] = await tx.select({ id: attendanceSessions.id, status: attendanceSessions.status }).from(attendanceSessions).where(and(
      eq(attendanceSessions.schoolId, context.schoolId),
      eq(attendanceSessions.classroomId, row.classroom.id),
      eq(attendanceSessions.periodId, row.period.id),
      eq(attendanceSessions.businessDate, input.businessDate),
    )).limit(1);
    const blocker = occurrenceBlocker(context, {
      operatingDays: operatingDayList,
      periodStartAt,
      periodEndAt,
      submissionDeadlineAt,
      hasSession: Boolean(existingSession),
      sessionClosed: existingSession?.status === "CLOSED",
      now,
    });
    if (blocker) throw new Error(blocker);

    const [session] = await tx.insert(attendanceSessions).values({
      schoolId: context.schoolId,
      classroomId: row.classroom.id,
      academicYearId: row.academicYear.id,
      businessDate: input.businessDate,
      periodId: row.period.id,
      teacherMembershipId,
      applicableShift: applicableShiftValue,
      createdByMembershipId: context.membershipId,
      submissionDeadlineAt,
    }).onConflictDoUpdate({
      // A retry of the same occurrence reuses its session. The responsible teacher
      // follows the week rather than the row, so it is rewritten too — a submission
      // in a later week is that week's teacher's, not the first one's.
      target: [attendanceSessions.schoolId, attendanceSessions.classroomId, attendanceSessions.periodId, attendanceSessions.businessDate],
      set: { teacherMembershipId, submissionDeadlineAt, updatedAt: new Date() },
    }).returning();
    if (!session) throw new Error("ثبت جلسه حضور و غیاب انجام نشد.");

    const roster = await listEffectiveClassroomStudentsForContext(
      context,
      { classroomId: row.classroom.id, businessDate: input.businessDate },
      tx,
    );
    const rosterByEnrollment = new Map(roster.map((item) => [item.enrollment.id, item]));
    if (input.records.some((record) => !rosterByEnrollment.has(record.enrollmentId))) {
      throw new Error("فهرست حضور شامل دانش‌آموزی خارج از کلاس مؤثر است.");
    }

    const existing = await tx.select().from(attendanceRecords).where(and(
      eq(attendanceRecords.schoolId, context.schoolId),
      eq(attendanceRecords.attendanceSessionId, session.id),
      inArray(attendanceRecords.enrollmentId, input.records.map((record) => record.enrollmentId)),
    ));
    const existingByEnrollment = new Map(existing.map((record) => [record.enrollmentId, record]));
    // Shaped as the client's own view of a saved row rather than the raw columns:
    // the interface needs the admin-edit pair and nothing else it does not already
    // have, and naming the fields here keeps that contract explicit instead of
    // letting whatever the table grows next leak to the browser.
    const saved: SubmitAttendanceResult["records"] = [];
    for (const record of input.records) {
      const previous = existingByEnrollment.get(record.enrollmentId);
      // A School Admin changing a status that is already on record is the edit the
      // interface has to disclose; the same admin taking a register nobody has taken
      // is a first submission, not an edit, and is not tagged as one.
      const isAdminEdit = context.role === "SCHOOL_ADMIN"
        && previous !== undefined
        && previous.status !== record.status;
      // Stamped once and never rewritten, so the tag answers "has the office ever
      // changed this" and keeps an answer that stays true through any number of
      // later edits — by the same admin or by the teacher. The ordered history of
      // every change is the audit log's job, not this record's.
      const stampAdminEdit = isAdminEdit && previous.adminEditedAt === null;

      const [savedRecord] = await tx.insert(attendanceRecords).values({
        schoolId: context.schoolId,
        attendanceSessionId: session.id,
        enrollmentId: record.enrollmentId,
        classroomId: row.classroom.id,
        status: record.status,
        recordedByMembershipId: context.membershipId,
        // A row that did not exist until now was not edited by anyone, so it starts
        // untagged; the tag is only ever set on a conflicting update below.
        adminEditedAt: null,
        adminEditedByMembershipId: null,
      }).onConflictDoUpdate({
        target: [attendanceRecords.schoolId, attendanceRecords.attendanceSessionId, attendanceRecords.enrollmentId],
        // `recordedByMembershipId` is deliberately absent from the update: it names
        // whoever took the register, and a correction — especially an admin's — must
        // not erase the fact that the teacher submitted it. `adminEditedAt` is only
        // in the update when this is the *first* admin edit, so the pair keeps the
        // original administrator and timestamp rather than the most recent one.
        set: {
          status: record.status,
          updatedAt: new Date(),
          ...(stampAdminEdit ? { adminEditedAt: new Date(), adminEditedByMembershipId: context.membershipId } : {}),
        },
      }).returning();
      saved.push({
        enrollmentId: savedRecord.enrollmentId,
        status: savedRecord.status,
        adminEditedAt: savedRecord.adminEditedAt?.toISOString() ?? null,
      });
      // A first submission is audited too. Before this, only a *change* to an existing
      // record wrote an event, so "the register was taken" — the one fact the
      // dashboard's activity feed needs — left no trace anywhere, and a feed built from
      // the log could only ever report corrections. A re-submission in which a
      // student's status did not change writes nothing, because nothing changed.
      if (!previous || previous.status !== record.status) {
        await writeAuditEvent(tx, {
          schoolId: context.schoolId,
          actorUserId: context.userId,
          actorMembershipId: context.membershipId,
          action: !previous
            ? "ATTENDANCE_SUBMITTED"
            : isAdminEdit
              ? "ATTENDANCE_CORRECTED_BY_ADMIN"
              : "ATTENDANCE_CORRECTED",
          entityType: "ATTENDANCE_RECORD",
          entityId: savedRecord.id,
          metadata: {
            // Absent on a first submission, which is what makes the three actions
            // distinguishable in the log rather than told apart by a null.
            previousStatus: previous?.status ?? null,
            status: record.status,
            businessDate: input.businessDate,
            periodId: row.period.id,
            periodOrdinal: row.period.ordinal,
            // The teacher the register belonged to, so the trail still says whose
            // submission was overridden after `recordedByMembershipId` stops being
            // the last writer.
            recordedByMembershipId: previous?.recordedByMembershipId ?? savedRecord.recordedByMembershipId,
          },
        });
      }
      const rosterStudent = rosterByEnrollment.get(record.enrollmentId);
      if (!rosterStudent) throw new Error("دانش‌آموز حضور در فهرست مؤثر کلاس نیست.");
    }

    // One decision per enabled window, made when that window's last lesson is submitted.
    // A school may want a message after the first lesson and another at the end of the
    // fourth, so the windows are a set rather than one count; each closes on its own lesson
    // and writes its own message, keyed by the window so the two never collide. Read inside
    // the transaction so the rules are the ones in force at this submission: a settings save
    // that lands mid-request cannot split the difference.
    const rules = await readNotificationRules(context.schoolId, tx);
    if (windowEnabled(rules, row.period.ordinal)) {
      const savedRecords = await tx.select().from(attendanceRecords).where(and(
        eq(attendanceRecords.schoolId, context.schoolId),
        eq(attendanceRecords.attendanceSessionId, session.id),
        inArray(attendanceRecords.enrollmentId, input.records.map((record) => record.enrollmentId)),
      ));
      await queueAttendanceDayNotification(
        tx,
        context,
        {
          classroomId: row.classroom.id,
          businessDate: input.businessDate,
          windowPeriods: row.period.ordinal,
          windowLessons: row.period.ordinal,
          triggerRecords: savedRecords,
          roster: rosterByEnrollment,
        },
        rules,
      );
    }
    return { records: saved, sessionId: session.id, recordedCount: saved.length };
  });
}

/**
 * What the client learns about a save, and nothing more.
 *
 * The register is updated from this rather than from a reload, so the interface can
 * fold the server's answer — the statuses it actually stored, and whether this save
 * was the administrator edit that should raise the disclosure tag — into the rows it
 * is already showing. Returning the whole session row would carry columns the page
 * never reads across the boundary for no reason.
 */
export type SubmitAttendanceResult = {
  records: { enrollmentId: string; status: AttendanceStatus; adminEditedAt: string | null }[];
  sessionId: string;
  recordedCount: number;
};

export async function submitAttendance(options: { headers: Headers; input: SubmitAttendanceInput }) {
  const context = await requireSchoolAccess({ headers: options.headers, roles: ["SCHOOL_ADMIN", "TEACHER"] });
  // Recording attendance is an operational write. A suspended or archived school stays
  // readable — its registers, students, and reports remain — but nothing new is written,
  // which is the read-only half of the school lifecycle.
  if (!isOperationalSchool(context.school.status)) throw new Error("مدرسه در وضعیت عملیاتی نیست و ثبت حضور و غیاب در آن مجاز نیست.");
  return submitAttendanceForContext(context, options.input);
}
