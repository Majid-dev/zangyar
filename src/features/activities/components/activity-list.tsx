"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { ActionForm, ConfirmSubmitButton } from "@/components/ui/action-form";
import { SearchPicker } from "@/components/ui/search-picker";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { setActivityArchivedAction } from "@/features/activities/actions";
import { ACTIVITY_CATEGORY_CODES, ACTIVITY_CATEGORY_LABELS } from "@/features/activities/policy";
import type { ActivityListRow } from "@/features/activities/queries";
import { formatPersianDateShort } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

/** The one grid every filter field uses, so the controls cannot drift apart. Matches the
 *  attendance page's filter bar, which is the reference for this panel's typography. */
const FIELD_CLASS = "grid min-w-0 gap-2 text-xs font-bold text-primary";

/**
 * The filter bar: class, category, and a date range, all held in the URL.
 *
 * Every control applies itself: there is no Apply button, because a filter panel is a set
 * of decisions and a button that repeats the decision back to the reader is a second step
 * for something already said. A change writes the URL with `router.replace`, so the list is
 * server-rendered for the new filter, the back button undoes the last change, and the view
 * stays linkable. Writes are skipped when the URL already says the same thing, which is
 * what keeps a re-selected value from re-fetching the list.
 *
 * On a phone the panel is collapsed by default and opens from one control, because five
 * fields above a list push the list itself off the screen — the thing the reader came for.
 * The collapsed state is presentation only; the URL still carries any applied filter, so a
 * shared link renders the narrowed list whether or not the panel is open.
 */
