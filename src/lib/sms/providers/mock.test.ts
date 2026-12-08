import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { SmsConfig } from "../config";
import type { SmsSendRequest } from "../provider";
import { MockSmsProvider } from "./mock";

/**
 * The mock's job is narrow and testable: answer deterministically, never touch a network,
 * and keep the message body out of the log.
 */

function config(mockOutcome: SmsConfig["mockOutcome"] = "accept"): SmsConfig {
  return { provider: "mock", mockOutcome };
}

const request: SmsSendRequest = {
  mobile: "09121234567",
  message: "زنگ‌یار: علی — تکلیف کلاسی، ۱۴۰۴/۰۹/۱۵: ضعیف",
  idempotencyKey: "activity:record-1:guardian-1",
  notificationId: "outbox-1",
};

describe("MockSmsProvider", () => {
  it("satisfies the provider contract: a name and an async send", async () => {
    const provider = new MockSmsProvider(config());
    expect(provider.name).toBe("mock");
    expect(typeof provider.send).toBe("function");
    await expect(provider.send(request)).resolves.toBeInstanceOf(Object);
  });

  it("accepts a message and returns a structured success with a deterministic reference", async () => {
    const provider = new MockSmsProvider(config("accept"));
    const result = await provider.send(request);

    expect(result).toEqual({ ok: true, providerName: "mock", providerMessageId: `mock-${request.notificationId}` });
    // Determinism: the same request produces the same answer, so tests never disagree.
    expect(await provider.send(request)).toEqual(result);
  });

  it("reports a transient failure as retryable", async () => {
    const result = await new MockSmsProvider(config("transient")).send(request);
    expect(result).toMatchObject({ ok: false, providerName: "mock", errorCategory: "mock_transient", retryable: true });
  });

  it("reports a permanent failure as not retryable", async () => {
    const result = await new MockSmsProvider(config("permanent")).send(request);
    expect(result).toMatchObject({ ok: false, providerName: "mock", errorCategory: "mock_permanent", retryable: false });
  });

  it("acceptance means accepted, not delivered: the result carries no delivery claim", async () => {
    const result = await new MockSmsProvider(config("accept")).send(request);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/delivered|received/i);
  });

  it("never touches the network", async () => {
    // A real gateway client would go through fetch; the mock must not.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await new MockSmsProvider(config("accept")).send(request);
    await new MockSmsProvider(config("transient")).send(request);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("keeps the message body and the full phone number out of the log", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    await new MockSmsProvider(config("accept")).send(request);

    const line = log.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(line).toContain("0912***567");
    expect(line).not.toContain("09121234567");
    expect(line).not.toContain("علی");
    expect(line).not.toContain("ضعیف");
    // Correlation ids are what an operator needs to find the outbox row.
    expect(line).toContain(request.notificationId);
    expect(line).toContain(request.idempotencyKey);
    log.mockRestore();
  });
});
