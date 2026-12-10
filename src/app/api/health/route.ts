import { NextResponse } from "next/server";

import { getDbPool } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { selectSmsProvider } from "@/lib/sms";

/**
 * Whether this deployment can deliver SMS.
 *
 * Answered by the provider selection itself — the same call the processor makes — so the
 * health report cannot disagree with what a tick would do. Only the presence of a provider
 * is reported: names, credentials, and anything about a recipient stay off this endpoint.
 */
function smsStatus(): "ok" | "unconfigured" {
  return selectSmsProvider() === null ? "unconfigured" : "ok";
}

export async function GET() {
  try {
    getEnv();
    await getDbPool().query("select 1");

    return NextResponse.json({
      status: "ok",
      service: "zangyar",
      database: "ok",
      sms: smsStatus(),
    });
  } catch (error) {
    console.error("Health check failed", error);

    // The database answer is what makes this response a failure; SMS is reported when the
    // service is otherwise healthy, because a missing gateway is a deployment state the
    // queue tolerates rather than an outage.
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
