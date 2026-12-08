"use client";

import { useState, useTransition } from "react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { SearchPicker } from "@/components/ui/search-picker";
import {
  NOTIFICATION_EVENT_LABELS,
  NOTIFICATION_STATUS_LABELS,
  maskedMobile,
} from "@/features/notifications/notification-labels";
import type { NotificationListRow } from "@/features/notifications/queries";
import { ResendNotificationControl } from "@/features/notifications/components/resend-control";
import { formatPersianDateShort } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const FIELD_CLASS = "grid min-w-0 gap-2 text-xs font-bold text-primary";

const STATUS_TONES: Record<NotificationListRow["status"], "success" | "warning" | "neutral" | "danger"> = {
  PENDING: "neutral",
  PROCESSING: "warning",
  SENT: "success",
  FAILED: "danger",
  CANCELLED: "neutral",
};

/**
 * The notification filters, held in the URL.
 *
 * Same shape as the activities and reports bars: every control applies itself, a change
 * writes the query string, and the list is server-rendered for the new filter. The page is
 * reset whenever a filter moves, because page 4 of a narrower result is not a place the
 * reader asked to be.
 *
 * Collapsed on a phone by default and open from one control — six fields above a list push
 * the list itself off the screen. The applied filters still live in the URL, so a shared
 * link renders the narrowed list whether or not the panel is open.
 */
export function NotificationFilters({
  classrooms,
  students,
  values,
}: {
  classrooms: readonly { id: string; name: string }[];
  students: readonly { id: string; firstName: string; lastName: string }[];
  values: {
    status?: string;
    eventType?: string;
    classroomId?: string;
    studentId?: string;
    fromDate?: string;
    toDate?: string;
  };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [openOnMobile, setOpenOnMobile] = useState(false);

  const anySet = Boolean(values.status || values.eventType || values.classroomId || values.studentId || values.fromDate || values.toDate);

  function apply(key: string, value: string | undefined) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    // Choosing a class restricts the student list, so a student chosen under another class
    // no longer names anything the reader can see.
    if (key === "classroomId") params.delete("studentId");
    params.delete("page");
    const next = params.toString();
    if (next === searchParams.toString()) return;
    startTransition(() => router.replace(next ? `${pathname}?${next}` : pathname));
  }

  const body = (
    <div className={`grid gap-3 sm:grid-cols-2 lg:grid-cols-3 ${isPending ? "opacity-70" : ""}`}>
      <label className={FIELD_CLASS}>
        وضعیت
        <SearchPicker
          label="وضعیت"
          value={values.status ?? ""}
          onChange={(value) => apply("status", value)}
          allLabel="همه وضعیت‌ها"
          options={(Object.keys(NOTIFICATION_STATUS_LABELS) as (keyof typeof NOTIFICATION_STATUS_LABELS)[])
            .map((status) => ({ value: status, label: NOTIFICATION_STATUS_LABELS[status] }))}
        />
      </label>
      <label className={FIELD_CLASS}>
        نوع رویداد
        <SearchPicker
          label="نوع رویداد"
          value={values.eventType ?? ""}
          onChange={(value) => apply("eventType", value)}
          allLabel="همه رویدادها"
          options={(Object.keys(NOTIFICATION_EVENT_LABELS) as (keyof typeof NOTIFICATION_EVENT_LABELS)[])
            .map((event) => ({ value: event, label: NOTIFICATION_EVENT_LABELS[event] }))}
        />
      </label>
      <label className={FIELD_CLASS}>
        کلاس
        <SearchPicker
          label="کلاس"
          value={values.classroomId ?? ""}
          onChange={(value) => apply("classroomId", value)}
          allLabel="همه کلاس‌ها"
          options={classrooms.map((row) => ({ value: row.id, label: row.name }))}
        />
      </label>
      <label className={FIELD_CLASS}>
        دانش‌آموز
        <SearchPicker
          label="دانش‌آموز"
          value={values.studentId ?? ""}
          onChange={(value) => apply("studentId", value)}
          allLabel="همه دانش‌آموزان"
          options={students.map((row) => ({ value: row.id, label: `${row.firstName} ${row.lastName}` }))}
        />
      </label>
      <label className={FIELD_CLASS}>
        از تاریخ
        <JalaliDatePicker name="fromDate" defaultValue={values.fromDate} onValueChange={(iso) => apply("fromDate", iso ?? undefined)} />
      </label>
      <label className={FIELD_CLASS}>
        تا تاریخ
        <JalaliDatePicker name="toDate" defaultValue={values.toDate} onValueChange={(iso) => apply("toDate", iso ?? undefined)} />
      </label>
    </div>
  );

  return (
    <div>
      <div className="flex items-center justify-between gap-3 lg:hidden">
        <button type="button" onClick={() => setOpenOnMobile((open) => !open)} className={buttonClasses({ size: "sm", variant: "ghost" })}>
          {openOnMobile ? "بستن فیلترها" : anySet ? "فیلترها (فعال)" : "فیلترها"}
        </button>
        {anySet ? (
          <button type="button" onClick={() => startTransition(() => router.replace(pathname))} className="text-xs font-bold text-muted hover:text-primary">
            پاک کردن
          </button>
        ) : null}
      </div>
      <div className={`${openOnMobile ? "mt-3 block" : "hidden"} lg:block lg:mt-0`}>{body}</div>
    </div>
  );
}

