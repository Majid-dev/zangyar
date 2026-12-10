import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/ui/panel";
import { requirePageAccess } from "@/features/shell/route-access";
import { isOperationalSchool } from "@/features/schools/policy";
import { getNotificationSettingsForContext } from "@/features/notifications/settings-queries";
import { NotificationSettingsForm } from "@/features/notifications/components/notification-settings";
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
 * Notification settings and delivery history.
 *
 * Two questions, one page: what the school tells families, and what it has recently tried
 * to. They belong together because the second is how an administrator checks the first — a
 * switch that says "on" above a queue full of failures is a different situation from the
 * same switch above messages that arrived.
 *
 * The list is the school's own outbox, read through the verified membership context, so a
 * `classroomId` or `studentId` in the query string is a filter over rows the school already
 * owns and never a way to reach another tenant. A malformed parameter is dropped and the
 * page degrades to the unfiltered list, rather than failing the whole screen over one bad
 * link.
 *
 * Only a School Admin reaches the page; every action behind it is gated again in its
 * service, so hiding a control from a teacher is presentation and not the boundary.
 *
 * A suspended or archived school still reads this page — its history and its choices are
 * its own — but the settings form is withheld, because the service refuses the write and a
 * form that can only fail is worse than a sentence saying why.
 */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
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

  const [notificationSettings, list, classrooms, students] = await Promise.all([
    getNotificationSettingsForContext(access.context),
    listNotificationsForContext(access.context, filter),
    listNotificationClassroomsForContext(access.context),
    listNotificationStudentsForContext(access.context, filter.classroomId),
  ]);

  const filtered = Boolean(filter.status || filter.eventType || filter.classroomId || filter.studentId || filter.fromDate || filter.toDate);
  const settingsEditable = isOperationalSchool(access.context.school.status);

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "اطلاع‌رسانی" }]}
        title="اطلاع‌رسانی"
        description="تصمیم‌های مدرسه درباره‌ی اینکه کدام رویدادهای حضور و فعالیت به خانواده‌ها پیامک شود، و پیام‌هایی که تاکنون در صف ارسال قرار گرفته‌اند."
        action={<BackLink href="/dashboard">بازگشت به داشبورد</BackLink>}
      />

      {/* The settings and their margin note sit the way `/settings` lays out its own:
          content in one column, an explanatory note beside it on a wide screen and below
          it on a phone. The note answers the question a settings screen always raises
          before it is read. */}
      <div className="mt-8 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_15rem]">
        {settingsEditable ? (
          <NotificationSettingsForm settings={notificationSettings} />
        ) : (
          <Panel>
            <h2 className="text-base font-black text-primary">تنظیم‌های اطلاع‌رسانی قفل است</h2>
            <p className="mt-2 max-w-prose text-sm leading-6 text-muted">
              {access.context.school.status === "SUSPENDED"
                ? "مدرسه در وضعیت «معلق» است و تنظیم‌های اطلاع‌رسانی تا فعال‌شدن دوباره‌ی مدرسه قابل تغییر نیست."
                : "مدرسه در وضعیت «بایگانی‌شده» است و تنظیم‌های اطلاع‌رسانی دیگر قابل تغییر نیست."}{" "}
              پیام‌های موجود و سابقه‌ی ارسال همچنان در پایین همین صفحه قابل مشاهده‌اند.
            </p>
          </Panel>
        )}

        <aside className="text-xs leading-6 text-muted lg:border-s lg:border-border lg:ps-6">
          <p className="font-bold text-primary">این تنظیم‌ها چه چیزی را تغییر نمی‌دهند</p>
          <p className="mt-3">
            این صفحه فقط تعیین می‌کند کدام رویدادهای <span className="font-bold text-primary">بعدی</span> حضور و غیاب و
            فعالیت کلاسی پیامک بسازند. این تنظیم‌ها:
          </p>
          <ul className="mt-2 space-y-2.5">
            <li>ثبت حضور و غیاب یا نتیجه‌ی فعالیت‌ها را تغییر نمی‌دهند؛ فقط تعیین می‌کنند پیام بسازند یا نه.</li>
            <li>پیام‌هایی را که قبلاً در صف قرار گرفته‌اند تغییر نمی‌دهند؛ تصمیم و متن آن‌ها همان می‌ماند که هنگام ساخت ثبت شده است.</li>
            <li>رضایت خانواده یا محدودیت‌های ارسال را نادیده نمی‌گیرند؛ پیام فقط برای سرپرستانی می‌رود که دریافت پیامک را فعال کرده‌اند و مدرسه‌ی معلق یا بایگانی‌شده پیامی نمی‌فرستد.</li>
            <li>رسیدن پیامک به گوشی خانواده را تضمین نمی‌کنند؛ فقط باعث می‌شوند پیام به سرویس پیامک سپرده شود.</li>
          </ul>
        </aside>
      </div>

      <section aria-labelledby="delivery-history" className="mt-12 border-t border-border pt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2 id="delivery-history" className="text-base font-black text-primary">سابقه‌ی ارسال</h2>
          <p className="max-w-prose text-xs leading-6 text-muted">
            «پذیرفته‌شده توسط سرویس» یعنی سرویس پیامک پیام را تحویل گرفته است؛ رسیدن آن به گوشی خانواده تأیید نشده و در این صفحه ادعا نمی‌شود.
          </p>
        </div>

        <Panel className="mt-4">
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
      </section>
    </AppPage>
  );
}
