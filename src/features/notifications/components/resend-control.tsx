"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { DialogShell } from "@/components/ui/dialog";
import { buttonClasses } from "@/components/ui/button";
import { resendNotificationAction } from "@/features/notifications/actions";
import { MAX_MANUAL_RESENDS, type ResendableNotification } from "@/features/notifications/resend-shared";
import { toPersianDigits } from "@/lib/jalali";

const EVENT_LABELS: Record<ResendableNotification["eventType"], string> = {
  ATTENDANCE: "حضور و غیاب",
  ACTIVITY: "فعالیت کلاسی",
};

/** A masked number: enough for an administrator to recognise the family, not a contact list. */
function maskMobile(mobile: string) {
  return mobile.length >= 7 ? `${mobile.slice(0, 4)}***${mobile.slice(-3)}` : "***";
}

/**
 * Re-send control for one notification.
 *
 * The dialog is the confirmation the approved decision requires: it restates who will be
 * messaged, why the original did not arrive, and that the message is only sent again if the
 * family may still be messaged. The server enforces the cap and the window either way.
 *
 * A notification already in flight offers no control: sending a second message for a
 * decision still being delivered is the duplicate the queue exists to prevent.
 */
export function ResendNotificationControl({ notification }: { notification: ResendableNotification }) {
  const [open, setOpen] = useState(false);
  const inFlight = notification.status === "PENDING" || notification.status === "PROCESSING";
  const exhausted = notification.resendCount >= MAX_MANUAL_RESENDS;

  if (inFlight) return <span className="text-xs text-muted">در صف است</span>;
  if (exhausted) return <span className="text-xs text-muted">سقف ارسال دوباره</span>;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "sm", variant: "ghost" })}>
        ارسال دوباره
      </button>
      {open ? (
        <DialogShell
          title="ارسال دوباره‌ی پیام"
          subtitle={`${EVENT_LABELS[notification.eventType]} — ${maskMobile(notification.recipientMobile)}`}
          onClose={() => setOpen(false)}
        >
          <ActionForm action={resendNotificationAction} className="mt-4 grid gap-3" onSuccess={() => setOpen(false)}>
            <input type="hidden" name="notificationId" value={notification.id} />
            <p className="text-xs leading-6 text-muted">
              همین پیام دوباره در صف ارسال قرار می‌گیرد. پیام اصلی و سابقه‌ی آن دست‌نخورده می‌ماند و ارسال فقط وقتی انجام
              می‌شود که خانواده هنوز اجازه‌ی دریافت پیامک داشته باشد.
            </p>
            <label className="grid gap-1 text-xs font-bold text-primary">
              دلیل ارسال دوباره
              <input
                name="reason"
                required
                minLength={3}
                maxLength={500}
                placeholder="مثلاً: خانواده پیام را دریافت نکرده است"
                className="min-h-11 rounded-xl border border-border bg-surface px-3 text-sm font-normal text-primary"
              />
            </label>
            <div className="flex items-center gap-2">
              <SubmitButton size="sm" pendingLabel="در حال ثبت…">تأیید و قرار دادن در صف</SubmitButton>
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setOpen(false)}>انصراف</button>
            </div>
            <p className="text-xs leading-6 text-muted">
              {toPersianDigits(notification.resendCount)} از {toPersianDigits(MAX_MANUAL_RESENDS)} ارسال دوباره برای این پیام استفاده شده است.
            </p>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}
