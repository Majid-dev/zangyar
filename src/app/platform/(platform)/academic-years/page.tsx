import type { Metadata } from "next";

import { AppPage } from "@/components/layout/app-shell";
import { BrandLockup } from "@/components/layout/brand";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { GLOBAL_ACADEMIC_YEAR_STATUS_LABELS, GLOBAL_ACADEMIC_YEAR_STATUS_TONES } from "@/features/academic-years/policy";
import { listGlobalAcademicYears } from "@/features/academic-years/services";
import { requirePlatformPageAccess } from "@/features/shell/route-access";
import { getAuth } from "@/lib/auth";
import { formatStoredDate, toPersianDigits } from "@/lib/jalali";

import { CreateGlobalYearDialog, GlobalYearRowActions } from "../../_components/global-year-forms";
import { PlatformNav } from "../../_components/platform-nav";

export const metadata: Metadata = { title: "سال‌های تحصیلی سکو | زنگ‌یار" };

/**
 * The platform's academic calendar.
 *
 * One table, one row per year, because a calendar is a sequence of comparable intervals
 * and the operator's question is "what is defined, and what is published". The screen is
 * intentionally not the school's year page: there are no per-school actions here, because
 * participating in a year is a school decision that does not exist in this phase.
 */
export default async function PlatformAcademicYearsPage() {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const [years, session] = await Promise.all([
    listGlobalAcademicYears({ headers: access.headers }),
    getAuth().api.getSession({ headers: access.headers }),
  ]);

  const published = years.filter((year) => year.status === "PUBLISHED").length;
  const drafts = years.filter((year) => year.status === "DRAFT").length;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <BrandLockup href="/platform" size={36} showTagline={false} />
          <div className="flex items-center gap-3 text-xs text-muted">
            <PlatformNav current="years" />
            <span className="truncate">{session?.user.name ?? "مدیر سکو"}</span>
          </div>
        </div>
      </header>

      <AppPage>
        <PageHeader
          eyebrow="سطح سکو"
          title="سال‌های تحصیلی"
          description="سال تحصیلی یک رکورد مشترک برای همه‌ی مدرسه‌هاست و توسط مدیر سکو تعریف می‌شود. انتشار یک سال، آن را برای هیچ مدرسه‌ای فعال نمی‌کند؛ هر مدرسه جداگانه در آن شرکت می‌کند."
          action={<CreateGlobalYearDialog />}
        />

        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-3 border-b border-border pb-5 text-sm">
          <div>
            <dt className="text-xs text-muted">کل سال‌ها</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-primary">{toPersianDigits(years.length)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">منتشرشده</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-success">{toPersianDigits(published)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">پیش‌نویس</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-[#8b5a08]">{toPersianDigits(drafts)}</dd>
          </div>
        </dl>

        <div className="mt-6">
          {years.length === 0 ? (
            <Panel>
              <SectionHeading
                title="هنوز سال تحصیلی جهانی تعریف نشده است"
                description="نخستین سال را با کد، عنوان و بازه‌ی تاریخ میلادی تعریف کنید. تاریخ‌ها مبنای همه‌ی مدرسه‌ها خواهند بود."
              />
            </Panel>
          ) : (
            <Panel className="overflow-hidden p-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[52rem] border-collapse text-start text-sm">
                  <caption className="sr-only">سال‌های تحصیلی سکو</caption>
                  <thead>
                    <tr className="bg-sage/50 text-xs font-bold text-muted">
                      <th scope="col" className="px-4 py-2.5 text-start font-bold">عنوان</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">کد</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">شروع</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">پایان</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">وضعیت</th>
                      <th scope="col" className="px-3 py-2.5 text-end font-bold"><span className="sr-only">اقدام‌ها</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {years.map((year) => (
                      <tr key={year.id} className="transition-colors hover:bg-sage/30">
                        <th scope="row" className="max-w-[18rem] truncate px-4 py-3 text-start text-sm font-black text-primary">{year.title}</th>
                        <td className="px-3 py-3 text-xs"><span dir="ltr" className="font-bold text-primary">{year.code}</span></td>
                        <td className="px-3 py-3 text-xs text-muted">{formatStoredDate(year.startDate, "long")}</td>
                        <td className="px-3 py-3 text-xs text-muted">{formatStoredDate(year.endDate, "long")}</td>
                        <td className="px-3 py-3">
                          <Badge tone={GLOBAL_ACADEMIC_YEAR_STATUS_TONES[year.status]}>{GLOBAL_ACADEMIC_YEAR_STATUS_LABELS[year.status]}</Badge>
                        </td>
                        <td className="px-3 py-2 text-end">
                          <GlobalYearRowActions year={year} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>

        <Panel className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-primary">گزارش تضاد داده‌ی موجود</h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
                پیش از تبدیل سال‌های مدرسه‌ها به سال جهانی، باید مشخص شود کدام رکوردها هم‌خوان‌اند و کدام نیاز به تصمیم دارند.
                این گزارش فقط خواندنی است و چیزی را تغییر نمی‌دهد.
              </p>
            </div>
            <a href="/platform/academic-years/conflicts" className="text-sm font-bold text-secondary hover:text-primary">مشاهده گزارش ←</a>
          </div>
        </Panel>
      </AppPage>
    </div>
  );
}
