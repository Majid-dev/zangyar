/**
 * The geometry of a day's attendance ring.
 *
 * Pure, and separate from the component, because the one thing that can go wrong here is
 * arithmetic: the gap between segments is a fixed look, so a day with many periods spends
 * a larger share of each small slice on it. Left uncapped, a twelve-period day would close
 * every segment to nothing or invert its arc. The clamp below is that fix, and it is
 * asserted in a test rather than eyeballed in a browser with a one-period fixture.
 *
 * Angles are degrees, measured clockwise from 12 o'clock, which is what SVG's `y` axis and
 * the ring's start point both need.
 */

/** The largest gap a segment may lose, in degrees, however many periods a day holds. */
const MAX_GAP = 6;

/** The share of a slice the gap may take, so a segment never vanishes. */
const MAX_GAP_SHARE = 0.2;

/** The width of the stroke as a fraction of the viewBox, giving a clean, empty centre. */
export const RING_STROKE = 6;
export const RING_SIZE = 40;

export function ringSegments(count: number): { start: number; end: number }[] {
  if (count <= 0) return [];
  const sweep = 360 / count;
  const gap = Math.min(MAX_GAP, sweep * MAX_GAP_SHARE);
  return Array.from({ length: count }, (_, index) => ({
    start: index * sweep - 90 + gap / 2,
    end: (index + 1) * sweep - 90 - gap / 2,
  }));
}

/** A stroked arc's path, drawn on the ring's centreline. */
export function ringArcPath(radius: number, startAngle: number, endAngle: number, center = RING_SIZE / 2): string {
  const point = (angle: number) => {
    const radians = (angle * Math.PI) / 180;
    return { x: center + radius * Math.cos(radians), y: center + radius * Math.sin(radians) };
  };
  const start = point(startAngle);
  const end = point(endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}
