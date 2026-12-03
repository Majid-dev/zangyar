import Link from "next/link";

/**
 * The platform surface's own navigation.
 *
 * Two destinations do not justify a sidebar, and borrowing the school shell would imply
 * a school context the request does not have. A pill row states which part of the
 * platform is open and keeps the other one a click away.
 */
export function PlatformNav({ current }: { current: "schools" | "years" }) {
  const items = [
    { key: "schools" as const, href: "/platform", label: "مدرسه‌ها" },
    { key: "years" as const, href: "/platform/academic-years", label: "سال‌های تحصیلی" },
  ];

  return (
    <nav aria-label="بخش‌های مدیریت سکو" className="flex items-center gap-1 rounded-full bg-sage/60 p-1">
      {items.map((item) => {
        const active = item.key === current;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors ${
              active ? "bg-surface text-primary shadow-[0_2px_8px_rgba(23,59,87,0.08)]" : "text-muted hover:text-primary"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
