import { describe, expect, it } from "vitest";

import { attendanceCompletion, attendanceCompletionBadge, attendanceCompletionLabel } from "./attendance-completion";

const format = (value: number) => String(value);

describe("attendanceCompletion", () => {
  it("does not call an empty timetable a finished day", () => {
    // The case the dashboard got wrong at its worst: no periods at all is not
    // completion, and congratulating a teacher for an empty schedule is a lie.
    expect(attendanceCompletion({ recorded: 0, total: 0 })).toBe("EMPTY");
    expect(attendanceCompletion({ recorded: 3, total: 0 })).toBe("EMPTY");
  });

  it("reports nothing recorded when no register has been saved", () => {
    expect(attendanceCompletion({ recorded: 0, total: 2 })).toBe("NONE");
    expect(attendanceCompletion({ recorded: 0, total: 9 })).toBe("NONE");
  });

  it("reports partial while some but not all periods are recorded", () => {
    expect(attendanceCompletion({ recorded: 1, total: 2 })).toBe("PARTIAL");
    expect(attendanceCompletion({ recorded: 2, total: 3 })).toBe("PARTIAL");
  });

  it("reports complete only when every period has a register", () => {
    expect(attendanceCompletion({ recorded: 2, total: 2 })).toBe("COMPLETE");
    expect(attendanceCompletion({ recorded: 1, total: 1 })).toBe("COMPLETE");
  });

  it("does not claim completion past the day's count", () => {
    // More registers than periods cannot happen, but if it did the day is done rather
    // than in a state no sentence covers.
    expect(attendanceCompletion({ recorded: 5, total: 3 })).toBe("COMPLETE");
  });
});

describe("attendanceCompletionLabel", () => {
  it("says nothing is scheduled rather than that everything is done", () => {
    expect(attendanceCompletionLabel({ recorded: 0, total: 0, format })).toContain("زنگی در برنامه شما نیست");
  });

  it("says none are recorded when none are", () => {
    const label = attendanceCompletionLabel({ recorded: 0, total: 3, format });
    expect(label).toContain("هیچ‌کدام");
    expect(label).toContain("3");
  });

  it("names both counts when the day is partial, so it cannot read as done", () => {
    const label = attendanceCompletionLabel({ recorded: 1, total: 3, format });
    expect(label).toContain("1");
    expect(label).toContain("3");
    expect(label).not.toContain("هر");
  });

  it("says every period is recorded only when every one is", () => {
    const label = attendanceCompletionLabel({ recorded: 3, total: 3, format });
    expect(label).toContain("هر");
    expect(label).toContain("3");
  });
});

describe("attendanceCompletionBadge", () => {
  it("puts a missed period ahead of everything else", () => {
    // A day with an unrecorded period past its deadline is a problem whatever else was
    // recorded, and reporting "partial" for it would bury the thing needing attention.
    for (const state of ["NONE", "PARTIAL", "COMPLETE", "EMPTY"] as const) {
      expect(attendanceCompletionBadge({ state, missing: 1, remaining: 2, format })).toEqual({ label: "1 از مهلت گذشته", tone: "danger" });
    }
  });

  it("tones an empty day neutral, a finished one success, and the rest warning", () => {
    expect(attendanceCompletionBadge({ state: "EMPTY", missing: 0, remaining: 0, format }).tone).toBe("neutral");
    expect(attendanceCompletionBadge({ state: "COMPLETE", missing: 0, remaining: 0, format }).tone).toBe("success");
    expect(attendanceCompletionBadge({ state: "NONE", missing: 0, remaining: 3, format }).tone).toBe("warning");
    expect(attendanceCompletionBadge({ state: "PARTIAL", missing: 0, remaining: 2, format }).tone).toBe("warning");
    expect(attendanceCompletionBadge({ state: "PARTIAL", missing: 0, remaining: 2, format }).label).toBe("2 باقی‌مانده");
  });
});
