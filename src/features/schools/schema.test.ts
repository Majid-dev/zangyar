import { describe, expect, it } from "vitest";

import { addSchoolMembershipSchema, createSchoolSchema, setSchoolStatusSchema, updateSchoolIdentitySchema } from "./schema";

describe("platform school schemas", () => {
  it("accepts a numeric Ministry of Education code and defaults the timezone", () => {
    const parsed = createSchoolSchema.parse({ name: "دبیرستان حکمت", code: "18344567" });
    expect(parsed.code).toBe("18344567");
    expect(parsed.timezone).toBe("Asia/Tehran");
  });

  it("refuses anything that is not digits", () => {
    for (const code of ["مدرسه", "AB12", "12-34", "12/34", "12.34", "1", "12 34", "12a"]) {
      expect(createSchoolSchema.safeParse({ name: "مدرسه", code }).success).toBe(false);
    }
  });

  it("translates Persian and Arabic digits rather than refusing them", () => {
    // The ordinary keyboard here produces these; the stored value is the authority's spelling.
    expect(createSchoolSchema.parse({ name: "مدرسه", code: "۱۸۳۴۴۵۶۷" }).code).toBe("18344567");
    expect(createSchoolSchema.parse({ name: "مدرسه", code: "١٨٣٤٤٥٦٧" }).code).toBe("18344567");
  });

  it("trims a pasted code rather than storing the whitespace", () => {
    expect(createSchoolSchema.parse({ name: "مدرسه", code: "  18344568  " }).code).toBe("18344568");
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
