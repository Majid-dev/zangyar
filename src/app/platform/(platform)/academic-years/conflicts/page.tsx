import type { Metadata } from "next";

import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Panel, SectionHeading } from "@/components/ui/panel";
import type { ConflictClass } from "@/features/academic-years/conflict-audit";
import { getGlobalYearConflictReport } from "@/features/academic-years/services";
import { requirePlatformPageAccess } from "@/features/shell/route-access";
import { formatStoredDate, toPersianDigits } from "@/lib/jalali";

export const metadata: Metadata = { title: "گزارش تضاد سال‌های تحصیلی | زنگ‌یار" };

const CLASS_LABELS: Record<ConflictClass, string> = {
  MATCH: "هم‌خوان",
  DATE_MISMATCH: "اختلاف تاریخ",
  AMBIGUOUS: "نیازمند تصمیم",
  NO_GLOBAL_YEAR: "بدون سال جهانی",
};

const CLASS_TONES: Record<ConflictClass, "success" | "warning" | "danger" | "neutral"> = {
  MATCH: "success",
  DATE_MISMATCH: "warning",
  AMBIGUOUS: "danger",
  NO_GLOBAL_YEAR: "neutral",
};

/**
 * The read-only conflict report a migration must start from.
 *
 * It is a page rather than a hidden script because the operator it is for has to *read*
 * it and decide: which school rows share 1405, which disagree with each other, and which
 * codes have no global year yet. Nothing here writes, so re-opening it is free.
 */
export default async function AcademicYearConflictPage() {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const report = await getGlobalYearConflictReport({ headers: access.headers });

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "سال‌های تحصیلی سکو", href: "/platform/academic-years" }, { label: "گزارش تضاد" }]}
        title="گزارش تضاد سال‌های تحصیلی"
        description="سال‌های ثبت‌شده‌ی مدرسه‌ها در برابر سال‌های جهانی. این گزارش فقط خواندنی است؛ هیچ داده‌ای تغییر نمی‌کند."
        action={<BackLink href="/platform/academic-years">بازگشت به سال‌ها</BackLink>}
      />

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Panel><p className="text-xs text-muted">رکوردهای مدرسه</p><p className="mt-1 text-2xl font-black tabular-nums text-primary">{toPersianDigits(report.totals.rows)}</p></Panel>
        <Panel><p className="text-xs text-muted">کدهای یکتا</p><p className="mt-1 text-2xl font-black tabular-nums text-primary">{toPersianDigits(report.totals.codes)}</p></Panel>
        <Panel><p className="text-xs text-muted">گروه‌های بی‌ابهام</p><p className="mt-1 text-2xl font-black tabular-nums text-success">{toPersianDigits(report.totals.safeGroups)}</p></Panel>
        <Panel><p className="text-xs text-muted">گروه‌های نیازمند تصمیم</p><p className="mt-1 text-2xl font-black tabular-nums text-danger">{toPersianDigits(report.totals.blockedGroups)}</p></Panel>
      </div>

      <p className={`mt-4 rounded-xl border p-3 text-sm leading-6 ${report.needsManualReview ? "border-danger/25 bg-danger/5 text-danger" : "border-success/25 bg-success/5 text-success"}`}>
        {report.needsManualReview
          ? "برخی رکوردها بدون تصمیم انسانی قابل تبدیل نیستند. تا رفع این موارد، مهاجرت خودکار نباید اجرا شود."
          : "داده‌ی موجود بدون ابهام قابل بررسی است؛ با این حال هیچ تبدیلی خودکار انجام نشده است."}
      </p>

      <div className="mt-6 space-y-4">
        {report.groups.length === 0 ? (
          <Panel><p className="text-sm text-muted">هیچ سال تحصیلی مدرسه‌ای برای بررسی وجود ندارد.</p></Panel>
        ) : report.groups.map((group) => (
          <Panel key={group.code}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionHeading
                title={`کد ${group.code}`}
                description={`${toPersianDigits(group.rows.length)} رکورد، ${toPersianDigits(group.distinctRanges.length)} بازه‌ی متمایز`}
              />
              <Badge tone={CLASS_TONES[group.classification]}>{CLASS_LABELS[group.classification]}</Badge>
            </div>

            {group.note ? <p className="mt-3 rounded-lg bg-sage/50 p-3 text-xs leading-6 text-primary">{group.note}</p> : null}

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[44rem] border-collapse text-start text-sm">
                <caption className="sr-only">رکوردهای مدرسه برای کد {group.code}</caption>
                <thead>
                  <tr className="text-xs font-bold text-muted">
                    <th scope="col" className="px-2 py-2 text-start font-bold">مدرسه</th>
                    <th scope="col" className="px-2 py-2 text-start font-bold">عنوان</th>
                    <th scope="col" className="px-2 py-2 text-start font-bold">شروع</th>
                    <th scope="col" className="px-2 py-2 text-start font-bold">پایان</th>
                    <th scope="col" className="px-2 py-2 text-start font-bold">وضعیت مدرسه</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {group.rows.map((row) => (
                    <tr key={row.academicYearId}>
                      <th scope="row" className="px-2 py-2 text-start text-xs font-bold text-primary">{row.schoolName}</th>
                      <td className="px-2 py-2 text-xs text-muted">{row.name}</td>
                      <td className="px-2 py-2 text-xs text-muted">{formatStoredDate(row.startDate, "short")}</td>
                      <td className="px-2 py-2 text-xs text-muted">{formatStoredDate(row.endDate, "short")}</td>
                      <td className="px-2 py-2 text-xs text-muted" dir="ltr">{row.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        ))}
      </div>

      {report.proposedWithoutSchools.length > 0 ? (
        <Panel className="mt-6">
          <SectionHeading title="سال‌های جهانی بدون رکورد مدرسه" description="این کدها فقط به‌صورت سال جهانی تعریف شده‌اند و هیچ مدرسه‌ای داده‌ای با این کد ندارد." />
          <ul className="mt-3 space-y-2 text-sm text-primary">
            {report.proposedWithoutSchools.map((proposal) => (
              <li key={proposal.code} className="flex flex-wrap items-center gap-2">
                <span dir="ltr" className="font-bold">{proposal.code}</span>
                <span className="text-muted">{proposal.title}</span>
                <span className="text-xs text-muted">({formatStoredDate(proposal.startDate, "short")} – {formatStoredDate(proposal.endDate, "short")})</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </AppPage>
  );
}
