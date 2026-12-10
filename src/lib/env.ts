import { z } from "zod";

import { assertSmsConfigurationSafe, currentSmsEnvironment } from "@/lib/sms/environment";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url().startsWith("postgres"),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url(),
  /**
   * OTP settings. All optional: the OTP layer has its own defaults
   * (`src/lib/otp/config.ts`) and refuses an unsafe combination rather than
   * relying on these being present. Declared here so a malformed value is caught
   * at the same boundary as the rest of the environment.
   */
  OTP_PROVIDER: z.enum(["development", "sms", "none"]).optional(),
  OTP_DEV_FIXED_CODE: z.string().regex(/^\d+$/).optional(),
  OTP_HASH_SECRET: z.string().min(16).optional(),
  OTP_CODE_LENGTH: z.coerce.number().int().min(4).max(10).optional(),
  OTP_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).optional(),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).optional(),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(3600).optional(),
  OTP_REQUEST_WINDOW_SECONDS: z.coerce.number().int().min(60).max(86_400).optional(),
  OTP_REQUEST_MAX: z.coerce.number().int().min(1).max(100).optional(),
  /**
   * SMS settings, declared here for the same reason as the OTP block: `src/lib/sms/`
   * owns the defaults and the production gate, and this catches a malformed value at the
   * one environment boundary. `SMS_PROVIDER=mock` validates here and is refused in
   * production by `selectSmsProvider`'s gate, which throws rather than returning.
   */
  SMS_PROVIDER: z.enum(["mock", "none"]).optional(),
  SMS_MOCK_OUTCOME: z.enum(["accept", "transient", "permanent"]).optional(),
});

export function getEnv() {
  return envSchema.parse({
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    OTP_PROVIDER: process.env.OTP_PROVIDER?.trim().toLowerCase() || undefined,
    OTP_DEV_FIXED_CODE: process.env.OTP_DEV_FIXED_CODE,
    OTP_HASH_SECRET: process.env.OTP_HASH_SECRET,
    OTP_CODE_LENGTH: process.env.OTP_CODE_LENGTH,
    OTP_TTL_SECONDS: process.env.OTP_TTL_SECONDS,
    OTP_MAX_ATTEMPTS: process.env.OTP_MAX_ATTEMPTS,
    OTP_RESEND_COOLDOWN_SECONDS: process.env.OTP_RESEND_COOLDOWN_SECONDS,
    OTP_REQUEST_WINDOW_SECONDS: process.env.OTP_REQUEST_WINDOW_SECONDS,
    OTP_REQUEST_MAX: process.env.OTP_REQUEST_MAX,
    SMS_PROVIDER: process.env.SMS_PROVIDER?.trim().toLowerCase() || undefined,
    SMS_MOCK_OUTCOME: process.env.SMS_MOCK_OUTCOME?.trim().toLowerCase() || undefined,
  });
}

/**
 * Fails startup on an unsafe SMS configuration.
 *
 * Called from `getEnv()`, so it runs wherever the database, auth, or health check is first
 * configured — that is, when the application boots, not when a message is first due. The
 * OTP equivalent lives in `auth-options.ts`; it is invoked explicitly there because auth
 * builds OTP from its own factory. Here the call sits in the shared environment getter so
 * that every entry point inherits it without each one remembering to ask.
 */
assertSmsConfigurationSafe(currentSmsEnvironment());
