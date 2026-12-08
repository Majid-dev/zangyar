import { describe, expect, it, vi } from "vitest";

// Unit tests load server modules the same way the integration suites do.
vi.mock("server-only", () => ({}));

import { getSmsConfig, redactedSmsSummary } from "./config";
import { assertSmsConfigurationSafe, currentSmsEnvironment, SmsConfigurationError } from "./environment";
import { selectSmsProvider } from "./selection";

/**
 * The SMS seam's two promises: a local checkout works with no configuration, and a
 * production deployment cannot reach the provider that fabricates success. Both are
 * exercised without a database or a network.
 */

describe("SMS provider selection defaults", () => {
  it("defaults to the mock outside production", () => {
    expect(getSmsConfig({ NODE_ENV: "development" } as NodeJS.ProcessEnv).provider).toBe("mock");
    expect(getSmsConfig({ NODE_ENV: "test" } as NodeJS.ProcessEnv).provider).toBe("mock");
  });

  it("defaults to no provider in production, so a build needs no SMS configuration", () => {
    expect(getSmsConfig({ NODE_ENV: "production" } as NodeJS.ProcessEnv).provider).toBe("none");
  });

  it("honors an explicit provider override", () => {
    expect(getSmsConfig({ NODE_ENV: "development", SMS_PROVIDER: "none" } as NodeJS.ProcessEnv).provider).toBe("none");
    expect(getSmsConfig({ NODE_ENV: "test", SMS_PROVIDER: "mock" } as NodeJS.ProcessEnv).provider).toBe("mock");
  });

  it("falls back to the environment default for an unknown provider name", () => {
    // A typo in a production variable must not select the mock.
    expect(getSmsConfig({ NODE_ENV: "production", SMS_PROVIDER: "mokc" } as NodeJS.ProcessEnv).provider).toBe("none");
    expect(getSmsConfig({ NODE_ENV: "development", SMS_PROVIDER: "twilio" } as NodeJS.ProcessEnv).provider).toBe("mock");
  });

  it("defaults the mock outcome to acceptance and accepts the three documented values", () => {
    expect(getSmsConfig({ NODE_ENV: "development" } as NodeJS.ProcessEnv).mockOutcome).toBe("accept");
    for (const mockOutcome of ["accept", "transient", "permanent"] as const) {
      expect(getSmsConfig({ NODE_ENV: "test", SMS_MOCK_OUTCOME: mockOutcome } as NodeJS.ProcessEnv).mockOutcome).toBe(mockOutcome);
    }
  });

  it("ignores an unknown mock outcome rather than guessing", () => {
    expect(getSmsConfig({ NODE_ENV: "test", SMS_MOCK_OUTCOME: "sometimes" } as NodeJS.ProcessEnv).mockOutcome).toBe("accept");
  });

  it("keeps the loggable summary free of credentials, recipients, and messages", () => {
    const summary = redactedSmsSummary(getSmsConfig({ NODE_ENV: "development", SMS_PROVIDER: "mock" } as NodeJS.ProcessEnv));
    expect(summary).toEqual({ provider: "mock", mockOutcome: "accept" });
    expect(Object.keys(summary).sort()).toEqual(["mockOutcome", "provider"]);
  });
});

describe("SMS production safety gate", () => {
  it("refuses the mock provider in production, with no override", () => {
    expect(() => assertSmsConfigurationSafe({ nodeEnv: "production", provider: "mock" })).toThrowError(SmsConfigurationError);
  });

  it("allows the mock outside production", () => {
    expect(assertSmsConfigurationSafe({ nodeEnv: "development", provider: "mock" })).toMatchObject({ provider: "mock", enabled: true });
    expect(assertSmsConfigurationSafe({ nodeEnv: "test", provider: "mock" })).toMatchObject({ provider: "mock", enabled: true });
  });

  it("tolerates a missing provider in production, because it is a deployment state rather than a bad value", () => {
    // The processor treats this as "claim nothing" and health reports it. Throwing here
    // would make an ordinary production build fail to boot.
    expect(assertSmsConfigurationSafe({ nodeEnv: "production", provider: "none" })).toMatchObject({ provider: "none", enabled: false });
  });

  it("reads the gate inputs from the process environment, defaulting by environment", () => {
    expect(currentSmsEnvironment({ nodeEnv: "production" })).toMatchObject({ provider: "none" });
    expect(currentSmsEnvironment({ nodeEnv: "development" })).toMatchObject({ provider: "mock" });
  });

  it("never returns a message, a phone number, or a credential in its result", () => {
    const result = assertSmsConfigurationSafe({ nodeEnv: "development", provider: "mock" });
    expect(JSON.stringify(result)).not.toContain("09");
    expect(Object.keys(result).sort()).toEqual(["enabled", "nodeEnv", "provider"]);
  });
});

describe("SMS provider selection", () => {
  it("returns the mock provider outside production", () => {
    const provider = selectSmsProvider({ provider: "mock", mockOutcome: "accept" }, { nodeEnv: "test", provider: "mock" });
    expect(provider?.name).toBe("mock");
  });

  it("returns null when no provider is configured, so the processor can hold the queue", () => {
    expect(selectSmsProvider({ provider: "none", mockOutcome: "accept" }, { nodeEnv: "production", provider: "none" })).toBeNull();
  });

  it("throws before constructing anything when production names the mock", () => {
    expect(() => selectSmsProvider({ provider: "mock", mockOutcome: "accept" }, { nodeEnv: "production", provider: "mock" })).toThrowError(
      SmsConfigurationError,
    );
  });
});
