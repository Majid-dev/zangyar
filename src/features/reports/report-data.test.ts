import { describe, expect, it, vi } from "vitest";

// `report-data` reaches the database through `queries`, which is server-only; the suite
// exercises only its pure helpers, so the module guard is stubbed exactly as the other
// server-module unit tests do.
vi.mock("server-only", () => ({}));

import {
  monthsForYear,
  parseMonthValue,
  resolveSelectedYear,
} from "./report-data";

const year = { id: "y-1405", code: "1405", name: "سال ۱۴۰۵", status: "ACTIVE" as const, startDate: "2026-09-23", endDate: "2027-06-21" };
const closedYear = { id: "y-1404", code: "1404", name: "سال ۱۴۰۴", status: "CLOSED" as const, startDate: "2025-09-23", endDate: "2026-06-21" };

describe("resolveSelectedYear", () => {
  it("returns null when the school has no years", () => {
    expect(resolveSelectedYear([], undefined)).toBeNull();
  });

  it("honours a requested year the school actually holds", () => {
    expect(resolveSelectedYear([year, closedYear], closedYear.id)?.id).toBe(closedYear.id);
  });

  it("ignores a requested id from another school and falls back to the running year", () => {
    expect(resolveSelectedYear([closedYear, year], "not-this-school")?.id).toBe(year.id);
  });

  it("falls back to the first year when none is running", () => {
    expect(resolveSelectedYear([closedYear], undefined)?.id).toBe(closedYear.id);
  });
});

describe("monthsForYear", () => {
  it("lists only the months the term touches", () => {
    const months = monthsForYear({
      startDate: "2026-11-01",
      endDate: "2027-01-15",
    });
    // November 2026 is Aban, January 2027 is Dey: three months in all.
    expect(months.map((month) => month.value)).toEqual(["1405-8", "1405-9", "1405-10"]);
  });

  it("starts at the month containing the year's first day, not at Farvardin", () => {
    const months = monthsForYear(year);
    expect(months[0].value).toBe("1405-7");
  });

  it("stops after the month containing the year's last day", () => {
    const months = monthsForYear(year);
    expect(months[months.length - 1].value).toBe("1406-3");
  });

  it("returns nothing for an unreadable range", () => {
    expect(monthsForYear({ startDate: "not-a-date", endDate: "2027-01-01" })).toEqual([]);
  });
});

describe("parseMonthValue", () => {
  it("parses the picker's value", () => {
    expect(parseMonthValue("1405-9")).toEqual({ jy: 1405, jm: 9 });
  });

  it("refuses a missing or malformed value", () => {
    expect(parseMonthValue(undefined)).toBeNull();
    expect(parseMonthValue("1405")).toBeNull();
    expect(parseMonthValue("1405-13")).toBeNull();
    expect(parseMonthValue("۱۴۰۵-۹")).toBeNull();
  });
});
