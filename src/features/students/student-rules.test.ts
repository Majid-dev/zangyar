import { describe, expect, it } from "vitest";

import {
  ageInYears,
  birthDateRefusal,
  birthDateWindow,
  isValidNationalIdChecksum,
  nationalIdRefusal,
  nationalIdWithChecksum,
  shiftIsoYears,
  studentIdRefusal,
} from "./student-rules";

describe("student number", () => {
  it("accepts 8 to 11 digits", () => {
    expect(studentIdRefusal("12345678")).toBeNull();
    expect(studentIdRefusal("123456789")).toBeNull();
    expect(studentIdRefusal("12345678901")).toBeNull();
  });

  it("refuses shorter, longer, and non-digit values", () => {
    expect(studentIdRefusal("1234567")).not.toBeNull();
    expect(studentIdRefusal("123456789012")).not.toBeNull();
    expect(studentIdRefusal("1234567a")).not.toBeNull();
    expect(studentIdRefusal("")).not.toBeNull();
  });

  it("counts Persian and Arabic digits as digits", () => {
    expect(studentIdRefusal("۱۲۳۴۵۶۷۸")).toBeNull();
    expect(studentIdRefusal("١٢٣٤٥٦٧٨")).toBeNull();
  });
});

describe("national ID checksum", () => {
  it("accepts a checksum-valid value", () => {
    const value = nationalIdWithChecksum("123456789");
    expect(isValidNationalIdChecksum(value)).toBe(true);
    expect(nationalIdRefusal(value)).toBeNull();
  });

  it("refuses a wrong length and a failed checksum", () => {
    expect(nationalIdRefusal("123456789")).not.toBeNull();
    expect(nationalIdRefusal("12345678901")).not.toBeNull();
    expect(nationalIdRefusal("1234567890")).not.toBeNull();
  });

  it("refuses a repeated-digit value", () => {
    expect(isValidNationalIdChecksum("1111111111")).toBe(false);
    expect(isValidNationalIdChecksum("0000000000")).toBe(false);
  });

  it("normalizes Persian digits before checking", () => {
    const value = nationalIdWithChecksum("987654321");
    const persian = value.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
    expect(nationalIdRefusal(persian)).toBeNull();
  });
});

describe("age and birth date", () => {
  const today = "2026-12-01";

  it("counts whole years by calendar, not subtraction", () => {
    expect(ageInYears("2007-12-02", today)).toBe(18);
    expect(ageInYears("2007-12-01", today)).toBe(19);
    expect(ageInYears("2007-11-30", today)).toBe(19);
  });

  it("refuses a student who is exactly nineteen", () => {
    expect(birthDateRefusal("2007-12-01", today)).not.toBeNull();
    expect(birthDateRefusal("2007-12-02", today)).toBeNull();
  });

  it("refuses a future birth date and one beyond the window", () => {
    expect(birthDateRefusal("2027-01-01", today)).not.toBeNull();
    expect(birthDateRefusal("2000-01-01", today)).not.toBeNull();
  });

  it("computes a twenty-year window ending today", () => {
    expect(birthDateWindow(today)).toEqual({ earliest: "2006-12-01", latest: today });
  });

  it("shifts a leap day to the last valid day of the month", () => {
    expect(shiftIsoYears("2024-02-29", 1)).toBe("2023-02-28");
  });

  it("requires a birth date", () => {
    expect(birthDateRefusal(null, today)).not.toBeNull();
    expect(birthDateRefusal("", today)).not.toBeNull();
  });
});
