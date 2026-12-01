import { describe, expect, it } from "vitest";

import { classifyMobileInput, splitMobileInput } from "./bulk";

describe("splitMobileInput", () => {
  it("splits on every separator a pasted list actually arrives with", () => {
    // A column out of a spreadsheet, a line from a message, and something typed by hand
    // all reach this as one string, and the administrator did not choose the punctuation.
    const expected = ["09120000001", "09120000002", "09120000003"];
    for (const text of [
      "09120000001,09120000002,09120000003",
      "09120000001; 09120000002;09120000003",
      "09120000001\n09120000002\n09120000003",
      "09120000001 09120000002\t09120000003",
      // Persian and Arabic separators, which is what a Persian keyboard's comma key
      // produces — a splitter that only knew about "," would read the list as one number.
      "09120000001،09120000002؛09120000003",
    ]) {
      expect(splitMobileInput(text)).toEqual(expected);
    }
  });

  it("ignores separators that carry no number", () => {
    // A trailing comma is a formatting accident, not a number the administrator meant.
    expect(splitMobileInput("09120000001,\n\n,  ")).toEqual(["09120000001"]);
  });

  it("reads Persian digits", () => {
    expect(splitMobileInput("۰۹۱۲۰۰۰۰۰۰۱")).toEqual(["09120000001"]);
  });
});

describe("classifyMobileInput", () => {
  it("returns the canonical number for each valid entry", () => {
    const result = classifyMobileInput("09120000001, +989120000002");
    expect(result.map((entry) => entry.mobile)).toEqual(["09120000001", "09120000002"]);
    expect(result.every((entry) => entry.reason === null)).toBe(true);
  });

  it("refuses an entry that is not an Iranian mobile, without failing the batch", () => {
    // The whole point of the batch: one typo must not cost the administrator the rest.
    const result = classifyMobileInput("09120000001, 02123456789, 09120000003");
    expect(result.map((entry) => entry.reason)).toEqual([null, "INVALID", null]);
    expect(result[1].raw).toBe("02123456789");
    expect(result.filter((entry) => entry.reason === null)).toHaveLength(2);
  });

  it("reports a number repeated within the batch, keeping the first", () => {
    const result = classifyMobileInput("09120000001, 09120000001, +989120000001");
    // The third is the same number in another spelling and is a duplicate too.
    expect(result.map((entry) => entry.reason)).toEqual([null, "DUPLICATE_IN_BATCH", "DUPLICATE_IN_BATCH"]);
  });

  it("keeps every entry, so the report can quote what was typed", () => {
    const result = classifyMobileInput("not-a-number, 09120000002");
    expect(result).toHaveLength(2);
    expect(result[0].raw).toBe("not-a-number");
    expect(result[0].mobile).toBeNull();
  });

  it("classifies an empty list as an empty list", () => {
    expect(classifyMobileInput("   \n  ")).toEqual([]);
  });
});
