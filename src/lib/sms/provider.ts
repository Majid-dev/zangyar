/**
 * The delivery seam for SMS.
 *
 * Business logic depends on this interface, never on a specific SMS vendor, so a real
 * provider can be added later by implementing it and changing configuration — no change to
 * the notification processor or anything that queues a message.
 *
 * It mirrors `src/lib/otp/provider.ts` deliberately: one seam per delivery channel, the same
 * result shape, the same refusal of a development-only provider in production. It is a
 * separate interface rather than a shared one because an OTP provider also *issues* codes
 * and its payload is a code, while this provider only sends a message prepared upstream.
 *
 * The contract speaks in one direction. A provider is handed a recipient, a message, and
 * correlation ids, and it returns what the gateway said. It does not read the database,
 * claim outbox rows, write statuses, schedule retries, or choose recipients — those belong
 * to the notification processor, and putting them here would make the vendor seam the place
 * where delivery policy lives.
 */

export type SmsSendRequest = {
  /** Canonical `09XXXXXXXXX` form. A provider must not need to normalize it. */
  mobile: string;
  /** The message exactly as snapshotted on the outbox row. The provider does not compose it. */
  message: string;
  /** The outbox idempotency key, for providers that dedupe on a caller-supplied id. */
  idempotencyKey: string;
  /** The outbox row id, for correlation in logs and provider dashboards. */
  notificationId: string;
};

/**
 * What a provider reports back.
 *
 * `ok: true` means the provider **accepted** the message — that is all an SMS gateway can
 * honestly promise at call time. It never means a handset received it; delivery receipts,
 * where a provider offers them, are a later integration and not a fact this call can know.
 *
 * A failure is a returned result rather than a throw, because a gateway refusing a message
 * is a normal outcome the processor has to record against the row, not an exception that
 * skips the recording. `retryable` is the provider's own classification of the fault: a
 * temporary network or rate-limit error is retryable, malformed input or a disabled account
 * is not.
 */
export type SmsSendResult =
  | {
      ok: true;
      providerName: string;
      /** The gateway's reference for the accepted message, when it issues one. */
      providerMessageId?: string;
      /** Provider payload worth keeping for support, without credentials. */
      response?: Record<string, unknown>;
    }
  | {
      ok: false;
      providerName: string;
      /** A short, stable machine category such as `timeout`, `rejected`, `invalid_recipient`. */
      errorCategory: string;
      retryable: boolean;
      /** Provider payload worth keeping for support, without credentials. */
      response?: Record<string, unknown>;
    };

export interface SmsProvider {
  /** Stable identifier recorded with each attempt, for operator visibility. */
  readonly name: string;

  /**
   * Delivers one message.
   *
   * Implementations must return a failure result rather than throw for a delivery fault.
   * The processor treats a thrown error as a retryable `provider_error`, so a throw is not
   * lost — it is just a less precise answer than a result.
   */
  send(request: SmsSendRequest): Promise<SmsSendResult>;
}
