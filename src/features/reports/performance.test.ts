import { describe, expect, it } from "vitest";

import { buildSubjectPerformance, formatAverage, participationPercent, type ActivityResultRow } from "./performance";

function row(overrides: Partial<ActivityResultRow>): ActivityResultRow {
  return { subjectId: "s-math", subjectName: "ریاضی", category: "CLASSROOM_EXAM", outcome: null, score: null, ...overrides };
}

describe("buildSubjectPerformance", () => {
  it("averages exam scores, decimals included", () => {
    const [math] = buildSubjectPerformance([
      row({ score: "17.50" }),
      row({ score: "18.00" }),
      row({ score: "16.50" }),
    ]);
    expect(math.examCount).toBe(3);
    expect(math.examAverage).toBeCloseTo(17.3333, 4);
    expect(formatAverage(math.examAverage)).toBe("17.3");
  });

  it("treats a recorded zero as a score, not as missing data", () => {
    const [math] = buildSubjectPerformance([row({ score: "0.00" }), row({ score: "10.00" })]);
    expect(math.examCount).toBe(2);
    expect(math.examAverage).toBe(5);
    expect(formatAverage(math.examAverage)).toBe("5");
  });

  it("reports no average when no exam was recorded", () => {
    const [math] = buildSubjectPerformance([row({ category: "CLASSROOM_HOMEWORK", outcome: "GOOD" })]);
    expect(math.examAverage).toBeNull();
    expect(formatAverage(math.examAverage)).toBeNull();
  });

  it("counts every homework outcome, zero counts included", () => {
    const [math] = buildSubjectPerformance([
      row({ category: "CLASSROOM_HOMEWORK", outcome: "EXCELLENT" }),
      row({ category: "CLASSROOM_HOMEWORK", outcome: "EXCELLENT" }),
      row({ category: "CLASSROOM_HOMEWORK", outcome: "GOOD" }),
      row({ category: "CLASSROOM_HOMEWORK", outcome: "ZERO" }),
    ]);
    expect(math.homework).toEqual({ EXCELLENT: 2, GOOD: 1, AVERAGE: 0, WEAK: 0, ZERO: 1 });
  });

  it("keeps one row per subject even when the results interleave", () => {
    const subjects = buildSubjectPerformance([
      row({ subjectId: "s-math", subjectName: "ریاضی", score: "18" }),
      row({ subjectId: "s-science", subjectName: "علوم", score: "19" }),
      row({ subjectId: "s-math", subjectName: "ریاضی", score: "16" }),
    ]);
    expect(subjects).toHaveLength(2);
    expect(subjects.find((subject) => subject.subjectId === "s-math")!.examCount).toBe(2);
  });
});

describe("participationPercent", () => {
  it("counts non-participation in the denominator", () => {
    expect(participationPercent(4, 1)).toBe(80);
    expect(participationPercent(9, 1)).toBe(90);
    expect(participationPercent(2, 2)).toBe(50);
  });

  it("returns no percentage when nothing was recorded", () => {
    expect(participationPercent(0, 0)).toBeNull();
  });

  it("reports 0% when every recorded outcome was non-participation", () => {
    expect(participationPercent(0, 3)).toBe(0);
  });

  it("takes participation from both outcome codes and nothing else", () => {
    const [math] = buildSubjectPerformance([
      row({ category: "GROUP_WORK", outcome: "PARTICIPATED" }),
      row({ category: "GROUP_WORK", outcome: "PARTICIPATED" }),
      row({ category: "GROUP_WORK", outcome: "NOT_PARTICIPATED" }),
      // An outcome from another shape does not leak into the participation figure.
      row({ category: "CLASSROOM_HOMEWORK", outcome: "EXCELLENT" }),
    ]);
    expect(math.participated).toBe(2);
    expect(math.notParticipated).toBe(1);
    expect(math.participationPercent).toBe(67);
  });
});
