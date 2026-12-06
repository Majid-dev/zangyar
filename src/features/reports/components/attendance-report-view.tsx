"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { Field } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { ATTENDANCE_REPORT_STATUS_LABELS, attendancePercentage, presentEquivalentCount, type AttendanceStatusCounts } from "@/features/reports/attendance-policy";
import type { DailyReport, MonthlyReport } from "@/features/reports/report-data";
import type { ClassroomSummary, StudentSummary } from "@/features/reports/summary-queries";
import { ClassroomSummaryView, StudentSummaryView } from "./summary-views";
import { formatPersianDate } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

type YearOption = { id: string; label: string; status: string };
export type ReportView = "daily" | "monthly" | "classroom" | "student";

const VIEW_LABELS: Record<ReportView, string> = {
  daily: "گزارش روزانه",
  monthly: "گزارش ماهانه",
  classroom: "خلاصه‌ی کلاس",
  student: "خلاصه‌ی دانش‌آموز",
};

/** A percentage, or a dash when nothing was recorded. */
function Percent({ value, strong = false }: { value: number | null; strong?: boolean }) {
  if (value === null) return <span className="text-muted">—</span>;
  return <span className={`tabular-nums ${strong ? "font-black text-primary" : "font-bold"}`}>{toPersianDigits(value.toFixed(1))}٪</span>;
}

/**
 * The status figures, as one line of labelled counts.
 *
 * A row rather than four separate cards: the four statuses are one fact — how a day's
 * registers were marked — and four boxes would give them a visual weight they do not have
 * against the figure that matters, which is the percentage.
 */
/**
 * The status figures, as one line of labelled counts.
 *
 * A row rather than four separate cards: the statuses are one fact — how a day's registers
 * were marked — and separate boxes would give them a visual weight they do not have against
 * the figure that matters, which is the percentage.
 *
 * The two absences are named separately and never summed into one "غیبت", because they are
 * not the same judgement: an excused absence is excluded from the percentage entirely and
 * folding it in with the unexcused kind would make the count contradict the figure beside
 * it. The trailing pair states what the percentage is actually made of.
 */
function StatusCounts({ counts }: { counts: AttendanceStatusCounts }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {(["PRESENT", "ABSENT", "LATE", "EXCUSED"] as const).map((status) => (
        <div key={status} className="flex items-baseline gap-2">
          <dt className="text-xs text-muted">{ATTENDANCE_REPORT_STATUS_LABELS[status]}</dt>
          <dd className="tabular-nums font-bold text-primary">{toPersianDigits(counts[status])}</dd>
        </div>
      ))}
      <div className="flex items-baseline gap-2 border-s border-border ps-4">
        <dt className="text-xs text-muted">حاضری‌های مؤثر</dt>
        <dd className="tabular-nums font-bold text-primary">{toPersianDigits(presentEquivalentCount(counts))}</dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-xs text-muted">ثبت‌شده</dt>
        <dd className="tabular-nums font-bold text-primary">{toPersianDigits(counts.recorded)}</dd>
      </div>
    </dl>
  );
}

/**
 * The report's filters, held in the URL.
 *
 * One bar for both tabs, because the year, grade, and class mean the same thing in each;
 * the date control appears only on the daily tab and the month control only on the
 * monthly one, so the bar never offers a value the current view cannot use.
 *
 * Every change navigates rather than keeping local state, which is what makes a report a
 * link and what keeps the server the only place that decides what a filter matches.
 */
