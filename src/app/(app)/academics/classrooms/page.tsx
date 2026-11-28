import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { createClassroomAction } from "@/features/academics/actions";
import { listAcademicYearsForContext, listClassroomsWithTeachersForContext, listGradesForContext } from "@/features/academics/queries";
import { classroomTableFilterSchema } from "@/features/academics/schema";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui/field";
import { Panel, SectionHeading } from "@/components/ui/panel";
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
  const parsed = classroomTableFilterSchema.safeParse({
    name: text(params.name),
    code: text(params.code),
    gradeId: text(params.gradeId),
    q: text(params.q),
  });
  const filters = parsed.success ? parsed.data : {};

  const [years, grades, classrooms] = await Promise.all([
    listAcademicYearsForContext(access.context),
    listGradesForContext(access.context),
    listClassroomsWithTeachersForContext(access.context, {
      name: filters.name,
      code: filters.code,
      gradeId: filters.gradeId,
      search: filters.q,
    }),
  ]);
  const openYears = years.filter((year) => year.status !== "CLOSED" && year.status !== "ARCHIVED");
  const yearNameById = new Map(years.map((year) => [year.id, year.name]));
  const gradeOptions = grades.map((grade) => ({ id: grade.id, name: grade.name }));
  const filtered = Boolean(filters.name || filters.code || filters.gradeId || filters.q);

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
          {openYears.length === 0 || grades.length === 0 ? (
            <p className="mt-5 text-sm leading-7 text-muted">برای ساخت کلاس، ابتدا یک سال تحصیلی و حداقل یک پایه ثبت کنید.</p>
          ) : (
            <ActionForm action={createClassroomAction} className="mt-5 grid gap-4">
              <Field label="سال تحصیلی" name="academicYearId">
                <Select name="academicYearId" required defaultValue="">
                  <option value="" disabled>انتخاب سال تحصیلی</option>
                  {openYears.map((year) => <option key={year.id} value={year.id}>{year.name} [{year.code}]</option>)}
                </Select>
              </Field>
              <Field label="پایه" name="gradeId">
                <Select name="gradeId" required defaultValue="">
                  <option value="" disabled>انتخاب پایه</option>
                  {grades.map((grade) => <option key={grade.id} value={grade.id}>{grade.name}</option>)}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="کد کلاس" name="code"><Input name="code" placeholder="A" required dir="ltr" className="text-start" /></Field>
                <Field label="ظرفیت" name="capacity" hint="اختیاری"><Input name="capacity" type="number" min="1" dir="ltr" className="text-start" /></Field>
              </div>
              <Field label="نام کلاس" name="name"><Input name="name" placeholder="کلاس اول الف" required /></Field>
              <div><SubmitButton className="w-full" pendingLabel="در حال ایجاد…">ایجاد کلاس</SubmitButton></div>
            </ActionForm>
          )}
        </Panel>

        <div className="space-y-3">
          <Panel className="p-3 sm:p-4">
            <ClassroomFilters
              grades={gradeOptions}
              name={filters.name ?? ""}
              code={filters.code ?? ""}
              gradeId={filters.gradeId ?? ""}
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