export function ActivityFilters({
  classroomOptions,
  values,
}: {
  classroomOptions: readonly { id: string; name: string }[];
  values: { classroomId?: string; category?: string; fromDate?: string; toDate?: string; includeArchived?: boolean };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [classroomId, setClassroomId] = useState(values.classroomId ?? "");
  const [category, setCategory] = useState(values.category ?? "");
  const [fromDate, setFromDate] = useState(values.fromDate ?? "");
  const [toDate, setToDate] = useState(values.toDate ?? "");
  const [includeArchived, setIncludeArchived] = useState(Boolean(values.includeArchived));

  const anySet = Boolean(classroomId || category || fromDate || toDate || includeArchived);
  // Closed on a phone by default. `lg` and up ignores this entirely, so a desktop reader
  // never has to open a panel that is already open.
  const [openOnMobile, setOpenOnMobile] = useState(false);

  /**
   * Writes the filters into the URL and lets the server render the narrowed list.
   *
   * `startTransition` makes the write interruptible, so typing across two fields quickly
   * leaves one navigation in flight rather than a queue of them, and a superseded render
   * cannot land after a newer one. The comparison against the current query string means a
   * value re-chosen as it already stands costs nothing.
   */
  function apply(next: { classroomId: string; category: string; fromDate: string; toDate: string; includeArchived: boolean }) {
    const params = new URLSearchParams(searchParams.toString());
    const assign = (key: string, value: string) => {
      if (value) params.set(key, value);
      else params.delete(key);
    };
    assign("classroomId", next.classroomId);
    assign("category", next.category);
    assign("fromDate", next.fromDate);
    assign("toDate", next.toDate);
    if (next.includeArchived) params.set("includeArchived", "1");
    else params.delete("includeArchived");
    if (params.toString() === searchParams.toString()) return;
    startTransition(() => router.replace(`${pathname}?${params.toString()}`, { scroll: false }));
  }

  function change(patch: Partial<{ classroomId: string; category: string; fromDate: string; toDate: string; includeArchived: boolean }>) {
    const next = {
      classroomId: patch.classroomId ?? classroomId,
      category: patch.category ?? category,
      fromDate: patch.fromDate ?? fromDate,
      toDate: patch.toDate ?? toDate,
      includeArchived: patch.includeArchived ?? includeArchived,
    };
    setClassroomId(next.classroomId);
    setCategory(next.category);
    setFromDate(next.fromDate);
    setToDate(next.toDate);
    setIncludeArchived(next.includeArchived);
    apply(next);
  }

  return (
    <div>
      {/* One compact control rather than a label and a separate button: the whole thing is
          the disclosure, so the phone spends one row on it and every part of it is a target.
          The arrow turns to point back up when the panel is open, which is the direction the
          next press moves it. */}
      <button
        type="button"
        onClick={() => setOpenOnMobile((value) => !value)}
        aria-expanded={openOnMobile}
        aria-controls="activity-filters"
        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-xs font-bold text-primary lg:hidden"
      >
        <span aria-hidden="true" className={`text-base leading-none transition-transform ${openOnMobile ? "rotate-180" : ""}`}>▾</span>
        جستجو و فیلتر
        {anySet ? (
          <span className="rounded-full bg-secondary/15 px-1.5 py-0.5 text-[0.65rem] font-bold tabular-nums text-secondary">
            {toPersianDigits([classroomId, category, fromDate, toDate].filter(Boolean).length + (includeArchived ? 1 : 0))}
          </span>
        ) : null}
      </button>

      <div id="activity-filters" className={`${openOnMobile ? "mt-3 grid" : "hidden"} gap-3 sm:grid-cols-2 xl:grid-cols-4 lg:mt-0 lg:grid`}>
        <div className={FIELD_CLASS}>
          <span>کلاس</span>
          <SearchPicker
            label="کلاس"
            value={classroomId}
            onChange={(value) => change({ classroomId: value })}
            allLabel="همه کلاس‌ها"
            options={classroomOptions.map((option) => ({ value: option.id, label: option.name }))}
          />
        </div>
        <div className={FIELD_CLASS}>
          <span>دسته</span>
          <SearchPicker
            label="دسته"
            value={category}
            onChange={(value) => change({ category: value })}
            allLabel="همه دسته‌ها"
            options={ACTIVITY_CATEGORY_CODES.map((code) => ({ value: code, label: ACTIVITY_CATEGORY_LABELS[code] }))}
          />
        </div>
        <div className={FIELD_CLASS}>
          <span>از تاریخ</span>
          <JalaliDatePicker
            name="fromDate"
            defaultValue={values.fromDate ?? null}
            placeholder="از تاریخ"
            showGregorian={false}
            onValueChange={(iso) => change({ fromDate: iso ?? "" })}
          />
        </div>
        <div className={FIELD_CLASS}>
          <span>تا تاریخ</span>
          <JalaliDatePicker
            name="toDate"
            defaultValue={values.toDate ?? null}
            placeholder="تا تاریخ"
            showGregorian={false}
            onValueChange={(iso) => change({ toDate: iso ?? "" })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 pb-0.5 sm:col-span-2 xl:col-span-4">
          {/* Immediately beside the box: the global field rule no longer reaches checkboxes,
              and the gap is one small step. The label is the target, so the words toggle it. */}
          <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs font-bold leading-none text-primary">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(event) => change({ includeArchived: event.target.checked })}
              className="m-0 size-4 shrink-0 accent-[color:var(--color-secondary)]"
            />
            <span>نمایش فعالیت‌های بایگانی‌شده</span>
          </label>
          {anySet ? (
            <button
              type="button"
              onClick={() => change({ classroomId: "", category: "", fromDate: "", toDate: "", includeArchived: false })}
              disabled={isPending}
              className="min-h-9 rounded-xl border border-border bg-surface px-3 text-xs font-bold text-primary transition-colors hover:border-secondary/40 hover:text-secondary disabled:opacity-60"
            >
              پاک کردن فیلترها
            </button>
          ) : null}
          {/* The same live line the attendance bar shows, so a slow write is visible rather
              than looking like a control that did nothing. */}
          {isPending ? <span className="text-xs font-bold text-secondary" role="status">در حال به‌روزرسانی…</span> : null}
        </div>
      </div>
    </div>
  );
}

/**
 * The activity list, as rows a reader can scan.
 *
 * The title and the class are the row; the archive control appears only where the server
 * said this reader may manage the row, so the page never offers a button whose only
 * outcome is a refusal. The confirm step exists because archiving hides the activity from
 * the operational list — reversible, but surprising if done by a stray click.
 */
export function ActivityList({ activities }: { activities: readonly ActivityListRow[] }) {
  if (activities.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-surface/60 p-8 text-center">
        <p className="text-sm font-bold text-primary">فعالیتی با این فیلتر پیدا نشد.</p>
        <p className="mt-1 text-xs leading-6 text-muted">فعالیت تازه‌ای ثبت کنید یا فیلترها را گسترده‌تر کنید.</p>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
      {activities.map((activity) => (
        <li key={activity.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/activities/${activity.id}`} className="truncate text-sm font-black text-primary hover:text-secondary">
                {activity.title}
              </Link>
              <Badge tone="info">{ACTIVITY_CATEGORY_LABELS[activity.category as keyof typeof ACTIVITY_CATEGORY_LABELS] ?? activity.category}</Badge>
              {activity.status === "ARCHIVED" ? <Badge tone="neutral">بایگانی‌شده</Badge> : null}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>{formatPersianDateShort(activity.activityDate)}</span>
              <span aria-hidden="true">·</span>
              <span>{activity.gradeName} · {activity.classroomName}</span>
              {/* The lesson is what the card is about; the academic year is the same on
                  nearly every row of a list and says less than the subject did. An activity
                  written before the lesson column existed has none, so the slot is skipped
                  rather than rendered as a stray separator or an empty chip. */}
              {activity.lessonName ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{activity.lessonName}</span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span>ثبت: {activity.creatorName}</span>
            </p>
            {activity.description ? <p className="mt-2 line-clamp-2 text-sm leading-6 text-foreground/80">{activity.description}</p> : null}
          </div>
          <div className="flex items-center gap-2 sm:justify-end">
            <Link href={`/activities/${activity.id}`} className={buttonClasses({ variant: "ghost", size: "sm" })}>جزئیات</Link>
            {activity.canManage ? (
              <ActionForm action={setActivityArchivedAction} className="inline-flex items-center">
                <input type="hidden" name="classActivityId" value={activity.id} />
                <input type="hidden" name="archived" value={activity.status === "ARCHIVED" ? "false" : "true"} />
                {activity.status === "ARCHIVED" ? (
                  <ConfirmSubmitButton variant="secondary" confirmLabel="بازگردانی" question="این فعالیت دوباره در فهرست فعال دیده می‌شود.">
                    بازگردانی
                  </ConfirmSubmitButton>
                ) : (
                  <ConfirmSubmitButton variant="danger" confirmLabel="بایگانی" question="فعالیت از فهرست فعال حذف می‌شود؛ سوابقش می‌ماند.">
                    بایگانی
                  </ConfirmSubmitButton>
                )}
              </ActionForm>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A short line stating how many activities the filters matched. */
export function ActivityCount({ count, archived }: { count: number; archived: number }) {
  return (
    <p className="text-xs text-muted" aria-live="polite">
      {toPersianDigits(count)} فعالیت
      {archived > 0 ? ` · ${toPersianDigits(archived)} بایگانی‌شده` : ""}
    </p>
  );
}
