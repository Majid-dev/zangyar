"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";

import type { NavItem, NavSection } from "./nav-items";
import { NavIcon } from "./nav-icon";

/**
 * The active item is the longest href that is the current path or one of its
 * ancestors, so nested routes such as /students/new keep highlighting /students
 * without also highlighting /academics.
 */
function isActiveHref(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** An href may carry a query (`/reports?view=monthly`); then every pair must match too. */
function hrefMatches(pathname: string, search: { get(key: string): string | null }, href: string) {
  const [path, query] = href.split("?");
  if (!isActiveHref(pathname, path!)) return false;
  if (!query) return true;
  for (const [key, value] of new URLSearchParams(query)) {
    if (search.get(key) !== value) return false;
  }
  return true;
}

export function activeHref(pathname: string, sections: readonly NavSection[], search: { get(key: string): string | null } = new URLSearchParams()) {
  let best: string | null = null;
  let bestScore = -1;
  const visit = (item: NavItem) => {
    if (!item.disabled && item.href?.startsWith("/") && hrefMatches(pathname, search, item.href)) {
      // A query href is more specific than a plain one on the same path, so
      // /reports?view=monthly wins over /reports when both match.
      const score = item.href.split("?")[0]!.length + (item.href.includes("?") ? 1000 : 0);
      if (score > bestScore) {
        best = item.href;
        bestScore = score;
      }
    }
    item.children?.forEach(visit);
  };
  for (const section of sections) section.items.forEach(visit);
  return best;
}

/**
 * The top-level group that holds the current page, if any.
 *
 * Matched on the path alone, so a view of a page whose exact query is not a menu entry —
 * the student summary tab, say — still opens and marks the group it belongs to. The exact
 * entry is a separate question, answered by `activeHref`.
 */
function groupOf(sections: readonly NavSection[], pathname: string) {
  for (const section of sections) {
    for (const item of section.items) {
      if (item.children?.some((child) => child.href && isActiveHref(pathname, child.href.split("?")[0]!))) return item.label;
    }
  }
  return null;
}

function itemClasses(isActive: boolean) {
  return `flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm font-bold transition-colors ${isActive ? "bg-primary text-white [&_svg]:text-white" : "text-muted hover:bg-sage/60 hover:text-primary"}`;
}

export function AppNav({ sections, onNavigate, active }: { sections: readonly NavSection[]; onNavigate?: () => void; active?: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentHref = active ?? activeHref(pathname, sections, searchParams);
  const activeGroup = groupOf(sections, pathname);

  // A group is open when the reader opened it; with no manual choice it follows the
  // current page, so landing on a subpage re-opens its parent. State is overrides only,
  // derived at render, so no effect has to synchronise it.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const isOpen = (label: string) => expanded[label] ?? label === activeGroup;

  const renderItem = (item: NavItem) => {
    if (item.disabled || !item.href) {
      return (
        <span
          key={item.label}
          aria-disabled="true"
          className="flex min-h-10 cursor-not-allowed items-center gap-3 rounded-xl px-3 text-sm font-bold text-muted/60"
        >
          <span className="flex size-7 shrink-0 items-center justify-center text-primary/70" aria-hidden="true"><NavIcon name={item.icon} /></span>
          {item.label}
        </span>
      );
    }
    const isActive = item.href === currentHref;
    return (
      <Link
        key={item.label}
        href={item.href}
        onClick={onNavigate}
        aria-current={isActive ? "page" : undefined}
        className={itemClasses(isActive)}
      >
        <span className="flex size-7 shrink-0 items-center justify-center text-primary/70" aria-hidden="true"><NavIcon name={item.icon} /></span>
        {item.label}
        {item.attention ? <span className="ms-auto size-2 rounded-full bg-accent" aria-label="نیازمند توجه" /> : null}
      </Link>
    );
  };

  return (
    <nav className="space-y-6" aria-label="ناوبری اصلی">
      {sections.map((section, index) => (
        <div key={section.label ?? index}>
          {/* The group's name, styled in `globals.css`. It is a real heading for the
              list under it rather than a small caption, so it is marked as one — the
              menu is the page's primary navigation and its groups are its outline. */}
          {section.label ? <h2 className="nav-section-label">{section.label}</h2> : null}
          <div className="mt-2 space-y-1">
            {section.items.map((item) => {
              if (!item.children || item.children.length === 0) return renderItem(item);
              const open = isOpen(item.label);
              const hasActiveChild = item.label === activeGroup;
              return (
                <div key={item.label}>
                  <button
                    type="button"
                    aria-expanded={open}
                    // The group holding the current page cannot be collapsed: the page
                    // the reader is on would vanish from the menu.
                    onClick={() => (hasActiveChild ? undefined : setExpanded((groups) => ({ ...groups, [item.label]: !open })))}
                    className={`w-full ${itemClasses(false)} ${hasActiveChild ? "text-primary" : ""}`}
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center text-primary/70" aria-hidden="true"><NavIcon name={item.icon} /></span>
                    {item.label}
                    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`ms-auto shrink-0 transition-transform ${open ? "rotate-180" : ""}`}>
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                  {open ? <div className="mt-1 space-y-1 ps-4">{item.children.map(renderItem)}</div> : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
