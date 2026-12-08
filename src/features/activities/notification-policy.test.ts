import { describe, expect, it } from "vitest";

import {
  DEFAULT_NOTIFIABLE_ACTIVITY_OUTCOMES,
  activityOutcomeMessage,
  isDefaultNotifiableActivityOutcome,
  shouldNotifyActivityOutcome,
} from "./notification-policy";
import type { NotificationRules } from "@/features/notifications/rules";

/**
 * The activity rule, as the school configures it.
 *
 * These are unit tests over the predicate the outcome service calls, so each case states a
 * school's configuration and a record, and asks the one question the service asks.
 */

const rules = (overrides: Partial<NotificationRules["activity"]> = {}): NotificationRules => ({
  attendance: { enabled: false, statuses: new Set(), periods: [] },
  activity: {
    enabled: true,
    groupWork: { enabled: true, mode: "NON_PARTICIPATION_ONLY" },
    homework: { enabled: true, mode: "WEAK_AND_ZERO" },
    exam: { enabled: true, mode: "ALL_SCORES" },
    ...overrides,
  },
});

const first = { previousOutcome: null, previousScore: null, activityStatus: "ACTIVE" as const };

describe("the Phase 7 default set", () => {
  it("remains the seed the strict modes reproduce", () => {
    expect([...DEFAULT_NOTIFIABLE_ACTIVITY_OUTCOMES]).toEqual(["NOT_PARTICIPATED", "WEAK", "ZERO"]);
    expect(isDefaultNotifiableActivityOutcome("NOT_PARTICIPATED")).toBe(true);
    expect(isDefaultNotifiableActivityOutcome("WEAK")).toBe(true);
    expect(isDefaultNotifiableActivityOutcome("ZERO")).toBe(true);
    expect(isDefaultNotifiableActivityOutcome("PARTICIPATED")).toBe(false);
    expect(isDefaultNotifiableActivityOutcome("EXCELLENT")).toBe(false);
  });
});

describe("the group-activity switch", () => {
  it("messages on both participation answers when set to all results", () => {
    const all = rules({ groupWork: { enabled: true, mode: "ALL_RESULTS" } });
    for (const outcome of ["PARTICIPATED", "NOT_PARTICIPATED"] as const) {
      expect(shouldNotifyActivityOutcome({ ...first, outcome, score: null, category: "GROUP_WORK", rules: all })).toBe(true);
    }
  });

  it("messages only the negative answer in the narrow mode", () => {
    const narrow = rules({ groupWork: { enabled: true, mode: "NON_PARTICIPATION_ONLY" } });
    expect(shouldNotifyActivityOutcome({ ...first, outcome: "PARTICIPATED", score: null, category: "GROUP_WORK", rules: narrow })).toBe(false);
    expect(shouldNotifyActivityOutcome({ ...first, outcome: "NOT_PARTICIPATED", score: null, category: "GROUP_WORK", rules: narrow })).toBe(true);
  });

  it("messages nothing when the category is off, whatever the mode", () => {
    const off = rules({ groupWork: { enabled: false, mode: "ALL_RESULTS" } });
    expect(shouldNotifyActivityOutcome({ ...first, outcome: "NOT_PARTICIPATED", score: null, category: "GROUP_WORK", rules: off })).toBe(false);
  });
});

describe("the homework switch", () => {
  it("messages every outcome when set to all outcomes", () => {
    const all = rules({ homework: { enabled: true, mode: "ALL_OUTCOMES" } });
    for (const outcome of ["EXCELLENT", "GOOD", "AVERAGE", "WEAK", "ZERO"] as const) {
      expect(shouldNotifyActivityOutcome({ ...first, outcome, score: null, category: "CLASSROOM_HOMEWORK", rules: all })).toBe(true);
    }
  });

  it("messages only weak and zero in the narrow mode", () => {
    const narrow = rules({ homework: { enabled: true, mode: "WEAK_AND_ZERO" } });
    expect(shouldNotifyActivityOutcome({ ...first, outcome: "GOOD", score: null, category: "CLASSROOM_HOMEWORK", rules: narrow })).toBe(false);
    expect(shouldNotifyActivityOutcome({ ...first, outcome: "WEAK", score: null, category: "CLASSROOM_HOMEWORK", rules: narrow })).toBe(true);
    expect(shouldNotifyActivityOutcome({ ...first, outcome: "ZERO", score: null, category: "CLASSROOM_HOMEWORK", rules: narrow })).toBe(true);
  });
});

