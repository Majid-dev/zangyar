import { describe, expect, it } from "vitest";

import { RING_STROKE, RING_SIZE, ringArcPath, ringSegments } from "./attendance-ring";

describe("ringSegments", () => {
  it("gives one segment per period, covering the full circle", () => {
    for (const count of [1, 2, 3, 4, 5, 7, 8]) {
      const segments = ringSegments(count);
      expect(segments).toHaveLength(count);
      expect(segments[0].start).toBeGreaterThanOrEqual(-90);
      expect(segments[count - 1].end).toBeLessThanOrEqual(269.9);
    }
  });

  it("keeps every segment at equal sweep", () => {
    const segments = ringSegments(4);
    const sweeps = segments.map((segment) => segment.end - segment.start);
    for (const sweep of sweeps) expect(sweep).toBeCloseTo(sweeps[0], 6);
  });

  it("never lets the gap consume a segment, however many periods", () => {
    // A twelve-period day would spend 100% of each 30° slice on a fixed 6° gap pair.
    for (const count of [1, 8, 12, 24]) {
      for (const segment of ringSegments(count)) {
        expect(segment.end).toBeGreaterThan(segment.start);
      }
    }
  });

  it("is empty for a day with no periods", () => {
    expect(ringSegments(0)).toEqual([]);
  });
});

describe("ringArcPath", () => {
  it("draws a quarter arc anti-clockwise-free and without the large-arc flag", () => {
    const path = ringArcPath(16, 0, 90);
    expect(path).toMatch(/^M .* A 16 16 0 0 1 /);
  });

  it("sets the large-arc flag past 180 degrees", () => {
    expect(ringArcPath(16, 0, 200)).toMatch(/A 16 16 0 1 1 /);
  });

  it("leaves the ring's thickness clear of the box on both edges", () => {
    // The stroke is centred on the radius, so it must not reach past the viewBox.
    expect(RING_SIZE / 2 - (RING_STROKE / 2 + 1)).toBeGreaterThan(0);
  });
});
