import { and, eq, notInArray } from "drizzle-orm";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { adoptPublishedAcademicYearsAction } from "@/features/academics/actions";
import { AcademicYearCloseAction } from "@/features/academics/components/academic-year-close-action";
import { AcademicYearActivateAction, AcademicYearRegistrationAction } from "@/features/academics/components/academic-year-forms";
import { academicYearUsageForContext, listAcademicYearsForContext } from "@/features/academics/queries";
import { getDb } from "@/lib/db";
import { globalAcademicYears, schoolAcademicYears } from "@/lib/db/schema";
import { Badge } from "@/components/ui/badge";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { ACADEMIC_YEAR_STATUS_LABELS, isAdoptableAcademicYear, isDateActive } from "@/features/academics/academic-year-rules";
import { formatPersianDate, getSchoolBusinessDate } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

const statusTones = { NOT_ACTIVATED: "neutral", ACTIVE: "success", REGISTRATION_CLOSED: "info", CLOSED: "warning" } as const;

const numberFormat = new Intl.NumberFormat("fa-IR");

/**
 * The school's academic years.
 *
 * The school does not compose its calendar: Platform Admin defines and publishes global
 * years, and a school's part in one is a participation row whose code, title, and term are
 * the global year's (ADR-067). So this page offers no creation form and no edit or delete —
 * only *taking up* the years that have been published since the school last looked, and
 * moving a year it already has through activation, registration and closing.
 *
 * Each row states its dates in both layers at once, because the two can disagree and that
 * disagreement is what an administrator has to act on: the management status is what the
 * school decided, and whether today falls inside the range is a fact about the calendar. A
 * year can be active with dates that have expired, or hold the current dates with nothing
 * activated.
 */
export default async function AcademicYearsPage() {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;
  const [years, usage] = await Promise.all([
    listAcademicYearsForContext(access.context),
    academicYearUsageForContext(access.context),
  ]);

  // The published years this school has not taken up yet — named so the button says what
  // it will add, rather than being a mystery action that changes the list.
  const adopted = await getDb()
    .select({ globalId: schoolAcademicYears.globalAcademicYearId })
    .from(schoolAcademicYears)
    .where(eq(schoolAcademicYears.schoolId, access.context.schoolId));

  const timezone = access.context.school.timezone ?? "Asia/Tehran";
  const today = getSchoolBusinessDate(timezone);

  const publishedNotAdopted = await getDb()
    .select({
      id: globalAcademicYears.id,
      code: globalAcademicYears.code,
      title: globalAcademicYears.title,
      endDate: globalAcademicYears.endDate,
    })
    .from(globalAcademicYears)
    .where(and(
      eq(globalAcademicYears.status, "PUBLISHED"),
      // A school with no years yet has nothing to exclude. An empty `notInArray` list is
      // not expressible against a uuid column, so the early case is stated as a true
      // predicate rather than a placeholder value the column would reject.
      adopted.length > 0 ? notInArray(globalAcademicYears.id, adopted.map((row) => row.globalId)) : undefined,
    ))
    .orderBy(globalAcademicYears.startDate);

  // Only current or upcoming years may be newly added. Years the school already holds are
  // excluded above and are untouched — the closed ones stay in its list and stay readable.
  const pendingPublications = publishedNotAdopted.filter((year) => isAdoptableAcademicYear(year.endDate, today));

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "ساختار آموزشی", href: "/academics" }, { label: "سال‌های تحصیلی" }]}
        title="سال‌های تحصیلی"
        description="سال تحصیلی را مدیر سکو تعریف و منتشر می‌کند. برای هر مدرسه تنها یک سال می‌تواند فعال باشد؛ کد و بازه‌ی هر سال از تقویم سکو می‌آید و سال بسته‌شده فقط خواندنی است."
        action={<BackLink href="/academics">بازگشت به ساختار آموزشی</BackLink>}
      />

      {/*
        One column, read top to bottom: what the school is running now, then every year
        it participates in, then the years the platform has published since. There is no
        creation form — a school does not type its calendar, the platform defines it
        (ADR-067) — so the only thing a manager does here is take up a published year and
        move a year it already has through activation and closing.
      */}
      <div className="mt-6 space-y-4">
        <Panel>
          <SectionHeading
            title="سال‌های تحصیلی مدرسه"
            description={`${numberFormat.format(years.length)} سال · کد و بازه‌ی هر سال از تقویم سکو می‌آید و از این‌جا تغییر نمی‌کند.`}
          />
          <div className="mt-5 divide-y divide-border">
            {years.length === 0 ? (
              <div className="py-6">
                <p className="text-sm text-muted">هنوز سال تحصیلی به این مدرسه اضافه نشده است.</p>
                <p className="mt-1 text-xs leading-6 text-muted">از بخش پایین، سال‌های منتشرشده‌ی سکو را به مدرسه اضافه کنید.</p>
              </div>
            ) : years.map((year) => {
              const dateActive = isDateActive(year.originalStartDate, year.originalEndDate, today);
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
                  </div>
                </article>
              );
            })}
          </div>
        </Panel>

        <Panel className="self-start">
          <SectionHeading
            title="افزودن سال منتشرشده"
            description="سال تحصیلی را مدیر سکو تعریف و منتشر می‌کند. با افزودن، سال‌های جدید با همان کد و بازه به فهرست مدرسه اضافه می‌شوند و غیرفعال شروع می‌کنند."
          />
          <ActionForm action={adoptPublishedAcademicYearsAction} className="mt-5">
            {/* Fits its label rather than stretching the panel's width; the size and variant
                are the shared `SubmitButton`'s, so it stays the same control everywhere. */}
            <SubmitButton size="sm" pendingLabel="در حال افزودن…" className="w-auto">افزودن سال‌های منتشرشده</SubmitButton>
          </ActionForm>
          {pendingPublications.length === 0 ? (
            <p className="mt-3 text-xs leading-6 text-muted">
              سال منتشرشده‌ی قابل افزودنی نمانده است؛ سال‌های تمام‌شده به مدرسه اضافه نمی‌شوند و همه‌ی سال‌های جاری و پیش‌رو هم پیش‌تر اضافه شده‌اند.
            </p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-xs text-muted">
              {pendingPublications.map((year) => (
                <li key={year.id} className="flex flex-wrap items-center gap-2">
                  <span dir="ltr" className="font-bold text-primary">{year.code}</span>
                  <span>{year.title}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </AppPage>
  );
}
