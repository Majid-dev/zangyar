import process from "node:process";

/**
 * SMS configuration.
 *
 * Follows `src/lib/otp/config.ts`: defaults are local-development safe, every value is
 * overridable by an environment variable, and the whole object can be built from an injected
 * `env` so tests need no process environment.
 *
 * `provider` selects the delivery implementation and is resolved to a concrete provider in
 * `selection.ts`. Nothing here knows how a message is delivered.
 */
export type SmsProviderName = "mock" | "none";

/**
 * How the mock provider should answer. Only meaningful when `provider` is `mock`, which is
 * itself impossible in production, so this never reaches a real deployment.
 */
export type SmsMockOutcome = "accept" | "transient" | "permanent";

export type SmsConfig = {
  provider: SmsProviderName;
  /** Fixed answer of the mock provider; tests and local runs do not guess. */
  mockOutcome: SmsMockOutcome;
};

const MOCK_OUTCOMES: readonly SmsMockOutcome[] = ["accept", "transient", "permanent"];

/**
 * The provider used when none is configured.
 *
 * Development and test get the mock so a clean checkout works with no setup. Production gets
 * `none`, which refuses to send rather than fabricating a success — the same rule the OTP
 * seam follows, and the one Phase 8 approved.
 */
function defaultProviderName(env: NodeJS.ProcessEnv): SmsProviderName {
  return env.NODE_ENV === "production" ? "none" : "mock";
}

function providerName(env: NodeJS.ProcessEnv): SmsProviderName {
  const raw = env.SMS_PROVIDER?.trim().toLowerCase();
  if (raw === "mock" || raw === "none") return raw;
  // An unknown value falls back to the environment default rather than to the mock: a typo
  // in a production variable must not select the mock provider.
  return defaultProviderName(env);
}

function mockOutcome(env: NodeJS.ProcessEnv): SmsMockOutcome {
  const raw = env.SMS_MOCK_OUTCOME?.trim().toLowerCase();
  return MOCK_OUTCOMES.includes(raw as SmsMockOutcome) ? (raw as SmsMockOutcome) : "accept";
}

export function getSmsConfig(env: NodeJS.ProcessEnv = process.env): SmsConfig {
  return {
    provider: providerName(env),
    mockOutcome: mockOutcome(env),
  };
}

/** Summary safe to log or return. Holds no recipient, no message, and no credential. */
export function redactedSmsSummary(config: SmsConfig) {
  return {
    provider: config.provider,
    mockOutcome: config.provider === "mock" ? config.mockOutcome : null,
  };
}
