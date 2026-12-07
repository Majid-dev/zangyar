import { config } from "dotenv";
import process from "node:process";

import { Client } from "pg";

/**
 * Local development operator tool: grant or revoke Platform Admin.
 *
 * Platform Admin is an explicit platform-level authorization, never inferred
 * from a school role, so the demo seed deliberately creates none. This script is
 * the local way to create one. It writes only `platform_admins` and never touches
 * the account, its password, or its school memberships.
 *
 * Development database only, like `create-local-admin.mjs`.
 *
 * Usage:
 *   node scripts/grant-platform-admin.mjs <mobile>          # grant (or re-grant)
 *   node scripts/grant-platform-admin.mjs <mobile> --revoke # revoke
 */

config({ path: ".env.local" });

const args = process.argv.slice(2);
const revoke = args.includes("--revoke");
const mobileArg = args.find((value) => !value.startsWith("--"));

if (!mobileArg) {
  console.error("Usage: node scripts/grant-platform-admin.mjs <mobile> [--revoke]");
  process.exit(1);
}

/** Same normalization the auth boundary applies, so any accepted spelling works. */
function normalizeIranianMobile(value) {
  const persian = "۰۱۲۳۴۵۶۷۸۹";
  const arabic = "٠١٢٣٤٥٦٧٨٩";
  const latin = value
    .trim()
    .split("")
    .map((char) => {
      const p = persian.indexOf(char);
      if (p >= 0) return String(p);
      const a = arabic.indexOf(char);
      if (a >= 0) return String(a);
      return char;
    })
    .join("")
    .replace(/[\s-]/g, "");

  if (/^09\d{9}$/.test(latin)) return latin;
  if (/^9\d{9}$/.test(latin)) return `0${latin}`;
  if (/^00989\d{9}$/.test(latin)) return `0${latin.slice(4)}`;
  if (/^\+989\d{9}$/.test(latin)) return `0${latin.slice(3)}`;
  return null;
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required (expected to be your local development database).");
  process.exit(1);
}

const mobile = normalizeIranianMobile(mobileArg);
if (!mobile) {
  console.error(`"${mobileArg}" is not a valid Iranian mobile number.`);
  process.exit(1);
}

const client = new Client({ connectionString: databaseUrl });

try {
  await client.connect();

  const { rows: userRows } = await client.query('SELECT id, name FROM "user" WHERE phone_number = $1', [mobile]);
  if (userRows.length === 0) {
    throw new Error(`No account found for ${mobile}. Sign up or run the demo seed first.`);
  }
  const user = userRows[0];

  if (revoke) {
    const { rows } = await client.query(
      "UPDATE platform_admins SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING user_id",
      [user.id],
    );
    console.log(
      rows.length > 0
        ? `Revoked Platform Admin for ${user.name} (${mobile}).`
        : `${mobile} had no active Platform Admin grant. Nothing to do.`,
    );
  } else {
    // Re-granting an existing active row is a no-op; a revoked row is restored.
    const { rows } = await client.query(
      "INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT (user_id) DO UPDATE SET revoked_at = NULL, granted_at = now() RETURNING (xmax = 0) AS inserted",
      [user.id],
    );
    console.log(`Granted Platform Admin to ${user.name} (${mobile})${rows[0]?.inserted ? "" : " — existing grant restored"}.`);
    console.log("Sign in at http://localhost:3000/login; root sends you to /platform.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end();
}
