import Link from "next/link";
import { notFound } from "next/navigation";

import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { requirePageAccess } from "@/features/shell/route-access";
import {
  ATTEMPT_STATUS_LABELS,
  NOTIFICATION_CANCEL_REASON_LABELS,
  NOTIFICATION_EVENT_LABELS,
  NOTIFICATION_STATUS_LABELS,
} from "@/features/notifications/notification-labels";
import { getNotificationDetailForContext } from "@/features/notifications/queries";
import { ResendNotificationControl } from "@/features/notifications/components/resend-control";
import { maskedMobile } from "@/features/notifications/notification-labels";
import { formatPersianDateShort } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

/**
 * One notification, explained.
 *
 * The page answers three questions in the order an administrator asks them: what this
 * message is and who it was for; what happened to it, attempt by attempt; and why — the
 * cancellation reason or the audit events, including who asked for a re-send.
 *
 * The distinction the page is most careful about is between *accepted by the provider* and
 * *delivered to a handset*. The provider reports only the first, so the status says
 * "پذیرفته‌شده توسط سرویس" and the attempt list says "پذیرفته شد" — never "رسید" or
 * "تحویل شد". An administrator who needs the second answer needs a delivery receipt the
 * integration does not have.
 *
 * Reading is a plain tenant-scoped read: no worker is nudged, no status is touched, and a
 * page load cannot turn into a delivery.
 */
