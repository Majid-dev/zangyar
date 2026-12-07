import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { createGradeAction, createSubjectAction } from "@/features/academics/actions";
import { listCatalogUsageForContext, listGradesForContext, listSubjectsForContext } from "@/features/academics/queries";
import { GradeRowActions, SubjectRowActions } from "@/features/academics/components/catalog-row-actions";
import { CatalogCreateForm } from "@/features/academics/components/catalog-create-form";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { toPersianDigits } from "@/lib/jalali";

const numberFormat = new Intl.NumberFormat("fa-IR");

/**
 * The school's catalog: its grades and its subjects.
 *
 * Both are tables rather than lists, because they are read across rather than down. An
 * administrator adding a class asks "which grades exist and what are they called", and
 * the answer is a column they scan; the count beside each row is the thing that decides
 * whether it can be deleted, so it is a column of its own rather than a sentence.
 *
 * The actions are buttons in the row. They were behind a three-dot menu, which on a
 * table this short made two visible verbs into a gesture that had to be learned — and
 * the delete is already suppressed for the rows the service would refuse, so what is
 * left is at most two small controls, narrower than the trigger they were hiding behind.
 */
export default async function CatalogPage() {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;
  const [grades, subjects, usage] = await Promise.all([
    listGradesForContext(access.context),
    listSubjectsForContext(access.context),
    listCatalogUsageForContext(access.context),
  ]);

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "ساختار آموزشی", href: "/academics" }, { label: "پایه‌ها و درس‌ها" }]}
        title="پایه‌ها و درس‌ها"
        description="کاتالوگ مدرسه؛ کلاس‌ها روی همین پایه‌ها ساخته می‌شوند و برنامه هفتگی از همین درس‌ها پر می‌شود."
        action={<BackLink href="/academics">بازگشت به ساختار آموزشی</BackLink>}
      />

      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <Panel className="overflow-hidden p-0">
          <div className="p-5">
            <SectionHeading
              title="پایه‌ها"
              description={`${numberFormat.format(grades.length)} پایه فعال`}
            />
            <CatalogCreateForm
              action={createGradeAction}
              submitLabel="افزودن پایه"
              fields={[
                { name: "code", label: "کد", placeholder: "G1", dir: "ltr" },
                { name: "name", label: "نام پایه", placeholder: "پایه اول" },
                { name: "sortOrder", label: "ترتیب", digits: true },
              ]}
              peers={grades.map((grade) => ({ id: grade.id, code: grade.code, name: grade.name }))}
              peerLabel="پایه"
            />
          </div>

          {grades.length === 0 ? (
            <p className="border-t border-border p-5 text-sm text-muted">پایه‌ای ثبت نشده است.</p>
          ) : (
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full min-w-[34rem] border-collapse text-start text-sm">
                <caption className="sr-only">فهرست پایه‌های مدرسه</caption>
                <thead>
                  <tr className="bg-sage/50 text-xs font-bold text-muted">
                    <th scope="col" className="px-5 py-2.5 text-start font-bold">نام پایه</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">کد</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">کلاس‌ها</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">ترتیب</th>
                    <th scope="col" className="px-5 py-2.5 text-end font-bold"><span className="sr-only">اقدام‌ها</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {grades.map((grade) => {
                    const classroomCount = usage.classroomsByGrade.get(grade.id) ?? 0;
                    return (
                      <tr key={grade.id} className="transition-colors hover:bg-sage/30">
                        <th scope="row" className="max-w-[14rem] truncate px-5 py-3 text-start text-sm font-black text-primary">{grade.name}</th>
                        <td className="px-3 py-3 text-xs"><span className="font-bold text-primary" dir="ltr">{grade.code}</span></td>
                        <td className="px-3 py-3 text-xs text-muted">
                          {classroomCount === 0
                            ? <span>بدون کلاس</span>
                            : <><span className="font-bold tabular-nums text-primary">{toPersianDigits(classroomCount)}</span> کلاس</>}
                        </td>
                        <td className="px-3 py-3 text-xs tabular-nums text-muted">{toPersianDigits(grade.sortOrder)}</td>
                        <td className="px-5 py-2 text-end">
                          <GradeRowActions grade={grade} classroomCount={classroomCount} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel className="overflow-hidden p-0">
          <div className="p-5">
            <SectionHeading title="درس‌ها" description={`${numberFormat.format(subjects.length)} درس فعال`} />
            <CatalogCreateForm
              action={createSubjectAction}
              submitLabel="افزودن درس"
              fields={[
                { name: "code", label: "کد", placeholder: "MATH", dir: "ltr" },
                { name: "name", label: "نام درس", placeholder: "ریاضی" },
              ]}
              peers={subjects.map((subject) => ({ id: subject.id, code: subject.code, name: subject.name }))}
              peerLabel="درس"
            />
          </div>

          {subjects.length === 0 ? (
            <p className="border-t border-border p-5 text-sm text-muted">درسی ثبت نشده است.</p>
          ) : (
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full min-w-[30rem] border-collapse text-start text-sm">
                <caption className="sr-only">فهرست درس‌های مدرسه</caption>
                <thead>
                  <tr className="bg-sage/50 text-xs font-bold text-muted">
                    <th scope="col" className="px-5 py-2.5 text-start font-bold">نام درس</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">کد</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">برنامه هفتگی</th>
                    <th scope="col" className="px-5 py-2.5 text-end font-bold"><span className="sr-only">اقدام‌ها</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {subjects.map((subject) => {
                    const timetableUseCount = usage.timetableRowsBySubject.get(subject.id) ?? 0;
                    return (
                      <tr key={subject.id} className="transition-colors hover:bg-sage/30">
                        <th scope="row" className="max-w-[14rem] truncate px-5 py-3 text-start text-sm font-black text-primary">{subject.name}</th>
                        <td className="px-3 py-3 text-xs"><span className="font-bold text-primary" dir="ltr">{subject.code}</span></td>
                        <td className="px-3 py-3 text-xs text-muted">
                          {timetableUseCount === 0
                            ? <span>بدون برنامه</span>
                            : <><span className="font-bold tabular-nums text-primary">{toPersianDigits(timetableUseCount)}</span> ساعت</>}
                        </td>
                        <td className="px-5 py-2 text-end">
                          <SubjectRowActions subject={subject} timetableUseCount={timetableUseCount} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </AppPage>
  );
}
