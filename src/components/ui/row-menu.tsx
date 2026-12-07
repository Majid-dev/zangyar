"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { menuPlacement, type MenuPlacement } from "./menu-placement";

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
 * The menu is portalled to `document.body` and positioned `fixed` from the trigger's own
 * measured rectangle, and that is the whole reason it exists rather than a
 * `relative`-and-`absolute` dropdown. A table that scrolls horizontally must clip its
 * overflow, so a menu rendered inside a row is cut off at the container's edge — and a
 * row near the bottom of a long table had its menu drawn under the content below it.
 * A portal leaves the row's stacking and overflow context entirely, so nothing the
 * page does with `overflow` or `z-index` can clip or cover it.
 *
 * Placement is measured, not assumed, and it is measured in *both* axes from the panel's
 * own laid-out box. Two earlier versions got the last rows of a long table wrong for
 * related reasons: one substituted the trigger's 36px width for the unmeasured panel's,
 * and one used the panel's *maximum* height as though it were its height, so a short
 * menu was offset by the full 288px allowance and appeared detached from its button —
 * and when the room above the trigger ran out, the clamp that followed put the panel
 * back near the top of the page. Here the natural height is read from the unmounted-clamp
 * panel (mounted but `visibility: hidden`, so it is in layout and measurable but not
 * painted), the sideways decision uses that real height, and the box is capped to the
 * room actually available on the side it opens towards. The panel's bottom edge therefore
 * lands a gap away from the trigger whichever way it opens.
 *
 * A panel that cannot be measured — a zero-width or zero-height box, which happens when
 * it is laid out inside something display-less — is retried on the next animation frame
 * rather than being drawn at the origin. Drawing at the origin is exactly the "menu jumps
 * to the top of the page" failure, so the panel stays invisible until it has a placement.
 *
 * It closes on Escape, on a click outside, and re-places on any scroll or resize, because
 * a fixed panel anchored to a moving row would otherwise drift away from the button that
 * opened it. A `ResizeObserver` re-places it when its own content changes size, so a menu
 * that grows a line does not keep a placement computed for the shorter one.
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
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const GAP = 6;
  const EDGE = 8;
  /** The floor a menu is allowed to shrink to before it scrolls instead. */
  const MIN_HEIGHT = 96;

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;

    // Both axes come from the panel, never from the trigger. The trigger is a 36px
    // square, so substituting it — which is what a `?? rect.width` fallback did before
    // the panel had been measured — made the menu's edge and every viewport clamp below
    // it wrong.
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;

    // No box to measure: stay unpainted. Drawing at the origin instead is exactly the
    // "menu jumps to the top of the page" failure, so the panel stays invisible until it
    // has a placement — and the observer below, which fires once the browser has laid the
    // panel out, is what calls this again with a real box.
    if (width === 0 || height === 0) return;

    // Returning the current object when nothing moved lets React bail out of the render.
    // The observer fires once more after the clamp is applied, and without this that pass
    // would re-render with an equal-but-new placement every time the menu was opened.
    const next = menuPlacement({
      trigger: trigger.getBoundingClientRect(),
      panel: { width, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      align,
      gap: GAP,
      edge: EDGE,
      minHeight: MIN_HEIGHT,
    });
    setPlacement((current) =>
      current && current.top === next.top && current.left === next.left && current.maxHeight === next.maxHeight
        ? current
        : next,
    );
  }, [align]);

  /**
   * Placement is driven by measurement rather than computed during render.
   *
   * The panel's own box decides where its edge lands, so it cannot be placed from the
   * trigger alone; and a `useLayoutEffect` that called `place()` directly would be a
   * synchronous setState in an effect body, which React flags because it cascades a render
   * before every paint of the menu.
   *
   * The observed element is the panel's own box: it fires once the browser has laid the
   * panel out, before the first paint, and again whenever the menu's size changes. So
   * opening the menu, growing it a line, and the viewport resize below all arrive the same
   * way, and none of them runs during render.
   */
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    if (typeof ResizeObserver === "undefined") {
      // Without an observer the menu still opens, placed from the panel's box once the
      // browser has laid it out on the next task.
      const timer = window.setTimeout(place, 0);
      return () => window.clearTimeout(timer);
    }

    const observer = new ResizeObserver(() => place());
    observer.observe(panel);

    // A scroll re-places the menu from the trigger's new position, so it stays anchored
    // to its button for as long as that button is on screen — which is what "the menu
    // follows the row" means. Once the trigger itself has scrolled out of view the menu is
    // closed instead of being left behind: a panel pinned to the viewport with nothing
    // visible to anchor it reads as detached from the row it belongs to, which is the
    // failure this component exists to avoid.
    //
    // Capture phase, so a scroll inside the table is seen as well as one on the page. A
    // scroll *within the panel* is not that: a menu longer than its cap scrolls
    // internally, and that scroll reaches this listener too — re-placing or closing on it
    // would make the entries below the fold unreachable.
    function onScroll(event: Event) {
      const panel = panelRef.current;
      if (panel?.contains(event.target as Node)) return;
      const trigger = triggerRef.current;
      const rect = trigger?.getBoundingClientRect();
      if (!trigger || !rect || rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      place();
    }
    function onResize() {
      place();
    }
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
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

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function toggle() {
    setOpen((current) => {
      // Cleared on open so the first painted frame is the one measured for this trigger
      // rather than the placement left over from the row the menu was last opened on.
      if (!current) setPlacement(null);
      return !current;
    });
  }

  return (
    <>
      {children({ open, toggle, triggerRef })}
      {/* Mounted as soon as the menu opens, but unpainted and unclamped until it has been
          measured: the clamp is applied only from the measured placement, because a panel
          capped before it is measured would report the cap as its height and be offset by
          it. `visibility: hidden` keeps it in layout and therefore measurable, unlike
          `display: none`. */}
      {open && typeof document !== "undefined"
        ? createPortal(
          <div
            ref={panelRef}
            role="menu"
            aria-label={labelledBy}
            style={{
              position: "fixed",
              top: placement?.top ?? 0,
              left: placement?.left ?? 0,
              maxHeight: placement?.maxHeight,
              visibility: placement ? "visible" : "hidden",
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
