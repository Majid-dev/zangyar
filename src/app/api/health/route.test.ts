import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();

vi.mock("server-only", () => ({}));

vi.mock("@/lib/db", () => ({
  getDbPool: () => ({ query }),
}));

vi.mock("@/lib/env", () => ({
  getEnv: () => ({
    DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    BETTER_AUTH_SECRET: "a-development-secret-with-more-than-32-characters",
    BETTER_AUTH_URL: "http://localhost:3000",
  }),
}));

// The provider selection is mocked rather than configured: this suite is about what the
// endpoint reports, and the selection itself has its own tests in `src/lib/sms/`.
const selectSmsProvider = vi.fn();
vi.mock("@/lib/sms", () => ({ selectSmsProvider: () => selectSmsProvider() }));

// The queue probe and the processor gate are mocked for the same reason: this suite asserts
// the endpoint's contract, not how a backlog is counted.
const notificationQueueDepth = vi.fn();
vi.mock("@/features/notifications/queue-health", () => ({
  notificationQueueDepth: () => notificationQueueDepth(),
}));

const shouldRunNotificationProcessor = vi.fn();
vi.mock("@/features/notifications/scheduler", () => ({
  shouldRunNotificationProcessor: () => shouldRunNotificationProcessor(),
}));

import { GET } from "./route";

const drainingQueue = { pending: 2, oldestPendingAt: "2026-12-10T11:00:00.000Z", state: "draining" as const };

describe("GET /api/health", () => {
  beforeEach(() => {
    query.mockReset();
    selectSmsProvider.mockReset();
    notificationQueueDepth.mockReset();
    shouldRunNotificationProcessor.mockReset();
    selectSmsProvider.mockReturnValue({ name: "mock" });
    shouldRunNotificationProcessor.mockReturnValue(true);
    notificationQueueDepth.mockResolvedValue(drainingQueue);
  });

  it("reports liveness plus notification readiness", async () => {
    query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });

    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      service: "zangyar",
      database: "ok",
      notifications: {
        processor: "enabled",
        provider: "configured",
        pending: 2,
        oldestPendingAt: "2026-12-10T11:00:00.000Z",
        state: "draining",
      },
    });
    expect(query).toHaveBeenCalledWith("select 1");
  });

  it("stays up when no provider is configured, and says so as readiness", async () => {
    query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
    selectSmsProvider.mockReturnValue(null);

    const response = await GET();

    // A missing gateway is a deployment state, not an outage: 200, with the gap named.
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("ok");
    expect(body.notifications.provider).toBe("unconfigured");
  });

  it("reports a disabled processor without failing the service", async () => {
    query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
    shouldRunNotificationProcessor.mockReturnValue(false);

    const body = await (await GET()).json();

    expect(body.notifications.processor).toBe("disabled");
  });

  it("reports a stalled queue as readiness, not as an outage", async () => {
    query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
    notificationQueueDepth.mockResolvedValue({ pending: 40, oldestPendingAt: "2026-12-10T09:00:00.000Z", state: "stalled" });

    const response = await GET();

    expect(response.status).toBe(200);
    expect((await response.json()).notifications.state).toBe("stalled");
  });

  it("reports a large backlog as beyond the probe limit rather than a false zero", async () => {
    query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
    notificationQueueDepth.mockResolvedValue({ pending: null, oldestPendingAt: "2026-12-10T09:00:00.000Z", state: "stalled" });

    const body = await (await GET()).json();

    expect(body.notifications.pending).toBeNull();
  });

  it("stays up when the queue probe fails, reporting the backlog as unknown", async () => {
    query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
    notificationQueueDepth.mockResolvedValue({ pending: null, oldestPendingAt: null, state: "unknown" });

    const response = await GET();

    expect(response.status).toBe(200);
    expect((await response.json()).notifications.state).toBe("unknown");
  });

  it("returns service unavailable when the database check fails", async () => {
    query.mockRejectedValueOnce(new Error("database unavailable"));

    const response = await GET();

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      status: "error",
      service: "zangyar",
      database: "unavailable",
    });
  });

  it("never asks the provider to send anything", async () => {
    query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
    const send = vi.fn();
    selectSmsProvider.mockReturnValue({ name: "mock", send });

    await GET();

    // Selection only. A health check that messaged a family would be indistinguishable from
    // a delivery decision, and it is the one thing an unauthenticated endpoint must not do.
    expect(send).not.toHaveBeenCalled();
  });
});
