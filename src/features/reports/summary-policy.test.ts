import { describe, expect, it, vi } from "vitest";

// The module reaches the database through `queries`; the suite exercises only the pure
// helpers, so the server-module guard is stubbed as the other report suites do.
vi.mock("server-only", () => ({}));

import { countOperatingDaysInRange } from "./summary-queries";
import { summaryRange } from "./report-data";

const year = { id: "y", code: "1405", name: "سال", status: "ACTIVE" as const, startDate: "2026-11-22", endDate: "2027-06-21" };

describe("summaryRange", () => {
  it("maps a Jalali month to its Gregorian range", () => {
    const range = summaryRange(year, { jy: 1405, jm: 9 });
    expect(range).toEqual({ start: "2026-11-22", endExclusive: "2026-12-22", outsideYear: false });
  });

  it("clamps a month that starts before the year's first day", () => {
    // Azar 1405 opens on 2026-11-22; this term starts mid-month, on 2026-12-01.
    const midTermYear = { ...year, startDate: "2026-12-01" };
    const range = summaryRange(midTermYear, { jy: 1405, jm: 9 });
    expect(range.start).toBe("2026-12-01");
    expect(range.endExclusive).toBe("2026-12-22");
    expect(range.outsideYear).toBe(false);
  });

  it("reports a month that ends before the year as outside", () => {
    // Mehr 1405 ends 2026-10-22, before this term's first day.
    expect(summaryRange(year, { jy: 1405, jm: 7 }).outsideYear).toBe(true);
  });

  it("reports a month wholly outside the year as outside", () => {
    const range = summaryRange(year, { jy: 1404, jm: 1 });
    expect(range.outsideYear).toBe(true);
  });
});

describe("countOperatingDaysInRange", () => {
  it("counts the weekday dates inside the range", () => {
    // 2026-11-28 is a Saturday; a week Sat..Fri holds one of each weekday.
    expect(countOperatingDaysInRange("2026-11-28", "2026-12-05", [1, 2, 3, 4, 5])).toBe(5);
  });

  it("excludes non-operating days", () => {
    expect(countOperatingDaysInRange("2026-11-28", "2026-12-05", [1])).toBe(1);
  });

  it("returns zero for an empty range or an empty week", () => {
    expect(countOperatingDaysInRange("2026-11-28", "2026-11-28", [1, 2, 3])).toBe(0);
    expect(countOperatingDaysInRange("2026-11-28", "2026-12-05", [])).toBe(0);
  });
});
