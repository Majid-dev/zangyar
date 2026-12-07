import Link from "next/link";

import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { requireReportAccess } from "@/features/reports/queries";
import {
  buildStudentPerformanceTab,
  currentJalaliMonth,
  defaultMonthValue,
  listReportYears,
  monthLabel,
  monthsForYear,
  parseMonthValue,
  resolveSelectedYear,
} from "@/features/reports/report-data";
import { jalaliMonthRange } from "@/features/reports/month-range";
import { PrintReportButton } from "@/features/reports/components/print-report-button";
import { StudentPerformanceReport } from "@/features/reports/components/student-performance-report";
import { getSchoolBusinessDate } from "@/lib/date";

/**
 * The student performance report.
 *
 * A page of its own rather than a fifth report tab: it is a document a parent is shown or
 * a school keeps, with a title block, a period, and one table — not another reading of the
 * same filters. It reads the year and the month from the same helpers the summary tab
 * uses, so the report a reader opens from «مشاهده کارنامه کلاسی» covers the window the
 * summary was showing.
 *
 * The student id comes from the URL and is re-authorized by the query layer under the
 * tenant and the teacher's timetable; a link to someone else's student resolves to the
 * "not available" panel rather than to rows.
 */
export default async function StudentPerformancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN", "TEACHER"]);
  if (access.blocked) return access.blocked;
  await requireReportAccess(access.headers);

  const params = await searchParams;
  const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  const businessDate = getSchoolBusinessDate(access.context.school.timezone);

  const years = await listReportYears(access.context);
  const year = resolveSelectedYear(years, text(params.academicYearId));
  const backHref = `/reports?${new URLSearchParams({ view: "student", ...(year ? { academicYearId: year.id } : {}), ...(text(params.month) ? { month: text(params.month)! } : {}), ...(text(params.studentId) ? { studentId: text(params.studentId)! } : {}) }).toString()}`;

  if (!year) {
    return (
      <AppPage>
        <PageHeader
          breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "گزارش‌ها", href: "/reports" }, { label: "کارنامه عملکرد" }]}
          title="کارنامه عملکرد دانش‌آموز"
          action={<BackLink href="/reports">بازگشت به گزارش‌ها</BackLink>}
        />
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-surface/60 p-8 text-center">
          <p className="text-sm font-bold text-primary">برای کارنامه، ابتدا یک سال تحصیلی داشته باشید.</p>
        </div>
      </AppPage>
    );
  }

  const monthChoices = monthsForYear(year);
  const monthValue = text(params.month) ?? defaultMonthValue(monthChoices, businessDate);
  const month = parseMonthValue(monthValue) ?? currentJalaliMonth(businessDate) ?? { jy: 1405, jm: 1 };
  const range = jalaliMonthRange(month.jy, month.jm);

  const studentId = text(params.studentId);
  const report = studentId
    ? await buildStudentPerformanceTab(access.context, { studentId, year, month })
    : null;

  return (
    <AppPage>
      <div className="print:hidden">
        <PageHeader
          breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "گزارش‌ها", href: "/reports" }, { label: "کارنامه عملکرد" }]}
          title="کارنامه عملکرد دانش‌آموز"
          description={`${year.name} · ${monthLabel(range)}`}
          action={(
            <div className="flex flex-wrap items-center gap-2">
              <BackLink href={backHref}>بازگشت به خلاصه‌ی دانش‌آموز</BackLink>
              {report ? <PrintReportButton /> : null}
            </div>
          )}
        />
      </div>
      <div className="mt-6">
        {report ? (
          <StudentPerformanceReport report={report} />
        ) : (
          <div className="rounded-2xl border border-dashed border-border bg-surface/60 p-8 text-center print:hidden">
            <p className="text-sm font-bold text-primary">
              {studentId ? "این دانش‌آموز در این سال یا در کلاس‌های شما نیست." : "برای کارنامه، از خلاصه‌ی دانش‌آموز یک دانش‌آموز را انتخاب کنید."}
            </p>
            <Link href={backHref} className="mt-3 inline-flex text-xs font-bold text-secondary hover:underline">بازگشت به خلاصه‌ی دانش‌آموز</Link>
          </div>
        )}
      </div>
    </AppPage>
  );
}
