import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { listAcademicYearsForContext, listClassroomsWithTeachersForContext, listGradesForContext } from "@/features/academics/queries";
import { classroomTableFilterSchema } from "@/features/academics/schema";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { ClassroomCreateForm } from "@/features/academics/components/classroom-create-form";
import { ClassroomRowMenu } from "@/features/academics/components/classroom-actions";
import { ClassroomFilters } from "@/features/academics/components/classroom-filters";
import { toPersianDigits } from "@/lib/jalali";

const numberFormat = new Intl.NumberFormat("fa-IR");

/**
 * Classrooms, as a table.
 *
 * A school has one class per room per year — a primary school easily forty — and the
 * question this page answers is "which one", usually followed by "how full is it". So
 * the classes are rows in a table rather than cards: every class shows the same six
 * facts in the same six columns, which is what makes a list of forty scannable and
 * comparable, and what a grid of cards cannot do at any width.
 *
 * The table opens on the active academic year, because that is the year a school is
 * working in; "all years" is one pick away for a school that wants both years' rooms at
 * once. The default is resolved on the server rather than written into the URL, so
 * `?academicYearId=all` is expressible without losing the ability to open the page
 * with no query string at all.
 *
 * The filters are per column and live in the URL, so a narrowed table is a link. The
 * actions for a row collapse into one menu, because four buttons per row made the
 * actions the loudest thing in the table and left the columns squeezed.
 *
 * Creating a class stays in the panel beside the table: it is a different act from
 * reading the list, and the form is long enough that putting it in a dialog would hide
 * most of the table behind it.
 */
