import Link from "next/link";

import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { listAcademicYearsForContext, listClassroomsForContext } from "@/features/academics/queries";
import { getSchoolTimetableSettings, getTimetableGridForContext } from "@/features/scheduling/queries";
import { TimetableGrid } from "@/features/scheduling/components/timetable-grid";
import { TimetableScopeForm } from "@/features/scheduling/components/timetable-scope-form";
import { Button } from "@/components/ui/button";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { toPersianDigits } from "@/lib/jalali";

/**
 * What "every year at once" is spelled as in the URL.
 *
 * A sentinel rather than an empty parameter, because the two states have to be told
 * apart: a first visit arrives with no `academicYearId` at all and should land on the
 * school's active year, while choosing "همه سال‌ها" is a deliberate request for a class
 * list that crosses years. An empty value could only mean one of those.
 */
const ALL_YEARS = "all";

/**
 * One classroom's weekly timetable, and the interface that fills it.
 *
 * The page is a day-by-period grid because a timetable's whole meaning is the
 * two-dimensional question "what is happening in this hour, on this day", and a
 * list makes double-booking and free hours invisible. Only the school's configured
 * operating days appear, so a date the school is closed cannot be scheduled even by
 * accident.
 *
 * Everything the grid needs is read and shaped together in
 * `getTimetableGridForContext`, so the teacher list, the hours each teacher already
 * holds, and the assignments drawn in the cells all come from one consistent read
 * rather than from several that could disagree.
 *
 * The year is the page's scope, not a filter over a list: the classes shown are the
 * year's classes, read here rather than sent to the browser to narrow, and the year
 * defaults to the school's active one so a plain `/academics/timetable` opens on the
 * year the school is actually working in instead of on every year's classes at once.
 * `TimetableScopeForm` owns the interaction; this page owns the resolution, which is
 * what keeps a stale year-and-class pair out of the URL in the first place.
 */
