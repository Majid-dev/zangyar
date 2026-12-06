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
