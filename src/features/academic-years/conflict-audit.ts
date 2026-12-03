/**
 * The read-only conflict audit that must run before any global year is created from
 * existing school data.
 *
 * The problem it answers: schools in this deployment each keep their own
 * `academic_years` rows, and the same intended year may appear under the same code in
 * several schools with *different* dates. Promoting one of those rows to a single global
 * year silently would choose between them — and whichever row lost would have its
 * historical dates reinterpreted by a calendar it never agreed to.
 *
 * So the audit does not decide. It groups the existing rows by their code, and for each
 * group it says whether every row agrees on the dates (safe to map automatically) or
 * whether there are several distinct ranges (a decision only a person can make). It
 * also lists codes that exist only in school data and codes that are proposed globally
 * but have no school rows.
 *
 * Everything here is pure: it takes plain records and returns a report. Reading the
 * database is the caller's job, which keeps the classification unit-testable at the
 * boundaries (shared boundary day, several ranges under one code, an unproposed code).
 */

export type SchoolAcademicYearRecord = {
  schoolId: string;
  schoolSlug: string;
  schoolName: string;
  academicYearId: string;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
};

export type ProposedGlobalYear = {
  code: string;
  title: string;
  startDate: string;
  endDate: string;
};

/**
 * How one code's school rows sit against a proposed global year.
 *
 * - `MATCH` — every row under the code has the proposed dates. Mapping is exact and no
 *   historical date would move.
 * - `DATE_MISMATCH` — the rows agree with each other but not with the proposal. A person
 *   must choose: adopt the school dates, or keep the proposal and accept that the school
 *   rows are a different length.
 * - `AMBIGUOUS` — the rows under the code disagree with *each other*, so there is no
 *   single range to promote. This is the case the product explicitly forbids resolving
 *   automatically.
 * - `NO_GLOBAL_YEAR` — a code that exists only in school data. Promoting it is a new
 *   decision (create the global year with those dates, or leave it), not a mapping.
 */
export type ConflictClass = "MATCH" | "DATE_MISMATCH" | "AMBIGUOUS" | "NO_GLOBAL_YEAR";

export type ConflictGroup = {
  code: string;
  classification: ConflictClass;
  /** Distinct date ranges seen under this code, as `start..end`. */
  distinctRanges: string[];
  rows: SchoolAcademicYearRecord[];
  proposed: ProposedGlobalYear | null;
  /** A sentence the operator can act on, or null when the group needs no decision. */
  note: string | null;
};

export type GlobalYearConflictReport = {
  groups: ConflictGroup[];
  /** Codes proposed globally that no school row names. Safe to create as-is. */
  proposedWithoutSchools: ProposedGlobalYear[];
  /**
   * True when any group needs a human decision. A migration may only proceed
   * automatically when this is false.
   */
  needsManualReview: boolean;
  totals: { rows: number; codes: number; safeGroups: number; blockedGroups: number };
};

function rangeKey(year: { startDate: string; endDate: string }) {
  return `${year.startDate}..${year.endDate}`;
}

function sameRange(a: { startDate: string; endDate: string }, b: { startDate: string; endDate: string }) {
  return a.startDate === b.startDate && a.endDate === b.endDate;
}

/**
 * Build the report.
 *
 * The classification is ordered by how much it can be trusted: ambiguity between school
 * rows is reported first, because it cannot be overridden by a proposal; then a proposal
 * that disagrees with agreed school dates; then an exact match. A code with no proposal
 * is never a match, because there is nothing yet to match it to.
 */
export function buildGlobalYearConflictReport(
  schoolYears: readonly SchoolAcademicYearRecord[],
  proposals: readonly ProposedGlobalYear[],
): GlobalYearConflictReport {
  const byCode = new Map<string, SchoolAcademicYearRecord[]>();
  for (const row of schoolYears) {
    const list = byCode.get(row.code) ?? [];
    list.push(row);
    byCode.set(row.code, list);
  }

  const proposedByCode = new Map(proposals.map((proposal) => [proposal.code, proposal]));

  const groups: ConflictGroup[] = [];
  for (const [code, rows] of [...byCode.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const distinctRanges = [...new Set(rows.map(rangeKey))].sort();
    const proposed = proposedByCode.get(code) ?? null;

    let classification: ConflictClass;
    let note: string | null = null;

    if (distinctRanges.length > 1) {
      classification = "AMBIGUOUS";
      note = `مدرسه‌ها برای کد «${code}» تاریخ‌های متفاوتی ثبت کرده‌اند (${distinctRanges.length} بازه). پیش از تبدیل به سال جهانی، بازه‌ی درست باید انتخاب شود.`;
    } else if (!proposed) {
      classification = "NO_GLOBAL_YEAR";
      note = `کد «${code}» فقط در داده‌ی مدرسه‌ها وجود دارد و سال جهانی متناظر ندارد.`;
    } else if (!sameRange(proposed, rows[0])) {
      classification = "DATE_MISMATCH";
      note = `تاریخ‌های مدرسه با پیشنهاد سال جهانی برای «${code}» یکسان نیست (مدرسه: ${rangeKey(rows[0])}، پیشنهاد: ${rangeKey(proposed)}).`;
    } else {
      classification = "MATCH";
    }

    groups.push({
      code,
      classification,
      distinctRanges,
      rows: [...rows].sort((a, b) => a.schoolSlug.localeCompare(b.schoolSlug)),
      proposed,
      note,
    });
  }

  const proposedWithoutSchools = [...proposals]
    .filter((proposal) => !byCode.has(proposal.code))
    .sort((a, b) => a.code.localeCompare(b.code));

  const blockedGroups = groups.filter((group) => group.classification === "AMBIGUOUS" || group.classification === "DATE_MISMATCH").length;

  return {
    groups,
    proposedWithoutSchools,
    needsManualReview: blockedGroups > 0,
    totals: {
      rows: schoolYears.length,
      codes: groups.length,
      safeGroups: groups.length - blockedGroups,
      blockedGroups,
    },
  };
}

/**
 * The rows that may be promoted without a decision: every row in a `MATCH` group.
 *
 * Returned as ids rather than as the rows themselves so a caller promotes by identity
 * and cannot accidentally write a value it computed rather than read.
 */
export function promotableAcademicYearIds(report: GlobalYearConflictReport) {
  return report.groups
    .filter((group) => group.classification === "MATCH")
    .flatMap((group) => group.rows.map((row) => row.academicYearId));
}