export default async function TimetablePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;
  const params = await searchParams;
  const requestedClassroomId = typeof params.classroomId === "string" ? params.classroomId : undefined;
  const requestedYearId = typeof params.academicYearId === "string" ? params.academicYearId : undefined;

  const [years, classrooms, settings] = await Promise.all([
    listAcademicYearsForContext(access.context),
    listClassroomsForContext(access.context),
    getSchoolTimetableSettings(access.context),
  ]);

  // The year on screen. An explicit choice is honoured — including the sentinel — and
  // an unqualified visit falls back to the active year, then to the first year the
  // school has, so the page is never broader than the school meant it to be.
  const activeYear = years.find((year) => year.status === "ACTIVE") ?? null;
  const selectedYearId = requestedYearId === ALL_YEARS
    ? ALL_YEARS
    : requestedYearId ?? activeYear?.id ?? years[0]?.id ?? ALL_YEARS;
  const selectedYear = years.find((year) => year.id === selectedYearId) ?? null;

  // The classes of that year, and only those. A class id left over from another year is
  // not found here, which is what makes switching years safe: the page cannot open a
  // register for a class the year on screen does not hold.
  const scopedClassrooms = selectedYearId === ALL_YEARS
    ? classrooms
    : classrooms.filter((classroom) => classroom.academicYearId === selectedYearId);
  const selectedClassroom = scopedClassrooms.find((classroom) => classroom.id === requestedClassroomId) ?? null;
  const grid = selectedClassroom
    ? await getTimetableGridForContext(access.context, { classroomId: selectedClassroom.id, academicYearId: selectedClassroom.academicYearId })
    : null;

  const readyForSlots = scopedClassrooms.length > 0 && settings.operatingDays.length > 0 && grid !== null && grid.periods.length > 0;

  /**
   * Why the class picker is empty, when it is.
   *
   * The two causes need different answers and the picker alone cannot tell them apart:
   * a school that has never made a year, and a year that has no classes in it yet. The
   * wording follows the read the picker is built from — `listClassroomsForContext`
   * returns active classes of draft and active years — so "کلاس فعالی ثبت نشده" is a
   * statement about what was looked for rather than a guess.
   */
  const noClasses = years.length === 0
    ? {
      title: "هنوز سال تحصیلی ثبت نشده است",
      description: "برنامه هفتگی به یک سال تحصیلی و کلاس‌های آن نیاز دارد. ابتدا از سال‌های تحصیلی یک سال بسازید، سپس برای آن کلاس تعریف کنید.",
    }
    : {
      title: "این سال تحصیلی کلاس فعالی ندارد",
      description: "برای این سال هنوز کلاسی ساخته نشده، یا کلاس‌های آن بایگانی شده‌اند. از بخش کلاس‌ها برای این سال کلاس بسازید یا سال دیگری را انتخاب کنید.",
    };

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "ساختار آموزشی", href: "/academics" }, { label: "برنامه هفتگی" }]}
        title="برنامه هفتگی"
        description="برای هر کلاس، خانه‌های هفته را انتخاب کنید و دبیر و درس هر یک را تعیین کنید. خانه‌ها را می‌توانید یک‌جا یا جداگانه پر کنید."
        action={<BackLink href="/academics">بازگشت به ساختار آموزشی</BackLink>}
      />

      <div className="mt-6">
        <Panel>
          <SectionHeading
            title="انتخاب کلاس"
            description={selectedYear
              ? `کلاس‌های سال «${selectedYear.name}» نمایش داده می‌شوند.`
              : "برنامه هفتگی همیشه برای یک کلاس و یک سال تحصیلی نمایش داده می‌شود."}
          />
          <TimetableScopeForm
            years={years.map((year) => ({ id: year.id, name: year.name, code: year.code, status: year.status }))}
            classrooms={scopedClassrooms.map((classroom) => ({ id: classroom.id, name: classroom.name, code: classroom.code }))}
            selectedYearId={selectedYearId}
            selectedClassroomId={selectedClassroom?.id ?? ""}
            allYearsValue={ALL_YEARS}
          />
        </Panel>
      </div>

      {scopedClassrooms.length === 0 ? (
        <div className="mt-4">
          <Panel>
            <SectionHeading
              title={noClasses.title}
              description={noClasses.description}
              action={
                <Link href={years.length === 0 ? "/academics/years" : "/academics/classrooms"}>
                  <Button variant="secondary" size="sm">{years.length === 0 ? "ساخت سال تحصیلی" : "ساخت کلاس"}</Button>
                </Link>
              }
            />
          </Panel>
        </div>
      ) : !readyForSlots ? (
        <div className="mt-4">
          <Panel>
            <SectionHeading
              title="پیش‌نیازهای برنامه هفتگی کامل نیست"
              description="برای ثبت برنامه، کلاس، دبیر فعال با ساعت موظفی، روزهای فعالیت و حداقل یک زنگ لازم است."
              action={<Link href="/academics/periods"><Button variant="secondary" size="sm">تنظیم شیفت و زنگ‌ها</Button></Link>}
            />
          </Panel>
        </div>
      ) : null}

      {grid && readyForSlots ? (
        <div className="mt-4">
          <TimetableGrid
            data={{
              classroomId: grid.classroomId,
              classroomName: grid.classroomName,
              academicYearId: grid.academicYearId,
              operatingDays: settings.operatingDays,
              periods: grid.periods,
              subjects: grid.subjects,
              teachers: grid.teachers,
              assigned: grid.assigned,
              teacherBusyElsewhere: grid.teacherBusyElsewhere,
            }}
          />
        </div>
      ) : scopedClassrooms.length > 0 && !selectedClassroom ? (
        <div className="mt-4">
          <Panel><p className="text-sm text-muted">برای مشاهده برنامه هفتگی، یک کلاس انتخاب کنید.</p></Panel>
        </div>
      ) : null}

      {grid && readyForSlots ? (
        <p className="mt-4 text-xs leading-6 text-muted">
          ساعت تخصیص‌یافته هر دبیر از روی همین برنامه محاسبه می‌شود؛ گزارش کامل در{" "}
          <Link href="/academics/hours" className="font-bold text-secondary hover:underline">ساعت موظفی دبیران</Link> است.
          {settings.shiftType === "ROTATING" ? ` هفته‌های چرخشی این مدرسه ${toPersianDigits(settings.operatingDays.length)} روز فعالیت دارند.` : null}
        </p>
      ) : null}
    </AppPage>
  );
}