function ReportFilters({
  view,
  role,
  businessDate,
  years,
  selectedYearId,
  gradeOptions,
  classroomOptions,
  selectedGradeId,
  selectedClassroomId,
  monthOptions,
  selectedMonth,
}: {
  view: ReportView;
  role: "SCHOOL_ADMIN" | "TEACHER";
  businessDate: string;
  years: YearOption[];
  selectedYearId: string;
  gradeOptions: { id: string; name: string }[];
  classroomOptions: { id: string; name: string; gradeId: string }[];
  selectedGradeId?: string;
  selectedClassroomId?: string;
  monthOptions: { value: string; label: string }[];
  selectedMonth: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function setParam(key: string, value: string | undefined) {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    // Changing a filter resets the page, because page 4 of a narrower result is not a
    // place the reader asked to be.
    if (key !== "page") next.delete("page");
    if (key !== "studentId") next.delete("studentId");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`));
  }

  function switchView(nextView: ReportView) {
    const next = new URLSearchParams(searchParams.toString());
    next.set("view", nextView);
    next.delete("studentId");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`));
  }

  const classroomsForGrade = selectedGradeId
    ? classroomOptions.filter((row) => row.gradeId === selectedGradeId)
    : classroomOptions;

  return (
    <Panel>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionHeading title="محدوده‌ی گزارش" description="سال، پایه و کلاس در هر دو نمای روزانه و ماهانه یکی است." />
        <div className="inline-flex flex-wrap rounded-xl border border-border p-1" role="tablist" aria-label="نوع گزارش">
          {(["daily", "monthly", "classroom", "student"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={view === tab}
              onClick={() => switchView(tab)}
              className={`min-h-9 rounded-lg px-3 text-xs font-bold transition-colors ${view === tab ? "bg-primary text-white" : "text-muted hover:text-primary"}`}
            >
              {VIEW_LABELS[tab]}
            </button>
          ))}
        </div>
      </div>

      <div className={`mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 ${isPending ? "opacity-70" : ""}`}>
        <Field label="سال تحصیلی">
          <SearchPicker
            label="سال تحصیلی"
            value={selectedYearId}
            onChange={(value) => setParam("academicYearId", value)}
            options={years.map((year) => ({ value: year.id, label: year.label }))}
          />
        </Field>

        {view === "daily" && role === "SCHOOL_ADMIN" ? (
          <Field label="تاریخ">
            <JalaliDatePicker
              name="date"
              defaultValue={searchParams.get("date") ?? businessDate}
              onValueChange={(iso) => setParam("date", iso ?? undefined)}
            />
          </Field>
        ) : null}

        {view !== "daily" ? (
          <Field label="ماه">
            <SearchPicker
              label="ماه"
              value={selectedMonth}
              onChange={(value) => setParam("month", value)}
              options={monthOptions.map((option) => ({ value: option.value, label: option.label }))}
            />
          </Field>
        ) : null}

        <Field label="پایه">
          <SearchPicker
            label="پایه"
            value={selectedGradeId ?? ""}
            onChange={(value) => {
              const next = new URLSearchParams(searchParams.toString());
              if (value) next.set("gradeId", value);
              else next.delete("gradeId");
              next.delete("classroomId");
              next.delete("page");
              next.delete("studentId");
              startTransition(() => router.replace(`${pathname}?${next.toString()}`));
            }}
            allLabel="همه پایه‌ها"
            options={gradeOptions.map((grade) => ({ value: grade.id, label: grade.name }))}
          />
        </Field>

        <Field label="کلاس">
          <SearchPicker
            label="کلاس"
            value={selectedClassroomId ?? ""}
            onChange={(value) => setParam("classroomId", value)}
            allLabel="همه کلاس‌ها"
            options={classroomsForGrade.map((row) => ({ value: row.id, label: row.name }))}
          />
        </Field>
      </div>
    </Panel>
  );
}

/**
 * The report's two readings.
 *
 * The daily view is a day's ledger — its percentage, its statuses, and the registers taken
 * — and the monthly view is a month's table of students. They are separate components
 * rather than one with a conditional body, because the two ask different questions of
 * different shapes and sharing a layout would force one of them into the other's form.
 */