describe("the exam switch", () => {
  it("messages every valid score when set to all grades", () => {
    const all = rules({ exam: { enabled: true, mode: "ALL_SCORES" } });
    for (const score of [0, 10, 12.5, 20] as const) {
      expect(shouldNotifyActivityOutcome({ ...first, outcome: null, score, category: "CLASSROOM_EXAM", rules: all })).toBe(true);
    }
  });

  it("messages scores strictly below ten and treats exactly ten as passing", () => {
    const below = rules({ exam: { enabled: true, mode: "SCORES_BELOW_10" } });
    const notify = (score: number) =>
      shouldNotifyActivityOutcome({ ...first, outcome: null, score, category: "CLASSROOM_EXAM", rules: below });

    expect(notify(9.99)).toBe(true);
    expect(notify(9.5)).toBe(true);
    expect(notify(0)).toBe(true);
    // The boundary is exclusive: ten is not "below ten".
    expect(notify(10)).toBe(false);
    expect(notify(10.5)).toBe(false);
    expect(notify(20)).toBe(false);
  });

  it("messages nothing when the exam category is off", () => {
    const off = rules({ exam: { enabled: false, mode: "ALL_SCORES" } });
    expect(shouldNotifyActivityOutcome({ ...first, outcome: null, score: 4, category: "CLASSROOM_EXAM", rules: off })).toBe(false);
  });
});

describe("the rules that are not the school's to choose", () => {
  it("never messages a correction, even into a qualifying value", () => {
    const all = rules({ homework: { enabled: true, mode: "ALL_OUTCOMES" } });
    expect(shouldNotifyActivityOutcome({
      outcome: "ZERO", score: null, previousOutcome: "GOOD", previousScore: null, activityStatus: "ACTIVE", category: "CLASSROOM_HOMEWORK", rules: all,
    })).toBe(false);
  });

  it("never messages an archived activity", () => {
    const all = rules({ homework: { enabled: true, mode: "ALL_OUTCOMES" } });
    expect(shouldNotifyActivityOutcome({
      outcome: "WEAK", score: null, previousOutcome: null, previousScore: null, activityStatus: "ARCHIVED", category: "CLASSROOM_HOMEWORK", rules: all,
    })).toBe(false);
  });

  it("never messages when the activity group switch is off", () => {
    const off = rules({ enabled: false });
    expect(shouldNotifyActivityOutcome({ ...first, outcome: "WEAK", score: null, category: "CLASSROOM_HOMEWORK", rules: off })).toBe(false);
  });
});

describe("the message", () => {
  it("names the outcome for a categorical result", () => {
    const message = activityOutcomeMessage({
      studentName: "آرین احمدی", activityTitle: "تکلیف فصل دو", categoryLabel: "تکلیف کلاسی",
      outcomeLabel: "ضعیف", scoreLabel: null, persianDate: "۱۴۰۵/۰۹/۰۷",
    });
    expect(message).toContain("آرین احمدی");
    expect(message).toContain("ضعیف");
    expect(message).not.toContain("۲۰");
  });

  it("states the score and its scale for a scored result", () => {
    const message = activityOutcomeMessage({
      studentName: "آرین احمدی", activityTitle: "آزمون ریاضی", categoryLabel: "آزمون کلاسی",
      outcomeLabel: null, scoreLabel: "۷ از ۲۰", persianDate: "۱۴۰۵/۰۹/۰۷",
    });
    expect(message).toContain("۷ از ۲۰");
    expect(message).toContain("آزمون ریاضی");
  });
});
