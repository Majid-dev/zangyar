"use client";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { setActivityNotificationSettingAction } from "@/features/activities/actions";

/**
 * The activity-notification switch.
 *
 * Two explicit buttons rather than one toggle: the state being written is named in the
 * button and carried in the form, so a stale page cannot flip the setting to the opposite
 * of what the administrator saw, and the outcome of each click is unambiguous.
 *
 * Laid out as a document rather than a card. One setting is a paragraph of policy, not a
 * dashboard, so the page reads in one column with the consequences listed beside it — the
 * shape `/settings` already uses — instead of a lone panel floating in white space.
 *
 * The page says exactly what the switch does. It decides whether recording a first,
 * attention-worthy result queues a message for a student's guardians — «شرکت نکرد» in group
 * work, «ضعیف» or «صفر» in homework — and it sends nothing itself: the message waits in the
 * outbox for the delivery worker. An exam renders a score and is never messaged. It does not
 * touch the attendance settings, and recording an activity, or a positive result, queues
 * nothing at all.
 */
export function ActivityNotificationSettings({ enabled }: { enabled: boolean }) {
  return (
    <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div>
        <section aria-labelledby="activity-switch" className="border-b border-border pb-8">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <h2 id="activity-switch" className="text-base font-black text-primary">وضعیت اطلاع‌رسانی</h2>
            <p className="flex items-baseline gap-2 text-sm">
              <span className="text-xs text-muted">اکنون</span>
              <span className={`font-black ${enabled ? "text-success" : "text-muted"}`}>{enabled ? "فعال" : "غیرفعال"}</span>
            </p>
          </div>
          <p className="mt-2 max-w-prose text-sm leading-7 text-muted">
            اگر فعال باشد، وقتی دبیر برای دانش‌آموزی نتیجه‌ی نیازمند توجه ثبت کند، برای خانواده‌ی او یک پیام در صف ارسال قرار می‌گیرد.
            ثبت یا ویرایش خودِ فعالیت پیامی نمی‌فرستد و آزمون‌ها، که با نمره ثبت می‌شوند، پیامی نمی‌سازند.
          </p>

          <div className="mt-6">
            <ActionForm action={setActivityNotificationSettingAction} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
              <SubmitButton variant={enabled ? "danger" : "primary"} className="inline-flex min-h-11 items-center justify-center rounded-xl px-5 text-sm font-bold">
                {enabled ? "غیرفعال کردن اطلاع‌رسانی فعالیت‌ها" : "فعال کردن اطلاع‌رسانی فعالیت‌ها"}
              </SubmitButton>
            </ActionForm>
            <p className="mt-3 max-w-prose text-xs leading-6 text-muted">
              این تغییر فقط بر پیام‌های آینده اثر دارد؛ فعالیت‌ها و نتیجه‌های ثبت‌شده دست‌نخورده می‌مانند.
            </p>
          </div>
        </section>

        <section aria-labelledby="activity-when" className="mt-8">
          <h2 id="activity-when" className="text-base font-black text-primary">چه چیزی پیام می‌سازد</h2>
          <dl className="mt-4 divide-y divide-border border-y border-border">
            <div className="grid gap-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-6">
              <dt className="text-sm font-bold text-primary">نتیجه‌های پیام‌دار</dt>
              <dd className="text-sm leading-7 text-muted">
                در کار گروهی «شرکت نکرد»، و در تکلیف «ضعیف» و «صفر». «شرکت کرد»، «عالی»، «خوب» و «متوسط» پیامی نمی‌فرستند. آزمون‌های نمره‌ای هم پیامی نمی‌سازند.
              </dd>
            </div>
            <div className="grid gap-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-6">
              <dt className="text-sm font-bold text-primary">گیرندگان</dt>
              <dd className="text-sm leading-7 text-muted">
                فقط سرپرستانی که برای پیامک علامت خورده‌اند، فعال‌اند و شماره‌ی همراه دارند. پیام هر دانش‌آموز فقط به خانواده‌ی خودش می‌رود.
              </dd>
            </div>
            <div className="grid gap-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-6">
              <dt className="text-sm font-bold text-primary">تکرار پیام</dt>
              <dd className="text-sm leading-7 text-muted">
                پیام یک‌بار و هنگام نخستین ثبت نتیجه ساخته می‌شود؛ اصلاح بعدی همان نتیجه پیام تازه‌ای نمی‌فرستد. بازگرداندن یک فعالیت بایگانی‌شده هم پیام‌های گذشته را دوباره نمی‌فرستد.
              </dd>
            </div>
            <div className="grid gap-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-6">
              <dt className="text-sm font-bold text-primary">ارسال</dt>
              <dd className="text-sm leading-7 text-muted">
                پیام پس از ثبت در صف ارسال قرار می‌گیرد و جدا از ثبت فعالیت فرستاده می‌شود؛ نبودِ سرویس پیامک، ثبت نتیجه را ناموفق نمی‌کند.
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <aside className="lg:border-s lg:border-border lg:ps-10">
        <h2 className="text-sm font-black text-primary">این تنظیم چه چیزی نیست</h2>
        <ul className="mt-3 space-y-3 text-xs leading-6 text-muted">
          <li>اطلاع‌رسانی حضور و غیاب نیست. آن چهار کلید جدا هستند و این صفحه به آن‌ها دست نمی‌زند.</li>
          <li>تنظیم جداگانه برای هر دسته‌بندی فعالیت ندارد؛ یک کلید برای کل مدرسه است.</li>
          <li>خودکارسازی ثبت فعالیت نیست؛ دبیر همچنان خودش فعالیت و نتیجه را ثبت می‌کند.</li>
        </ul>
      </aside>
    </div>
  );
}
