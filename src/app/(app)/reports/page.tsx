import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { listStudentCalendarSource, requireReportAccess } from "@/features/reports/queries";
import {
  buildClassroomTab,
  buildDailyReport,
  buildMonthlyReport,
  buildStudentTab,
  currentJalaliMonth,
  defaultMonthValue,
  listReportScopeOptions,
  listReportYears,
  monthLabel,
  monthsForYear,
  parseMonthValue,
  resolveSelectedYear,
} from "@/features/reports/report-data";
import { jalaliMonthRange } from "@/features/reports/month-range";
import { buildStudentCalendarDays } from "@/features/reports/monthly-calendar";
import type { ReportView } from "@/features/reports/components/attendance-report-view";
import { AttendanceReportView } from "@/features/reports/components/attendance-report-view";
import { StudentAttendanceCalendar } from "@/features/reports/components/student-attendance-calendar";
import { getSchoolBusinessDate } from "@/lib/date";
import { addJalaliMonths } from "@/lib/jalali";

/**
 * Attendance reports.
 *
 * The day and the month are the same subject at two scales, so they share one route and
 * one set of filters rather than living on two pages that must be kept in step. The tab is
 * a URL parameter, like every other view choice in the product, so a link to "this class's
 * month" is a link a manager can send.
 *
 * Scope resolution happens here, once: the year is chosen from the school's own years, the
 * month from the year's term, and the day from the school's clock. The two builders receive
 * the resolved values, so the daily and monthly tabs cannot disagree about which month or
 * year is open.
 *
 * A teacher's options are narrowed by the query layer, not by this page: the report scope's
 * classrooms and grades come from the same timetable-access condition the register uses, so
 * a teacher's filter lists only classes they can open.
 */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN", "TEACHER"]);
  if (access.blocked) return access.blocked;
  await requireReportAccess(access.headers);

  const params = await searchParams;
  const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  // The four tabs are one route, because they describe the same school over the same period
  // and a manager moves between them constantly. An unknown value falls back to the day.
  const requestedView = text(params.view);
  const view: ReportView = requestedView === "monthly" || requestedView === "classroom" || requestedView === "student"
    ? requestedView
    : "daily";
  const businessDate = getSchoolBusinessDate(access.context.school.timezone);

  const years = await listReportYears(access.context);
  const year = resolveSelectedYear(years, text(params.academicYearId));
  if (!year) {
    return (
      <AppPage>
        <PageHeader
          breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "گزارش‌ها" }]}
          title="گزارش حضور و غیاب"
          description="گزارش روزانه و ماهانه، بر پایه‌ی ثبت‌های واقعی حضور و غیاب."
          action={<BackLink href="/dashboard">بازگشت به داشبورد</BackLink>}
        />
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-surface/60 p-8 text-center">
          <p className="text-sm font-bold text-primary">برای گزارش، ابتدا یک سال تحصیلی داشته باشید.</p>
          <p className="mt-1 text-xs leading-6 text-muted">سال‌های تحصیلی مدرسه از بخش ساختار آموزشی افزوده می‌شوند.</p>
        </div>
      </AppPage>
    );
  }

  const options = await listReportScopeOptions(access.context, year.id);
  const classroomId = options.classrooms.some((row) => row.id === text(params.classroomId)) ? text(params.classroomId) : undefined;
  const gradeId = options.grades.some((row) => row.id === text(params.gradeId)) ? text(params.gradeId) : undefined;
  const monthChoices = monthsForYear(year);
  const monthValue = text(params.month) ?? defaultMonthValue(monthChoices, businessDate);
  const month = parseMonthValue(monthValue) ?? currentJalaliMonth(businessDate) ?? { jy: 1405, jm: 1 };
  const page = Math.max(1, Number(text(params.page) ?? "1") || 1);
  const monthRange = jalaliMonthRange(month.jy, month.jm);
  const monthLabelText = monthLabel(monthRange);

  const daily = view === "daily"
    ? await buildDailyReport(access.context, {
      // A teacher may not choose an arbitrary date any more than they may correct one
      // elsewhere; today is their day. The admin's date comes from the URL and is clamped
      // to the year by the query's range.
      businessDate: access.context.role === "SCHOOL_ADMIN" && text(params.date) ? text(params.date)!.slice(0, 10) : businessDate,
      year,
      gradeId,
      classroomId,
    })
    : null;

  const monthly = view === "monthly"
    ? await buildMonthlyReport(access.context, { year, month, gradeId, classroomId, page, pageSize: 25 })
    : null;

  // The summary tabs reuse the monthly tab's month and the same scope options, so switching
  // from "this class's month" to "this class's summary" describes the same window. A class
  // or student the reader may not see resolves to null and the tab renders an explanation.
  const classroomSummary = view === "classroom"
    ? await buildClassroomTab(access.context, { classroomId, year, month, businessDate })
    : null;
  const studentSummary = view === "student"
    ? await buildStudentTab(access.context, { studentId: text(params.studentId), year, month })
    : null;

  // The drill-down behind a monthly row: the selected student's month as a calendar. The
  // records come through the same scope predicates as the summary, and the schedule is the
  // current timetable, so the segment count is the student's actual periods per weekday.
  const studentId = view === "monthly" ? text(params.studentId) : undefined;
  const calendarSource = studentId && monthly && !monthly.outsideYear
    ? await listStudentCalendarSource(access.context, {
      start: monthly.range.start,
      endExclusive: monthly.range.endExclusive,
      academicYearId: year.id,
      gradeId,
      classroomId,
      studentId,
    })
    : null;
  const calendarDays = calendarSource
    ? buildStudentCalendarDays({
      start: monthly!.range.start,
      endExclusive: monthly!.range.endExclusive,
      operatingDays: calendarSource.operatingDays,
      periods: calendarSource.periods,
      enrollments: calendarSource.enrollments,
      timetable: calendarSource.timetable,
      records: calendarSource.records,
    })
    : null;
  const detailName = studentId
    ? calendarSource?.studentName ?? monthly?.students.find((row) => row.studentId === studentId)?.studentName ?? null
    : null;

  // Previous/next month, offered only when the year's term lists the month, so the arrows
  // never lead to a month the report would show as empty.
  function monthHref(delta: number) {
    const target = addJalaliMonths({ jy: month.jy, jm: month.jm, jd: 1 }, delta);
    const value = `${target.jy}-${target.jm}`;
    if (!monthChoices.some((choice) => choice.value === value)) return undefined;
    const query = new URLSearchParams();
    for (const [key, raw] of Object.entries(params)) {
      const single = typeof raw === "string" ? raw : undefined;
      if (single && key !== "month") query.set(key, single);
    }
    query.set("month", value);
    return { href: `/reports?${query.toString()}` };
  }
  const previousMonth = monthHref(-1);
  const nextMonth = monthHref(1);

  // The header names the tab, because the four readings answer different questions; the
  // calculation note is kept in all of them, since it governs the percentage every tab shows.
  const heading = view === "classroom"
    ? { title: "خلاصه‌ی کلاس", description: "حضور، ثبت‌ها و فعالیت‌های یک کلاس در دوره‌ی انتخاب‌شده. درصدها فقط از ثبت‌های واقعی محاسبه می‌شوند." }
    : view === "student"
      ? { title: "خلاصه‌ی دانش‌آموز", description: "حضور و فعالیت‌های یک دانش‌آموز در دوره‌ی انتخاب‌شده، در همه‌ی کلاس‌های همان سال." }
      : { title: "گزارش حضور و غیاب", description: "درصدها فقط از ثبت‌های واقعی محاسبه می‌شوند؛ زنگ‌های ثبت‌نشده جدا گزارش می‌شوند و هرگز غیبت شمرده نمی‌شوند." };

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "گزارش‌ها" }]}
        title={heading.title}
        description={heading.description}
        action={<BackLink href="/dashboard">بازگشت به داشبورد</BackLink>}
      />
      <div className="mt-6">
        <AttendanceReportView
          view={view}
          role={access.context.role}
          businessDate={businessDate}
          years={years.map((row) => ({ id: row.id, label: `${row.name} [${row.code}]`, status: row.status }))}
          selectedYearId={year.id}
          year={year}
          gradeOptions={options.grades}
          classroomOptions={options.classrooms}
          selectedGradeId={gradeId}
          selectedClassroomId={classroomId}
          monthOptions={monthChoices}
          selectedMonth={monthValue ?? ""}
          daily={daily}
          monthly={monthly}
          classroomSummary={classroomSummary}
          studentSummary={studentSummary}
          selectedStudentId={text(params.studentId)}
          monthLabelText={monthLabelText}
        />
        {studentId && calendarDays ? (
          <div className="mt-4">
            <StudentAttendanceCalendar
              studentName={detailName}
              monthLabel={monthLabelText}
              days={calendarDays}
              operatingDays={calendarSource?.operatingDays ?? []}
              previous={previousMonth}
              next={nextMonth}
            />
          </div>
        ) : null}
      </div>
    </AppPage>
  );
}
