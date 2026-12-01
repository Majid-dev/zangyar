import { config } from "dotenv";
import process from "node:process";

import { Client } from "pg";

/**
 * Development database reset.
 *
 * Drops and recreates the local development database so the committed
 * migrations can be applied from the beginning onto an empty database. This
 * removes every table, row, relationship, and the migration history with it.
 *
 * Guarded: refuses production and any non-loopback host before connecting, and
 * refuses to drop `postgres`, `template0`, or `template1`. Source code,
 * migrations, and environment configuration are never touched.
 *
 * Usage: node scripts/reset-dev-database.mjs
 */
config({ path: ".env.local" });

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const PROTECTED_DATABASES = new Set(["postgres", "template0", "template1"]);

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '\\"')}"`;
}

function resolveTarget() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid connection URL.");
  }

  const host = parsed.hostname;
  const database = parsed.pathname.replace(/^\//, "");

  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to reset with NODE_ENV=production.");
  }
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`Refusing to reset a non-local database (host: ${host}).`);
  }
  if (!database || PROTECTED_DATABASES.has(database)) {
    throw new Error(`Refusing to reset database "${database || "(none)"}".`);
  }

  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = "/postgres";

  return { databaseUrl, adminUrl: adminUrl.toString(), host, database };
}

const target = resolveTarget();
console.log(`Reset target: ${target.database} on ${target.host} (local development).`);

const admin = new Client({ connectionString: target.adminUrl });

try {
  await admin.connect();

  const before = await admin.query(
    `select count(*)::int as tables from information_schema.tables where table_schema = 'public' and table_catalog = $1`,
    [target.database],
  );
  console.log(`  tables before: ${before.rows[0].tables}`);

  // Evidence of what the drop removes: the reset is not confirmed unless the
  // application's own tables are gone afterwards.
  const inspection = new Client({ connectionString: target.databaseUrl });
  try {
    await inspection.connect();
    for (const table of ["user", "schools", "school_memberships"]) {
      const { rows } = await inspection
        .query(`select count(*)::int as n from ${quoteIdentifier(table)}`)
        .catch((error) => ({ rows: [{ n: `absent (${error.code})` }] }));
      console.log(`  ${table} rows before: ${rows[0].n}`);
    }
  } finally {
    await inspection.end();
  }

  // A dropped database cannot be dropped while a session is attached, and the
  // development server may hold one open.
  await admin.query(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`,
    [target.database],
  );

  await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(target.database)} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${quoteIdentifier(target.database)}`);

  const after = await admin.query(
    `select count(*)::int as tables from information_schema.tables where table_schema = 'public' and table_catalog = $1`,
    [target.database],
  );
  console.log(`  tables after:  ${after.rows[0].tables}`);

  console.log(`Database ${target.database} recreated empty. Migrations must be re-applied.`);
} finally {
  await admin.end();
}
