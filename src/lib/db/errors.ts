/**
 * Postgres driver errors, read once and shared.
 *
 * A refused write arrives wrapped: Drizzle raises its own error around the driver's,
 * and the driver's own `code`, `detail`, and `constraint` are what name the rule that
 * was broken. Both are needed — the code says *what kind* of failure it was, and the
 * constraint says *which* rule — so the `cause` chain is walked here rather than by
 * each caller writing the same loop.
 *
 * This lives in `lib/db` because it is knowledge about the driver, not about any one
 * feature: a teacher registration and a grade code are different domains that fail the
 * same way, and matching constraint names is only safe if every caller reads the same
 * flattened string.
 */

/** Postgres `unique_violation`. */
export const UNIQUE_VIOLATION = "23505";

/**
 * Postgres `exclusion_violation`.
 *
 * Raised by an `EXCLUDE` constraint, which is how a rule about *two rows* is expressed:
 * "these two academic years' date ranges must not intersect". It is a different SQLSTATE
 * from a unique violation because the constraint is a different kind of rule, so a caller
 * that wants to report it must look for this one too rather than assuming every
 * structurally-invalid write is a duplicate.
 */
export const EXCLUSION_VIOLATION = "23P01";

/** The SQLSTATE of a failure, unwrapping the driver's error envelope. */
export function postgresErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Everything the driver knows about a failure, flattened into one string.
 *
 * A single string rather than a parsed object because the only question asked of it is
 * "does this mention that constraint", and the constraint name turns up in the message,
 * the detail, or the dedicated field depending on which layer wrapped it. Searching all
 * of them is what makes the match survive that difference.
 */
export function postgresErrorDetail(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    const candidate = current as { message?: unknown; detail?: unknown; constraint?: unknown; cause?: unknown };
    for (const value of [candidate.message, candidate.detail, candidate.constraint]) {
      if (typeof value === "string") parts.push(value);
    }
    current = candidate.cause;
  }
  return parts.join(" | ");
}
