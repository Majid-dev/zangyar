import { describe, expect, it } from "vitest";

import {
  ACTIVITY_CATEGORY_CODES,
  ACTIVITY_CATEGORY_LABELS,
  ACTIVITY_OUTCOME_CODES,
  ACTIVITY_OUTCOME_LABELS,
  acceptsActivityOutcomes,
  activityDateBlocker,
  canManageActivity,
  canRecordActivityOutcomes,
  isActivityEditable,
} from "./policy";

describe("activity vocabulary", () => {
  it("labels every category and outcome, with no extras", () => {
    expect(Object.keys(ACTIVITY_CATEGORY_LABELS).sort()).toEqual([...ACTIVITY_CATEGORY_CODES].sort());
    expect(Object.keys(ACTIVITY_OUTCOME_LABELS).sort()).toEqual([...ACTIVITY_OUTCOME_CODES].sort());
  });

  it("stores ASCII codes and renders Persian labels", () => {
    for (const code of ACTIVITY_CATEGORY_CODES) {
      expect(code).toMatch(/^[A-Z_]+$/);
      expect(ACTIVITY_CATEGORY_LABELS[code]).toMatch(/[؀-ۿ]/);
    }
    for (const code of ACTIVITY_OUTCOME_CODES) {
      expect(code).toMatch(/^[A-Z_]+$/);
      expect(ACTIVITY_OUTCOME_LABELS[code]).toMatch(/[؀-ۿ]/);
    }
  });

  it("has no duplicate codes", () => {
    expect(new Set(ACTIVITY_CATEGORY_CODES).size).toBe(ACTIVITY_CATEGORY_CODES.length);
    expect(new Set(ACTIVITY_OUTCOME_CODES).size).toBe(ACTIVITY_OUTCOME_CODES.length);
  });
});

describe("activityDateBlocker", () => {
  const year = { yearStartDate: "2026-09-23", yearEndDate: "2027-06-21", businessDate: "2026-12-04" };

  it("accepts today", () => {
    expect(activityDateBlocker({ activityDate: "2026-12-04", ...year })).toBeNull();
  });

  it("accepts an earlier date inside the term", () => {
    expect(activityDateBlocker({ activityDate: "2026-09-24", ...year })).toBeNull();
  });

  it("refuses a future date", () => {
    expect(activityDateBlocker({ activityDate: "2026-12-05", ...year })).toContain("آینده");
  });

  it("refuses a date before the year's first day", () => {
    expect(activityDateBlocker({ activityDate: "2026-09-22", ...year })).toContain("سال تحصیلی");
  });

  it("refuses the year's end date, which is exclusive", () => {
    expect(activityDateBlocker({ activityDate: "2027-06-21", ...year })).toContain("سال تحصیلی");
  });

  it("refuses a future date even when it sits inside the year", () => {
    expect(activityDateBlocker({ activityDate: "2027-01-01", ...year })).toContain("آینده");
  });

  it("reports the year before the future, naming the more fundamental refusal", () => {
    // A date past the end is out of the year and also in the future; the term is the
    // rule that explains it, so it is the one reported.
    expect(activityDateBlocker({ activityDate: "2027-07-01", ...year })).toContain("سال تحصیلی");
  });
});

describe("isActivityEditable", () => {
  it("allows marking only on an active activity", () => {
    expect(isActivityEditable("ACTIVE")).toBe(true);
    expect(isActivityEditable("ARCHIVED")).toBe(false);
  });
});

describe("canManageActivity", () => {
  it("refuses a School Admin any activity, because administration is read-only", () => {
    // ADR-077: an administrator reads every activity in the school and writes none.
    expect(canManageActivity({ role: "SCHOOL_ADMIN", membershipId: "admin", createdByMembershipId: "someone-else" })).toBe(false);
    expect(canManageActivity({ role: "SCHOOL_ADMIN", membershipId: "admin", createdByMembershipId: "admin" })).toBe(false);
  });

  it("lets a teacher manage the activity they created", () => {
    expect(canManageActivity({ role: "TEACHER", membershipId: "t1", createdByMembershipId: "t1" })).toBe(true);
  });

  it("refuses a teacher another teacher's activity", () => {
    expect(canManageActivity({ role: "TEACHER", membershipId: "t2", createdByMembershipId: "t1" })).toBe(false);
  });
});

describe("acceptsActivityOutcomes", () => {
  it("accepts marking on an active activity and refuses it once archived", () => {
    expect(acceptsActivityOutcomes("ACTIVE")).toBe(true);
    expect(acceptsActivityOutcomes("ARCHIVED")).toBe(false);
  });
});

describe("canRecordActivityOutcomes", () => {
  it("lets a teacher mark and refuses a School Admin, who reads only", () => {
    expect(canRecordActivityOutcomes({ role: "SCHOOL_ADMIN" })).toBe(false);
    expect(canRecordActivityOutcomes({ role: "TEACHER" })).toBe(true);
  });

  it("is wider than managing the activity's own fields", () => {
    // A colleague may mark an activity they did not create; the two rules differ on purpose.
    const managing = canManageActivity({ role: "TEACHER", membershipId: "t2", createdByMembershipId: "t1" });
    expect(managing).toBe(false);
    expect(canRecordActivityOutcomes({ role: "TEACHER" })).toBe(true);
  });
});
