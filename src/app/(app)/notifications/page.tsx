import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/ui/panel";
import { requirePageAccess } from "@/features/shell/route-access";
import { isOperationalSchool } from "@/features/schools/policy";
import { getNotificationSettingsForContext } from "@/features/notifications/settings-queries";
import { NotificationSettingsForm } from "@/features/notifications/components/notification-settings";

/**
 * Notification settings.
 *
 * What the school tells families, and nothing else. The delivery history that used to sit
 * below these switches moved to `/notifications/history` (ADR-089): a switch that says "on"
 * and a queue of failures are two different questions, and a page holding both answered the
 * second one only after scrolling past the first.
 *
 * Only a School Admin reaches the page; every action behind it is gated again in its
 * service, so hiding a control from a teacher is presentation and not the boundary.
 *
 * A suspended or archived school still reads this page — its choices are its own — but the
 * form is withheld, because the service refuses the write and a form that can only fail is
 * worse than a sentence saying why.
 */
export default async function NotificationsPage() {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;

  const notificationSettings = await getNotificationSettingsForContext(access.context);
  const settingsEditable = isOperationalSchool(access.context.school.status);

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "اطلاع‌رسانی" }, { label: "تنظیمات اطلاع‌رسانی" }]}
        title="تنظیمات اطلاع‌رسانی"
        description="تصمیم‌های مدرسه درباره‌ی اینکه کدام رویدادهای حضور و فعالیت به خانواده‌ها پیامک شود."
        action={<BackLink href="/notifications/history">مشاهده‌ی سابقه ارسال</BackLink>}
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
              پیام‌های موجود و سابقه‌ی ارسال همچنان در صفحه‌ی «سابقه ارسال» قابل مشاهده‌اند.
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
    </AppPage>
  );
}
