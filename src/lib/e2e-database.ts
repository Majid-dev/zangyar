/**
 * The E2E database guard.
 *
 * End-to-end tests reset a whole schema and write fixtures into it, so the one thing
 * that must never happen is pointing them at a database somebody cares about. Every
 * refusal here runs before the first write, and a refusal leaves the database untouched.
 *
 * The shape follows `src/lib/otp/environment.ts`: the decision is a throw, not a
 * boolean a caller can forget to read.
 */

export class E2eDatabaseError extends Error {
  constructor(
    public readonly code: "MISSING_URL" | "INVALID_URL" | "NON_LOCAL_DATABASE" | "WRONG_DATABASE" | "SAME_AS_APPLICATION_DATABASE",
    message: string,
  ) {
    super(message);
    this.name = "E2eDatabaseError";
  }
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function databaseName(url: URL) {
  return decodeURIComponent(url.pathname.replace(/^\//, ""));
}

/**
 * The E2E connection string, or a throw naming what is wrong with it.
 *
 * Three things are required, because each guards against a different mistake:
 *
 * - A dedicated variable (`E2E_DATABASE_URL`), never the application's own
 *   `DATABASE_URL`. The suite rewrites the schema it connects to.
 * - A local host. A hosted database is somebody's real data whatever the name says.
 * - A database name containing `e2e`, so a typo that points at `zangyar` is refused
 *   rather than erased.
 */
export function requireE2eDatabaseUrl(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.E2E_DATABASE_URL?.trim();
  if (!raw) {
    throw new E2eDatabaseError(
      "MISSING_URL",
      "E2E_DATABASE_URL is required. The end-to-end suite resets the schema it connects to, so it never falls back to DATABASE_URL.",
    );
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new E2eDatabaseError("INVALID_URL", "E2E_DATABASE_URL is not a valid connection URL.");
  }

  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new E2eDatabaseError(
      "NON_LOCAL_DATABASE",
      `The end-to-end suite only runs against a local database (resolved host: ${url.hostname}).`,
    );
  }

  const name = databaseName(url);
  if (!/e2e/i.test(name)) {
    throw new E2eDatabaseError(
      "WRONG_DATABASE",
      `E2E_DATABASE_URL must name an e2e database, so a misdirected run cannot erase real data (resolved database: ${name || "(none)"}).`,
    );
  }

  const applicationUrl = env.DATABASE_URL?.trim();
  if (applicationUrl) {
    try {
      const application = new URL(applicationUrl);
      if (application.hostname === url.hostname && databaseName(application) === name) {
        throw new E2eDatabaseError(
          "SAME_AS_APPLICATION_DATABASE",
          "E2E_DATABASE_URL points at the application's own database. The end-to-end suite resets its schema, so it requires a separate database.",
        );
      }
    } catch (error) {
      // A malformed DATABASE_URL is not this guard's problem; the app's own env check
      // reports it. Only the equality comparison above matters here.
      if (error instanceof E2eDatabaseError) throw error;
    }
  }

  return raw;
}