export function AttendanceReportView(props: {
  view: ReportView;
  role: "SCHOOL_ADMIN" | "TEACHER";
  businessDate: string;
  years: YearOption[];
  selectedYearId: string;
  year: { id: string; name: string; startDate: string; endDate: string };
  gradeOptions: { id: string; name: string }[];
  classroomOptions: { id: string; name: string; gradeId: string }[];
  selectedGradeId?: string;
  selectedClassroomId?: string;
  monthOptions: { value: string; label: string }[];
  selectedMonth: string;
  daily: DailyReport | null;
  monthly: MonthlyReport | null;
  classroomSummary: ClassroomSummary | null;
  studentSummary: StudentSummary | null;
  selectedStudentId?: string;
  monthLabelText: string;
}) {
  const { view, daily, monthly, classroomSummary, studentSummary, selectedStudentId, monthLabelText, ...filterProps } = props;
  const searchParams = useSearchParams();
  const pathname = usePathname();

  function hrefWith(updates: Record<string, string | undefined>) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return `${pathname}?${next.toString()}`;
  }

  return (
    <div className="space-y-4">
      <ReportFilters view={view} {...filterProps} />

      {view === "daily" && daily ? <DailyBody report={daily} /> : null}
      {view === "monthly" && monthly ? <MonthlyBody report={monthly} hrefFor={hrefWith} /> : null}
      {view === "classroom" ? (
        classroomSummary
          ? <ClassroomSummaryView summary={classroomSummary} hrefFor={hrefWith} monthLabel={monthLabelText} />
          : (
            <Panel>
              <SectionHeading
                title="کلاسی انتخاب نشده است"
                description="برای دیدن خلاصه‌ی کلاس، یک کلاس را از فیلتر بالا انتخاب کنید."
              />
            </Panel>
          )
      ) : null}
      {view === "student" ? (
        studentSummary
          ? (
            <StudentSummaryView
              summary={studentSummary}
              monthLabel={monthLabelText}
              // The student and the period travel with the reader: the report opens on the
              // same window the summary was reading.
              reportHref={`/reports/performance?${searchParams.toString()}`}
            />
          )
          : (
            <Panel>
              <SectionHeading
                title="دانش‌آموزی انتخاب نشده است"
                description={selectedStudentId
                  ? "این دانش‌آموز در این سال یا در کلاس‌های شما نیست."
                  : "برای دیدن خلاصه‌ی دانش‌آموز، از گزارش ماهانه یا خلاصه‌ی کلاس روی نام او بزنید."}
              />
            </Panel>
          )
      ) : null}
    </div>
  );
}

