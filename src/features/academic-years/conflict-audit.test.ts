import { describe, expect, it } from "vitest";

import {
  buildGlobalYearConflictReport,
  promotableAcademicYearIds,
  type SchoolAcademicYearRecord,
} from "./conflict-audit";

function schoolYear(overrides: Partial<SchoolAcademicYearRecord>): SchoolAcademicYearRecord {
  return {
    schoolId: "s1",
    schoolSlug: "school-1",
    schoolName: "مدرسه یک",
    academicYearId: "a1",
    code: "1405",
    name: "سال ۱۴۰۵",
    startDate: "2026-09-23",
    endDate: "2027-09-22",
    status: "ACTIVE",
    ...overrides,
  };
}

describe("global year conflict audit", () => {
  it("marks identical school ranges that equal the proposal as a safe match", () => {
    const report = buildGlobalYearConflictReport(
      [schoolYear({}), schoolYear({ schoolId: "s2", schoolSlug: "school-2", academicYearId: "a2" })],
      [{ code: "1405", title: "۱۴۰۵–۱۴۰۶", startDate: "2026-09-23", endDate: "2027-09-22" }],
    );

    expect(report.groups).toHaveLength(1);
    expect(report.groups[0].classification).toBe("MATCH");
    expect(report.groups[0].rows).toHaveLength(2);
    expect(report.needsManualReview).toBe(false);
    expect(promotableAcademicYearIds(report)).toEqual(["a1", "a2"]);
  });

  it("flags several distinct ranges under one code as ambiguous and blocks promotion", () => {
    const report = buildGlobalYearConflictReport(
      [
        schoolYear({}),
        schoolYear({ schoolId: "s2", schoolSlug: "school-2", academicYearId: "a2", startDate: "2026-09-22" }),
      ],
      [{ code: "1405", title: "۱۴۰۵", startDate: "2026-09-23", endDate: "2027-09-22" }],
    );

    expect(report.groups[0].classification).toBe("AMBIGUOUS");
    expect(report.groups[0].distinctRanges).toHaveLength(2);
    expect(report.groups[0].note).toContain("تاریخ‌های متفاوتی");
    expect(report.needsManualReview).toBe(true);
    expect(promotableAcademicYearIds(report)).toEqual([]);
  });

  it("flags school rows that agree with each other but disagree with the proposal", () => {
    const report = buildGlobalYearConflictReport(
      [schoolYear({})],
      [{ code: "1405", title: "۱۴۰۵", startDate: "2026-09-01", endDate: "2027-09-01" }],
    );

    expect(report.groups[0].classification).toBe("DATE_MISMATCH");
    expect(report.needsManualReview).toBe(true);
    expect(promotableAcademicYearIds(report)).toEqual([]);
  });

  it("treats a shared boundary day as a real difference, not a match", () => {
    const report = buildGlobalYearConflictReport(
      [schoolYear({ endDate: "2027-09-22" })],
      [{ code: "1405", title: "۱۴۰۵", startDate: "2026-09-23", endDate: "2027-09-21" }],
    );
    expect(report.groups[0].classification).toBe("DATE_MISMATCH");
  });

  it("reports school codes with no proposal separately, without blocking other groups", () => {
    const report = buildGlobalYearConflictReport(
      [schoolYear({ code: "1404" }), schoolYear({ academicYearId: "a2" })],
      [{ code: "1405", title: "۱۴۰۵", startDate: "2026-09-23", endDate: "2027-09-22" }],
    );

    const legacy = report.groups.find((group) => group.code === "1404");
    expect(legacy?.classification).toBe("NO_GLOBAL_YEAR");
    // A code with no proposal is a new decision but not a conflict between schools, so
    // it does not block promoting the groups that do match.
    expect(report.needsManualReview).toBe(false);
    expect(promotableAcademicYearIds(report)).toEqual(["a2"]);
  });

  it("lists proposals that no school uses, so creating them is an ordinary new year", () => {
    const report = buildGlobalYearConflictReport(
      [schoolYear({})],
      [
        { code: "1405", title: "۱۴۰۵", startDate: "2026-09-23", endDate: "2027-09-22" },
        { code: "1406", title: "۱۴۰۶", startDate: "2027-09-23", endDate: "2028-09-21" },
      ],
    );
    expect(report.proposedWithoutSchools.map((proposal) => proposal.code)).toEqual(["1406"]);
  });

  it("summarizes the totals it reports", () => {
    const report = buildGlobalYearConflictReport(
      [schoolYear({}), schoolYear({ code: "1404", academicYearId: "a2", startDate: "2025-09-23", endDate: "2026-09-22" })],
      [
        { code: "1405", title: "۱۴۰۵", startDate: "2026-09-23", endDate: "2027-09-22" },
        { code: "1404", title: "۱۴۰۴", startDate: "2025-09-23", endDate: "2026-09-22" },
      ],
    );
    expect(report.totals).toEqual({ rows: 2, codes: 2, safeGroups: 2, blockedGroups: 0 });
  });
});
