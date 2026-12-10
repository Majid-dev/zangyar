import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end configuration.
 *
 * Deliberately small: one browser, one worker, no retries. The suite drives a real
 * Next.js process against a dedicated database, and every scenario writes the same
 * fixture — so tests must not run in parallel, and a retry would hide exactly the
 * flakiness this suite exists to catch.
 *
 * The database handoff is the important part. `E2E_DATABASE_URL` is required and is
 * passed to both the seeding step and the web server as `DATABASE_URL`, after
 * `src/lib/e2e-database.ts` has refused anything that is not a local `*e2e*` database.
 * Nothing here falls back to the application's development database.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "fa-IR",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // The bundled Chromium is the default; a machine (or CI image) that already
        // ships Chrome can name it instead of downloading one.
        channel: process.env.E2E_BROWSER_CHANNEL || undefined,
      },
    },
  ],
  webServer: {
    // A production build rather than `next dev`. `next dev` allows one server per project
    // directory, so a developer with their own dev server running on :3000 would block the
    // suite outright; a build has no such lock, and running the scenarios against the same
    // artifact CI deploys is the more honest test.
    command: "corepack pnpm build && corepack pnpm start --port 3100",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      // Next.js loads `.env.local`, whose `DATABASE_URL` names the development database,
      // so the override is explicit and comes from the guarded variable. A wrapper that
      // forgot this would run the browser suite against real data.
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? "",
      BETTER_AUTH_URL: baseURL,
      // No provider. The suite proves the outbox handoff, not delivery, and `none` is the
      // option a production build accepts — the mock is refused there by design, which is
      // a guard worth keeping rather than weakening for the sake of a test. The processor
      // is off too, so a queued intent stays PENDING: that is what "in flight" means here.
      SMS_PROVIDER: "none",
      NOTIFICATION_PROCESSOR: "off",
    },
  },
});
