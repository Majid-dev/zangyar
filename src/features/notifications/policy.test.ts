import { describe, expect, it } from "vitest";

import {
  MAX_NOTIFICATION_ATTEMPTS,
  canRetryAfter,
  endOfSchoolDay,
  expiryCancelReason,
  retryDelayMinutes,
} from "./policy";

/**
 * The delivery rules are pure, so they are asserted directly rather than through a database.
 */

describe("retry policy", () => {
  it("waits 1, 2, 4, then 8 minutes, and stops", () => {
    expect([1, 2, 3, 4].map(retryDelayMinutes)).toEqual([1, 2, 4, 8]);
  });

  it("permits five attempts in total, the initial send included", () => {
    expect(MAX_NOTIFICATION_ATTEMPTS).toBe(5);
    // Four retries can follow attempts 1–4; the fifth attempt is the last.
    expect([1, 2, 3, 4].map(canRetryAfter)).toEqual([true, true, true, true]);
    expect(canRetryAfter(5)).toBe(false);
    expect(retryDelayMinutes(5)).toBeNull();
    expect(canRetryAfter(6)).toBe(false);
  });
});

describe("delivery validity", () => {
  it("ends a day at the next school-local midnight, not the server's", () => {
    // Tehran is UTC+3:30, so 2026-12-05 00:00 local is 2026-12-04 20:30 UTC.
    const end = endOfSchoolDay("2026-12-04", "Asia/Tehran");
    expect(end.toISOString()).toBe("2026-12-04T20:30:00.000Z");
  });

  it("resolves the boundary per school timezone", () => {
    const tehran = endOfSchoolDay("2026-12-04", "Asia/Tehran").getTime();
    const utc = endOfSchoolDay("2026-12-04", "UTC").getTime();
    // The same stored date ends earlier in the eastern zone.
    expect(tehran).toBeLessThan(utc);
  });

  it("is not expired one second before the boundary and is expired at it", () => {
    const deadline = endOfSchoolDay("2026-12-04", "Asia/Tehran");
    expect(expiryCancelReason({ expiresAt: deadline, now: new Date(deadline.getTime() - 1000) })).toBeNull();
    expect(expiryCancelReason({ expiresAt: deadline, now: deadline })).toBe("EXPIRED");
    expect(expiryCancelReason({ expiresAt: deadline, now: new Date(deadline.getTime() + 1000) })).toBe("EXPIRED");
  });
});
