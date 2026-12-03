import { config } from "dotenv";
import process from "node:process";

import { Client } from "pg";

/**
 * Local development operator tool: make the Platform Admin account a platform-only account.
 *
 * Platform authority and school membership are mutually exclusive (ADR-003, ADR-064). The
 * demo seed historically created a SCHOOL_ADMIN membership for the same number it could
 * later be granted platform access, which is exactly the state this separates. This script:
 *
 *   1. moves the operator's identity to the given number and name;
 *   2. removes any school membership that account still holds, so nothing about it points
 *      at a school;
 *   3. leaves the platform grant in place, and re-attaches it if it was revoked.
 *
 * It changes only the account named, and only rows that belong to it. A membership on
 * another school is *revoked* rather than deleted: school history keeps naming the person
 * who made each decision, and the record of a past relationship is not the operator's to
 * erase.
 *
 * Development database only, like the other local bootstrap scripts.
 *
 * Usage:
 *   node scripts/make-platform-admin-only.mjs <mobile> "<First Last>"
 */

config({ path: ".env.local" });

const [mobileArg, nameArg] = process.argv.slice(2);

if (!mobileArg) {
  console.error('Usage: node scripts/make-platform-admin-only.mjs <mobile> "<First Last>"');
  process.exit(1);
}

function normalizeMobile(value) {
  const persian = "۰۱۲۳۴۵۶۷۸۹";
  const arabic = "٠١٢٣٤٥٦٧٨٩";
  const latin = [...value.trim()]
    .map((char) => {
      const p = persian.indexOf(char);
      if (p >= 0) return String(p);
      const a = arabic.indexOf(char);
      if (a >= 0) return String(a);
      return char;
    })
    .join("")
    .replace(/[\s-()]/g, "");

  if (/^09\d{9}$/.test(latin)) return latin;
  if (/^9\d{9}$/.test(latin)) return `0${latin}`;
  if (/^00989\d{9}$/.test(latin)) return `0${latin.slice(4)}`;
  if (/^\+989\d{9}$/.test(latin)) return `0${latin.slice(3)}`;
  return null;
}

const mobile = normalizeMobile(mobileArg);
if (!mobile) {
  console.error(`"${mobileArg}" is not a valid Iranian mobile number.`);
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required (expected to be your local development database).");
  process.exit(1);
}

const [firstName = "", ...rest] = (nameArg ?? "").trim().split(/\s+/);
const lastName = rest.join(" ");
const fullName = (nameArg ?? "").trim();

const client = new Client({ connectionString: databaseUrl });

try {
  await client.connect();
  await client.query("BEGIN");

  // The operator is the account that currently holds the grant, or — when the grant has
  // not been made yet — the account already using the target number.
  const { rows: granted } = await client.query(
    `select u.id, u.name, u.phone_number
       from platform_admins p
       join "user" u on u.id = p.user_id
      where p.revoked_at is null
      order by p.granted_at
      limit 1`,
  );
  const { rows: byNumber } = await client.query('SELECT id, name, phone_number FROM "user" WHERE phone_number = $1', [mobile]);

  const account = granted[0] ?? byNumber[0];
  if (!account) {
    throw new Error("No Platform Admin account and no account with that mobile number. Grant platform access first.");
  }

  // The target number must not belong to somebody else.
  if (byNumber[0] && byNumber[0].id !== account.id) {
    throw new Error(`The number ${mobile} already belongs to another account (${byNumber[0].name}).`);
  }

  if (fullName.length > 0) {
    await client.query(
      'UPDATE "user" SET phone_number = $1, email = $2, name = $3, first_name = $4, last_name = $5, updated_at = now() WHERE id = $6',
      [mobile, `${mobile}@mobile.zangyar.local`, fullName, firstName, lastName, account.id],
    );
  } else {
    await client.query(
      'UPDATE "user" SET phone_number = $1, email = $2, updated_at = now() WHERE id = $3',
      [mobile, `${mobile}@mobile.zangyar.local`, account.id],
    );
  }

  // End every active school relationship this account has. The platform trigger checks
  // ACTIVE rows, so revoking is what clears the conflict without deleting history.
  const { rowCount: revokedMemberships } = await client.query(
    "UPDATE school_memberships SET status = 'REVOKED', revoked_at = now(), suspended_at = null, updated_at = now() WHERE user_id = $1 AND status IN ('ACTIVE', 'SUSPENDED')",
    [account.id],
  );

  await client.query(
    "INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT (user_id) DO UPDATE SET revoked_at = NULL",
    [account.id],
  );

  await client.query("COMMIT");

  console.log(`Platform-only account ready: ${fullName || account.name} — ${mobile}`);
  if (revokedMemberships > 0) console.log(`  revoked ${revokedMemberships} school membership(s) so the account belongs to no school.`);
  else console.log("  the account belonged to no school; nothing to revoke.");
  console.log("Sign in at http://localhost:3000/login; root sends you to /platform.");
} catch (error) {
  try { await client.query("ROLLBACK"); } catch {}
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end();
}