/**
 * The delivery list.
 *
 * One row per notification, newest first. The student name and number identify whose family
 * was written to; the event date is the day the delivery window is measured against; the
 * status and attempt count say what happened — and deliberately do not say "delivered",
 * because the provider only ever reports that it accepted the message.
 *
 * The row links to its own page rather than expanding in place: an attempt history and its
 * audit events are a page's worth of detail, and inline expansion would make a list of
 * twenty-five rows unreadable.
 */
export function NotificationList({
  rows,
  emptyMessage,
}: {
  rows: readonly NotificationListRow[];
  emptyMessage: string;
}) {
  if (rows.length === 0) {
    return <p className="mt-4 max-w-prose text-sm leading-7 text-muted">{emptyMessage}</p>;
  }

  return (
    <ol className="mt-4 divide-y divide-border border-y border-border">
      {rows.map((row) => (
        <li key={row.id} className="grid gap-3 py-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] lg:items-center lg:gap-6">
          <div className="min-w-0">
            <Link href={`/notifications/${row.id}`} className="text-sm font-bold text-primary underline-offset-4 hover:underline">
              {row.studentName ?? "دانش‌آموز نامشخص"}
              {row.studentNumber ? <span dir="ltr" className="ms-2 text-xs font-normal text-muted">{toPersianDigits(row.studentNumber)}</span> : null}
            </Link>
            <p className="mt-1 truncate text-xs leading-6 text-muted">
              {NOTIFICATION_EVENT_LABELS[row.eventType]}
              {row.classroomName ? <span> · {row.classroomName}</span> : null}
              {row.eventDate ? <span> · {formatPersianDateShort(row.eventDate)}</span> : null}
              {row.resendOfId ? <span className="ms-2 font-bold text-primary">ارسال دوباره</span> : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <Badge tone={STATUS_TONES[row.status]}>{NOTIFICATION_STATUS_LABELS[row.status]}</Badge>
            <span>{toPersianDigits(row.attemptCount)} تلاش</span>
            <span dir="ltr">{maskedMobile(row.recipientMobile)}</span>
            {row.status === "PENDING" && row.attemptCount > 0 ? (
              <span>بعدی: {formatPersianDateShort(row.nextAttemptAt.toISOString().slice(0, 10))}</span>
            ) : null}
          </div>

          <div className="flex items-center justify-end">
            <ResendNotificationControl
              notification={{
                id: row.id,
                eventType: row.eventType,
                status: row.status,
                message: row.message,
                recipientMobile: row.recipientMobile,
                createdAt: row.createdAt,
                resendCount: row.resendCount,
              }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The pager: one line, links rather than buttons, so the page is still a URL. */
export function NotificationPagination({ page, total, perPage }: { page: number; total: number; perPage: number }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (pages <= 1) return null;

  function href(nextPage: number) {
    const params = new URLSearchParams(searchParams.toString());
    if (nextPage > 1) params.set("page", String(nextPage));
    else params.delete("page");
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  }

  return (
    <nav aria-label="صفحه‌ها" className="mt-5 flex items-center justify-between gap-3 text-xs">
      <span className="text-muted">
        صفحه‌ی {toPersianDigits(page)} از {toPersianDigits(pages)} · {toPersianDigits(total)} پیام
      </span>
      <div className="flex items-center gap-2">
        {page > 1 ? <Link href={href(page - 1)} className={buttonClasses({ size: "sm", variant: "ghost" })}>قبلی</Link> : null}
        {page < pages ? <Link href={href(page + 1)} className={buttonClasses({ size: "sm", variant: "ghost" })}>بعدی</Link> : null}
      </div>
    </nav>
  );
}
