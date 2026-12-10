import "server-only";

import { maskIranianMobile } from "@/lib/mobile";

import type { SmsConfig } from "../config";
import type { SmsProvider, SmsSendRequest, SmsSendResult } from "../provider";

/**
 * Mock SMS provider.
 *
 * Accepts (or refuses, when configured) without sending anything. It is the local-development
 * and test implementation: no socket is opened, no gateway client is constructed, and the
 * same input always produces the same answer.
 *
 * The answer is fixed by `SMS_MOCK_OUTCOME` — `accept`, `transient`, or `permanent` — rather
 * than random or derived from the phone number. Two tests running concurrently cannot
 * disagree about what the mock did, and nothing has to be reset between runs. A mock that
 * failed at random would make every retry test either flaky or wrong.
 *
 * The log line names the outcome and the correlation ids and deliberately omits the message
 * body: a composed message carries a student's name and attendance, and a server log is not
 * a place for it. The recipient is masked for the same reason, so the line cannot become a
 * contact list. This provider cannot be selected in production: the gate in `environment.ts`
 * refuses it before it is ever constructed.
 */
export class MockSmsProvider implements SmsProvider {
  readonly name = "mock";

  constructor(private readonly config: SmsConfig) {}

  async send(request: SmsSendRequest): Promise<SmsSendResult> {
    const mobile = maskIranianMobile(request.mobile) ?? "unknown";

    // Deliberately plain and greppable, matching the OTP development provider's convention.
    console.info(
      `[sms:mock] outcome=${this.config.mockOutcome} mobile=${mobile} notification=${request.notificationId} key=${request.idempotencyKey} length=${request.message.length}`,
    );

    switch (this.config.mockOutcome) {
      case "transient":
        return {
          ok: false,
          providerName: this.name,
          errorCategory: "mock_transient",
          retryable: true,
        };
      case "permanent":
        return {
          ok: false,
          providerName: this.name,
          errorCategory: "mock_permanent",
          retryable: false,
        };
      default:
        return {
          ok: true,
          providerName: this.name,
          providerMessageId: `mock-${request.notificationId}`,
        };
    }
  }
}
