import { notFound } from "next/navigation";
import Link from "next/link";

import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { getActivityForContext, listActivityLessonsForContext, listActivityOutcomeStudentsForContext } from "@/features/activities/queries";
import { getSchoolBusinessDate } from "@/lib/date";
import { ActivityDetail } from "@/features/activities/components/activity-detail";
import { ActivityOutcomeGrid } from "@/features/activities/components/activity-outcome-grid";
import type { ActivityCategory } from "@/features/activities/policy";

/**
 * One activity.
 *
 * The read is tenant- and timetable-scoped, so an id from another school or a class the
 * reader does not teach resolves to nothing. That "nothing" is rendered as a 404 rather
 * than an error page: from this reader's point of view the activity does not exist, and
 * saying more than that would confirm the id to someone who guessed it.
 */
export default async function ActivityDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN", "TEACHER"]);
  if (access.blocked) return access.blocked;
  const { id } = await params;

  const activity = await getActivityForContext(access.context, id).catch(() => null);
  if (!activity) notFound();
  const [outcomes, lessonOptions] = await Promise.all([
    listActivityOutcomeStudentsForContext(access.context, activity.id),
    listActivityLessonsForContext(access.context),
  ]);

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "فعالیت‌های کلاسی", href: "/activities" }, { label: activity.title }]}
        title={activity.title}
        description={`${activity.gradeName} · ${activity.classroomName} · ${activity.academicYearName}`}
        action={<BackLink href="/activities">بازگشت به فعالیت‌ها</BackLink>}
      />

      {/* Full available width: the result row is five things across, and a 48rem column
          wrapped every student onto three lines. The page had no constraint of its own
          besides this one; `AppPage` already bounds the reading width on very wide screens. */}
      <div className="mt-6">
        <ActivityDetail
          activity={{
            id: activity.id,
            activityDate: activity.activityDate,
            subjectId: activity.subjectId,
            lessonName: activity.lessonName,
            lessonOptions: lessonOptions.filter((lesson) => lesson.classroomId === activity.classroomId),
            category: activity.category,
            title: activity.title,
            description: activity.description,
            status: activity.status,
            classroomId: activity.classroomId,
            classroomName: activity.classroomName,
            gradeName: activity.gradeName,
            academicYearName: activity.academicYearName,
            creatorName: activity.creatorName,
            archivedOn: activity.archivedAt
              ? getSchoolBusinessDate(access.context.school.timezone, activity.archivedAt)
              : null,
            canManage: activity.canManage,
          }}
          minDate={activity.yearStartDate}
          maxDate={getSchoolBusinessDate(access.context.school.timezone)}
          readOnlyNote={
            <Link href="/activities" className="text-xs font-bold text-secondary hover:underline">همه فعالیت‌ها</Link>
          }
        />

        <ActivityOutcomeGrid
          classActivityId={activity.id}
          category={activity.category as ActivityCategory}
          students={outcomes.students}
          writable={outcomes.writable}
          archived={outcomes.archived}
        />
      </div>
    </AppPage>
  );
}