export default async function NotificationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requirePageAccess(["SCHOOL_ADMIN"]);
  if (access.blocked) return access.blocked;

  const { id } = await params;
  const detail = await getNotificationDetailForContext(access.context, id);
  // A notification from another school resolves to nothing here, which is the same answer
  // as a missing id — the page never confirms that an id exists somewhere else.
  if (!detail) notFound();

  const { notification, attempts, original, resends, auditEvents } = detail;
  const inFlight = notification.status === "PENDING" || notification.status === "PROCESSING";

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[
          { label: "داشبورد", href: "/dashboard" },
          { label: "اطلاع‌رسانی", href: "/notifications" },
          { label: "سابقه ارسال", href: "/notifications/history" },
          { label: "جزئیات پیام" },
        ]}
        title={notification.studentName ?? "پیام بدون دانش‌آموز"}
        description={`${NOTIFICATION_EVENT_LABELS[notification.eventType]}${notification.classroomName ? ` · ${notification.classroomName}` : ""}${notification.eventDate ? ` · ${formatPersianDateShort(notification.eventDate)}` : ""}`}
        action={<BackLink href="/notifications/history">بازگشت به سابقه‌ی ارسال</BackLink>}
      />

      {/* The facts, as a quiet definition list rather than cards: this is one record, and
          boxes around each field would give them all the same weight as the message. */}
      <section className="mt-6 grid gap-x-12 gap-y-4 border-y border-border py-5 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-xs text-muted">وضعیت</dt>
          <dd className="mt-1">
            <Badge tone={notification.status === "SENT" ? "success" : notification.status === "FAILED" ? "danger" : notification.status === "PROCESSING" ? "warning" : "neutral"}>
              {NOTIFICATION_STATUS_LABELS[notification.status]}
            </Badge>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">گیرنده</dt>
          <dd dir="ltr" className="mt-1 text-sm font-bold text-primary">{maskedMobile(notification.recipientMobile)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">شماره‌ی دانش‌آموزی</dt>
          <dd className="mt-1 text-sm font-bold text-primary">{notification.studentNumber ? toPersianDigits(notification.studentNumber) : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">زمان ایجاد</dt>
          <dd className="mt-1 text-sm font-bold text-primary">{formatPersianDateShort(notification.createdAt.toISOString().slice(0, 10))}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">تعداد تلاش</dt>
          <dd className="mt-1 text-sm font-bold text-primary">{toPersianDigits(notification.attemptCount)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">تلاش بعدی</dt>
          <dd className="mt-1 text-sm font-bold text-primary">
            {!inFlight ? "—" : notification.attemptCount === 0 ? "به‌زودی" : formatPersianDateShort(notification.nextAttemptAt.toISOString().slice(0, 10))}
          </dd>
        </div>
      </section>

      {notification.cancelReason ? (
        <p className="mt-4 rounded-xl border border-warning/30 bg-warning/8 px-4 py-3 text-sm leading-7 text-primary">
          <span className="font-bold">این پیام ارسال نشد: </span>
          {NOTIFICATION_CANCEL_REASON_LABELS[notification.cancelReason] ?? notification.cancelReason}
        </p>
      ) : null}

      <section aria-labelledby="message-body" className="mt-8">
        <h2 id="message-body" className="text-sm font-black text-primary">متن پیام</h2>
        <p className="mt-2 max-w-prose text-sm leading-8 text-primary" dir="rtl">{notification.message}</p>
      </section>

      <section aria-labelledby="attempt-history" className="mt-8 border-t border-border pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="attempt-history" className="text-sm font-black text-primary">تاریخچه‌ی تلاش‌ها</h2>
          <p className="text-xs text-muted">«پذیرفته شد» یعنی سرویس پیامک آن را تحویل گرفته است، نه اینکه به گوشی رسیده باشد.</p>
        </div>

        {attempts.length === 0 ? (
          <p className="mt-3 max-w-prose text-sm leading-7 text-muted">
            برای این پیام هنوز هیچ تماسی با سرویس پیامک انجام نشده است. لغو یا انتظار در صف، تلاشی مصرف نمی‌کند.
          </p>
        ) : (
          <ol className="mt-3 divide-y divide-border border-y border-border">
            {attempts.map((attempt) => (
              <li key={attempt.id} className="grid gap-2 py-3 sm:grid-cols-[6rem_minmax(0,1fr)_10rem] sm:items-baseline sm:gap-6">
                <span className="text-xs font-bold text-primary">تلاش {toPersianDigits(attempt.attemptNumber)}</span>
                <div className="min-w-0 text-xs leading-6 text-muted">
                  <span className="font-bold text-primary">{ATTEMPT_STATUS_LABELS[attempt.status]}</span>
                  <span className="mx-1">·</span>
                  <span dir="ltr">{attempt.provider}</span>
                  {attempt.providerMessageId ? <span dir="ltr" className="ms-2 text-[11px]">{attempt.providerMessageId}</span> : null}
                  {attempt.errorCategory ? <span className="ms-2">خطا: <span dir="ltr">{attempt.errorCategory}</span></span> : null}
                </div>
                <span className="text-xs text-muted sm:text-end">{formatPersianDateShort(attempt.attemptedAt.toISOString().slice(0, 10))}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="notification-relations" className="mt-8 border-t border-border pt-6">
        <h2 id="notification-relations" className="text-sm font-black text-primary">ارسال دوباره</h2>

        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-xs text-muted">وضعیت ارسال دوباره</p>
            <p className="mt-1 text-sm leading-7 text-primary">
              {inFlight
                ? "این پیام هنوز در صف است و ارسال دوباره لازم نیست."
                : notification.resendCount >= 2
                  ? "سقف دو ارسال دوباره برای این پیام استفاده شده است."
                  : `${toPersianDigits(notification.resendCount)} از ۲ ارسال دوباره استفاده شده است.`}
            </p>
            {original ? (
              <p className="mt-2 text-xs leading-6 text-muted">
                این پیام خودش یک ارسال دوباره است.
                <Link href={`/notifications/${original.id}`} className="ms-1 font-bold text-primary underline-offset-4 hover:underline">مشاهده‌ی پیام اصلی</Link>
              </p>
            ) : null}
            {!inFlight && notification.resendCount < 2 ? (
              <div className="mt-3">
                <ResendNotificationControl
                  notification={{
                    id: notification.id,
                    eventType: notification.eventType,
                    status: notification.status,
                    message: notification.message,
                    recipientMobile: notification.recipientMobile,
                    createdAt: notification.createdAt,
                    resendCount: notification.resendCount,
                  }}
                />
              </div>
            ) : null}
          </div>

          <div>
            <p className="text-xs text-muted">ارسال‌های دوباره‌ی این پیام</p>
            {resends.length === 0 ? (
              <p className="mt-1 text-sm text-muted">—</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {resends.map((resend) => (
                  <li key={resend.id}>
                    <Link href={`/notifications/${resend.id}`} className="font-bold text-primary underline-offset-4 hover:underline">
                      {NOTIFICATION_STATUS_LABELS[resend.status]}
                    </Link>
                    <span className="ms-2 text-xs text-muted">{formatPersianDateShort(resend.createdAt.toISOString().slice(0, 10))}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section aria-labelledby="audit-events" className="mt-8 border-t border-border pt-6">
        <h2 id="audit-events" className="text-sm font-black text-primary">رویدادهای ثبت‌شده</h2>
        {auditEvents.length === 0 ? (
          <p className="mt-2 text-sm leading-7 text-muted">رویداد ثبت‌شده‌ای برای این پیام وجود ندارد.</p>
        ) : (
          <ol className="mt-3 divide-y divide-border border-y border-border">
            {auditEvents.map((event) => (
              <li key={event.id} className="grid gap-2 py-3 sm:grid-cols-[10rem_minmax(0,1fr)_9rem] sm:items-baseline sm:gap-6">
                <span className="text-xs font-bold text-primary">
                  {event.action === "NOTIFICATION_RESENT" ? "درخواست ارسال دوباره"
                    : event.action === "NOTIFICATION_CANCELLED" ? "لغو ارسال"
                      : event.action === "NOTIFICATION_FAILED" ? "شکست ارسال"
                        : event.action}
                </span>
                <span className="min-w-0 text-xs leading-6 text-muted">
                  {event.systemActor ? "توسط پردازشگر پیام‌ها" : "توسط کاربر مدرسه"}
                  {typeof event.metadata?.reason === "string" ? <span> · {event.metadata.reason}</span> : null}
                </span>
                <span className="text-xs text-muted sm:text-end">{formatPersianDateShort(event.occurredAt.toISOString().slice(0, 10))}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </AppPage>
  );
}
