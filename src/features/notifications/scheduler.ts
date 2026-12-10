import "server-only";

import process from "node:process";

import { processNotifications } from "./processing";
import { redactExpiredNotificationContent } from "./redaction";
import { deleteSpentOtpChallenges } from "@/features/otp/cleanup";
import { safeLogMessage } from "@/lib/actions/messages";
import { errorCategoryOf, logNotifications, logOtp, type LogFields } from "@/lib/logging";

/**
 * The tick.
 *
 * Scheduling is deliberately the least interesting part of delivery. The repository has no
 * worker process, no cron, and no queue — and the MVP's scope forbids adding one — so the
 * tick is an interval inside whichever Node process is already running. Two instances are
 * safe because the claim is atomic (`FOR UPDATE SKIP LOCKED`): they sweep independently and
 * never take the same row. A scheduler is therefore *not* where safety lives, which is why
 * replacing it later changes nothing else.
 *
 * The interval is started from `instrumentation.ts`, once per server process. It is off by
 * default under Vitest so a test suite never races the processor, and one tick can always be
 * run directly with `processNotifications()`.
 *
 * `setInterval` is unref'd: it must never be the reason a process stays alive, and Node's
 * own shutdown still runs the server's lifecycle.
 */

const DEFAULT_INTERVAL_SECONDS = 60;

type SchedulerState = {
  timer: NodeJS.Timeout | null;
  running: boolean;
};

// Kept on `globalThis` so a hot reload does not start a second interval.
const state: SchedulerState = (globalThis as { __zangyarNotifications?: SchedulerState }).__zangyarNotifications
  ?? ((globalThis as { __zangyarNotifications?: SchedulerState }).__zangyarNotifications = { timer: null, running: false });

/** Whether the in-process processor should run, from the environment. */
export function shouldRunNotificationProcessor(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.NOTIFICATION_PROCESSOR?.trim().toLowerCase();
  if (mode === "off") return false;
  if (mode === "inline") return true;
  // Default: on outside tests. Under Vitest the suite drives the processor explicitly, so
  // an automatic tick would make integration tests non-deterministic.
  return env.NODE_ENV !== "test" && env.VITEST === undefined;
}

export function notificationProcessIntervalSeconds(env: NodeJS.ProcessEnv = process.env) {
  const raw = Number.parseInt(env.NOTIFICATION_PROCESS_INTERVAL_SECONDS ?? "", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_INTERVAL_SECONDS;
}

/**
 * Starts the interval. Idempotent: a second call is a no-op, which is what makes it safe to
 * call from the instrumentation hook even if that hook runs more than once in development.
 */
export function startNotificationProcessor(env: NodeJS.ProcessEnv = process.env) {
  if (!shouldRunNotificationProcessor(env) || state.timer) return false;

  const intervalMs = notificationProcessIntervalSeconds(env) * 1000;

  const tick = async () => {
    // A slow tick must not overlap itself: the claim would be harmless, but two concurrent
    // ticks in one process are pure waste and make the logs unreadable.
    if (state.running) return;
    state.running = true;
    const startedAt = Date.now();
    // The aggregate line an operator watches. The per-row events above explain *which*
    // message failed; this one answers "is the system working" in a single greppable event,
    // and its counts are what a backlog alarm would key on.
    const summary: LogFields = {};

    try {
      const delivered = await processNotifications();
      Object.assign(summary, {
        claimed: delivered.claimed,
        sent: delivered.sent,
        retries: delivered.retries,
        failed: delivered.failed,
        cancelled: delivered.cancelled,
        expired: delivered.expired,
        recovered: delivered.recovered,
        providerUnavailable: delivered.providerUnavailable,
      });

      // Redaction runs after delivery, in the same tick, and its own failure is contained:
      // a permission problem here must not stop messages from going out. One bounded batch
      // per tick, so a backlog drains over several ticks rather than one long statement.
      await redactExpiredNotificationContent().then((result) => {
        summary.redacted = result.redacted;
      }).catch((error) => {
        summary.redactionFailed = true;
        logNotifications("error", "redaction_batch_failed", {
          errorCode: errorCategoryOf(error),
          detail: safeLogMessage(error),
        });
      });

      // OTP cleanup is independent of notification data and its own failure, for the same
      // reason: a stale-challenge problem must not stop messages going out.
      await deleteSpentOtpChallenges().then((result) => {
        summary.otpDeleted = result.deleted;
      }).catch((error) => {
        summary.otpCleanupFailed = true;
        logOtp("error", "cleanup_batch_failed", {
          errorCode: errorCategoryOf(error),
          detail: safeLogMessage(error),
        });
      });

      logNotifications("info", "tick_completed", { ...summary, durationMs: Date.now() - startedAt });
    } catch (error) {
      // The tick must survive a failing database or a bug: the next interval is the retry.
      // Logged through `safeLogMessage` rather than the error object, because a failed outbox
      // write's message carries the row's own params — the message body and the guardian's
      // number — and a bare `console.error(error)` would print them.
      logNotifications("error", "tick_failed", {
        ...summary,
        durationMs: Date.now() - startedAt,
        errorCode: errorCategoryOf(error),
        detail: safeLogMessage(error),
      });
    } finally {
      state.running = false;
    }
  };

  state.timer = setInterval(tick, intervalMs);
  state.timer.unref?.();
  logNotifications("info", "processor_started", { intervalSeconds: intervalMs / 1000 });
  return true;
}

/** Stops the interval. Used by tests and by shutdown. */
export function stopNotificationProcessor() {
  if (!state.timer) return false;
  clearInterval(state.timer);
  state.timer = null;
  return true;
}
