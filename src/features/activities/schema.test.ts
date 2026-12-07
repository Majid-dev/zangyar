import { describe, expect, it } from "vitest";

import type { ActivityOutcomeRecordInput } from "./schema";
import {
  activityListFilterSchema,
  activityOutcomeSchema,
  activityTargetSchema,
  createClassActivitySchema,
  activityScoreSchema,
  recordActivityOutcomesSchema,
  removeActivityOutcomeSchema,
  resultShapeIssue,
} from "./schema";

const CLASSROOM = "11111111-1111-4111-8111-111111111111";
const SUBJECT = "77777777-7777-4777-8777-777777777777";
const ACTIVITY = "22222222-2222-4222-8222-222222222222";
const ENROLLMENT_A = "33333333-3333-4333-8333-333333333333";
const ENROLLMENT_B = "44444444-4444-4444-8444-444444444444";

describe("createClassActivitySchema", () => {
  it("accepts a well-formed activity and trims its text", () => {
    const parsed = createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      subjectId: SUBJECT,
      activityDate: "2026-12-04",
      category: "CLASSROOM_HOMEWORK",
      title: "  تکلیف ریاضی  ",
    });
    expect(parsed.title).toBe("تکلیف ریاضی");
    expect(parsed.description).toBeUndefined();
  });

  it("refuses an unknown category, because the vocabulary is closed", () => {
    expect(() => createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "2026-12-04",
      category: "FIELD_TRIP",
      title: "اردو",
    })).toThrow();
  });

  it("refuses an activity with no lesson, since one is required", () => {
    expect(() => createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "2026-12-04",
      category: "GROUP_WORK",
      title: "فعالیت",
    })).toThrow();
  });

  it("refuses an empty title", () => {
    expect(() => createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "2026-12-04",
      category: "GROUP_WORK",
      title: "   ",
    })).toThrow();
  });

  it("refuses a non-ISO date, since the picker submits Gregorian", () => {
    expect(() => createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "۱۴۰۵/۰۹/۱۳",
      category: "GROUP_WORK",
      title: "فعالیت",
    })).toThrow();
  });

  it("does not accept a school, year, or author from the client", () => {
    const parsed = createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      subjectId: SUBJECT,
      activityDate: "2026-12-04",
      category: "GROUP_WORK",
      title: "فعالیت",
      schoolId: "99999999-9999-4999-8999-999999999999",
      academicYearId: "99999999-9999-4999-8999-999999999999",
      createdByMembershipId: "99999999-9999-4999-8999-999999999999",
    } as never);
    expect(parsed).not.toHaveProperty("schoolId");
    expect(parsed).not.toHaveProperty("academicYearId");
    expect(parsed).not.toHaveProperty("createdByMembershipId");
  });
});

describe("recordActivityOutcomesSchema", () => {
  it("accepts a partial marking of the roster", () => {
    const parsed = recordActivityOutcomesSchema.parse({
      classActivityId: ACTIVITY,
      records: [
        { enrollmentId: ENROLLMENT_A, outcome: "GOOD" },
        { enrollmentId: ENROLLMENT_B, outcome: "WEAK", note: "بدون دفتر" },
      ],
    });
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[1].note).toBe("بدون دفتر");
  });

  it("refuses an empty marking", () => {
    expect(() => recordActivityOutcomesSchema.parse({ classActivityId: ACTIVITY, records: [] })).toThrow();
  });

  it("refuses the same student twice in one request", () => {
    expect(() => recordActivityOutcomesSchema.parse({
      classActivityId: ACTIVITY,
      records: [
        { enrollmentId: ENROLLMENT_A, outcome: "GOOD" },
        { enrollmentId: ENROLLMENT_A, outcome: "NOT_PARTICIPATED" },
      ],
    })).toThrow();
  });

  it("refuses an unknown outcome", () => {
    expect(() => recordActivityOutcomesSchema.parse({
      classActivityId: ACTIVITY,
      records: [{ enrollmentId: ENROLLMENT_A, outcome: "ANSWERED_QUESTION" }],
    })).toThrow();
  });

  it("carries a score for a scored category without rejecting the shape", () => {
    const parsed = recordActivityOutcomesSchema.parse({
      classActivityId: ACTIVITY,
      records: [{ enrollmentId: ENROLLMENT_A, score: 17.5 }],
    });
    expect(parsed.records[0].score).toBe(17.5);
  });
});

