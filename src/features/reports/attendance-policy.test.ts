import { describe, expect, it } from "vitest";

import {
  ATTENDANCE_REPORT_STATUS_LABELS,
  ATTENDANCE_REPORT_STATUSES,
  addAttendanceStatus,
  attendancePercentage,
  emptyAttendanceCounts,
  occurrenceTally,
  presentEquivalentCount,
} from "./attendance-policy";

describe("attendance report percentage", () => {
  it("is over recorded entries only", () => {
    const counts = emptyAttendanceCounts();
    for (let index = 0; index < 8; index += 1) addAttendanceStatus(counts, "PRESENT");
    addAttendanceStatus(counts, "ABSENT");
    addAttendanceStatus(counts, "LATE");
    // 8 of 10 recorded entries are present.
    expect(counts.recorded).toBe(10);
    expect(attendancePercentage(counts)).toBe(80);
  });

  it("counts only PRESENT as present-equivalent, leaving late and excused as themselves", () => {
    const counts = emptyAttendanceCounts();
    addAttendanceStatus(counts, "PRESENT");
    addAttendanceStatus(counts, "LATE");
    addAttendanceStatus(counts, "EXCUSED");
    expect(presentEquivalentCount(counts)).toBe(1);
    expect(attendancePercentage(counts)).toBe(33.3);
  });

  it("reports no percentage at all when nothing was recorded", () => {
    // Null, not zero: zero would claim everybody was absent.
    expect(attendancePercentage(emptyAttendanceCounts())).toBeNull();
  });

  it("rounds to one decimal place", () => {
    const counts = emptyAttendanceCounts();
    for (let index = 0; index < 2; index += 1) addAttendanceStatus(counts, "PRESENT");
    addAttendanceStatus(counts, "ABSENT");
    // 2/3 = 66.666… → 66.7
    expect(attendancePercentage(counts)).toBe(66.7);
  });

  it("reaches 100 only when every recorded entry is present", () => {
    const counts = emptyAttendanceCounts();
    for (let index = 0; index < 5; index += 1) addAttendanceStatus(counts, "PRESENT");
    expect(attendancePercentage(counts)).toBe(100);
  });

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
