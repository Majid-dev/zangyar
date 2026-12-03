import { describe, expect, it } from "vitest";

import { assertAcademicYearTransition } from "./policy";
import { createAcademicYearSchema } from "./schema";

describe("academic lifecycle rules", () => {
  it("allows the supported academic-year lifecycle", () => {
    expect(() => assertAcademicYearTransition("NOT_ACTIVATED", "ACTIVE")).not.toThrow();
    expect(() => assertAcademicYearTransition("ACTIVE", "REGISTRATION_CLOSED")).not.toThrow();
    expect(() => assertAcademicYearTransition("REGISTRATION_CLOSED", "ACTIVE")).not.toThrow();
    expect(() => assertAcademicYearTransition("ACTIVE", "CLOSED")).not.toThrow();
    expect(() => assertAcademicYearTransition("CLOSED", "CLOSED")).not.toThrow();
  });

  it("rejects reopening a closed or archived academic year", () => {
    expect(() => assertAcademicYearTransition("CLOSED", "ACTIVE")).toThrow();
    expect(() => assertAcademicYearTransition("CLOSED", "REGISTRATION_CLOSED")).toThrow();
  });

  it("rejects invalid academic-year dates", () => {
    expect(() => createAcademicYearSchema.parse({
      code: "1405",
      name: "سال تحصیلی",
      startDate: "2027-06-21",
      endDate: "2026-09-23",
    })).toThrow();
  });
});
