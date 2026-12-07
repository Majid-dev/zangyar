import { QUALITY_OUTCOME_CODES, ACTIVITY_OUTCOME_LABELS, type QualityOutcome } from "@/features/activities/policy";
import { formatAverage, type StudentPerformanceReportData, type SubjectPerformance } from "@/features/reports/performance";
import { formatPersianMonth } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

/**
 * The student performance report, as one printable page.
 *
 * The table is the page: three activities, one row per subject, and nothing below it.
 * The five homework outcomes are one horizontal row of compact labels rather than a
 * legend, because a legend would make the reader look in two places for one fact. An
 * outcome with a count of zero keeps its place and its label, in muted colours — the
 * vocabulary is the same five words every time, and a row that dropped its zeros would
 * read as a different set of categories from the row beside it.
 *
 * `print:` variants strip the chrome for the browser's dialog; a subject with nothing
 * recorded still shows, as a dash for the exam and a muted set of zeros for homework,
 * because the subject is part of the student's week whether or not it has been marked.
 */

const OUTCOME_TONES: Record<QualityOutcome, string> = {
  EXCELLENT: "bg-success/15 text-success",
  GOOD: "bg-secondary/15 text-secondary",
  AVERAGE: "bg-[#8b5a08]/10 text-[#8b5a08]",
  WEAK: "bg-warning/20 text-[#8b5a08]",
  ZERO: "bg-danger/12 text-danger",
};

const INACTIVE_TONE = "bg-sage/40 text-muted/70";

function HomeworkTags({ counts }: { counts: Record<QualityOutcome, number> }) {
  return (
    // No wrapping: five labels are one row by definition, and the table scrolls sideways on a
    // phone rather than stacking them into something the reader has to re-learn per row.
    <div className="flex flex-nowrap items-center gap-1">
      {QUALITY_OUTCOME_CODES.map((code) => {
        const count = counts[code];
        return (
          <span
            key={code}
            className={`inline-flex items-baseline gap-1 whitespace-nowrap rounded-lg px-1.5 py-0.5 text-[11px] font-bold leading-5 ${count > 0 ? OUTCOME_TONES[code] : INACTIVE_TONE}`}
          >
            {ACTIVITY_OUTCOME_LABELS[code]}
            <span className="tabular-nums">{toPersianDigits(count)}</span>
          </span>
        );
      })}
    </div>
  );
}

function ExamCell({ subject }: { subject: SubjectPerformance }) {
  const average = formatAverage(subject.examAverage);
  // No average is a dash in the neutral tone: it is not a zero, and colouring it as a
  // failing mark would report a score the student never received.
  if (average === null) return <span className="text-muted">—</span>;
  // Below the pass mark the figure is shown in the danger tone; ten and above keep the
  // report's ordinary text colour. Only the colour depends on the threshold — the number
  // is still `formatAverage`, so rounding and formatting are untouched.
  const tone = subject.examAverage !== null && subject.examAverage < 10 ? "text-danger" : "text-primary";
  return (
    <span className={`tabular-nums font-black ${tone}`} title={`میانگین ${toPersianDigits(subject.examCount)} نمره`}>
      {toPersianDigits(average)}
    </span>
  );
}

function ParticipationCell({ subject }: { subject: SubjectPerformance }) {
  if (subject.participationPercent === null) return <span className="text-muted">—</span>;
  return <span className="tabular-nums font-black text-primary">{toPersianDigits(subject.participationPercent)}٪</span>;
}

export function StudentPerformanceReport({ report }: { report: StudentPerformanceReportData }) {
  return (
    <div className="print-report">
      <article className="rounded-2xl border border-border bg-surface p-6 shadow-[0_8px_24px_rgba(23,59,87,0.04)] print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="border-b-2 border-primary/15 pb-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <div>
              <p className="text-xs font-extrabold tracking-[0.08em] text-secondary">{report.schoolName}</p>
              <h1 className="mt-1 text-2xl font-black tracking-tight text-primary">کارنامه عملکرد دانش‌آموز</h1>
            </div>
            <div className="text-end text-xs leading-6 text-muted">
              <p>سال تحصیلی: <span className="font-bold text-primary">{report.academicYearName}</span></p>
              <p>
                دوره‌ی گزارش: <span className="font-bold text-primary">{formatPersianMonth(report.range.start)}</span>
              </p>
            </div>
          </div>

          <dl className="mt-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <div className="flex items-baseline gap-2">
              <dt className="text-xs text-muted">دانش‌آموز</dt>
              <dd className="font-black text-primary">{report.student.name}</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt className="text-xs text-muted">پایه و کلاس</dt>
              <dd className="font-bold text-primary">{report.gradeName} · {report.classroomName}</dd>
            </div>
            <div className="flex items-baseline gap-2">
              <dt className="text-xs text-muted">شماره‌ی دانش‌آموزی</dt>
              <dd className="font-bold tabular-nums text-primary">{toPersianDigits(report.student.studentNumber)}</dd>
            </div>
          </dl>
        </header>

        {report.subjects.length === 0 ? (
          <p className="mt-8 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted">
            در این دوره برای این دانش‌آموز نتیجه‌ای ثبت نشده است.
          </p>
        ) : (
          <div className="mt-6 overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[38rem] border-collapse text-sm">
              <thead>
                <tr className="bg-sage/50 text-xs font-bold text-muted print:bg-sage">
                  <th scope="col" className="sticky start-0 z-10 bg-sage/50 p-2.5 text-start print:static print:bg-sage">درس</th>
                  <th scope="col" className="p-2.5 text-start">امتحان کلاسی</th>
                  <th scope="col" className="p-2.5 text-start">تکلیف کلاسی</th>
                  <th scope="col" className="p-2.5 text-start">کار گروهی</th>
                </tr>
              </thead>
              <tbody>
                {report.subjects.map((subject) => (
                  <tr key={subject.subjectId} className="border-t border-border break-inside-avoid">
                    <th scope="row" className="sticky start-0 z-10 bg-surface p-2.5 text-start font-bold text-primary print:static print:bg-white">
                      {subject.subjectName}
                    </th>
                    <td className="p-2.5"><ExamCell subject={subject} /></td>
                    <td className="p-2.5"><HomeworkTags counts={subject.homework} /></td>
                    <td className="p-2.5"><ParticipationCell subject={subject} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <footer className="mt-6 flex flex-wrap justify-between gap-2 border-t border-border pt-3 text-[11px] leading-5 text-muted print:mt-4">
          <span>میانگین امتحان از نمره‌های ثبت‌شده‌ی همین دوره محاسبه شده است.</span>
          <span>درصد مشارکت = نتیجه‌های «شرکت کرد» تقسیم بر همه‌ی نتیجه‌های ثبت‌شده‌ی کار گروهی.</span>
        </footer>
      </article>
    </div>
  );
}
