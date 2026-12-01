/**
 * A refused write that belongs beside one field of the form.
 *
 * A duplicate code is not a failed operation with a reason — it is a sentence about
 * the code the administrator typed, and it belongs under that input rather than in a
 * banner at the bottom of the form. The distinction is carried by the error type
 * rather than by a convention about message wording, so the action layer can route it
 * without guessing which failures are field-shaped.
 *
 * The message stays a plain English domain sentence, translated in
 * `lib/actions/messages` like every other service message: the wording of what an
 * operator reads is decided in one place, and the field name is the only thing this
 * adds.
 */
export class FieldConflictError extends Error {
  /** The form field the refusal belongs to, as the form names it. */
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "FieldConflictError";
    this.field = field;
  }
}

/**
 * Turns a Postgres unique violation into a field-scoped refusal.
 *
 * A pre-flight "is this code taken" read looks simpler but cannot be right: it answers
 * about a moment that has passed by the time the insert runs, so two administrators
 * saving the same code concurrently both pass their own check and one of them meets the
 * index anyway. Detecting it from the failure instead means the database decides, and
 * the mapping below only decides *which field to blame* for a rule the database already
 * enforced.
 *
 * The fallback message is deliberately the generic duplicate sentence rather than the
 * driver's error: an unmatched constraint still means a duplicate of *something*, and
 * saying so is more useful than a stack trace.
 */
export function fieldConflictFromConstraint(
  detail: string,
  constraints: Readonly<Record<string, { field: string; message: string }>>,
): FieldConflictError | null {
  for (const [constraint, refusal] of Object.entries(constraints)) {
    if (detail.includes(constraint)) return new FieldConflictError(refusal.field, refusal.message);
  }
  return null;
}