function DailyBody({ report }: { report: DailyReport }) {
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel>
          <SectionHeading
            eyebrow={formatPersianDate(report.date)}
            title="خلاصه‌ی روز"
            description={report.counts.recorded === 0
              ? "برای این روز هیچ حضور و غیابی ثبت نشده است؛ درصدی برای نمایش وجود ندارد."
              : "درصد از ثبت‌های تصمیم‌گیرنده‌ی همین روز: تأخیر حضور است، موجه درصد را کم نمی‌کند و ثبت‌نشده در مخرج نیست."}
            action={<Badge tone={report.counts.recorded === 0 ? "neutral" : "success"}>{toPersianDigits(report.counts.recorded)} ثبت</Badge>}
          />
          <div className="mt-5 flex flex-wrap items-end gap-x-8 gap-y-4">
            <div>
              <p className="text-xs text-muted">درصد حضور</p>
              <p className="mt-1 text-3xl"><Percent value={report.percentage} strong /></p>
            </div>
            <div>
              <p className="text-xs text-muted">حضور به‌موقع</p>
              <p className="mt-1 text-xl"><Percent value={report.punctualPercentage} /></p>
            </div>
            <div>
              <p className="text-xs text-muted">تکمیل ثبت</p>
              <p className="mt-1 text-xl"><Percent value={report.completenessPercentage} /></p>
            </div>
            <div>
              <p className="text-xs text-muted">دانش‌آموزان ثبت‌شده</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(report.rosterTotal - report.unrecordedStudents)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">بدون ثبت در این روز</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(report.unrecordedStudents)}</p>
            </div>
          </div>
          <div className="mt-5 border-t border-border pt-4"><StatusCounts counts={report.counts} /></div>
        </Panel>

        <Panel>
          <SectionHeading
            title="زنگ‌ها و ثبت‌ها"
            description={report.isPast
              ? "تعداد زنگ‌های برنامه‌ریزی‌شده بر پایه‌ی برنامه‌ی هفتگی فعلی است؛ روزهای گذشته سابقه‌ی برنامه را نگه نمی‌دارند."
              : "زنگ‌های برنامه‌ریزی‌شده‌ی این روز در برابر ثبت‌های انجام‌شده."}
          />
          <dl className="mt-5 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl bg-sage/40 p-3">
              <dt className="text-xs text-muted">برنامه‌ریزی‌شده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(report.occurrences.scheduled)}</dd>
            </div>
            <div className="rounded-xl bg-success/10 p-3">
              <dt className="text-xs text-muted">ثبت‌شده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-success">{toPersianDigits(report.occurrences.recorded)}</dd>
            </div>
            <div className="rounded-xl bg-warning/10 p-3">
              <dt className="text-xs text-muted">ثبت‌نشده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-[#8b5a08]">{toPersianDigits(report.occurrences.unrecorded)}</dd>
            </div>
          </dl>
          <p className="mt-4 text-xs leading-6 text-muted">
            «ثبت‌نشده» فقط شمارش زنگ‌هایی است که ثبتی ندارند؛ در درصد حضور وارد نمی‌شود و غیبت شمرده نمی‌شود.
          </p>
        </Panel>
      </div>

      <Panel className="overflow-hidden p-0">
        <div className="p-4 sm:p-5">
          <SectionHeading title="ثبت‌های روز" description="هر ردیف یک زنگِ یک کلاس است که ثبت شده." />
        </div>
        {report.sessions.length === 0 ? (
          <p className="border-t border-border p-6 text-center text-sm text-muted">در این محدوده هیچ ثبتی انجام نشده است.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] border-collapse text-sm">
              <thead>
                <tr className="bg-sage/50 text-xs font-bold text-muted">
                  <th scope="col" className="p-3 text-start">کلاس</th>
                  <th scope="col" className="p-3 text-start">زنگ</th>
                  <th scope="col" className="p-3 text-start">حاضر</th>
                  <th scope="col" className="p-3 text-start">غایب</th>
                  <th scope="col" className="p-3 text-start">تأخیر</th>
                  <th scope="col" className="p-3 text-start">موجه</th>
                  <th scope="col" className="p-3 text-start">ثبت‌شده / کلاس</th>
                  <th scope="col" className="p-3 text-start">درصد</th>
                </tr>
              </thead>
              <tbody>
                {report.sessions.map((session) => {
                  const coverage = report.coverage[session.sessionId];
                  return (
                    <tr key={session.sessionId} className="border-t border-border">
                      <th scope="row" className="p-3 text-start font-bold text-primary">{session.classroomName}</th>
                      <td className="p-3 tabular-nums text-muted">{toPersianDigits(session.periodOrdinal)}</td>
                      <td className="p-3 tabular-nums">{toPersianDigits(session.counts.PRESENT)}</td>
                      <td className="p-3 tabular-nums">{toPersianDigits(session.counts.ABSENT)}</td>
                      <td className="p-3 tabular-nums">{toPersianDigits(session.counts.LATE)}</td>
                      <td className="p-3 tabular-nums">{toPersianDigits(session.counts.EXCUSED)}</td>
                      <td className="p-3 tabular-nums text-muted">
                        {coverage ? `${toPersianDigits(coverage.recorded)} / ${toPersianDigits(coverage.roster)}` : "—"}
                      </td>
                      <td className="p-3"><Percent value={attendancePercentage(session.counts)} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

function MonthlyBody({ report, hrefFor }: { report: MonthlyReport; hrefFor: (updates: Record<string, string | undefined>) => string }) {
  if (report.outsideYear) {
    return (
      <Panel>
        <SectionHeading
          title="این ماه در سال تحصیلی نیست"
          description="ماه انتخاب‌شده با بازه‌ی سال تحصیلی هم‌پوشانی ندارد؛ ماه دیگری را انتخاب کنید."
        />
      </Panel>
    );
  }

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel>
          <SectionHeading
            eyebrow={report.month ? `${report.month.label}` : undefined}
            title="خلاصه‌ی ماه"
            description={report.counts.recorded === 0
              ? "در این ماه هیچ حضوری ثبت نشده است؛ درصدی برای نمایش وجود ندارد."
              : "درصد از ثبت‌های تصمیم‌گیرنده محاسبه شده است: تأخیر حضور است، غیبت موجه درصد را کم نمی‌کند و ثبت‌نشده در مخرج نیست."}
          />
          <div className="mt-5 flex flex-wrap items-end gap-x-8 gap-y-4">
            <div>
              <p className="text-xs text-muted">درصد حضور</p>
              <p className="mt-1 text-3xl"><Percent value={report.percentage} strong /></p>
            </div>
            <div>
              <p className="text-xs text-muted">حضور به‌موقع</p>
              <p className="mt-1 text-xl"><Percent value={report.punctualPercentage} /></p>
            </div>
            <div>
              <p className="text-xs text-muted">تکمیل ثبت</p>
              <p className="mt-1 text-xl"><Percent value={report.completenessPercentage} /></p>
            </div>
            <div>
              <p className="text-xs text-muted">دانش‌آموزان با ثبت</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(report.total)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">روزهای فعالیت در این ماه</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(report.operatingDayCount)}</p>
            </div>
          </div>
          <div className="mt-5 border-t border-border pt-4"><StatusCounts counts={report.counts} /></div>
        </Panel>

        <Panel>
          <SectionHeading
            title="زنگ‌ها و ثبت‌ها"
            description="زنگ‌های برنامه‌ریزی‌شده بر پایه‌ی برنامه‌ی هفتگی فعلی، در برابر ثبت‌های انجام‌شده."
          />
          <dl className="mt-5 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl bg-sage/40 p-3">
              <dt className="text-xs text-muted">برنامه‌ریزی‌شده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(report.occurrences.scheduled)}</dd>
            </div>
            <div className="rounded-xl bg-success/10 p-3">
              <dt className="text-xs text-muted">ثبت‌شده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-success">{toPersianDigits(report.occurrences.recorded)}</dd>
            </div>
            <div className="rounded-xl bg-warning/10 p-3">
              <dt className="text-xs text-muted">ثبت‌نشده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-[#8b5a08]">{toPersianDigits(report.occurrences.unrecorded)}</dd>
            </div>
          </dl>
          <p className="mt-4 text-xs leading-6 text-muted">
            شمار زنگ‌های «ثبت‌نشده» جداگانه گزارش می‌شود و در محاسبه‌ی درصد نقشی ندارد.
          </p>
        </Panel>
      </div>

      <Panel className="overflow-hidden p-0">
        <div className="p-4 sm:p-5">
          <SectionHeading
            title="حضور دانش‌آموزان"
            description="درصد هر دانش‌آموز از ثبت‌های خودش محاسبه می‌شود؛ برای دیدن روزهای تفصیلی، روی نام او بزنید."
            action={<span className="text-xs text-muted">{toPersianDigits(report.total)} دانش‌آموز</span>}
          />
        </div>
        {report.students.length === 0 ? (
          <p className="border-t border-border p-6 text-center text-sm text-muted">در این محدوده هیچ ثبتی انجام نشده است.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] border-collapse text-sm">
              <thead>
                <tr className="bg-sage/50 text-xs font-bold text-muted">
                  <th scope="col" className="p-3 text-start">دانش‌آموز</th>
                  <th scope="col" className="p-3 text-start">کلاس</th>
                  <th scope="col" className="p-3 text-start">حاضر</th>
                  <th scope="col" className="p-3 text-start">غایب</th>
                  <th scope="col" className="p-3 text-start">تأخیر</th>
                  <th scope="col" className="p-3 text-start">موجه</th>
                  <th scope="col" className="p-3 text-start">کل ثبت</th>
                  <th scope="col" className="p-3 text-start">درصد</th>
                </tr>
              </thead>
              <tbody>
                {report.students.map((student) => (
                  <tr key={student.enrollmentId} className="border-t border-border">
                    <th scope="row" className="p-3 text-start">
                      <a href={hrefFor({ studentId: student.studentId })} className="font-bold text-primary hover:text-secondary">{student.studentName}</a>
                      <span className="ms-2 text-xs text-muted">{student.admissionNumber}</span>
                    </th>
                    <td className="p-3 text-muted">{student.classroomName}</td>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.PRESENT)}</td>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.ABSENT)}</td>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.LATE)}</td>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.EXCUSED)}</td>
                    <td className="p-3 tabular-nums text-muted">{toPersianDigits(student.counts.recorded)}</td>
                    <td className="p-3"><Percent value={attendancePercentage(student.counts)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {report.pageCount > 1 ? (
          <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4" aria-label="صفحه‌بندی">
            <span className="text-xs text-muted">صفحه‌ی {toPersianDigits(report.page)} از {toPersianDigits(report.pageCount)}</span>
            <div className="flex items-center gap-2">
              {report.page > 1 ? (
                <a href={hrefFor({ page: String(report.page - 1) })} className={buttonClasses({ variant: "secondary", size: "sm" })}>قبلی</a>
              ) : null}
              {report.page < report.pageCount ? (
                <a href={hrefFor({ page: String(report.page + 1) })} className={buttonClasses({ variant: "secondary", size: "sm" })}>بعدی</a>
              ) : null}
            </div>
          </nav>
        ) : null}
      </Panel>
    </>
  );
}
