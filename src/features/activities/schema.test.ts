import { describe, expect, it } from "vitest";

import {
  activityListFilterSchema,
  activityOutcomeSchema,
  activityTargetSchema,
  createClassActivitySchema,
  recordActivityOutcomesSchema,
  removeActivityOutcomeSchema,
} from "./schema";

const CLASSROOM = "11111111-1111-4111-8111-111111111111";
const ACTIVITY = "22222222-2222-4222-8222-222222222222";
const ENROLLMENT_A = "33333333-3333-4333-8333-333333333333";
const ENROLLMENT_B = "44444444-4444-4444-8444-444444444444";

describe("createClassActivitySchema", () => {
  it("accepts a well-formed activity and trims its text", () => {
    const parsed = createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "2026-12-04",
      category: "HOMEWORK",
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

  it("refuses an empty title", () => {
    expect(() => createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "2026-12-04",
      category: "OTHER",
      title: "   ",
    })).toThrow();
  });

  it("refuses a non-ISO date, since the picker submits Gregorian", () => {
    expect(() => createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "۱۴۰۵/۰۹/۱۳",
      category: "OTHER",
      title: "فعالیت",
    })).toThrow();
  });

  it("does not accept a school, year, or author from the client", () => {
    const parsed = createClassActivitySchema.parse({
      classroomId: CLASSROOM,
      activityDate: "2026-12-04",
      category: "OTHER",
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
        { enrollmentId: ENROLLMENT_A, outcome: "HOMEWORK_DONE" },
        { enrollmentId: ENROLLMENT_B, outcome: "HOMEWORK_MISSING", note: "بدون دفتر" },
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
        { enrollmentId: ENROLLMENT_A, outcome: "HOMEWORK_DONE" },
        { enrollmentId: ENROLLMENT_A, outcome: "NEEDS_ATTENTION" },
      ],
    })).toThrow();
  });

  it("refuses an unknown outcome", () => {
    expect(() => recordActivityOutcomesSchema.parse({
      classActivityId: ACTIVITY,
      records: [{ enrollmentId: ENROLLMENT_A, outcome: "EXCELLENT" }],
    })).toThrow();
  });
});

describe("activityOutcomeSchema", () => {
  it("covers exactly the six product outcomes", () => {
    expect(activityOutcomeSchema.options).toEqual([
      "PARTICIPATED",
      "ANSWERED_QUESTION",
      "HOMEWORK_DONE",
      "HOMEWORK_MISSING",
      "POSITIVE_PERFORMANCE",
      "NEEDS_ATTENTION",
    ]);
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
      category: "CLASSWORK",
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
