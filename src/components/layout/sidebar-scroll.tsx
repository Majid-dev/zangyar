"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The sidebar's scrolling region, whose scrollbar appears while it is being scrolled
 * and fades out once it stops.
 *
 * A permanently drawn scrollbar on a navigation column is furniture: it is there on
 * every screen, it takes a strip of the menu's width, and it says nothing the menu
 * does not already say by ending. So the scrollbar is a hint about the gesture in
 * progress — visible for as long as the menu is moving, gone shortly after the
 * scrolling stops — and the region scrolls exactly as it did before.
 *
 * The timer is what makes "shortly after" a decision rather than a guess: a scroll
 * gesture arrives as a burst of events, so the visibility is re-armed on each one and
 * only the last one starts the countdown. 700ms is past the point a wheel or a flick
 * has settled and short enough that the bar is gone before the reader looks for what
 * it was covering.
 *
 * The styling lives in `globals.css` under `.sidebar-scroll`, because the two engines
 * expose this differently: Firefox and Chromium read `scrollbar-color` (which
 * transitions), while Safari and the WebKit engines need the `::-webkit-scrollbar`
 * pseudo-elements, which cannot. This component is only the state.
 */
export function SidebarScroll({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const [scrolling, setScrolling] = useState(false);
  const timer = useRef<number | null>(null);

  // A timer left behind by an unmount would fire into a gone component.
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const onScroll = useCallback(() => {
    setScrolling(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setScrolling(false);
      timer.current = null;
    }, 700);
  }, []);

  return (
    <div
      // `overflow-y-auto` rather than `scroll`: a menu that fits is not a menu that
      // should be able to be dragged.
      className={`sidebar-scroll overflow-y-auto ${className}`}
      data-scrolling={scrolling ? "true" : "false"}
      onScroll={onScroll}
    >
      {children}
    </div>
  );
}
