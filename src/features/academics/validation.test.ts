import { describe, expect, it } from "vitest";

import { MAX_CLASSROOM_CAPACITY, classroomCapacityError, duplicateCodeMessage, findDuplicateCode, persianNumber } from "./validation";

describe("classroomCapacityError", () => {
  it("accepts a blank capacity, because not having decided is not a mistake", () => {
    // The column is nullable and the form's field is optional: a school that has not
    // settled a room's capacity yet must not be blocked from creating the room.
    for (const value of ["", "   ", null, undefined]) {
      expect(classroomCapacityError(value)).toBeNull();
    }
  });

  it("accepts a capacity inside the bounds", () => {
    expect(classroomCapacityError("1")).toBeNull();
    expect(classroomCapacityError("30")).toBeNull();
    expect(classroomCapacityError(String(MAX_CLASSROOM_CAPACITY))).toBeNull();
  });

  it("refuses zero with a sentence that says which bound it failed", () => {
    // Zero is the database's own floor — `classrooms_capacity_check` refuses it — so the
    // message has to name the floor rather than say "invalid", or the administrator has
    // nothing to correct.
    const message = classroomCapacityError("0");
    expect(message).toContain("صفر");
    expect(message).toContain("۱");
  });

  it("refuses a negative capacity", () => {
    expect(classroomCapacityError("-4")).toContain("منفی");
  });

  it("refuses a capacity past the product's ceiling, naming it", () => {
    const message = classroomCapacityError(String(MAX_CLASSROOM_CAPACITY + 1));
    expect(message).toContain(persianNumber(MAX_CLASSROOM_CAPACITY));
  });

  it("reads Persian digits, because the field is typed on a Persian keyboard", () => {
    expect(classroomCapacityError("۳۰")).toBeNull();
    expect(classroomCapacityError("۰")).toContain("صفر");
    // Persian and Arabic separators are grouping, not content.
    expect(classroomCapacityError("۱٬۰۰۰")).toBeNull();
  });

  it("refuses a value that is not a number at all", () => {
    for (const value of ["abc", "12a", "1.5", "٣٠x"]) {
      expect(classroomCapacityError(value)).not.toBeNull();
    }
  });
});

describe("findDuplicateCode", () => {
  const peers = [
    { id: "a", code: "A", name: "کلاس اول الف" },
    { id: "b", code: "B", name: "کلاس اول ب" },
  ];

  it("finds the record holding the code", () => {
    expect(findDuplicateCode(peers, "B")?.id).toBe("b");
  });

  it("does not treat the record's own code as a duplicate of itself", () => {
    // The whole reason `excludeId` exists: re-saving an edit form without touching the
    // code must be an ordinary save.
    expect(findDuplicateCode(peers, "A", "a")).toBeNull();
  });

  it("compares trimmed and case-sensitively, matching what the index enforces", () => {
    // The unique index is case-sensitive, so "a" is a code the database would accept.
    // Folding case here would refuse a value the school is entitled to store, which is a
    // worse failure than a near-miss the server still catches.
    expect(findDuplicateCode(peers, "  A  ")?.id).toBe("a");
    expect(findDuplicateCode(peers, "a")).toBeNull();
  });

  it("treats a blank code as no code rather than as a collision", () => {
    expect(findDuplicateCode(peers, "")).toBeNull();
    expect(findDuplicateCode(peers, "   ")).toBeNull();
  });
});

describe("duplicateCodeMessage", () => {
  it("names the record that holds the code, so the administrator knows where to look", () => {
    const message = duplicateCodeMessage({ code: "A", name: "کلاس اول الف" }, "کلاس");
    expect(message).toContain("کلاس اول الف");
    expect(message).toContain("کلاس");
  });
});
