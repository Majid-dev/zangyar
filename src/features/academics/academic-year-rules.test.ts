import { describe, expect, it } from "vitest";

import {
  academicYearRangeError,
  academicYearRangeLabel,
  defaultAcademicYearRange,
  findOverlappingYear,
  isDateActive,
  isEditableAcademicYear,
  rangesOverlap,
} from "./academic-year-rules";

describe("academic year management status versus dates", () => {
  it("treats only draft and active years as editable", () => {
    expect(isEditableAcademicYear("NOT_ACTIVATED")).toBe(true);
    expect(isEditableAcademicYear("ACTIVE")).toBe(true);
    expect(isEditableAcademicYear("REGISTRATION_CLOSED")).toBe(false);
    expect(isEditableAcademicYear("CLOSED")).toBe(false);
  });

  it("counts a date-active year with both ends inclusive", () => {
    const range = { startDate: "2026-09-23", endDate: "2027-06-21" };
    expect(isDateActive(range.startDate, range.endDate, "2026-09-23")).toBe(true);
    expect(isDateActive(range.startDate, range.endDate, "2027-06-21")).toBe(true);
    expect(isDateActive(range.startDate, range.endDate, "2026-09-22")).toBe(false);
    expect(isDateActive(range.startDate, range.endDate, "2027-06-22")).toBe(false);
  });
});

describe("academic year range overlap", () => {
  const year = { startDate: "2026-09-23", endDate: "2027-06-21" };

  it("treats two ranges sharing a single day as overlapping", () => {
    // Both an end-and-start collision and a full containment: a school cannot be in two
    // school years on one date, so the boundary counts.
    expect(rangesOverlap(year, { startDate: "2027-06-21", endDate: "2028-06-20" })).toBe(true);
    expect(rangesOverlap(year, { startDate: "2027-01-01", endDate: "2027-02-01" })).toBe(true);
    expect(rangesOverlap(year, { startDate: "2026-01-01", endDate: "2027-09-01" })).toBe(true);
  });

  it("treats ranges separated by at least a day as disjoint", () => {
    expect(rangesOverlap(year, { startDate: "2027-06-22", endDate: "2028-06-20" })).toBe(false);
    expect(rangesOverlap(year, { startDate: "2025-09-23", endDate: "2026-09-22" })).toBe(false);
  });

  it("finds the year a candidate overlaps, ignoring the one being edited", () => {
    const years = [
      { id: "a", name: "سال الف", startDate: "2026-09-23", endDate: "2027-06-21" },
      { id: "b", name: "سال ب", startDate: "2027-09-23", endDate: "2028-06-20" },
    ];
    expect(findOverlappingYear(years, { startDate: "2027-06-21", endDate: "2027-09-22" })?.id).toBe("a");
    // The exclusion is what makes re-saving a form whose dates were not touched an
    // ordinary save rather than a reported self-overlap.
    expect(findOverlappingYear(years, { startDate: "2026-09-23", endDate: "2027-06-21" }, "a")).toBeNull();
    expect(findOverlappingYear(years, { startDate: "2028-09-23", endDate: "2029-06-20" })).toBeNull();
  });

  it("refuses a reversed range before reporting any overlap", () => {
    const message = academicYearRangeError({ startDate: "2027-06-21", endDate: "2026-09-23" }, []);
    expect(message).toContain("پایان");
  });

  it("reports the same overlap sentence the server does, naming no year", () => {
    // The live message and the server's refusal are the same sentence for the same rule:
    // a live one that named the conflicting year would leave the administrator reading one
    // wording as they type and another if they submit anyway.
    const years = [{ id: "a", name: "سال تحصیلی ۱۴۰۵–۱۴۰۶", startDate: "2026-09-23", endDate: "2027-06-21" }];
    const message = academicYearRangeError({ startDate: "2027-01-01", endDate: "2027-12-31" }, years);
    expect(message).toBe("بازه زمانی انتخاب‌شده با سال تحصیلی دیگری هم‌پوشانی دارد.");
  });

  it("reports nothing while a field is still empty", () => {
    // The form runs this as the person types, and half a range is not a mistake.
    expect(academicYearRangeError({ startDate: "", endDate: "2027-06-21" }, [])).toBeNull();
    expect(academicYearRangeError({ startDate: "2026-09-23", endDate: "" }, [])).toBeNull();
  });
});

describe("default academic year range", () => {
  it("runs from 1 Mehr to 31 Khordad of the following Jalali year", () => {
    const range = defaultAcademicYearRange(1405);
    expect(range.start).toEqual({ jy: 1405, jm: 7, jd: 1 });
    expect(range.end).toEqual({ jy: 1406, jm: 3, jd: 31 });
  });

  it("labels the pair of Jalali years in Persian digits", () => {
    expect(academicYearRangeLabel(1405)).toBe("۱۴۰۵–۱۴۰۶");
  });
});
