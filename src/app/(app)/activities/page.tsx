import Link from "next/link";

import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { requireActivityReadAccess } from "@/features/activities/policy.server";
import { listActivitiesForContext, listActivityClassroomsForContext } from "@/features/activities/queries";
import { ActivityCount, ActivityFilters, ActivityList } from "@/features/activities/components/activity-list";
import { NewActivityPanel } from "@/features/activities/components/new-activity-panel";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { activityListFilterSchema } from "@/features/activities/schema";
import { getSchoolBusinessDate } from "@/lib/date";

/**
 * Classroom activities: the reader's classes, one list, one form.
 *
 * The page is one screen for both roles rather than two routes, because the difference
 * between them is scope and not purpose: a teacher records what happened in their own
 * classes and reads those classes' history; an administrator sees the same records across
 * the school and may manage any of them. The scope is applied by the query, so the page
 * renders only what the reader may see; the form's class picker is drawn from the same
 * timed scope, so it cannot offer a class the save would refuse.
 *
 * The filters live in the query string, like the attendance page's, so a narrowed view is a
 * link that can be sent or bookmarked. A malformed parameter is dropped rather than thrown,
 * degrading to the unfiltered list.
 */
export default async function ActivitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN", "TEACHER"]);
  if (access.blocked) return access.blocked;
  // The read gate is the same membership check the page gate already made; calling it
  // keeps the feature's own authorization in its module rather than spread across routes.
  await requireActivityReadAccess(access.headers);

  const params = await searchParams;
  const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  const parsed = activityListFilterSchema.safeParse({
    classroomId: text(params.classroomId),
    category: text(params.category),
    fromDate: text(params.fromDate),
    toDate: text(params.toDate),
    includeArchived: text(params.includeArchived) === "1",
  });
  const filter = parsed.success ? parsed.data : {};

  const [activities, classroomOptions] = await Promise.all([
    listActivitiesForContext(access.context, filter),
    listActivityClassroomsForContext(access.context),
  ]);

  // The window the form offers ends today, in the school's own timezone. The lower bound is
  // resolved per chosen class inside the form, because the term belongs to the year the
  // class sits in; here the earliest of the reader's classes is the fallback.
  const businessDate = getSchoolBusinessDate(access.context.school.timezone);
  const minDate = classroomOptions.reduce<string | null>(
    (earliest, option) => (earliest === null || option.yearStartDate < earliest ? option.yearStartDate : earliest),
    null,
  ) ?? businessDate;

  const archivedCount = activities.filter((activity) => activity.status === "ARCHIVED").length;

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "فعالیت‌های کلاسی" }]}
        title="فعالیت‌های کلاسی"
        description="آنچه در کلاس‌ها رخ داده است: دسته، عنوان و تاریخ. سوابق بایگانی‌شده پاک نمی‌شوند."
        action={<BackLink href="/dashboard">بازگشت به داشبورد</BackLink>}
      />

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
        <div className="space-y-4">
          <Panel>
            {/* The disclosure row already names this panel on a phone, so the heading is a
                desktop-only affordance rather than a second title. */}
            <div className="hidden lg:block">
              <SectionHeading title="بازه و دسته" description="فیلترها در نشانی صفحه می‌مانند و قابل اشتراک‌اند." />
            </div>
            <div className="mt-4 lg:mt-4">
              <ActivityFilters
                classroomOptions={classroomOptions}
                values={{
                  classroomId: filter.classroomId,
                  category: filter.category,
                  fromDate: filter.fromDate,
                  toDate: filter.toDate,
                  includeArchived: filter.includeArchived,
                }}
              />
            </div>
          </Panel>

          <div className="flex items-center justify-between gap-3">
            <ActivityCount count={activities.length} archived={archivedCount} />
          </div>
          <ActivityList activities={activities} />
        </div>

        <aside className="space-y-4 lg:sticky lg:top-6">
          {/* Only a teacher writes an activity (ADR-077), so the create panel is drawn only
              for one. An administrator reads the class's record and administers the school;
              they do not author lessons. */}
          {access.context.role === "TEACHER" ? (
            <NewActivityPanel
              classroomOptions={classroomOptions}
              defaultDate={businessDate}
              minDate={minDate ?? businessDate}
              maxDate={businessDate}
            />
          ) : (
            <Panel>
              <SectionHeading
                title="فقط مطالعه"
                description="شما همه‌ی فعالیت‌های مدرسه را می‌بینید. ثبت و ویرایش فعالیت و نتیجه با دبیران است."
              />
              <p className="mt-3 text-xs leading-6 text-muted">
                تنظیمات اطلاع‌رسانی در صفحه‌ی <Link href="/notifications" className="font-bold text-secondary hover:underline">اطلاع‌رسانی</Link> است.
              </p>
            </Panel>
          )}
        </aside>
      </div>
    </AppPage>
  );
}
