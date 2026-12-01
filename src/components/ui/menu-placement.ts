/**
 * Where a row menu's panel belongs, from the trigger's box and the panel's own size.
 *
 * Kept out of the component as a pure function because this is the part that was wrong
 * twice: the panel is placed from measurements taken in the browser, which makes it easy
 * to get subtly wrong and impossible to test through a DOM shim. Everything here is
 * arithmetic over numbers, so the flip, the clamp, and the RTL alignment can be asserted
 * directly.
 *
 * The rules, in the order they are applied:
 *
 *   - **Which side.** Downwards while the panel's *actual* height fits in the room below
 *     the trigger. Upwards only when it does not fit below — and when it fits neither way,
 *     it opens towards whichever side has more room, so it scrolls instead of spanning the
 *     viewport to reach a few pixels above a first row.
 *   - **How tall.** Never more than the room on the side it opens towards, and never less
 *     than `minHeight`, so a viewport too short for the menu scrolls it rather than
 *     collapsing it to nothing.
 *   - **Exactly where.** Opening downwards, the panel's top edge is a gap below the
 *     trigger — pulled up only if the box would otherwise run off the bottom. Opening
 *     upwards, its *bottom* edge is a gap above the trigger. Both are what keep the menu
 *     attached to its button rather than floating away from it.
 *   - **Sideways.** `align: "end"` puts the panel's end edge on the trigger's, which is
 *     what RTL wants: the menu grows leftwards from a button at the row's end. Either way
 *     the panel is pulled back inside the viewport if the trigger sits near an edge.
 */

export type MenuPlacement = { top: number; left: number; maxHeight: number };

export type MenuGeometry = {
  /** The trigger's rectangle, in viewport coordinates. */
  trigger: { top: number; bottom: number; left: number; right: number };
  /** The panel's own laid-out size, measured without any clamp applied. */
  panel: { width: number; height: number };
  viewport: { width: number; height: number };
  align: "start" | "end";
  /** The distance kept between the panel and the trigger. */
  gap: number;
  /** The distance kept between the panel and the viewport edge. */
  edge: number;
  /** The smallest the panel may be squeezed to before it scrolls instead. */
  minHeight: number;
};

export function menuPlacement({
  trigger,
  panel,
  viewport,
  align,
  gap,
  edge,
  minHeight,
}: MenuGeometry): MenuPlacement {
  const spaceBelow = viewport.height - trigger.bottom - gap - edge;
  const spaceAbove = trigger.top - gap - edge;

  const fitsBelow = panel.height <= spaceBelow;
  const fitsAbove = panel.height <= spaceAbove;
  const downwards = fitsBelow || (!fitsAbove && spaceBelow >= spaceAbove);

  const room = Math.max(0, downwards ? spaceBelow : spaceAbove);
  const maxHeight = Math.min(panel.height, Math.max(room, minHeight));

  const top = downwards
    ? Math.min(trigger.bottom + gap, Math.max(edge, viewport.height - maxHeight - edge))
    : Math.max(edge, trigger.top - gap - maxHeight);

  const preferredLeft = align === "end" ? trigger.right - panel.width : trigger.left;
  const left = Math.min(Math.max(edge, preferredLeft), Math.max(edge, viewport.width - panel.width - edge));

  return { top, left, maxHeight };
}
