import "server-only";

/**
 * Structured operational logs.
 *
 * One line per event, machine-readable: a stable `event` name an operator can grep for, then
 * the fields that make it diagnosable. The alternative — interpolated sentences like
 * `claimed 3` — is readable but not queryable, and it drifts: every call site invents its own
 * wording for the same fact.
 *
 * Kept deliberately small. This is not a logging framework: it prefixes a fixed tag, serializes
 * a flat object, and writes through `console`. The repository already relies on `console` for
 * everything else (Next.js captures it), so adding a transport would be new infrastructure for
 * no gain.
 *
 * **Never pass personal data.** No phone number, no message body, no OTP code, no provider
 * credential, no raw provider payload. Fields are counts, durations, states, short machine
 * codes, and ids — and ids only where a single row needs following. This is a convention
 * enforced by review rather than by the type, because a type that tried to express "no PII"
 * would be both elaborate and easy to defeat.
 */

export type LogLevel = "info" | "warn" | "error";

export type LogFields = Record<string, string | number | boolean | null | undefined>;

function write(level: LogLevel, scope: string, event: string, fields: LogFields = {}) {
  // Undefined fields are dropped rather than rendered as "undefined", so a line only ever
  // carries facts. Insertion order is preserved, which keeps a given event's key order stable
  // across runs and makes diffing two lines easy.
  const rendered = Object.entries(fields)
    .filter((entry): entry is [string, string | number | boolean | null] => entry[1] !== undefined)
    .map(([key, value]) => `${key}=${formatValue(value)}`)
    .join(" ");

  const line = `[${scope}] event=${event}${rendered ? ` ${rendered}` : ""}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

/** A value the log can carry without quoting or escaping surprises. */
function formatValue(value: string | number | boolean | null) {
  if (value === null) return "null";
  if (typeof value === "string") {
    // A space would split one field into two and break the `key=value` shape; anything else
    // printable is left alone so ids and our own enum-ish codes stay copy-pasteable.
    return /^[^\s]+$/.test(value) ? value : JSON.stringify(value);
  }
  return String(value);
}

/** Notification delivery, redaction, and the queue. */
export function logNotifications(level: LogLevel, event: string, fields?: LogFields) {
  write(level, "notifications", event, fields);
}

/** OTP challenge lifecycle. Separate scope so an operator can filter it away. */
export function logOtp(level: LogLevel, event: string, fields?: LogFields) {
  write(level, "otp", event, fields);
}

/**
 * The error category an operator needs, in one token.
 *
 * A database failure and a provider rejection are different problems with different responses,
 * and the log line should say which without quoting a message that might carry a row. The
 * postgres SQLSTATE is used where present; everything else is `application_error`.
 */
export function errorCategoryOf(error: unknown): string {
  for (let current: unknown = error, depth = 0; current && depth < 4; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return `postgres_${candidate.code}`;
    }
    current = candidate.cause;
  }
  return "application_error";
}
