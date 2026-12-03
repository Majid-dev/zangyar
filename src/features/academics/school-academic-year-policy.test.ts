import { describe, expect, it } from "vitest";

import {
  acceptsEnrollments,
  assertAcademicYearTransition,
  isEditableAcademicYear,
  isOperationalAcademicYear,
} from "./policy";

describe("school academic year lifecycle", () => {
  it("allows beginning, stopping admissions, resuming, and closing", () => {
    expect(() => assertAcademicYearTransition("NOT_ACTIVATED", "ACTIVE")).not.toThrow();
    expect(() => assertAcademicYearTransition("ACTIVE", "REGISTRATION_CLOSED")).not.toThrow();
    expect(() => assertAcademicYearTransition("REGISTRATION_CLOSED", "ACTIVE")).not.toThrow();
    expect(() => assertAcademicYearTransition("ACTIVE", "CLOSED")).not.toThrow();
    expect(() => assertAcademicYearTransition("REGISTRATION_CLOSED", "CLOSED")).not.toThrow();
  });

  it("does not reopen a closed year", () => {
    for (const next of ["NOT_ACTIVATED", "ACTIVE", "REGISTRATION_CLOSED"] as const) {
      expect(() => assertAcademicYearTransition("CLOSED", next)).toThrow();
    }
  });

  it("treats a never-started year as either beginnable or abandonable", () => {
    expect(() => assertAcademicYearTransition("NOT_ACTIVATED", "CLOSED")).not.toThrow();
  });

  it("accepts enrollments only before a closed state", () => {
    expect(acceptsEnrollments("NOT_ACTIVATED")).toBe(true);
    expect(acceptsEnrollments("ACTIVE")).toBe(true);
    expect(acceptsEnrollments("REGISTRATION_CLOSED")).toBe(false);
    expect(acceptsEnrollments("CLOSED")).toBe(false);
  });

  it("allows editing only before admissions close", () => {
    expect(isEditableAcademicYear("NOT_ACTIVATED")).toBe(true);
    expect(isEditableAcademicYear("ACTIVE")).toBe(true);
    expect(isEditableAcademicYear("REGISTRATION_CLOSED")).toBe(false);
    expect(isEditableAcademicYear("CLOSED")).toBe(false);
  });

  it("treats a running or admissions-closed year as operational", () => {
    expect(isOperationalAcademicYear("NOT_ACTIVATED")).toBe(false);
    expect(isOperationalAcademicYear("ACTIVE")).toBe(true);
    expect(isOperationalAcademicYear("REGISTRATION_CLOSED")).toBe(true);
    expect(isOperationalAcademicYear("CLOSED")).toBe(false);
  });
});
