import { NextResponse } from "next/server";

import { safeLogMessage } from "@/lib/actions/messages";
import { getDbPool } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { shouldRunNotificationProcessor } from "@/features/notifications/scheduler";
import { notificationQueueDepth } from "@/features/notifications/queue-health";
import { selectSmsProvider } from "@/lib/sms";

/**
 * Liveness and notification readiness.
 *
 * Two different questions, reported separately because they fail differently:
 *
 * - **`status`** is *liveness*: the process is up, its configuration parses, and the database
 *   answers. A failure here is an outage and turns the response into a 503.
 * - **`notifications`** is *readiness*: whether the queue is being drained. A deployment with no
 *   provider, or one whose backlog is growing, is serving fine — it simply is not delivering.
 *   Reporting that as an outage would be wrong, and reporting it as healthy would be worse, so
 *   it is its own field inside a 200.
 *
 * Nothing here sends a message, calls a provider, or reads a recipient. The depth query is
 * bounded by an index and a `LIMIT`, never a full scan; see `queue-health.ts`.
 */

/** Whether this process is configured to run the delivery tick. */
function processorStatus() {
  return shouldRunNotificationProcessor() ? "enabled" : "disabled";
}

/** Whether a provider is selected — presence only, never its name or configuration. */
function providerStatus() {
  return selectSmsProvider() === null ? "unconfigured" : "configured";
}

export async function GET() {
  try {
    getEnv();
    await getDbPool().query("select 1");

    // Kept out of the try/catch's failure path on purpose: a queue-depth problem is not an
    // outage, so a database that answers `select 1` but fails the count still reports the
    // service as up and the backlog as unknown.
    const queue = await notificationQueueDepth();

    return NextResponse.json({
      status: "ok",
      service: "zangyar",
      database: "ok",
      notifications: {
        processor: processorStatus(),
        provider: providerStatus(),
        pending: queue.pending,
        oldestPendingAt: queue.oldestPendingAt,
        // "stalled" means work is waiting and nothing has moved it recently. It is computed
        // from row timestamps, not from in-process state, so it is true for any instance.
        state: queue.state,
      },
    });
  } catch (error) {
    // Reduced rather than printed whole: a connection failure's message can quote the
    // connection string, and this endpoint is the one most likely to be hit by an operator
    // watching a log.
    console.error("Health check failed:", safeLogMessage(error));

    // The database answer is what makes this response a failure. A missing provider does not:
    // it is a deployment state the queue tolerates, and it is reported above as readiness.
    return NextResponse.json(
      {
        status: "error",
        service: "zangyar",
        database: "unavailable",
      },
      { status: 503 },
    );
  }
}
