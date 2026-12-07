import { describe, expect, it } from "vitest";

import { toAsciiDigits, toDigitsOnly } from "./digits";

describe("toAsciiDigits", () => {
  it("translates Persian and Arabic numerals and keeps everything else", () => {
    expect(toAsciiDigits("۰۹۱۲")).toBe("0912");
    expect(toAsciiDigits("٠٩١٢")).toBe("0912");
    // The point of the difference from `toDigitsOnly`: a value that legitimately holds
    // letters and separators keeps them.
    expect(toAsciiDigits("P-۷۷۸۸")).toBe("P-7788");
  });
});

describe("toDigitsOnly", () => {
  it("translates localized numerals", () => {
    expect(toDigitsOnly("۰۹۱۲۳۴۵۶۷۸۹")).toBe("09123456789");
    expect(toDigitsOnly("٠٩١٢٣٤٥٦٧٨٩")).toBe("09123456789");
    expect(toDigitsOnly("۱۲۳۴")).toBe("1234");
  });

  it("drops letters, symbols, spaces, and separators", () => {
    // This is the difference from `toAsciiDigits`, and the reason a numeric field is not
    // built on that one: an identifier field holds digits and nothing else.
    expect(toDigitsOnly("P-7788")).toBe("7788");
    expect(toDigitsOnly("0912 345 6789")).toBe("09123456789");
    expect(toDigitsOnly("(0912) 345-6789")).toBe("09123456789");
    expect(toDigitsOnly("abc")).toBe("");
    expect(toDigitsOnly("12a3")).toBe("123");
  });

  it("returns an empty string for input with no digits at all", () => {
    expect(toDigitsOnly("")).toBe("");
    expect(toDigitsOnly("  ")).toBe("");
    expect(toDigitsOnly("---")).toBe("");
  });

  it("leaves an already-canonical value untouched", () => {
    for (const value of ["0", "09123456789", "123456"]) {
      expect(toDigitsOnly(value)).toBe(value);
    }
  });
});
