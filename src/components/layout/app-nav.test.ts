import { describe, expect, it } from "vitest";

import { activeHref } from "./app-nav";
import { navigationForRole } from "./nav-items";

const adminSections = navigationForRole("SCHOOL_ADMIN");
const teacherSections = navigationForRole("TEACHER");

function labels(sections: ReturnType<typeof navigationForRole>) {
  return sections.flatMap((section) => section.items.map((item) => item.label));
}

describe("navigationForRole", () => {
  it("shows school-management items to School Admins", () => {
    expect(labels(adminSections)).toContain("دانش‌آموزان");
    expect(labels(adminSections)).toContain("کلاس‌ها");
    expect(labels(adminSections)).toContain("برنامه هفتگی");
    expect(labels(adminSections)).toContain("ساختار آموزشی");
  });

  it("hides School Admin only routes from Teachers but keeps attendance and activities", () => {
    const teacherLabels = labels(teacherSections);
    expect(teacherLabels).not.toContain("دانش‌آموزان");
    expect(teacherLabels).not.toContain("کلاس‌ها");
    expect(teacherLabels).not.toContain("ساختار آموزشی");
    expect(teacherLabels).not.toContain("برنامه هفتگی");
    expect(teacherLabels).toContain("حضور و غیاب");
    expect(teacherLabels).toContain("فعالیت‌های کلاسی");
    expect(teacherLabels).toContain("گزارش‌ها");
    expect(teacherLabels).toContain("داشبورد");
  });

  it("drops role-scoped items when role is unknown", () => {
    // Nothing in the school menu is an all-role placeholder any more: every entry names the
    // roles it is for, so an unknown role sees no school section at all.
    const unknown = labels(navigationForRole(null));
    expect(unknown).not.toContain("اطلاع‌رسانی");
    expect(unknown).not.toContain("دانش‌آموزان");
    expect(unknown).not.toContain("فعالیت‌های کلاسی");
  });

  it("never leaves an empty section", () => {
    for (const sections of [adminSections, teacherSections, navigationForRole(null)]) {
      expect(sections.every((section) => section.items.length > 0)).toBe(true);
    }
  });
});

describe("activeHref", () => {
  it("matches an exact route", () => {
    expect(activeHref("/dashboard", adminSections)).toBe("/dashboard");
  });

  it("keeps the parent highlighted on nested routes", () => {
    expect(activeHref("/students/new", adminSections)).toBe("/students");
    expect(activeHref("/students/9f1c", adminSections)).toBe("/students");
  });

  it("prefers the longest matching href", () => {
    expect(activeHref("/academics/classrooms", adminSections)).toBe("/academics/classrooms");
    expect(activeHref("/academics", adminSections)).toBe("/academics");
    expect(activeHref("/academics/years", adminSections)).toBe("/academics");
  });

  it("does not match a partial segment", () => {
    expect(activeHref("/students-archive", adminSections)).toBeNull();
  });

  it("highlights the activities, reports, and notifications routes", () => {
    expect(activeHref("/activities", adminSections)).toBe("/activities");
    expect(activeHref("/activities/abc", adminSections)).toBe("/activities");
    expect(activeHref("/reports", adminSections)).toBe("/reports");
    expect(activeHref("/notifications", adminSections)).toBe("/notifications");
  });
});
