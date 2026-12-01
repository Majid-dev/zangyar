import { describe, expect, it } from "vitest";

import { todayIso } from "@/lib/jalali";

import { createEnrollmentSchema, createGuardianSchema, createStudentSchema, linkGuardianSchema, updateStudentSchema } from "./schema";
import { nationalIdWithChecksum, shiftIsoYears } from "./student-rules";

const tenYearsAgo = shiftIsoYears(todayIso(), 10);
const uuid = "11111111-1111-4111-8111-111111111111";

describe("student schemas", () => {
  it("normalizes student identifiers", () => {
    const student = createStudentSchema.parse({ admissionNumber: "  ۱۲۳۴۵۶۷۸  ", firstName: "آرین", lastName: "احمدی", nationalId: nationalIdWithChecksum("123456789"), birthDate: tenYearsAgo });
    expect(student.admissionNumber).toBe("12345678");
  });

  it("accepts a checksum-valid national ID and normalizes Persian digits", () => {
    const nationalId = nationalIdWithChecksum("123456789");
    const persian = nationalId.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
    const student = createStudentSchema.parse({ admissionNumber: "12345678", firstName: "آرین", lastName: "احمدی", nationalId: persian, birthDate: tenYearsAgo });
    expect(student.nationalId).toBe(nationalId);
  });

  it("refuses a student number out of range", () => {
    expect(createStudentSchema.safeParse({ admissionNumber: "123", firstName: "آ", lastName: "ا", nationalId: nationalIdWithChecksum("123456789"), birthDate: tenYearsAgo }).success).toBe(false);
    expect(createStudentSchema.safeParse({ admissionNumber: "123456789012", firstName: "آ", lastName: "ا", nationalId: nationalIdWithChecksum("123456789"), birthDate: tenYearsAgo }).success).toBe(false);
  });

  it("refuses a missing or invalid national ID", () => {
    expect(createStudentSchema.safeParse({ admissionNumber: "12345678", firstName: "آ", lastName: "ا", nationalId: null, birthDate: tenYearsAgo }).success).toBe(false);
    expect(createStudentSchema.safeParse({ admissionNumber: "12345678", firstName: "آ", lastName: "ا", nationalId: "1234567890", birthDate: tenYearsAgo }).success).toBe(false);
  });

  it("refuses a missing birth date and a student who is nineteen or older", () => {
    expect(createStudentSchema.safeParse({ admissionNumber: "12345678", firstName: "آ", lastName: "ا", nationalId: nationalIdWithChecksum("123456789"), birthDate: null }).success).toBe(false);
    expect(createStudentSchema.safeParse({ admissionNumber: "12345678", firstName: "آ", lastName: "ا", nationalId: nationalIdWithChecksum("123456789"), birthDate: shiftIsoYears(todayIso(), 19) }).success).toBe(false);
  });

  it("rejects invalid guardian mobile", () => expect(() => createGuardianSchema.parse({ firstName: "مریم", lastName: "احمدی", normalizedMobile: "0912" })).toThrow());
  it("requires an enrollment end after its start", () => expect(() => createEnrollmentSchema.parse({ studentId: "11111111-1111-4111-8111-111111111111", academicYearId: "22222222-2222-4222-8222-222222222222", classroomId: "33333333-3333-4333-8333-333333333333", startDate: "2026-09-23", endDate: "2026-09-23" })).toThrow());
  it("requires a relationship type", () => expect(() => linkGuardianSchema.parse({ studentId: "11111111-1111-4111-8111-111111111111", guardianId: "22222222-2222-4222-8222-222222222222", relationshipType: "" })).toThrow());
});

describe("edit schema", () => {
  it("accepts a partial payload without re-requiring the identity fields", () => {
    const parsed = updateStudentSchema.parse({ studentId: uuid, firstName: "تازه" });
    expect(parsed).toMatchObject({ studentId: uuid, firstName: "تازه" });
    expect(parsed.admissionNumber).toBeUndefined();
    expect(parsed.nationalId).toBeUndefined();
    expect(parsed.birthDate).toBeUndefined();
  });

  it("still normalizes and checks a value that is present", () => {
    const parsed = updateStudentSchema.parse({ studentId: uuid, admissionNumber: " ۱۲۳۴۵۶۷۸ " });
    expect(parsed.admissionNumber).toBe("12345678");
    expect(updateStudentSchema.safeParse({ studentId: uuid, admissionNumber: "12" }).success).toBe(false);
  });

  it("requires an edit's present national ID and birth date to be valid", () => {
    expect(updateStudentSchema.safeParse({ studentId: uuid, nationalId: "123" }).success).toBe(false);
    expect(updateStudentSchema.safeParse({ studentId: uuid, birthDate: shiftIsoYears(todayIso(), 20) }).success).toBe(false);
  });
});
