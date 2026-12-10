import type { SchoolRole } from "@/lib/auth/authorization-core";

export type NavIconName =
  | "dashboard"
  | "students"
  | "transfers"
  | "teachers"
  | "classrooms"
  | "academics"
  | "timetable"
  | "attendance"
  | "activities"
  // The academic-structure group's own children: the school's identity, its grade/lesson
  // catalogue, and its bell schedule — the shapes `/academics` already draws for them.
  | "school"
  | "catalog"
  | "shift"
  | "hours"
  | "reports"
  | "notifications"
  // Platform surface. `schools` is a building, `calendar` a year, `admins` a person
  // with a badge, and `settings` the account page — the same glyph the profile menu
  // uses for the same destination.
  | "schools"
  | "calendar"
  | "admins"
  | "users"
  | "settings";

export type NavItem = {
  href?: string;
  label: string;
  icon: NavIconName;
  roles?: readonly SchoolRole[];
  disabled?: boolean;
  attention?: boolean;
  children?: readonly NavItem[];
};

export type NavSection = { label?: string; items: readonly NavItem[] };

const SCHOOL_NAV_SECTIONS: readonly NavSection[] = [
  {
    items: [
      { href: "/dashboard", label: "داشبورد", icon: "dashboard" },
      {
        label: "مدیریت مدرسه",
        icon: "classrooms",
        children: [
          { href: "/students", label: "دانش‌آموزان", icon: "students", roles: ["SCHOOL_ADMIN"] },
          { href: "/teachers", label: "دبیران", icon: "teachers", roles: ["SCHOOL_ADMIN"] },
          { href: "/academics/classrooms", label: "کلاس‌ها", icon: "classrooms", roles: ["SCHOOL_ADMIN"] },
          { href: "/academics/timetable", label: "برنامه هفتگی", icon: "timetable", roles: ["SCHOOL_ADMIN"] },
        ],
      },
      {
        label: "ساختار آموزشی",
        icon: "academics",
        children: [
          { href: "/academics/school", label: "تنظیمات مدرسه", icon: "school", roles: ["SCHOOL_ADMIN"] },
          { href: "/academics/years", label: "سال‌های تحصیلی", icon: "calendar", roles: ["SCHOOL_ADMIN"] },
          { href: "/academics/catalog", label: "پایه و درس", icon: "catalog", roles: ["SCHOOL_ADMIN"] },
          { href: "/academics/periods", label: "شیفت و زنگ", icon: "shift", roles: ["SCHOOL_ADMIN"] },
          { href: "/academics/hours", label: "ساعات موظفی دبیران", icon: "hours", roles: ["SCHOOL_ADMIN"] },
        ],
      },
      { href: "/attendance", label: "حضور و غیاب", icon: "attendance", roles: ["SCHOOL_ADMIN", "TEACHER"], attention: true },
      { href: "/activities", label: "فعالیت کلاسی", icon: "activities", roles: ["SCHOOL_ADMIN", "TEACHER"] },
      {
        label: "اطلاع‌رسانی",
        icon: "notifications",
        children: [
          { href: "/notifications", label: "تنظیمات اطلاع‌رسانی", icon: "settings", roles: ["SCHOOL_ADMIN"] },
          { href: "/notifications/history", label: "سابقه ارسال", icon: "notifications", roles: ["SCHOOL_ADMIN"] },
        ],
      },
      {
        label: "گزارش‌ها",
        icon: "reports",
        children: [
          { href: "/reports", label: "گزارش روزانه", icon: "reports", roles: ["SCHOOL_ADMIN", "TEACHER"] },
          { href: "/reports?view=monthly", label: "گزارش ماهانه", icon: "reports", roles: ["SCHOOL_ADMIN", "TEACHER"] },
          { href: "/reports?view=classroom", label: "خلاصه کلاس", icon: "classrooms", roles: ["SCHOOL_ADMIN", "TEACHER"] },
        ],
      },
    ],
  },
];

/**
 * Navigation is a presentation concern only: hidden items are still protected by
 * server-side authorization. Role filtering here keeps the shell honest, not secure.
 * A group whose children are all filtered out disappears with them.
 */
export function navigationForRole(role: SchoolRole | null): NavSection[] {
  const filterItems = (items: readonly NavItem[]): NavItem[] =>
    items.flatMap((item) => {
      if (!item.disabled && item.roles && (role === null || !item.roles.includes(role))) return [];
      if (!item.children) return [item];
      const children = filterItems(item.children);
      return children.length > 0 ? [{ ...item, children }] : [];
    });

  return SCHOOL_NAV_SECTIONS.map((section) => ({
    label: section.label,
    items: filterItems(section.items),
  })).filter((section) => section.items.length > 0);
}

/**
 * The platform surface's own menu.
 *
 * A Platform Admin works on the platform, not inside a school, so this is the one
 * navigation their shell renders — the same sidebar chrome, the same items, the same
 * active-item rule as the school menu, because two navigation structures for two
 * surfaces of one product is exactly the inconsistency the shared chrome exists to
 * prevent. There is no school context item here, and no item that opens a school's
 * operational pages: platform authority is not school authority (ADR-003).
 *
 * Declared as data, not filtered by anything: reachability is decided by
 * `requirePlatformPageAccess` in every page, and this list is only what the menu shows.
 */
const PLATFORM_NAV_SECTIONS: readonly NavSection[] = [
  {
    label: "مدیریت سکو",
    items: [
      { href: "/platform", label: "مدرسه‌ها", icon: "schools" },
      { href: "/platform/academic-years", label: "سال‌های تحصیلی", icon: "calendar" },
      { href: "/platform/users", label: "کاربران مدرسه‌ها", icon: "users" },
      { href: "/platform/admins", label: "مدیران سکو", icon: "admins" },
    ],
  },
  {
    label: "حساب",
    items: [{ href: "/platform/profile", label: "تنظیمات حساب", icon: "settings" }],
  },
];

export function platformNavigation(): NavSection[] {
  return PLATFORM_NAV_SECTIONS.map((section) => ({ label: section.label, items: [...section.items] }));
}
