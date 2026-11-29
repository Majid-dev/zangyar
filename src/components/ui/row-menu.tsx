"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type RowMenuItem = {
  label: string;
  /** A link item navigates; an action item runs. Exactly one is given. */
  href?: string;
  onSelect?: () => void;
  tone?: "default" | "danger";
};

/**
 * A row's actions, in a menu that escapes whatever box the row lives in.
 *
 * The menu is portalled to `document.body` and positioned `fixed` from the trigger's
 * own measured rectangle, and that is the whole reason it exists rather than a
 * `relative`-and-`absolute` dropdown. A table that scrolls horizontally must clip its
 * overflow, so a menu rendered inside a row is cut off at the container's edge — and a
 * row near the bottom of a long table had its menu drawn under the content below it.
 * A portal leaves the row's stacking and overflow context entirely, so nothing the
 * page does with `overflow` or `z-index` can clip or cover it.
 *
 * Placement is measured, not assumed. There is room below the trigger unless the
 * viewport runs out first, in which case the menu opens upwards instead — and it is
 * capped to the space available on the side it opens towards, so a short viewport
 * scrolls the menu rather than the page. It closes on Escape, on a click outside, and
 * on any scroll or resize, because a fixed panel anchored to a moving row would
 * otherwise drift away from the button that opened it.
 *
 * The value is returned from `position` on every render rather than stored, so a
 * resize or a flip re-lays the menu out from the trigger's current rectangle instead
 * of from the one it had when it opened.
 */
export function RowMenu({
  items,
  labelledBy,
  align = "end",
  children,
}: {
  items: readonly RowMenuItem[];
  /** The accessible name for the menu, usually the row it belongs to. */
  labelledBy: string;
  align?: "start" | "end";
  children: (props: { open: boolean; toggle: () => void; triggerRef: React.RefObject<HTMLButtonElement | null> }) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const GAP = 6;
  const EDGE = 8;
  const PREFERRED_MAX = 288;

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const rect = trigger.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    // The width is always the panel's own measured width, never the trigger's. The
    // trigger is a 36px square, so substituting it — which is what a `?? rect.width`
    // fallback did before the panel had been measured — made the menu's edge and every
    // viewport clamp below it wrong, and a row near the bottom of a long table landed
    // its menu back near the top of the page.
    const width = panel.offsetWidth;
    const below = viewportHeight - rect.bottom - GAP - EDGE;
    const above = rect.top - GAP - EDGE;
    // Open downwards while there is a usable amount of room; otherwise upwards. The
    // threshold is the preferred height rather than zero, so the menu does not open
    // downwards into a two-item slot and then flip on the next scroll.
    const downwards = below >= Math.min(PREFERRED_MAX, 160) || below >= above;
    const maxHeight = Math.max(96, Math.min(PREFERRED_MAX, downwards ? below : above));
    const top = downwards ? rect.bottom + GAP : Math.max(EDGE, rect.top - GAP - maxHeight);
    // `align: end` puts the menu's end edge on the trigger's, which is what RTL expects:
    // the menu grows leftwards from a button at the row's end rather than off the edge.
    const preferredLeft = align === "end" ? rect.right - width : rect.left;
    const left = Math.min(Math.max(EDGE, preferredLeft), Math.max(EDGE, viewportWidth - width - EDGE));
    setPosition({ top, left, maxHeight });
  }, [align]);

  // Place before the browser paints, so the panel is never drawn at its provisional
  // off-screen position: node is attached and measurable by the time a layout effect
  // runs, which an ordinary effect is too late for.
  useLayoutEffect(() => {
    // Only places while open. The stale position is not cleared on close, because the
    // panel is unmounted with the menu, so a reset would be a second render that draws
    // nothing — and the next open recomputes it from the trigger before the first paint.
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function onReflow() {
      place();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    // Capture phase, so a scroll inside the table is seen as well as one on the page.
    window.addEventListener("scroll", onReflow, true);
    window.addEventListener("resize", onReflow);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onReflow, true);
      window.removeEventListener("resize", onReflow);
    };
  }, [open, place]);

  function toggle() {
    setOpen((current) => !current);
  }

  return (
    <>
      {children({ open, toggle, triggerRef })}
      {/* The panel is mounted as soon as the menu opens, but invisible until it has been
          measured: its own width decides where its edge lands, so a frame drawn before
          that would be drawn in the wrong place — which is what put a menu from a row
          near the bottom of a long table up among the first rows. `visibility: hidden`
          keeps it in layout and therefore measurable, unlike `display: none`. */}
      {open && typeof document !== "undefined"
        ? createPortal(
          <div
            ref={panelRef}
            role="menu"
            aria-label={labelledBy}
            style={{
              position: "fixed",
              top: position?.top ?? 0,
              left: position?.left ?? 0,
              maxHeight: position?.maxHeight ?? PREFERRED_MAX,
              visibility: position ? "visible" : "hidden",
            }}
            className="z-[60] w-max max-w-[min(20rem,calc(100vw-1rem))] overflow-y-auto whitespace-nowrap rounded-xl border border-border bg-surface p-1 shadow-[0_18px_44px_rgba(23,59,87,0.22)]"
          >
            {items.map((item) => item.href ? (
              <a
                key={item.label}
                role="menuitem"
                href={item.href}
                onClick={() => setOpen(false)}
                className="block truncate rounded-lg px-3 py-2 text-start text-xs font-bold text-primary transition hover:bg-sage/60"
              >
                {item.label}
              </a>
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onSelect?.();
                }}
                className={`block w-full truncate rounded-lg px-3 py-2 text-start text-xs font-bold transition ${
                  item.tone === "danger" ? "text-danger hover:bg-danger/10" : "text-primary hover:bg-sage/60"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )
        : null}
    </>
  );
}
