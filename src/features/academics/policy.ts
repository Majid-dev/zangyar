/**
 * A school's academic-year lifecycle, as one rule.
 *
 * Four states, each a distinct fact about the school rather than about the platform
 * calendar:
 *
 * - `NOT_ACTIVATED` — the school has the year but has not begun it. Structure can be
 *   built; it is not the year the school is running.
 * - `ACTIVE` — the year the school is running. At most one per school.
 * - `REGISTRATION_CLOSED` — the year continues, but no new enrollment may be created.
 *   This is the state the product needed and the old three-value enum could not say:
 *   "stop admitting students, finish the term" was previously reachable only by ending
 *   the year.
 * - `CLOSED` — the year is finished. Its records are history.
 *
 * `ARCHIVED` is gone as a separate state: a retired year is a finished one, and a second
 * "even more finished" state described the platform's view rather than the school's.
 */
export type AcademicYearStatus = "NOT_ACTIVATED" | "ACTIVE" | "REGISTRATION_CLOSED" | "CLOSED";

const academicYearTransitions: Record<AcademicYearStatus, readonly AcademicYearStatus[]> = {
  // Beginning the year is the forward move; abandoning one that never began is also
  // legal, because nothing has been recorded against it.
  NOT_ACTIVATED: ["NOT_ACTIVATED", "ACTIVE", "CLOSED"],
  // Running: stop admitting, or finish.
  ACTIVE: ["ACTIVE", "REGISTRATION_CLOSED", "CLOSED"],
  // Admissions stopped: reopen them, or finish.
  REGISTRATION_CLOSED: ["REGISTRATION_CLOSED", "ACTIVE", "CLOSED"],
  // Finished. Deliberately a one-way door: records already reference the term.
  CLOSED: ["CLOSED"],
};

export function assertAcademicYearTransition(current: AcademicYearStatus, next: AcademicYearStatus) {
  if (!academicYearTransitions[current].includes(next)) {
    throw new Error(`Invalid academic year transition: ${current} to ${next}.`);
  }
}

/**
 * Whether the school may still change the year's identity — its code, name, and term.
 *
 * Only before it begins and while it runs. Once admissions are closed or the year is
 * closed, its dates have bounded enrollments and registers, so rewriting them would
 * reinterpret records the school already holds.
 */
export function isEditableAcademicYear(status: AcademicYearStatus) {
  return status === "NOT_ACTIVATED" || status === "ACTIVE";
}

/**
 * Whether the year accepts new enrollments.
 *
 * Everything but the two closed states does. Stated here so the enrollment service, the
 * picker that offers years, and the page that explains the refusal ask the same question.
 */
export function acceptsEnrollments(status: AcademicYearStatus) {
  return status === "NOT_ACTIVATED" || status === "ACTIVE";
}

/** Whether the year is the school's operational year for day-to-day work. */
export function isOperationalAcademicYear(status: AcademicYearStatus) {
  return status === "ACTIVE" || status === "REGISTRATION_CLOSED";
}
