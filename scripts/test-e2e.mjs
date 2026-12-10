import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import process from "node:process";

import { config } from "dotenv";
import { Client } from "pg";

/**
 * Runs the end-to-end suite against a throwaway database.
 *
 * One command, in the same shape as the persisted integration wrappers: create a
 * database, migrate it, seed it, run the browser suite, drop it. The wrapper exists so
 * that "which database" is answered here rather than by whatever happens to be exported
 * in the shell — the Playwright config refuses to start without `E2E_DATABASE_URL`, and
 * this script is the only thing that sets it.
 *
 * `E2E_KEEP_DATABASE=1` leaves the database in place for inspection and prints its name.
 */

config({ path: ".env.local" });

const sourceUrl = process.env.DATABASE_URL;
if (!sourceUrl) {
  console.error("DATABASE_URL is required: the e2e database is created on the same server.");
  process.exit(1);
}

const databaseName = `zangyar_e2e_${randomUUID().replaceAll("-", "")}`;
const adminUrl = new URL(sourceUrl);
adminUrl.pathname = "/postgres";
const admin = new Client({ connectionString: adminUrl.toString() });
const quote = (value) => `"${value.replaceAll('"', '\\"')}"`;

let created = false;
try {
  await admin.connect();
  await admin.query(`CREATE DATABASE ${quote(databaseName)}`);
  created = true;

  const e2eUrl = new URL(sourceUrl);
  e2eUrl.pathname = `/${databaseName}`;
  // `DATABASE_URL` is removed rather than replaced: the guard compares the two variables
  // to prove the e2e database is not the one the product runs on, and leaving the app's
  // own value in its place would make that comparison meaningless. Each step that needs
  // the e2e database points itself at `E2E_DATABASE_URL`.
  const env = { ...process.env, E2E_DATABASE_URL: e2eUrl.toString() };
  delete env.DATABASE_URL;
  Object.assign(env, {
    // The mock provider is refused by a production build, so the suite runs with none:
    // the outbox handoff is what it asserts, not delivery. Naming it here keeps a stray
    // provider variable from the shell out of the run.
    SMS_PROVIDER: "none",
    NOTIFICATION_PROCESSOR: "off",
    // Fixture credentials, generated per run and never committed. One secret for the
    // seeder and the browser suite both, so the pair exists only in this process tree.
    E2E_MANAGER_PASSWORD: randomBytes(18).toString("base64url"),
    E2E_TEACHER_PASSWORD: randomBytes(18).toString("base64url"),
  });

  const migrate = spawnSync("corepack", ["pnpm", "drizzle-kit", "migrate"], {
    env: { ...env, DATABASE_URL: e2eUrl.toString() }, stdio: "inherit", shell: true,
  });
  if (migrate.status !== 0) throw new Error(`Migration failed with exit code ${migrate.status ?? 1}`);

  const seed = spawnSync("corepack", ["pnpm", "tsx", "--conditions=react-server", "scripts/seed-e2e.ts"], { env, stdio: "inherit", shell: true });
  if (seed.status !== 0) throw new Error(`Seeding failed with exit code ${seed.status ?? 1}`);

  const test = spawnSync("corepack", ["pnpm", "exec", "playwright", "test"], { env, stdio: "inherit", shell: true });
  if (test.status !== 0) throw new Error(`E2E tests failed with exit code ${test.status ?? 1}`);
} finally {
  if (created && process.env.E2E_KEEP_DATABASE !== "1") {
    await admin.query(`DROP DATABASE ${quote(databaseName)}`);
  } else if (created) {
    console.log(`E2E database kept: ${databaseName}`);
  }
  await admin.end();
}
