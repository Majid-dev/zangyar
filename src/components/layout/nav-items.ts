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
  href: string;
  label: string;
  icon: NavIconName;
  roles?: readonly SchoolRole[];
  disabled?: boolean;
  attention?: boolean;
};

export type NavSection = { label: string; items: readonly NavItem[] };

const SCHOOL_NAV_SECTIONS: readonly NavSection[] = [
  {
    label: "نمای کلی",
    items: [{ href: "/dashboard", label: "داشبورد", icon: "dashboard" }],
  },
  {
    label: "مدیریت مدرسه",
    items: [
      // The transfer route and its services stay in place; only the menu entry is gone, so
      // transfers are reached from the page that owns them rather than from the sidebar.
      { href: "/students", label: "دانش‌آموزان", icon: "students", roles: ["SCHOOL_ADMIN"] },
      { href: "/teachers", label: "دبیران", icon: "teachers", roles: ["SCHOOL_ADMIN"] },
      { href: "/academics/classrooms", label: "کلاس‌ها", icon: "classrooms", roles: ["SCHOOL_ADMIN"] },
      { href: "/academics/timetable", label: "برنامه هفتگی", icon: "timetable", roles: ["SCHOOL_ADMIN"] },
      { href: "/academics", label: "ساختار آموزشی", icon: "academics", roles: ["SCHOOL_ADMIN"] },
    ],
  },
  {
    label: "عملیات روزانه",
    items: [
      { href: "/attendance", label: "حضور و غیاب", icon: "attendance", roles: ["SCHOOL_ADMIN", "TEACHER"], attention: true },
      { href: "/activities", label: "فعالیت‌های کلاسی", icon: "activities", roles: ["SCHOOL_ADMIN", "TEACHER"] },
      { href: "/reports", label: "گزارش‌ها", icon: "reports", roles: ["SCHOOL_ADMIN", "TEACHER"] },
      { href: "/notifications", label: "اطلاع‌رسانی", icon: "notifications", roles: ["SCHOOL_ADMIN"] },
    ],
  },
];

/**
 * Navigation is a presentation concern only: hidden items are still protected by
 * server-side authorization. Role filtering here keeps the shell honest, not secure.
 */
export function navigationForRole(role: SchoolRole | null): NavSection[] {
  return SCHOOL_NAV_SECTIONS.map((section) => ({
    label: section.label,
    items: section.items.filter((item) => {
      if (item.disabled) return true;
      if (!item.roles) return true;
      return role !== null && item.roles.includes(role);
    }),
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
