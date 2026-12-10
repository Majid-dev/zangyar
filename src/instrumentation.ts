/**
 * Next.js instrumentation hook.
 *
 * Runs once when a server process starts — the only lifecycle point the App Router offers
 * without a separate worker. Delivery's interval is started here so that a deployment that
 * runs `next start` processes the outbox without any extra process, cron entry, or queue.
 *
 * The import is dynamic because this file is loaded in every runtime Next.js uses, and the
 * processor depends on the Node database layer. Guarding on `NODE_RUNTIME` keeps an edge
 * build from trying to load `pg`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { startNotificationProcessor } = await import("@/features/notifications/scheduler");
  startNotificationProcessor();
}
