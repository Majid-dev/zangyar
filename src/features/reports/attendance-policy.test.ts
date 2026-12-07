import { describe, expect, it } from "vitest";

import {
  ATTENDANCE_REPORT_STATUS_LABELS,
  ATTENDANCE_REPORT_STATUSES,
  addAttendanceStatus,
  attendancePercentage,
  dataCompletenessPercentage,
  decidingCount,
  emptyAttendanceCounts,
  occurrenceTally,
  presentEquivalentCount,
  punctualCount,
  punctualPercentage,
  type AttendanceReportStatus,
  type AttendanceStatusCounts,
} from "./attendance-policy";

/** Builds counts from the shape the acceptance scenarios are written in. */
function countsOf(entries: Partial<Record<AttendanceReportStatus, number>>): AttendanceStatusCounts {
  const counts = emptyAttendanceCounts();
  for (const [status, value] of Object.entries(entries)) {
    for (let index = 0; index < (value ?? 0); index += 1) addAttendanceStatus(counts, status as AttendanceReportStatus);
  }
  return counts;
}

describe("attendance percentage", () => {
  it("counts late as attended and excludes excused and unrecorded", () => {
    const counts = countsOf({ PRESENT: 30, LATE: 4, ABSENT: 3, EXCUSED: 2 });
    // (30 + 4) / (30 + 4 + 3) — the two excused absences are not in either side.
    expect(decidingCount(counts)).toBe(37);
    expect(attendancePercentage(counts)).toBe(91.9);
  });

  it("does not count an excused absence against the student", () => {
    const counts = countsOf({ PRESENT: 20, EXCUSED: 5 });
    expect(attendancePercentage(counts)).toBe(100);
  });

  it("reaches zero when every deciding period was an unexcused absence", () => {
    expect(attendancePercentage(countsOf({ ABSENT: 10 }))).toBe(0);
  });

  it("reports no percentage at all when nothing was recorded", () => {
    // Null, not zero: zero would claim everybody was absent.
    expect(attendancePercentage(emptyAttendanceCounts())).toBeNull();
  });

  it("reports no percentage when the only records are excused", () => {
    // Nothing about the student's attendance was decided, so there is no ratio to report.
    expect(attendancePercentage(countsOf({ EXCUSED: 4 }))).toBeNull();
  });

  it("rounds to one decimal place", () => {
    // 2/3 = 66.666… → 66.7
    expect(attendancePercentage(countsOf({ PRESENT: 2, ABSENT: 1 }))).toBe(66.7);
  });

  it("reaches 100 when every deciding entry was attended, late included", () => {
    expect(attendancePercentage(countsOf({ PRESENT: 5, LATE: 2 }))).toBe(100);
  });
});

describe("punctual percentage", () => {
  it("counts a late arrival as attendance but not as punctuality", () => {
    const counts = countsOf({ PRESENT: 30, LATE: 4, ABSENT: 3, EXCUSED: 2 });
    // 30 / (30 + 4): absences of either kind are outside the question.
    expect(punctualCount(counts)).toBe(30);
    expect(punctualPercentage(counts)).toBe(88.2);
  });

  it("is zero when every attended period was late", () => {
    expect(punctualPercentage(countsOf({ LATE: 10 }))).toBe(0);
  });

  it("is unavailable when nothing was attended", () => {
    expect(punctualPercentage(countsOf({ ABSENT: 10 }))).toBeNull();
    expect(punctualPercentage(countsOf({ EXCUSED: 10 }))).toBeNull();
    expect(punctualPercentage(emptyAttendanceCounts())).toBeNull();
  });

  it("is 100 when every attended period was on time", () => {
    expect(punctualPercentage(countsOf({ PRESENT: 30, EXCUSED: 2, ABSENT: 1 }))).toBe(100);
  });
});

describe("present-equivalent and punctual counts", () => {
  it("treats present and late as attended, punctuality as present only", () => {
    const counts = countsOf({ PRESENT: 3, LATE: 2, ABSENT: 1, EXCUSED: 1 });
    expect(presentEquivalentCount(counts)).toBe(5);
    expect(punctualCount(counts)).toBe(3);
    expect(decidingCount(counts)).toBe(6);
  });
});

describe("data completeness", () => {
  it("is recorded over scheduled", () => {
    expect(dataCompletenessPercentage(7, 10)).toBe(70);
  });

  it("is unavailable when nothing was scheduled", () => {
    expect(dataCompletenessPercentage(0, 0)).toBeNull();
  });

  it("never exceeds 100 when more registers exist than the current timetable lists", () => {
    // A register can exist for an occurrence the timetable has since dropped.
    expect(dataCompletenessPercentage(5, 3)).toBe(100);
  });

  it("is zero when nothing was recorded against a real schedule", () => {
    expect(dataCompletenessPercentage(0, 10)).toBe(0);
  });
});

describe("status vocabulary", () => {
  it("labels every status", () => {
    for (const status of ATTENDANCE_REPORT_STATUSES) {
      expect(ATTENDANCE_REPORT_STATUS_LABELS[status]).toMatch(/[؀-ۿ]/);
    }
    expect(ATTENDANCE_REPORT_STATUSES).toEqual(["PRESENT", "ABSENT", "LATE", "EXCUSED"]);
  });
});

describe("occurrence tally", () => {
  it("keeps unrecorded separate from recorded", () => {
    expect(occurrenceTally(10, 7)).toEqual({ scheduled: 10, recorded: 7, unrecorded: 3 });
  });

  it("never reports a negative unrecorded count", () => {
    // A register can exist for an occurrence the current timetable no longer lists.
    expect(occurrenceTally(3, 5).unrecorded).toBe(0);
  });

  it("reports zero of both for a scope with nothing scheduled", () => {
    expect(occurrenceTally(0, 0)).toEqual({ scheduled: 0, recorded: 0, unrecorded: 0 });
  });
});
