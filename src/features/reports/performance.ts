import {
  QUALITY_OUTCOME_CODES,
  formatScore,
  type QualityOutcome,
} from "@/features/activities/policy";

/**
 * The student performance report's arithmetic, with no database in reach.
 *
 * The report answers three questions about one student and one subject: the average of
 * the exam scores a teacher already chose, how many assignments landed in each of the
 * five homework outcomes, and what share of the recorded group-work outcomes were
 * participation. None of that invents a grade — the exam average reports the teacher's
 * numbers and the other two are counts of what was recorded.
 */

/** One recorded result, as the report query returns it. */
export type ActivityResultRow = {
  subjectId: string;
  subjectName: string;
  category: string;
  outcome: string | null;
  /** A numeric string from the driver; null for the two categorical categories. */
  score: string | null;
};

export type SubjectPerformance = {
  subjectId: string;
  subjectName: string;
  /** Exam scores recorded in the period. */
  examCount: number;
  examAverage: number | null;
  homework: Record<QualityOutcome, number>;
  participated: number;
  notParticipated: number;
  /** Participation share, rounded; null when no group-work outcome was recorded. */
  participationPercent: number | null;
};

export type StudentPerformanceReportData = {
  student: { id: string; name: string; studentNumber: string };
  classroomName: string;
  gradeName: string;
  academicYearName: string;
  schoolName: string;
  range: { start: string; endExclusive: string };
  subjects: SubjectPerformance[];
};

const HOMEWORK_OUTCOMES = QUALITY_OUTCOME_CODES;

const isQualityOutcome = (code: string): code is QualityOutcome =>
  (HOMEWORK_OUTCOMES as readonly string[]).includes(code);

/**
 * Groups a student's results by subject.
 *
 * One row per subject, ordered by name, so the table cannot show a subject twice. A
 * subject appears when it holds at least one recorded result in the period — a subject
 * with no marking yet is not a row of dashes the reader has to scan past.
 *
 * A zero score is a score: it is a number the teacher recorded, not missing data, and it
 * is kept and averaged like any other.
 */
export function buildSubjectPerformance(rows: readonly ActivityResultRow[]): SubjectPerformance[] {
  const bySubject = new Map<string, { name: string; scores: number[]; homework: Record<QualityOutcome, number>; participated: number; notParticipated: number }>();
  for (const row of rows) {
    const entry = bySubject.get(row.subjectId) ?? {
      name: row.subjectName,
      scores: [],
      homework: { EXCELLENT: 0, GOOD: 0, AVERAGE: 0, WEAK: 0, ZERO: 0 },
      participated: 0,
      notParticipated: 0,
    };
    if (row.category === "CLASSROOM_EXAM") {
      const score = row.score === null ? null : Number(row.score);
      if (score !== null && Number.isFinite(score)) entry.scores.push(score);
    } else if (row.category === "CLASSROOM_HOMEWORK") {
      if (row.outcome && isQualityOutcome(row.outcome)) entry.homework[row.outcome] += 1;
    } else if (row.category === "GROUP_WORK") {
      if (row.outcome === "PARTICIPATED") entry.participated += 1;
      else if (row.outcome === "NOT_PARTICIPATED") entry.notParticipated += 1;
    }
    bySubject.set(row.subjectId, entry);
  }

  return [...bySubject.entries()]
    .map(([subjectId, entry]) => ({
      subjectId,
      subjectName: entry.name,
      examCount: entry.scores.length,
      examAverage: entry.scores.length === 0
        ? null
        : entry.scores.reduce((sum, score) => sum + score, 0) / entry.scores.length,
      homework: entry.homework,
      participated: entry.participated,
      notParticipated: entry.notParticipated,
      participationPercent: participationPercent(entry.participated, entry.notParticipated),
    }))
    .sort((left, right) => left.subjectName.localeCompare(right.subjectName, "fa"));
}

/**
 * Participation share of the group-work outcomes, both ways counted.
 *
 * The denominator is every recorded outcome, including "شرکت نکرد": a student marked as
 * not taking part is a recorded fact, and leaving it out would report 100% for a class
 * that was marked once. No recorded outcome is not zero percent — there is no figure, so
 * the report says so with a dash.
 */
export function participationPercent(participated: number, notParticipated: number): number | null {
  const total = participated + notParticipated;
  if (total === 0) return null;
  return Math.round((participated / total) * 100);
}

/**
 * An exam average as the report shows it, or null when there is none.
 *
 * One decimal at most, and a whole number without a trailing `.0` — the same rule the
 * activity screen uses for a single score.
 */
export function formatAverage(average: number | null): string | null {
  return average === null ? null : formatScore(Math.round(average * 10) / 10);
}
