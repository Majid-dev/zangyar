import { describe, expect, it } from "vitest";

import { assertSchoolStatusTransition, isOperationalSchool, SCHOOL_STATUS_LABELS } from "./policy";

describe("school lifecycle rules", () => {
  it("allows suspension and reactivation, but not archived reactivation", () => {
    expect(() => assertSchoolStatusTransition("ACTIVE", "SUSPENDED")).not.toThrow();
    expect(() => assertSchoolStatusTransition("SUSPENDED", "ACTIVE")).not.toThrow();
    expect(() => assertSchoolStatusTransition("ACTIVE", "ARCHIVED")).not.toThrow();
    expect(() => assertSchoolStatusTransition("ARCHIVED", "ACTIVE")).toThrow();
  });

  it("treats only an active school as operational", () => {
    expect(isOperationalSchool("ACTIVE")).toBe(true);
    expect(isOperationalSchool("SUSPENDED")).toBe(false);
    expect(isOperationalSchool("ARCHIVED")).toBe(false);
  });

  it("labels every status", () => {
    for (const status of ["ACTIVE", "SUSPENDED", "ARCHIVED"] as const) {
      expect(SCHOOL_STATUS_LABELS[status].length).toBeGreaterThan(0);
    }
  });
});
