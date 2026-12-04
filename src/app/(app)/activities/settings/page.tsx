import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { requirePageAccess } from "@/features/shell/route-access";
import { getActivityNotificationSettingForContext } from "@/features/activities/queries";
import { ActivityNotificationSettings } from "@/features/activities/components/activity-settings";

/**
 * The school's activity-notification switch.
 *
 * One setting on its own page, deliberately not folded into the school-profile form: this
 * is a policy decision about what the school tells families, and it is kept visually
 * separate from the attendance toggles so the two cannot be mistaken for one another. The
 * page states plainly that nothing is sent yet — the switch gates the intent a later task
 * will write, and describing it as active delivery before that exists would be untrue.
 */
export default async function ActivitySettingsPage() {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;
  const enabled = await getActivityNotificationSettingForContext(access.context);

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "داشبورد", href: "/dashboard" }, { label: "فعالیت‌های کلاسی", href: "/activities" }, { label: "تنظیمات اطلاع‌رسانی" }]}
        title="اطلاع‌رسانی فعالیت‌های کلاسی"
        description="یک کلید برای کل مدرسه؛ مستقل از اطلاع‌رسانی حضور و غیاب."
        action={<BackLink href="/activities">بازگشت به فعالیت‌ها</BackLink>}
      />
      <div className="mt-6 max-w-2xl">
        <ActivityNotificationSettings enabled={enabled} />
      </div>
    </AppPage>
  );
}
