import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { errorCategoryOf, logNotifications, logOtp } from "./logging";

/**
 * The logging contract.
 *
 * These assert the *shape* an operator depends on — a stable `event=` token and `key=value`
 * fields — rather than an exact sentence, so the wording can improve without breaking a log
 * query. The last case asserts the rule that matters most: no personal data reaches a line.
 */

let info: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The single line written, whatever console method carried it. */
function singleLine() {
  const calls = [...info.mock.calls, ...warn.mock.calls, ...error.mock.calls];
  expect(calls).toHaveLength(1);
  return String(calls[0][0]);
}

describe("structured logs", () => {
  it("writes a scope, a stable event token, and key=value fields", () => {
    logNotifications("info", "tick_completed", { sent: 3, failed: 0, durationMs: 42 });

    const line = singleLine();
    expect(line).toContain("[notifications]");
    expect(line).toContain("event=tick_completed");
    expect(line).toContain("sent=3");
    expect(line).toContain("failed=0");
    expect(line).toContain("durationMs=42");
  });

  it("routes the level to the matching console method", () => {
    logNotifications("warn", "retry_scheduled", { attempt: 2 });
    expect(warn).toHaveBeenCalledOnce();
    expect(info).not.toHaveBeenCalled();

    vi.restoreAllMocks();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logNotifications("error", "permanently_failed", { attempt: 5 });
    expect(error).toHaveBeenCalledOnce();
  });

  it("drops an undefined field rather than printing it", () => {
    logNotifications("info", "cancelled", { reason: "EXPIRED", provider: undefined });

    const line = singleLine();
    expect(line).toContain("reason=EXPIRED");
    expect(line).not.toContain("provider");
    expect(line).not.toContain("undefined");
  });

  it("keeps a value with a space from splitting into two fields", () => {
    logNotifications("error", "tick_failed", { detail: "relation does not exist" });

    const line = singleLine();
    // Quoted, so the pair stays one field and a log parser does not invent a key.
    expect(line).toContain('detail="relation does not exist"');
  });

  it("uses its own scope for OTP", () => {
    logOtp("info", "challenges_deleted", { deleted: 4 });
    expect(singleLine()).toContain("[otp] event=challenges_deleted deleted=4");
  });

  it("carries no personal data even when a caller passes a notification id", () => {
    // The rule this whole module exists for: ids are fine, content is not. A review-time
    // convention, asserted here so a future field is a visible decision.
    logNotifications("info", "delivered", { notificationId: "n-1", attempt: 1 });

    const line = singleLine();
    expect(line).toContain("notificationId=n-1");
    expect(line).not.toMatch(/09\d{9}/);
    expect(line).not.toContain("آرین");
  });
});

describe("errorCategoryOf", () => {
  it("names a postgres failure by its SQLSTATE", () => {
    expect(errorCategoryOf(Object.assign(new Error("x"), { code: "23505" }))).toBe("postgres_23505");
  });

  it("finds a code on a wrapped cause", () => {
    expect(errorCategoryOf(Object.assign(new Error("wrap"), { cause: { code: "23503" } }))).toBe("postgres_23503");
  });

  it("falls back to a generic token rather than leaking a message", () => {
    expect(errorCategoryOf(new Error("Failed query: select * from users"))).toBe("application_error");
    expect(errorCategoryOf("boom")).toBe("application_error");
  });
});
