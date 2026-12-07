import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StudentPerformanceReport } from "./components/student-performance-report";
import type { StudentPerformanceReportData } from "./performance";

const report: StudentPerformanceReportData = {
  student: { id: "s", name: "آرین احمدی", studentNumber: "71001" },
  classroomName: "کلاس الف",
  gradeName: "پایه اول",
  academicYearName: "سال ۱۴۰۵",
  schoolName: "مدرسه‌ی نمونه",
  range: { start: "2026-11-22", endExclusive: "2026-12-22" },
  subjects: [
    {
      subjectId: "math",
      subjectName: "ریاضی",
      examCount: 1,
      examAverage: 17.5,
      homework: { EXCELLENT: 4, GOOD: 2, AVERAGE: 1, WEAK: 0, ZERO: 1 },
      participated: 4,
      notParticipated: 1,
      participationPercent: 80,
    },
    {
      subjectId: "art",
      subjectName: "هنر",
      examCount: 0,
      examAverage: null,
      homework: { EXCELLENT: 3, GOOD: 2, AVERAGE: 0, WEAK: 0, ZERO: 0 },
      participated: 2,
      notParticipated: 0,
      participationPercent: 100,
    },
  ],
};

const markup = renderToStaticMarkup(
  createElement(StudentPerformanceReport, { report }),
);

describe("StudentPerformanceReport markup", () => {
  it("carries the identity block the printed report must show", () => {
    for (const text of ["کارنامه عملکرد دانش‌آموز", "آرین احمدی", "پایه اول", "کلاس الف", "مدرسه‌ی نمونه", "سال ۱۴۰۵"]) {
      expect(markup).toContain(text);
    }
  });

  it("has one row per subject under the four report columns", () => {
    expect(markup.match(/<th scope="row"/g)).toHaveLength(2);
    for (const heading of ["درس", "امتحان کلاسی", "تکلیف کلاسی", "کار گروهی"]) {
      expect(markup).toContain(heading);
    }
  });

  it("shows the average without «از ۲۰», a dash where no exam exists, and a percentage", () => {
    // The product's existing score formatting: Persian digits, a decimal point, one place.
    expect(markup).toContain("۱۷.۵");
    expect(markup).not.toContain("از ۲۰");
    expect(markup).toContain("—");
    expect(markup).toContain("۸۰٪");
  });

  it("keeps every homework label in each row, zero counts muted, and adds no legend", () => {
    expect(markup.match(/عالی/g)).toHaveLength(2);
    expect(markup.match(/صفر/g)).toHaveLength(2);
    expect(markup).toContain("bg-sage/40 text-muted/70");
    expect(markup).not.toContain("راهنما");
  });

  it("marks the actions and navigation as hidden for print", () => {
    expect(markup).toContain("print-report");
    expect(markup).not.toContain("بازگشت");
  });
});

/** The report markup for one subject's exam average, with no other row to confuse it. */
function markupForAverage(subjectId: string, examAverage: number | null) {
  const only: StudentPerformanceReportData = {
    ...report,
    subjects: [{ ...report.subjects[0], subjectId, examAverage, examCount: examAverage === null ? 0 : 1 }],
  };
  return renderToStaticMarkup(createElement(StudentPerformanceReport, { report: only }));
}

/**
 * The exam cell's own span, so a `text-danger` elsewhere on the page (the «صفر», the
 * homework tag) cannot make a tone assertion pass or fail for the wrong reason.
 */
function examCell(html: string) {
  const match = /<td class="p-2\.5">(<span[^>]*>.*?<\/span>)<\/td>/.exec(html);
  return match?.[1] ?? "";
}

describe("StudentPerformanceReport exam score tone", () => {
  it("shows an average below ten in the danger tone", () => {
    expect(examCell(markupForAverage("low", 9.4))).toContain("text-danger");
    // 9.96 rounds to 10 for display, but the average itself is still below the pass mark,
    // so the tone follows the average rather than the rounded string.
    expect(examCell(markupForAverage("edge", 9.96))).toContain("text-danger");
  });

  it("keeps an average of ten or more in the ordinary tone", () => {
    for (const value of [10, 10.4, 17.5, 20]) {
      const cell = examCell(markupForAverage(`pass-${value}`, value));
      expect(cell).toContain("text-primary");
      expect(cell).not.toContain("text-danger");
    }
  });

  it("leaves a missing average a neutral dash rather than a red zero", () => {
    const cell = examCell(markupForAverage("none", null));
    expect(cell).toContain("—");
    expect(cell).not.toContain("text-danger");
    expect(cell).not.toContain("۰.۰");
  });
});
