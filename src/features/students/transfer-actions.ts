"use server";

import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";

import { lookupTransferSummary, type TransferSummary } from "./transfer-queries";

/**
 * The destination school's read of a transferring student.
 *
 * Deliberately its own action rather than a widening of the registration lookup: the
 * registration lookup answers "may I see this person's full record" and returns nothing
 * when the answer is no. A transfer needs the opposite — a *closed* source enrollment,
 * which is proof the person is available — and only the approved summary fields, never
 * guardians, attendance, or notes. Keeping it separate is what lets the two rules differ
 * without one loosening the other.
 */
export async function lookupTransferSummaryAction(input: unknown): Promise<ActionResult<TransferSummary>> {
  return executeAction(async () => lookupTransferSummary({ headers: await headers(), input }));
}
