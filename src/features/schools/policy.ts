/**
 * A school's lifecycle, as one rule.
 *
 * A school is a platform entity: it exists before its first manager and survives its
 * last one, so its lifecycle is decided at the platform level rather than by any
 * school-level role. The transitions live here rather than in a feature module for the
 * same reason — they belong to the school itself, not to a workflow inside it, and
 * both the platform service and any future surface consult this one table.
 */
export type SchoolStatus = "ACTIVE" | "SUSPENDED" | "ARCHIVED";

const schoolStatusTransitions: Record<SchoolStatus, readonly SchoolStatus[]> = {
  // Suspension is reversible; archival is the end of the line, because history
  // remains readable and there is nothing a restore would put back.
  ACTIVE: ["ACTIVE", "SUSPENDED", "ARCHIVED"],
  SUSPENDED: ["ACTIVE", "SUSPENDED", "ARCHIVED"],
  ARCHIVED: ["ARCHIVED"],
};

export function assertSchoolStatusTransition(current: SchoolStatus, next: SchoolStatus) {
  if (!schoolStatusTransitions[current].includes(next)) {
    throw new Error(`Invalid school status transition: ${current} to ${next}.`);
  }
}

/**
 * Whether a school may create new operational records.
 *
 * Only `ACTIVE` is operational. Suspension and archival are both read-only states:
 * the school's people can still sign in and read their own history, but nothing new is
 * enrolled and no attendance is recorded. Stated here so every write path asks one
 * question in one place instead of each comparing against `"ACTIVE"` and drifting.
 */
export function isOperationalSchool(status: SchoolStatus) {
  return status === "ACTIVE";
}

export const SCHOOL_STATUS_LABELS: Record<SchoolStatus, string> = {
  ACTIVE: "فعال",
  SUSPENDED: "معلق",
  ARCHIVED: "بایگانی‌شده",
};

export const SCHOOL_STATUS_TONES: Record<SchoolStatus, "success" | "warning" | "neutral"> = {
  ACTIVE: "success",
  SUSPENDED: "warning",
  ARCHIVED: "neutral",
};