export default async function ClassroomsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;
  const params = await searchParams;
  const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

  const [years, grades] = await Promise.all([
    listAcademicYearsForContext(access.context),
    listGradesForContext(access.context),
  ]);

  // The active year is the default; a school with none active falls back to its most
  // recent editable one, so the table still opens on something it can work in rather
  // than on every year it has ever had.
  const activeYear = years.find((year) => year.status === "ACTIVE")
    ?? years.filter((year) => year.status === "DRAFT").at(-1)
    ?? null;

  const parsed = classroomTableFilterSchema.safeParse({
    name: text(params.name),
    code: text(params.code),
    gradeId: text(params.gradeId),
    academicYearId: text(params.academicYearId),
    q: text(params.q),
  });
  const filters = parsed.success ? parsed.data : {};
  // `undefined` means the visitor did not choose; `"all"` means they chose to see every
  // year. The two differ only here, where the first becomes the active year's id.
  const yearFilter = filters.academicYearId ?? activeYear?.id ?? "all";
  const queryYearId = yearFilter === "all" ? undefined : yearFilter;

  const classrooms = await listClassroomsWithTeachersForContext(access.context, {
    name: filters.name,
    code: filters.code,
    gradeId: filters.gradeId,
    academicYearId: queryYearId,
    search: filters.q,
  });

  const yearNameById = new Map(years.map((year) => [year.id, year.name]));
  const gradeOptions = grades.map((grade) => ({ id: grade.id, name: grade.name }));
  const yearOptions = years.map((year) => ({ id: year.id, name: year.name, code: year.code }));
  // A class is created in a year that is still being arranged. This is the same rule the
  // service applies — a closed or archived year is refused — so the picker offers exactly
  // the years a class can actually be created in, and the two cannot disagree.
  const createYears = years
    .filter((year) => year.status !== "CLOSED" && year.status !== "ARCHIVED")
    .map((year) => ({ id: year.id, name: year.name, code: year.code }));
  const filtered = Boolean(filters.name || filters.code || filters.gradeId || filters.q || filters.academicYearId);

  // The codes already in use across every operational year, so a new class can be checked
  // against the right set: the class code index spans the school *and* the year, so two
  // years may each hold a room called "A" and checking across years would refuse a class
  // the school is entitled to create.
  //
  // Read without any filter at all — not the year filter, not the column filters — because
  // a filter must not change what the school is allowed to create: narrowing the table to
  // one year or one grade would otherwise make a code that exists elsewhere look free.
  const operationalClassrooms = queryYearId
    ? await listClassroomsWithTeachersForContext(access.context)
    : classrooms;
  const peersByYear = new Map<string, { id: string; code: string; name: string }[]>();
  for (const { classroom } of operationalClassrooms) {
    const list = peersByYear.get(classroom.academicYearId) ?? [];
    list.push({ id: classroom.id, code: classroom.code, name: classroom.name });
    peersByYear.set(classroom.academicYearId, list);
  }

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "ساختار آموزشی", href: "/academics" }, { label: "کلاس‌ها" }]}
        title="کلاس‌ها"
        description="کلاس در یک سال تحصیلی ساخته می‌شود؛ درس‌ها، دبیران و برنامه هفتگی هر کلاس از صفحه برنامه هفتگی تعیین می‌شود."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-sage px-3 py-1.5 text-xs font-bold text-primary">
              {filtered ? `${numberFormat.format(classrooms.length)} کلاس از نتایج فیلتر` : `${numberFormat.format(classrooms.length)} کلاس`}
            </span>
            <BackLink href="/academics">بازگشت به ساختار آموزشی</BackLink>
          </div>
        }
      />

      <div className="mt-6 grid gap-4 lg:grid-cols-[21rem_minmax(0,1fr)]">
        <Panel className="self-start lg:sticky lg:top-6">
          <SectionHeading title="کلاس جدید" description="پس از ساخت کلاس، برنامه هفتگی آن را از فهرست کنار همین صفحه تکمیل کنید." />
          {createYears.length === 0 || grades.length === 0 ? (
            <p className="mt-5 text-sm leading-7 text-muted">برای ساخت کلاس، ابتدا یک سال تحصیلی و حداقل یک پایه ثبت کنید.</p>
          ) : (
            <ClassroomCreateForm
              years={createYears}
              grades={gradeOptions}
              peersByYear={peersByYear}
            />
          )}
        </Panel>

        <div className="space-y-3">
          <Panel className="p-3 sm:p-4">
            <ClassroomFilters
              grades={gradeOptions}
              years={yearOptions}
              name={filters.name ?? ""}
              code={filters.code ?? ""}
              gradeId={filters.gradeId ?? ""}
              academicYearId={yearFilter}
              academicYearIsDefault={filters.academicYearId === undefined}
            />
          </Panel>

          <Panel className="overflow-hidden p-0">
            {classrooms.length === 0 ? (
              <div className="p-6">
                <SectionHeading
                  title={filtered ? "کلاسی با این فیلترها پیدا نشد" : "هنوز کلاسی ثبت نشده است"}
                  description={filtered
                    ? "هیچ کلاسی با فیلترهای انتخاب‌شده هم‌خوان نیست. آن‌ها را پاک کنید یا تغییر دهید."
                    : "نخستین کلاس را از فرم کنار همین صفحه ایجاد کنید."}
                />
              </div>
            ) : (
              // The table scrolls sideways on a narrow screen rather than stacking: a
              // stacked row loses the column alignment that is the whole reason these
              // are rows, and a school reading it on a phone is usually looking one
              // class up rather than comparing the set.
              <div className="overflow-x-auto">
                <table className="w-full min-w-[46rem] border-collapse text-start text-sm">
                  <caption className="sr-only">فهرست کلاس‌های مدرسه</caption>
                  <thead>
                    <tr className="bg-sage/50 text-xs font-bold text-muted">
                      <th scope="col" className="px-4 py-2.5 text-start font-bold">نام کلاس</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">کد</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">پایه</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">ظرفیت</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">ساعت هفتگی</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">دانش‌آموزان</th>
                      <th scope="col" className="px-3 py-2.5 text-end font-bold"><span className="sr-only">اقدام‌ها</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {classrooms.map(({ classroom, gradeName, timetableHourCount, enrolledCount }) => (
                      <tr key={classroom.id} className="transition-colors hover:bg-sage/30">
                        <th scope="row" className="max-w-[16rem] truncate px-4 py-3 text-start text-sm font-black text-primary">{classroom.name}</th>
                        <td className="px-3 py-3 text-xs text-muted"><span className="font-bold text-primary" dir="ltr">{classroom.code}</span></td>
                        <td className="px-3 py-3 text-xs text-muted">
                          <span className="inline-flex rounded-full bg-sage px-2 py-0.5 font-bold text-primary">{gradeName}</span>
                        </td>
                        <td className="px-3 py-3 text-xs tabular-nums text-muted">
                          {classroom.capacity === null ? "—" : <span className="font-bold text-primary">{toPersianDigits(classroom.capacity)}</span>}
                        </td>
                        <td className="px-3 py-3 text-xs text-muted">
                          {timetableHourCount === 0
                            ? <span className="font-bold text-[#8b5a08]">بدون برنامه</span>
                            : <><span className="font-bold tabular-nums text-primary">{toPersianDigits(timetableHourCount)}</span> ساعت</>}
                        </td>
                        <td className="px-3 py-3 text-xs text-muted">
                          {enrolledCount === 0
                            ? <span>خالی</span>
                            : <><span className="font-bold tabular-nums text-primary">{toPersianDigits(enrolledCount)}</span> نفر</>}
                        </td>
                        <td className="px-3 py-2 text-end">
                          <ClassroomRowMenu
                            classroom={classroom}
                            grades={gradeOptions}
                            peers={peersByYear.get(classroom.academicYearId) ?? []}
                            academicYearName={yearNameById.get(classroom.academicYearId) ?? ""}
                            enrolledCount={enrolledCount}
                            timetableHourCount={timetableHourCount}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </AppPage>
  );
}
