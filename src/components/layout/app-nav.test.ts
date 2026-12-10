import { describe, expect, it } from "vitest";

import { activeHref } from "./app-nav";
import { navigationForRole } from "./nav-items";

const adminSections = navigationForRole("SCHOOL_ADMIN");
const teacherSections = navigationForRole("TEACHER");

function labels(sections: ReturnType<typeof navigationForRole>) {
  return sections.flatMap((section) => section.items.flatMap((item) => [item.label, ...(item.children ?? []).map((child) => child.label)]));
}

describe("navigationForRole", () => {
  it("shows school-management items to School Admins", () => {
    expect(labels(adminSections)).toContain("دانش‌آموزان");
    expect(labels(adminSections)).toContain("کلاس‌ها");
    expect(labels(adminSections)).toContain("برنامه هفتگی");
    expect(labels(adminSections)).toContain("ساختار آموزشی");
  });

  it("keeps the specified top-level order for a School Admin", () => {
    expect(adminSections.flatMap((section) => section.items.map((item) => item.label))).toEqual([
      "داشبورد",
      "مدیریت مدرسه",
      "ساختار آموزشی",
      "حضور و غیاب",
      "فعالیت کلاسی",
      "اطلاع‌رسانی",
      "گزارش‌ها",
    ]);
  });

  it("nests notification settings and history under اطلاع‌رسانی", () => {
    const group = adminSections.flatMap((section) => section.items).find((item) => item.label === "اطلاع‌رسانی");
    expect(group?.children?.map((child) => [child.label, child.href])).toEqual([
      ["تنظیمات اطلاع‌رسانی", "/notifications"],
      ["سابقه ارسال", "/notifications/history"],
    ]);
  });

  it("lists the three report views under گزارش‌ها", () => {
    const group = adminSections.flatMap((section) => section.items).find((item) => item.label === "گزارش‌ها");
    expect(group?.children?.map((child) => child.label)).toEqual(["گزارش روزانه", "گزارش ماهانه", "خلاصه کلاس"]);
  });

  it("hides School Admin only routes from Teachers but keeps attendance and activities", () => {
    const teacherLabels = labels(teacherSections);
    expect(teacherLabels).not.toContain("دانش‌آموزان");
    expect(teacherLabels).not.toContain("کلاس‌ها");
    expect(teacherLabels).not.toContain("ساختار آموزشی");
    expect(teacherLabels).not.toContain("برنامه هفتگی");
    expect(teacherLabels).not.toContain("مدیریت مدرسه");
    expect(teacherLabels).not.toContain("اطلاع‌رسانی");
    expect(teacherLabels).toContain("حضور و غیاب");
    expect(teacherLabels).toContain("فعالیت کلاسی");
    expect(teacherLabels).toContain("گزارش روزانه");
    expect(teacherLabels).toContain("داشبورد");
  });

  it("drops role-scoped items when role is unknown", () => {
    const unknown = labels(navigationForRole(null));
    expect(unknown).not.toContain("اطلاع‌رسانی");
    expect(unknown).not.toContain("دانش‌آموزان");
    expect(unknown).not.toContain("فعالیت کلاسی");
  });

  it("never leaves an empty section or group", () => {
    for (const sections of [adminSections, teacherSections, navigationForRole(null)]) {
      expect(sections.every((section) => section.items.length > 0)).toBe(true);
      expect(sections.every((section) => section.items.every((item) => !item.children || item.children.length > 0))).toBe(true);
    }
  });
});

const noQuery = new URLSearchParams();

describe("activeHref", () => {
  it("matches an exact route", () => {
    expect(activeHref("/dashboard", adminSections, noQuery)).toBe("/dashboard");
  });

  it("keeps the parent highlighted on nested routes", () => {
    expect(activeHref("/students/new", adminSections, noQuery)).toBe("/students");
    expect(activeHref("/students/9f1c", adminSections, noQuery)).toBe("/students");
    expect(activeHref("/notifications/abc", adminSections, noQuery)).toBe("/notifications");
  });

  it("prefers the longest matching href", () => {
    expect(activeHref("/academics/classrooms", adminSections, noQuery)).toBe("/academics/classrooms");
    expect(activeHref("/academics/years", adminSections, noQuery)).toBe("/academics/years");
  });

  it("does not match a partial segment", () => {
    expect(activeHref("/students-archive", adminSections, noQuery)).toBeNull();
  });

  it("highlights the activities, history, and report views", () => {
    expect(activeHref("/activities", adminSections, noQuery)).toBe("/activities");
    expect(activeHref("/notifications/history", adminSections, noQuery)).toBe("/notifications/history");
    expect(activeHref("/reports", adminSections, noQuery)).toBe("/reports");
    expect(activeHref("/reports", adminSections, new URLSearchParams("view=monthly"))).toBe("/reports?view=monthly");
  });
});
