import { describe, expect, it } from "vitest";

import {
  NOTIFIABLE_ACTIVITY_OUTCOMES,
  activityOutcomeIdempotencyKey,
  activityOutcomeMessage,
  isNotifiableActivityOutcome,
  shouldNotifyActivityOutcome,
} from "./notification-policy";
import { ACTIVITY_OUTCOME_CODES } from "./policy";

const base = {
  outcome: "WEAK" as const,
  previousOutcome: null,
  previousScore: null,
  activityStatus: "ACTIVE" as const,
  notifyOnActivity: true,
};

describe("isNotifiableActivityOutcome", () => {
  it("notifies for the three attention-worthy outcomes", () => {
    expect(isNotifiableActivityOutcome("NOT_PARTICIPATED")).toBe(true);
    expect(isNotifiableActivityOutcome("WEAK")).toBe(true);
    expect(isNotifiableActivityOutcome("ZERO")).toBe(true);
  });

  it("stays silent for the positive and neutral outcomes", () => {
    expect(isNotifiableActivityOutcome("PARTICIPATED")).toBe(false);
    expect(isNotifiableActivityOutcome("EXCELLENT")).toBe(false);
    expect(isNotifiableActivityOutcome("GOOD")).toBe(false);
    expect(isNotifiableActivityOutcome("AVERAGE")).toBe(false);
  });

  it("names a subset of the vocabulary rather than an invented outcome", () => {
    for (const outcome of NOTIFIABLE_ACTIVITY_OUTCOMES) {
      expect(ACTIVITY_OUTCOME_CODES).toContain(outcome);
    }
    expect(NOTIFIABLE_ACTIVITY_OUTCOMES.length).toBeLessThan(ACTIVITY_OUTCOME_CODES.length);
  });
});

describe("shouldNotifyActivityOutcome", () => {
  it("notifies on a first record of an attention-worthy outcome with the switch on", () => {
    expect(shouldNotifyActivityOutcome(base)).toBe(true);
    expect(shouldNotifyActivityOutcome({ ...base, outcome: "NOT_PARTICIPATED" })).toBe(true);
    expect(shouldNotifyActivityOutcome({ ...base, outcome: "ZERO" })).toBe(true);
  });

  it("stays silent when the school's switch is off", () => {
    expect(shouldNotifyActivityOutcome({ ...base, notifyOnActivity: false })).toBe(false);
  });

  it("stays silent for an outcome that is not attention-worthy", () => {
    expect(shouldNotifyActivityOutcome({ ...base, outcome: "PARTICIPATED" })).toBe(false);
    expect(shouldNotifyActivityOutcome({ ...base, outcome: "GOOD" })).toBe(false);
  });

  it("stays silent for a scored record, whatever the score", () => {
    // An exam carries no outcome code, so nothing is attention-worthy about it here.
    expect(shouldNotifyActivityOutcome({ ...base, outcome: null })).toBe(false);
  });

  it("stays silent for a correction, whatever it changes to", () => {
    // A correction into an attention-worthy value is still a correction.
    expect(shouldNotifyActivityOutcome({ ...base, previousOutcome: "PARTICIPATED" })).toBe(false);
    // A correction between two attention-worthy values sends nothing further.
    expect(shouldNotifyActivityOutcome({ ...base, previousOutcome: "ZERO" })).toBe(false);
    // Re-saving the same value is a correction too.
    expect(shouldNotifyActivityOutcome({ ...base, previousOutcome: "WEAK" })).toBe(false);
    // A previously stored score also makes this a correction, not a first record.
    expect(shouldNotifyActivityOutcome({ ...base, previousScore: "12.00" })).toBe(false);
  });

  it("stays silent on an archived activity", () => {
    expect(shouldNotifyActivityOutcome({ ...base, activityStatus: "ARCHIVED" })).toBe(false);
  });

  it("requires every condition, not any of them", () => {
    const off = { ...base, notifyOnActivity: false };
    expect(shouldNotifyActivityOutcome(off)).toBe(false);
    expect(shouldNotifyActivityOutcome({ ...off, previousOutcome: "PARTICIPATED" })).toBe(false);
    expect(shouldNotifyActivityOutcome({ ...off, activityStatus: "ARCHIVED" })).toBe(false);
  });
});

describe("activityOutcomeIdempotencyKey", () => {
  it("is scoped to the outcome record and the guardian", () => {
    expect(activityOutcomeIdempotencyKey({ activityRecordId: "r1", guardianId: "g1" }))
      .toBe("activity:r1:g1");
  });

  it("does not carry the outcome value, so a correction cannot create a second key", () => {
    // The key's inputs have no outcome field; two corrections of one row therefore produce
    // the same key and the unique index collapses them.
    const first = activityOutcomeIdempotencyKey({ activityRecordId: "r1", guardianId: "g1" });
    const second = activityOutcomeIdempotencyKey({ activityRecordId: "r1", guardianId: "g1" });
    expect(first).toBe(second);
  });

  it("separates two guardians of one student and two records", () => {
    const a = activityOutcomeIdempotencyKey({ activityRecordId: "r1", guardianId: "g1" });
    const b = activityOutcomeIdempotencyKey({ activityRecordId: "r1", guardianId: "g2" });
    const c = activityOutcomeIdempotencyKey({ activityRecordId: "r2", guardianId: "g1" });
    expect(new Set([a, b, c]).size).toBe(3);
  });
});

describe("activityOutcomeMessage", () => {
  const message = activityOutcomeMessage({
    studentName: "آرین احمدی",
    activityTitle: "تمرین ریاضی",
    categoryLabel: "کار کلاسی",
    outcomeLabel: "ضعیف",
    persianDate: "۱۴۰۵/۰۹/۰۷",
  });

  it("names the product, student, activity, category, date, and outcome", () => {
    expect(message).toContain("زنگ‌یار");
    expect(message).toContain("آرین احمدی");
    expect(message).toContain("تمرین ریاضی");
    expect(message).toContain("کار کلاسی");
    expect(message).toContain("۱۴۰۵/۰۹/۰۷");
    expect(message).toContain("ضعیف");
  });

  it("says nothing beyond the approved fields", () => {
    // No note, no description, no ids: the signature has no parameter for them, so this
    // asserts the shape of what was composed rather than only its content.
    expect(message.startsWith("زنگ‌یار: ")).toBe(true);
    expect(message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });
});
