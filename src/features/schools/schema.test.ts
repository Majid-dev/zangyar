import { describe, expect, it } from "vitest";

import { addSchoolMembershipSchema, createSchoolSchema, setSchoolStatusSchema, updateSchoolIdentitySchema } from "./schema";

describe("platform school schemas", () => {
  it("accepts a platform code and defaults the timezone", () => {
    const parsed = createSchoolSchema.parse({ name: "دبیرستان حکمت", code: "HONAR-01" });
    expect(parsed.code).toBe("HONAR-01");
    expect(parsed.timezone).toBe("Asia/Tehran");
  });

  it("refuses a code with characters that do not survive a spreadsheet or URL", () => {
    for (const code of ["مدرسه", "A B", "a/b", "a.b", "x"]) {
      expect(createSchoolSchema.safeParse({ name: "مدرسه", code }).success).toBe(false);
    }
  });

  it("trims a pasted code rather than storing the whitespace", () => {
    expect(createSchoolSchema.parse({ name: "مدرسه", code: "  HONAR-02  " }).code).toBe("HONAR-02");
  });

  it("allows an existing school to be saved without a code, but not a new one", () => {
    const base = { name: "مدرسه", timezone: "Asia/Tehran", phone: null, address: null };
    expect(updateSchoolIdentitySchema.safeParse({ ...base, schoolId: crypto.randomUUID(), code: null }).success).toBe(true);
    expect(createSchoolSchema.safeParse({ name: "مدرسه", code: "" }).success).toBe(false);
    expect(createSchoolSchema.safeParse({ name: "مدرسه" }).success).toBe(false);
  });

  it("accepts only the two school-level roles on a membership", () => {
    const schoolId = crypto.randomUUID();
    expect(addSchoolMembershipSchema.safeParse({ schoolId, mobile: "09120000000", role: "SCHOOL_ADMIN" }).success).toBe(true);
    expect(addSchoolMembershipSchema.safeParse({ schoolId, mobile: "09120000000", role: "TEACHER" }).success).toBe(true);
    for (const role of ["PLATFORM_ADMIN", "OWNER", "SUPERADMIN"]) {
      expect(addSchoolMembershipSchema.safeParse({ schoolId, mobile: "09120000000", role }).success).toBe(false);
    }
  });

  it("accepts only the three school statuses", () => {
    const schoolId = crypto.randomUUID();
    for (const status of ["ACTIVE", "SUSPENDED", "ARCHIVED"]) {
      expect(setSchoolStatusSchema.safeParse({ schoolId, status }).success).toBe(true);
    }
    expect(setSchoolStatusSchema.safeParse({ schoolId, status: "DELETED" }).success).toBe(false);
  });
});
