import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/ui/panel";
import { requirePageAccess } from "@/features/shell/route-access";
import {
  NOTIFICATIONS_PER_PAGE,
  listNotificationClassroomsForContext,
  listNotificationStudentsForContext,
  listNotificationsForContext,
} from "@/features/notifications/queries";
import {
  NotificationFilters,
  NotificationList,
  NotificationPagination,
} from "@/features/notifications/components/notification-list";
import { notificationListFilterSchema } from "@/features/notifications/schema";

/**
 * The school's delivery history.
 *
 * The school's own outbox, read through the verified membership context, so a
 * `classroomId` or `studentId` in the query string is a filter over rows the school already
 * owns and never a way to reach another tenant. A malformed parameter is dropped and the
 * page degrades to the unfiltered list, rather than failing the whole screen over one bad
 * link.
 *
 * Settings moved to `/notifications` (ADR-089), so this page answers one question only:
 * what has the school told families, and what happened to each message.
 */
export default async function NotificationHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;

  const params = await searchParams;
  const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

  const parsed = notificationListFilterSchema.safeParse({
    status: text(params.status),
    eventType: text(params.eventType),
    classroomId: text(params.classroomId),
    studentId: text(params.studentId),
    fromDate: text(params.fromDate),
    toDate: text(params.toDate),
    page: text(params.page),
  });
  const filter = parsed.success ? parsed.data : {};

  const [list, classrooms, students] = await Promise.all([
    listNotificationsForContext(access.context, filter),
    listNotificationClassroomsForContext(access.context),
    listNotificationStudentsForContext(access.context, filter.classroomId),
  ]);

  const filtered = Boolean(filter.status || filter.eventType || filter.classroomId || filter.studentId || filter.fromDate || filter.toDate);

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "اطلاع‌رسانی", href: "/notifications" }, { label: "سابقه ارسال" }]}
        title="سابقه ارسال"
        description="پیام‌هایی که برای خانواده‌ها ساخته و به سرویس پیامک سپرده شده‌اند. «پذیرفته‌شده توسط سرویس» یعنی سرویس پیامک پیام را تحویل گرفته است؛ رسیدن آن به گوشی خانواده تأیید نشده و در این صفحه ادعا نمی‌شود."
        action={<BackLink href="/notifications">بازگشت به تنظیمات اطلاع‌رسانی</BackLink>}
      />

      <Panel className="mt-8">
        <NotificationFilters
          classrooms={classrooms}
          students={students}
          values={{
            status: filter.status,
            eventType: filter.eventType,
            classroomId: filter.classroomId,
            studentId: filter.studentId,
            fromDate: filter.fromDate,
            toDate: filter.toDate,
          }}
        />
      </Panel>

      <NotificationList
        rows={list.rows}
        emptyMessage={
          filtered
            ? "با این فیلترها پیامی پیدا نشد. محدوده را بازتر کنید."
            : "هنوز پیامی برای خانواده‌ها در صف قرار نگرفته است. با فعال‌کردن اطلاع‌رسانی، پیام‌های رویدادهای بعدی اینجا دیده می‌شوند."
        }
      />
      <NotificationPagination page={list.page} total={list.total} perPage={NOTIFICATIONS_PER_PAGE} />
    </AppPage>
  );
}