describe("activityOutcomeSchema", () => {
  it("covers the two participation and five quality outcomes", () => {
    expect(activityOutcomeSchema.options).toEqual([
      "PARTICIPATED",
      "NOT_PARTICIPATED",
      "EXCELLENT",
      "GOOD",
      "AVERAGE",
      "WEAK",
      "ZERO",
    ]);
  });
});

describe("resultShapeIssue", () => {
  // The probes deliberately include values the type forbids, because refusing them is what
  // is under test: `resultShapeIssue` is the runtime guard behind a hand-edited request.
  const row = (value: { outcome?: string; score?: number }) => ({ enrollmentId: ENROLLMENT_A, ...value }) as ActivityOutcomeRecordInput;

  it("accepts a participation outcome on group work and a quality outcome on homework", () => {
    expect(resultShapeIssue("GROUP_WORK", [row({ outcome: "PARTICIPATED" })])).toBeNull();
    expect(resultShapeIssue("CLASSROOM_HOMEWORK", [row({ outcome: "WEAK" })])).toBeNull();
  });

  it("accepts a score on an exam and nothing else", () => {
    expect(resultShapeIssue("CLASSROOM_EXAM", [row({ score: 12.5 })])).toBeNull();
    expect(resultShapeIssue("CLASSROOM_EXAM", [row({ outcome: "GOOD" })])).toMatch(/نمره/);
    expect(resultShapeIssue("CLASSROOM_EXAM", [row({})])).toMatch(/نمره/);
  });

  it("refuses a code that belongs to another category's shape", () => {
    expect(resultShapeIssue("GROUP_WORK", [row({ outcome: "WEAK" })])).toMatch(/هم‌خوان/);
    expect(resultShapeIssue("CLASSROOM_HOMEWORK", [row({ outcome: "PARTICIPATED" })])).toMatch(/هم‌خوان/);
  });

  it("refuses a score on a categorical activity, and a row with neither value", () => {
    expect(resultShapeIssue("GROUP_WORK", [row({ score: 10 })])).toMatch(/نمره/);
    expect(resultShapeIssue("GROUP_WORK", [row({})])).toMatch(/نتیجه/);
  });
});

describe("activityScoreSchema", () => {
  it("accepts every half point from 0 to 20", () => {
    for (let score = 0; score <= 20; score += 0.5) {
      expect(activityScoreSchema.safeParse(score).success).toBe(true);
    }
  });

  it("refuses a value outside the range or off the step", () => {
    expect(activityScoreSchema.safeParse(-0.5).success).toBe(false);
    expect(activityScoreSchema.safeParse(20.5).success).toBe(false);
    expect(activityScoreSchema.safeParse(17.3).success).toBe(false);
  });
});

describe("activityTargetSchema", () => {
  it("refuses a malformed id", () => {
    expect(() => activityTargetSchema.parse({ classActivityId: "abc" })).toThrow();
  });
});

describe("activityListFilterSchema", () => {
  it("accepts an empty filter, meaning the default operational list", () => {
    expect(activityListFilterSchema.parse({})).toEqual({});
  });

  it("accepts a bounded range and an archived-inclusive read", () => {
    const parsed = activityListFilterSchema.parse({
      academicYearId: CLASSROOM,
      fromDate: "2026-09-23",
      toDate: "2026-12-04",
      category: "CLASSROOM_HOMEWORK",
      includeArchived: true,
    });
    expect(parsed.includeArchived).toBe(true);
  });

  it("refuses an unknown category in the filter", () => {
    expect(() => activityListFilterSchema.parse({ category: "SPORTS_DAY" })).toThrow();
  });
});

describe("removeActivityOutcomeSchema", () => {
  it("identifies the outcome by activity and enrollment", () => {
    expect(removeActivityOutcomeSchema.parse({ classActivityId: ACTIVITY, enrollmentId: ENROLLMENT_A }))
      .toEqual({ classActivityId: ACTIVITY, enrollmentId: ENROLLMENT_A });
  });

  it("refuses a malformed enrollment id", () => {
    expect(() => removeActivityOutcomeSchema.parse({ classActivityId: ACTIVITY, enrollmentId: "x" })).toThrow();
  });
});
