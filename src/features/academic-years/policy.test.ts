import { describe, expect, it } from "vitest";

import { assertGlobalAcademicYearTransition, isGlobalAcademicYearEditable } from "./policy";

describe("global academic year lifecycle", () => {
  it("allows draft to publish and archive, published to archive", () => {
    expect(() => assertGlobalAcademicYearTransition("DRAFT", "PUBLISHED")).not.toThrow();
    expect(() => assertGlobalAcademicYearTransition("PUBLISHED", "ARCHIVED")).not.toThrow();
    expect(() => assertGlobalAcademicYearTransition("DRAFT", "ARCHIVED")).not.toThrow();
  });

  it("does not reopen a published or archived year", () => {
    expect(() => assertGlobalAcademicYearTransition("PUBLISHED", "DRAFT")).toThrow();
    expect(() => assertGlobalAcademicYearTransition("PUBLISHED", "PUBLISHED")).not.toThrow();
    expect(() => assertGlobalAcademicYearTransition("ARCHIVED", "PUBLISHED")).toThrow();
  });

  it("treats only a draft year's identity as editable", () => {
    expect(isGlobalAcademicYearEditable("DRAFT")).toBe(true);
    expect(isGlobalAcademicYearEditable("PUBLISHED")).toBe(false);
    expect(isGlobalAcademicYearEditable("ARCHIVED")).toBe(false);
  });
});
