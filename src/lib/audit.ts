import "server-only";

import { getDb } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";

type DatabaseWriter = Pick<ReturnType<typeof getDb>, "insert">;

/**
 * A who-performed-it, as the audit table stores it.
 *
 * Two cases, never both and never neither: a signed-in person (`actorUserId`, optionally
 * with the school membership that carried the authority), or a named background process
 * (`systemActor`). The second exists because delivery and expiry run with nobody signed in,
 * and borrowing a real account's id for them would put a person's name on a decision they
 * did not make.
 */
export type AuditActor =
  | { actorUserId: string; actorMembershipId?: string | null }
  | { systemActor: string };

export type AuditEvent = AuditActor & {
  schoolId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
};

export async function writeAuditEvent(db: DatabaseWriter, event: AuditEvent) {
  await db.insert(auditLogs).values({
    schoolId: event.schoolId ?? null,
    actorUserId: "actorUserId" in event ? event.actorUserId : null,
    actorMembershipId: "actorMembershipId" in event ? event.actorMembershipId ?? null : null,
    systemActor: "systemActor" in event ? event.systemActor : null,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    metadata: event.metadata ?? null,
    ipAddress: event.ipAddress ?? null,
    userAgent: event.userAgent ?? null,
  });
}

/**
 * The names a system audit event may be attributed to.
 *
 * A closed list rather than a free string so an operator can filter by actor and a typo
 * cannot invent a process that never existed.
 */
export const SYSTEM_ACTORS = {
  notificationProcessor: "notification_processor",
} as const;
