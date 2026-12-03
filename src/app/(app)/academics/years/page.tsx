import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { createAcademicYearAction } from "@/features/academics/actions";
import { AcademicYearCloseAction } from "@/features/academics/components/academic-year-close-action";
import { AcademicYearActivateAction, AcademicYearCreateForm, AcademicYearRegistrationAction, AcademicYearRowActions } from "@/features/academics/components/academic-year-forms";
import { academicYearUsageForContext, listAcademicYearsForContext } from "@/features/academics/queries";
import { Badge } from "@/components/ui/badge";
import { Panel, SectionHeading } from "@/components/ui/panel";
import {
  ACADEMIC_YEAR_STATUS_LABELS,
  academicYearRangeLabel,
  defaultAcademicYearRange,
  isDateActive,
  isEditableAcademicYear,
} from "@/features/academics/academic-year-rules";
import { formatPersianDate, getSchoolBusinessDate } from "@/lib/date";
import { formatJalaliDate, isoToJalali, todayIso, toPersianDigits } from "@/lib/jalali";

const statusTones = { NOT_ACTIVATED: "neutral", ACTIVE: "success", REGISTRATION_CLOSED: "info", CLOSED: "warning" } as const;

const numberFormat = new Intl.NumberFormat("fa-IR");

/**
 * The school's academic years.
 *
 * The register on the left, the creation form on the right (in RTL source order the form
 * is first). Each row states its dates in both layers at once, because the two can
 * disagree and that disagreement is the thing worth seeing: the *management* status is
 * what the school decided, and whether today falls inside the range is a fact about the
 * calendar. A year can be active with dates that have expired, or hold the current dates
 * with nothing activated — both are cases an administrator acts on, and neither is
 * visible if only one of the two is shown.
 *
 * Editing and deleting are offered only for draft and active years; a closed year is
 * history whose dates already bound enrollments and registers, so rewriting them would
 * reinterpret records rather than describe a plan.
 */
export default async function AcademicYearsPage() {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;
  const [years, usage] = await Promise.all([
    listAcademicYearsForContext(access.context),
    academicYearUsageForContext(access.context),
  ]);

  // The range a new year is *suggested*: 1 Mehr of this Jalali year to 31 Khordad of the
  // next, derived from the school's own business date rather than from a Gregorian year.
  // Offered as placeholder text rather than pre-filled, and rendered in the Jalali numeric
  // form the picker's own placeholder uses so the two read identically.
  const timezone = access.context.school.timezone ?? "Asia/Tehran";
  const today = getSchoolBusinessDate(timezone);
  const todayJalali = isoToJalali(todayIso(timezone));
  const suggested = defaultAcademicYearRange(todayJalali?.jy ?? Number(today.slice(0, 4)));
  const suggestedStartDate = formatJalaliDate(suggested.start, "numeric");
  const suggestedEndDate = formatJalaliDate(suggested.end, "numeric");
  const peers = years.map((year) => ({ id: year.id, name: year.name, code: year.code, startDate: year.originalStartDate, endDate: year.originalEndDate }));

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "ساختار آموزشی", href: "/academics" }, { label: "سال‌های تحصیلی" }]}
        title="سال‌های تحصیلی"
        description="برای هر مدرسه تنها یک سال تحصیلی می‌تواند فعال باشد. بازه‌ی سال‌ها نباید با هم هم‌پوشانی داشته باشد و کد هر سال یکتاست. تاریخ‌ها به میلادی ذخیره و در تقویم شمسی نمایش داده می‌شوند."
        action={<BackLink href="/academics">بازگشت به ساختار آموزشی</BackLink>}
      />

      {/* RTL grid: the first track is the right-hand column, so the creation form
          owns the right side and the register sits on the left. On narrow screens
          both stack in source order, form first. */}
      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <Panel>
          <SectionHeading title="سال‌های ثبت‌شده" description={`${numberFormat.format(years.length)} سال تحصیلی`} />
          <div className="mt-5 divide-y divide-border">
            {years.length === 0 ? (
              <p className="py-6 text-sm text-muted">هنوز سال تحصیلی ثبت نشده است.</p>
            ) : years.map((year) => {
              const dateActive = isDateActive(year.originalStartDate, year.originalEndDate, today);
              const editable = isEditableAcademicYear(year.status);
              const yearUsage = {
                classrooms: usage.classrooms.get(year.id) ?? 0,
                enrollments: usage.enrollments.get(year.id) ?? 0,
                timetableHours: usage.timetableHours.get(year.id) ?? 0,
                sessions: usage.sessions.get(year.id) ?? 0,
                activities: usage.activities.get(year.id) ?? 0,
                weeklyHours: usage.weeklyHours.get(year.id) ?? 0,
              };
              return (
                <article key={year.id} className="flex flex-wrap items-start justify-between gap-4 py-4 first:pt-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-black text-primary">{year.name}</h2>
                      <Badge tone={statusTones[year.status]}>{ACADEMIC_YEAR_STATUS_LABELS[year.status]}</Badge>
                      {/* The calendar fact, stated separately from the management status
                          and only when it disagrees with it — an active year currently in
                          range needs no badge, but an active year whose dates have passed
                          is exactly what an administrator has to notice. */}
                      {year.status === "ACTIVE" && !dateActive ? (
                        <Badge tone="warning">خارج از بازه‌ی امروز</Badge>
                      ) : null}
                      {year.status !== "ACTIVE" && dateActive ? (
                        <Badge tone="info">بازه شامل امروز است، اما فعال نیست</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-xs text-muted">
                      کد {year.code} · {formatPersianDate(year.originalStartDate)} تا {formatPersianDate(year.originalEndDate)}
                    </p>
                    {yearUsage.classrooms > 0 || yearUsage.enrollments > 0 ? (
                      <p className="mt-1 text-xs text-muted">
                        {yearUsage.classrooms > 0 ? `${toPersianDigits(yearUsage.classrooms)} کلاس` : null}
                        {yearUsage.classrooms > 0 && yearUsage.enrollments > 0 ? " · " : null}
                        {yearUsage.enrollments > 0 ? `${toPersianDigits(yearUsage.enrollments)} ثبت‌نام` : null}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-start gap-1.5">
                    {year.status === "NOT_ACTIVATED" ? (
                      <AcademicYearActivateAction academicYearId={year.id} academicYearName={year.name} />
                    ) : null}
                    {year.status === "ACTIVE" || year.status === "REGISTRATION_CLOSED" ? (
                      <AcademicYearRegistrationAction academicYearId={year.id} status={year.status} />
                    ) : null}
                    {year.status === "ACTIVE" || year.status === "REGISTRATION_CLOSED" ? (
                      <AcademicYearCloseAction academicYearId={year.id} academicYearName={year.name} />
                    ) : null}
                    <AcademicYearRowActions year={{ ...year, startDate: year.originalStartDate, endDate: year.originalEndDate }} peers={peers} usage={yearUsage} deletable={editable} />
                  </div>
                </article>
              );
            })}
          </div>
        </Panel>

        <Panel className="self-start">
          <SectionHeading
            title="سال تحصیلی جدید"
            description={`بازه‌ی ${academicYearRangeLabel(todayJalali?.jy ?? 0)} به‌عنوان نمونه نشان داده شده است؛ تاریخ‌ها را با تقویم شمسی انتخاب کنید.`}
          />
          <AcademicYearCreateForm
            action={createAcademicYearAction}
            peers={peers}
            suggestedStartDate={suggestedStartDate}
            suggestedEndDate={suggestedEndDate}
          />
        </Panel>
      </div>
    </AppPage>
  );
}
