import { describe, expect, it } from "vitest";

import { clampMonthToYear, jalaliMonthForDate, jalaliMonthRange } from "./month-range";

describe("jalaliMonthRange", () => {
  it("converts Mehr 1405 to its Gregorian half-open range", () => {
    const range = jalaliMonthRange(1405, 7);
    expect(range).not.toBeNull();
    // 1 Mehr 1405 is 23 September 2026; the month has 30 days, so the next month opens 23 October.
    expect(range!.start).toBe("2026-09-23");
    expect(range!.endInclusive).toBe("2026-10-22");
    expect(range!.endExclusive).toBe("2026-10-23");
    expect(range!.days).toBe(30);
    expect(range!.label).toBe("مهر ۱۴۰۵");
  });

  it("has six 31-day months, then five 30-day months", () => {
    expect(jalaliMonthRange(1405, 1)!.days).toBe(31);
    expect(jalaliMonthRange(1405, 6)!.days).toBe(31);
    expect(jalaliMonthRange(1405, 7)!.days).toBe(30);
    expect(jalaliMonthRange(1405, 11)!.days).toBe(30);
  });

  it("gives Esfand 30 days in a leap year and 29 otherwise", () => {
    // 1403 is a Jalali leap year; 1404 is not.
    expect(jalaliMonthRange(1403, 12)!.days).toBe(30);
    expect(jalaliMonthRange(1404, 12)!.days).toBe(29);
  });

  it("refuses a month outside 1..12", () => {
    expect(jalaliMonthRange(1405, 0)).toBeNull();
    expect(jalaliMonthRange(1405, 13)).toBeNull();
  });

  it("is expressed with start < endExclusive and no gap", () => {
    const range = jalaliMonthRange(1406, 1)!;
    expect(range.start < range.endInclusive).toBe(true);
    expect(range.endInclusive < range.endExclusive).toBe(true);
  });
});

describe("clampMonthToYear", () => {
  const month = jalaliMonthRange(1405, 7)!; // 2026-09-23 .. 2026-10-22 inclusive

  it("returns the month unchanged when the year contains it", () => {
    const clamped = clampMonthToYear(month, { startDate: "2026-09-01", endDate: "2027-06-21" });
    expect(clamped).toEqual({ start: month.start, endExclusive: month.endExclusive, empty: false });
  });

  it("trims the start to a year that opens mid-month", () => {
    const clamped = clampMonthToYear(month, { startDate: "2026-10-01", endDate: "2027-06-21" });
    expect(clamped.start).toBe("2026-10-01");
    expect(clamped.empty).toBe(false);
  });

  it("trims the end to a year that closes mid-month", () => {
    const clamped = clampMonthToYear(month, { startDate: "2026-09-01", endDate: "2026-10-10" });
    expect(clamped.endExclusive).toBe("2026-10-10");
  });

  it("reports an empty intersection when the year does not reach the month", () => {
    const clamped = clampMonthToYear(month, { startDate: "2027-01-01", endDate: "2027-06-21" });
    expect(clamped.empty).toBe(true);
  });

  it("treats the year's end date as exclusive, so a month starting on it is empty", () => {
    const clamped = clampMonthToYear(month, { startDate: "2026-01-01", endDate: month.start });
    expect(clamped.empty).toBe(true);
  });
});

describe("jalaliMonthForDate", () => {
  it("finds the month a Gregorian date falls in", () => {
    expect(jalaliMonthForDate("2026-12-04")).toEqual({ jy: 1405, jm: 9, range: jalaliMonthRange(1405, 9) });
  });

  it("returns null for an unusable date", () => {
    expect(jalaliMonthForDate("2026-13-40")).toBeNull();
  });
});
