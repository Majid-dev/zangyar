import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { getActivityNotificationSettingForContext } from "@/features/activities/queries";
import { ActivityNotificationSettings } from "@/features/activities/components/activity-settings";

/**
 * School notification settings.
 *
 * One page for the school's decisions about what it tells families. Today that is the single
 * activity-notification switch; it lives here rather than under `/activities` because the
 * question it answers — "what do we send to guardians" — is the same question the attendance
 * toggles answer, and a reader looking for it should not have to know that activities happen
 * to own the first one.
 *
 * Only a School Admin reaches the page. The switch itself is gated again in the service, so
 * hiding the entry from a teacher is presentation, not the boundary.
 */
export default async function NotificationsSettingsPage() {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;

  const activityNotifications = await getActivityNotificationSettingForContext(access.context);

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "اطلاع‌رسانی" }]}
        title="اطلاع‌رسانی"
        description="تصمیم‌های مدرسه درباره‌ی آنچه به خانواده‌ها فرستاده می‌شود؛ جدا از حضور و غیاب و درباره‌ی فعالیت‌های کلاسی."
        action={<BackLink href="/dashboard">بازگشت به داشبورد</BackLink>}
      />
      <div className="mt-8">
        <ActivityNotificationSettings enabled={activityNotifications} />
      </div>
    </AppPage>
  );
}
