import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { listStudentAttendanceDetail, requireReportAccess } from "@/features/reports/queries";
import {
  buildDailyReport,
  buildMonthlyReport,
  currentJalaliMonth,
  defaultMonthValue,
  listReportScopeOptions,
  listReportYears,
  monthsForYear,
  parseMonthValue,
  resolveSelectedYear,
} from "@/features/reports/report-data";
import { AttendanceReportView } from "@/features/reports/components/attendance-report-view";
import { StudentAttendanceDetail } from "@/features/reports/components/student-attendance-detail";
import { getSchoolBusinessDate } from "@/lib/date";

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
  const view = text(params.view) === "monthly" ? "monthly" : "daily";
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

  // The drill-down behind a monthly row. It is read through the same scope predicates as the
  // summary, so the detail cannot list a day the summary did not count, and a student id
  // from outside the reader's reach simply produces no rows.
  const studentId = view === "monthly" ? text(params.studentId) : undefined;
  const detail = studentId && monthly
    ? await listStudentAttendanceDetail(access.context, {
      start: monthly.range.start,
      endExclusive: monthly.range.endExclusive,
      academicYearId: year.id,
      gradeId,
      classroomId,
    }, studentId)
    : null;
  const detailName = studentId
    ? monthly?.students.find((row) => row.studentId === studentId)?.studentName ?? null
    : null;

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "گزارش‌ها" }]}
        title="گزارش حضور و غیاب"
        description="درصدها فقط از ثبت‌های واقعی محاسبه می‌شوند؛ زنگ‌های ثبت‌نشده جدا گزارش می‌شوند و هرگز غیبت شمرده نمی‌شوند."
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
        />
        {studentId && detail ? (
          <div className="mt-4">
            <StudentAttendanceDetail rows={detail} studentName={detailName} />
          </div>
        ) : null}
      </div>
    </AppPage>
  );
}
