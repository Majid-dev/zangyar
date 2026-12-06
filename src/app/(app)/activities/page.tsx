
import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { requireActivityReadAccess } from "@/features/activities/policy.server";
import { listActivitiesForContext, listActivityClassroomsForContext, listActivityLessonsForContext } from "@/features/activities/queries";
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

  const [activities, classroomOptions, lessonOptions] = await Promise.all([
    listActivitiesForContext(access.context, filter),
    listActivityClassroomsForContext(access.context),
    listActivityLessonsForContext(access.context),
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
  // Only a teacher authors an activity (ADR-077); an administrator reads the school's.
  const canCreate = access.context.role === "TEACHER";

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "فعالیت‌های کلاسی" }]}
        title="فعالیت‌های کلاسی"
        description="آنچه در کلاس‌ها رخ داده است: دسته، عنوان و تاریخ. سوابق بایگانی‌شده پاک نمی‌شوند."
        action={<BackLink href="/dashboard">بازگشت به داشبورد</BackLink>}
      />

      {/* The two-column rail exists only while there is something to put in it. A teacher
          gets the create panel beside the list; an administrator writes nothing (ADR-077), so
          the list takes the whole width rather than leaving a rail of empty space. */}
      <div className={`mt-6 grid gap-4 lg:items-start ${canCreate ? "lg:grid-cols-[minmax(0,1fr)_19rem]" : ""}`}>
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

        {canCreate ? (
          <aside className="space-y-4 lg:sticky lg:top-6">
            <NewActivityPanel
              classroomOptions={classroomOptions}
              lessonOptions={lessonOptions}
              defaultDate={businessDate}
              minDate={minDate ?? businessDate}
              maxDate={businessDate}
            />
          </aside>
        ) : null}
      </div>
    </AppPage>
  );
}
