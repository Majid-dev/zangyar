import { config } from "dotenv";
import process from "node:process";

import { requireE2eDatabaseUrl } from "@/lib/e2e-database";

/**
 * Prepares the end-to-end database.
 *
 * `E2E_DATABASE_URL` must already point at a migrated, dedicated e2e database; this
 * script does not create or migrate one, because doing so invisibly is exactly the kind
 * of convenience that ends up pointed at the wrong place. `scripts/test-e2e.mjs` owns
 * creation, migration, and teardown; this script owns the data.
 *
 * Usage:
 *   corepack pnpm db:seed:e2e
 */

config({ path: ".env.local" });

async function main() {
  const databaseUrl = requireE2eDatabaseUrl();
  // Everything below imports the database layer, which reads DATABASE_URL through
  // `lib/env`. Pointing it at the e2e database is the whole handoff.
  process.env.DATABASE_URL = databaseUrl;

  const { seedE2eDatabase, E2E } = await import("@/features/e2e/seed");
  const seed = await seedE2eDatabase();

  console.log("E2E database ready.");
  console.log(`  school:       ${seed.schoolId}`);
  console.log(`  business day: ${seed.businessDate}`);
  console.log(`  manager:      ${E2E.managerMobile}`);
  console.log(`  teacher:      ${E2E.teacherMobile}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
