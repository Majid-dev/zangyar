import "server-only";

import { getSmsConfig, type SmsConfig } from "./config";
import { assertSmsConfigurationSafe, currentSmsEnvironment } from "./environment";
import type { SmsProvider } from "./provider";
import { MockSmsProvider } from "./providers/mock";

/**
 * Resolves the configured provider name to a concrete implementation.
 *
 * The only place that knows which providers exist. A real Iranian gateway is added by
 * extending this function and the `SmsProviderName` union — with no change to anything that
 * queues, claims, or records a message.
 *
 * The safety gate runs here, before any provider is constructed. A production deployment
 * that names the mock fails at this call rather than at the first due message.
 *
 * A missing provider is handled by returning `null` rather than throwing, because it is a
 * missing capability rather than a bad configuration: the processor treats `null` as
 * "do not claim anything", and the health endpoint reports it. The mock's production refusal
 * still throws, and it is thrown before this function can return a provider at all.
 */
export function selectSmsProvider(
  config: SmsConfig = getSmsConfig(),
  environment = currentSmsEnvironment(),
): SmsProvider | null {
  assertSmsConfigurationSafe({ ...environment, provider: config.provider });

  switch (config.provider) {
    case "mock":
      // Refused in production by the gate above, so this branch cannot run there.
      return new MockSmsProvider(config);
    case "none":
      return null;
    default:
      // Unreachable: the union is closed. Kept so a newly added provider name cannot be
      // silently accepted here without saying how to construct it.
      throw new Error(`Unsupported SMS provider: ${config.provider}`);
  }
}
