import { describe, expect, it } from "vitest";

import { menuPlacement, type MenuGeometry } from "./menu-placement";

const VIEWPORT = { width: 1280, height: 800 };
const GAP = 6;
const EDGE = 8;
const MIN_HEIGHT = 96;

function place(overrides: Partial<MenuGeometry> = {}) {
  return menuPlacement({
    trigger: { top: 400, bottom: 436, left: 900, right: 936 },
    panel: { width: 192, height: 240 },
    viewport: VIEWPORT,
    align: "end",
    gap: GAP,
    edge: EDGE,
    minHeight: MIN_HEIGHT,
    ...overrides,
  });
}

describe("menuPlacement", () => {
  it("opens below the trigger when the panel fits", () => {
    const { top, maxHeight } = place();
    expect(top).toBe(436 + GAP);
    expect(maxHeight).toBe(240);
  });

  it("keeps the panel's end edge on the trigger's", () => {
    expect(place().left).toBe(936 - 192);
  });

  it("opens upwards, ending a gap above the trigger, when there is no room below", () => {
    // A trigger near the bottom of the viewport: 60px of room below, 380 above.
    const { top, maxHeight } = place({ trigger: { top: 400, bottom: 736, left: 900, right: 936 } });
    expect(maxHeight).toBe(240);
    // The bottom edge sits a gap above the trigger's top, which is what anchors it.
    expect(top + maxHeight).toBe(400 - GAP);
  });

  it("caps the panel to the room available and keeps it inside the viewport", () => {
    // A tall panel that fits on neither side, with more room below than above: it opens
    // downwards and is capped to that room, so its bottom edge stays on screen.
    const { top, maxHeight } = place({
      trigger: { top: 308, bottom: 344, left: 900, right: 936 },
      panel: { width: 192, height: 500 },
    });
    expect(maxHeight).toBe(VIEWPORT.height - 344 - GAP - EDGE);
    expect(top + maxHeight).toBeLessThanOrEqual(VIEWPORT.height - EDGE);
  });

  it("opens towards the roomier side and scrolls the panel when it fits on neither", () => {
    // A short viewport and a tall panel: unusable room on both sides, so the panel opens
    // upwards (the roomier side) capped to what is there, and scrolls internally rather
    // than spanning the viewport to reach the few pixels below the trigger.
    const { top, maxHeight } = place({
      viewport: { width: 1280, height: 500 },
      trigger: { top: 300, bottom: 336, left: 900, right: 936 },
      panel: { width: 192, height: 600 },
    });
    expect(maxHeight).toBe(300 - GAP - EDGE);
    expect(top + maxHeight).toBeLessThanOrEqual(500 - EDGE);
  });

  it("never collapses the panel below the floor on a very short viewport", () => {
    const { maxHeight } = place({
      viewport: { width: 1280, height: 120 },
      trigger: { top: 40, bottom: 76, left: 900, right: 936 },
      panel: { width: 192, height: 600 },
    });
    expect(maxHeight).toBe(MIN_HEIGHT);
  });

  it("pulls the panel inside the viewport when the trigger is near the start edge", () => {
    expect(place({ trigger: { top: 400, bottom: 436, left: 2, right: 38 } }).left).toBe(EDGE);
  });

  it("aligns the panel's start edge on the trigger's when asked", () => {
    expect(place({ align: "start" }).left).toBe(900);
  });

  it("keeps the last row's menu beside its trigger rather than near the top of the page", () => {
    // The reported failure: the last two rows of a long table, so the room below is gone
    // and the panel is short. It must open upwards and sit just above the button — the
    // bug drew it hundreds of pixels away, up among the first rows.
    const trigger = { top: 700, bottom: 736, left: 900, right: 936 };
    const { top, maxHeight } = place({ trigger, panel: { width: 192, height: 134 } });
    expect(top + maxHeight).toBe(trigger.top - GAP);
    expect(top).toBeGreaterThan(500);
    expect(maxHeight).toBe(134);
  });
});
