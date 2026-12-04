"use client";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { setActivityNotificationSettingAction } from "@/features/activities/actions";

/**
 * The activity-notification switch.
 *
 * Two explicit buttons rather than one toggle: the state being written is named in the
 * button and carried in the form, so a stale page cannot flip the setting to the opposite
 * of what the administrator saw, and the outcome of each click is unambiguous. The current
 * state is stated in words above them.
 *
 * The page says what the switch does and does not do. It records a school's decision; it
 * sends nothing, and it does not touch the attendance settings beside it — those remain a
 * Phase 8 concern, exactly as the approved design says.
 */
export function ActivityNotificationSettings({ enabled }: { enabled: boolean }) {
  return (
    <Panel>
      <SectionHeading
        title="اطلاع‌رسانی فعالیت‌های کلاسی"
        description="اگر فعال باشد، ثبت نتیجه‌ی دانش‌آموزان در فعالیت‌ها می‌تواند برای خانواده‌ها پیام بسازد. فعلاً این تنظیم فقط ثبت می‌شود و پیامی ارسال نمی‌کند."
      />

      <p className="mt-4 text-sm">
        وضعیت کنونی: <span className={`font-black ${enabled ? "text-success" : "text-muted"}`}>{enabled ? "فعال" : "غیرفعال"}</span>
      </p>

      <ActionForm action={setActivityNotificationSettingAction} className="mt-5 flex flex-wrap items-center gap-3">
        <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
        <SubmitButton variant={enabled ? "danger" : "primary"} className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-bold">
          {enabled ? "غیرفعال کردن اطلاع‌رسانی فعالیت‌ها" : "فعال کردن اطلاع‌رسانی فعالیت‌ها"}
        </SubmitButton>
      </ActionForm>

      <ul className="mt-5 space-y-2 text-xs leading-6 text-muted">
        <li>این تنظیم روی اطلاع‌رسانی حضور و غیاب اثری ندارد و جدا از آن نگهداری می‌شود.</li>
        <li>ثبت یا ویرایش فعالیت، به‌خودی‌خود پیامی نمی‌فرستد.</li>
        <li>وقتی پیام‌ها عملیاتی شوند، همین کلید تعیین می‌کند آیا نتیجه‌ی فعالیت به خانواده‌ها اطلاع داده شود یا نه.</li>
      </ul>
    </Panel>
  );
}
