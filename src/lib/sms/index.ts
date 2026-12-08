import "server-only";

// Public boundary of the SMS infrastructure layer. The notification processor and any
// future provider integration import from here; provider internals stay private to this
// folder, matching `src/lib/otp/index.ts`.
export { getSmsConfig, redactedSmsSummary, type SmsConfig, type SmsMockOutcome, type SmsProviderName } from "./config";
export { assertSmsConfigurationSafe, currentSmsEnvironment, SmsConfigurationError, type SmsEnvironment } from "./environment";
export type { SmsProvider, SmsSendRequest, SmsSendResult } from "./provider";
export { MockSmsProvider } from "./providers/mock";
export { selectSmsProvider } from "./selection";
