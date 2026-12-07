import { describe, expect, it } from "vitest";

import { todayIso } from "@/lib/jalali";

import { registerStudentWorkflowSchema, studentLookupSchema } from "./schema";
import { nationalIdWithChecksum, shiftIsoYears } from "./student-rules";

const uuidA = "11111111-1111-4111-8111-111111111111";
const uuidB = "22222222-2222-4222-8222-222222222222";
const nationalId = nationalIdWithChecksum("123456789");
const birthDate = shiftIsoYears(todayIso(), 8);

function workflow(overrides: Record<string, unknown> = {}) {
  return {
    nationalId,
    studentNumber: "12345678",
    student: { firstName: "آرین", lastName: "احمدی", birthDate },
    guardians: [],
    enrollment: { admissionNumber: "A-1", academicYearId: uuidA, classroomId: uuidB, startDate: "2026-09-23", endDate: null },
    ...overrides,
  };
}

describe("studentLookupSchema", () => {
  it("normalizes Persian numerals for both identifier kinds", () => {
    const persian = nationalId.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
    expect(studentLookupSchema.parse({ kind: "nationalId", value: persian }).value).toBe(nationalId);
    expect(studentLookupSchema.parse({ kind: "studentNumber", value: " ۱۲۳۴۵۶۷۸ " }).value).toBe("12345678");
  });

  it("refuses a national ID that is not ten digits", () => {
    const result = studentLookupSchema.safeParse({ kind: "nationalId", value: "12345" });
    expect(result.success).toBe(false);
  });

  it("refuses a student number out of the 8–11 digit range", () => {
    expect(studentLookupSchema.safeParse({ kind: "studentNumber", value: "1234567" }).success).toBe(false);
    expect(studentLookupSchema.safeParse({ kind: "studentNumber", value: "123456789012" }).success).toBe(false);
  });

  it("refuses non-numeric characters rather than stripping them", () => {
    expect(studentLookupSchema.safeParse({ kind: "studentNumber", value: "1234-5678" }).success).toBe(false);
    expect(studentLookupSchema.safeParse({ kind: "nationalId", value: "abc1234567" }).success).toBe(false);
  });
});

describe("registerStudentWorkflowSchema", () => {
  it("accepts a new identity with an enrollment", () => {
    const parsed = registerStudentWorkflowSchema.parse(workflow());
    expect(parsed.student?.firstName).toBe("آرین");
    expect(parsed.enrollment.classroomId).toBe(uuidB);
  });

  it("accepts reusing an existing identity without an identity payload", () => {
    const parsed = registerStudentWorkflowSchema.parse(workflow({ student: null }));
    expect(parsed.student).toBeNull();
    expect(parsed.nationalId).toBe(nationalId);
  });

  it("normalizes identifiers before they reach the service", () => {
    const persian = "۱۲۳۴۵۶۷۸";
    const parsed = registerStudentWorkflowSchema.parse(workflow({ studentNumber: persian }));
    expect(parsed.studentNumber).toBe("12345678");
  });

  it("still validates an identity payload that is supplied", () => {
    expect(registerStudentWorkflowSchema.safeParse(workflow({ student: { firstName: "", lastName: "ا", birthDate } })).success).toBe(false);
    expect(registerStudentWorkflowSchema.safeParse(workflow({ student: { firstName: "آ", lastName: "ا", birthDate: "2026-02-31" } })).success).toBe(false);
  });

  it("requires exactly one enrollment, not an optional one", () => {
    expect(registerStudentWorkflowSchema.safeParse(workflow({ enrollment: null })).success).toBe(false);
  });

  it("refuses more than one primary guardian and an SMS guardian without a mobile", () => {
    const guardian = { firstName: "م", lastName: "ا", normalizedMobile: "09120000001", relationshipType: "مادر", isPrimary: true, receivesSms: true, isEmergency: false };
    expect(registerStudentWorkflowSchema.safeParse(workflow({ guardians: [guardian, { ...guardian, normalizedMobile: "09120000002" }] })).success).toBe(false);
    expect(registerStudentWorkflowSchema.safeParse(workflow({ guardians: [{ ...guardian, normalizedMobile: null }] })).success).toBe(false);
  });

  it("refuses an enrollment whose end precedes its start", () => {
    expect(registerStudentWorkflowSchema.safeParse(workflow({ enrollment: { admissionNumber: "A-1", academicYearId: uuidA, classroomId: uuidB, startDate: "2026-09-23", endDate: "2026-09-22" } })).success).toBe(false);
  });
});
