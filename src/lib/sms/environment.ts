/**
 * Safety gate for SMS provider configuration.
 *
 * A variant of the OTP gate in `src/lib/otp/environment.ts`, tightened by one decision there
 * is no piece of state to weigh: the mock provider can never be correct in production, so it
 * is refused unconditionally, before any send, with no override flag.
 *
 * The difference from OTP is where "no provider" is handled. OTP refuses a missing provider
 * at request time and that refusal is a user-visible failure. Here, a missing provider is a
 * deployment state, not a request: the processor simply does not claim anything, rows stay
 * `PENDING`, and the health endpoint reports the gap. So this gate refuses `mock` in
 * production and tolerates `none`; refusing `none` would make an ordinary production build
 * fail to boot, exactly as the OTP gate explains.
 */

export class SmsConfigurationError extends Error {
  constructor(
    public readonly code: "MOCK_PROVIDER_IN_PRODUCTION",
    message: string,
  ) {
    super(message);
    this.name = "SmsConfigurationError";
  }
}

export type SmsEnvironment = {
  nodeEnv: string | undefined;
  provider: string;
};

/** Reads the gate inputs from the process environment. */
export function currentSmsEnvironment(overrides: Partial<SmsEnvironment> = {}): SmsEnvironment {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV;
  const provider =
    overrides.provider ??
    process.env.SMS_PROVIDER?.trim().toLowerCase() ??
    (nodeEnv === "production" ? "none" : "mock");
  return { nodeEnv, provider };
}

/**
 * Refuses a configuration that is unsafe to run at all.
 *
 * Throws `SmsConfigurationError` rather than returning a boolean so that a caller which
 * forgets to read the result cannot proceed by omission. It must run before the first send
 * and at startup, which is what makes an unsafe deployment fail to boot instead of only
 * misbehaving when a family's message is due.
 */
export function assertSmsConfigurationSafe(environment: SmsEnvironment) {
  const nodeEnv = environment.nodeEnv ?? "";

  // A development-only provider returning success must never be reachable from a production
  // deployment. No override flag exists because no configuration makes this correct.
  if (nodeEnv === "production" && environment.provider === "mock") {
    throw new SmsConfigurationError(
      "MOCK_PROVIDER_IN_PRODUCTION",
      "SMS_PROVIDER=mock is refused in production: it reports acceptance and sends nothing.",
    );
  }

  return {
    nodeEnv,
    provider: environment.provider,
    // Never the message or a phone number: this value is for operator logging.
    enabled: environment.provider !== "none",
  };
}
