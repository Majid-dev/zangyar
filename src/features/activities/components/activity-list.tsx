"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { ActionForm, ConfirmSubmitButton } from "@/components/ui/action-form";
import { SearchPicker } from "@/components/ui/search-picker";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { Field } from "@/components/ui/field";
import { setActivityArchivedAction } from "@/features/activities/actions";
import { ACTIVITY_CATEGORY_CODES, ACTIVITY_CATEGORY_LABELS } from "@/features/activities/policy";
import type { ActivityListRow } from "@/features/activities/queries";
import { formatPersianDateShort } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

/** The filter bar: class, category, and a date range, all held in the URL. */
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
  const [classroomId, setClassroomId] = useState(values.classroomId ?? "");
  const [category, setCategory] = useState(values.category ?? "");
  const [fromDate, setFromDate] = useState(values.fromDate ?? "");
  const [toDate, setToDate] = useState(values.toDate ?? "");
  const [includeArchived, setIncludeArchived] = useState(Boolean(values.includeArchived));

  const anySet = Boolean(classroomId || category || fromDate || toDate || includeArchived);

  function apply() {
    const next = new URLSearchParams(searchParams.toString());
    const assign = (key: string, value: string) => {
      if (value) next.set(key, value);
      else next.delete(key);
    };
    assign("classroomId", classroomId);
    assign("category", category);
    assign("fromDate", fromDate);
    assign("toDate", toDate);
    if (includeArchived) next.set("includeArchived", "1");
    else next.delete("includeArchived");
    router.replace(`${pathname}?${next.toString()}`);
  }

  function clear() {
    setClassroomId("");
    setCategory("");
    setFromDate("");
    setToDate("");
    setIncludeArchived(false);
    const next = new URLSearchParams(searchParams.toString());
    for (const key of ["classroomId", "category", "fromDate", "toDate", "includeArchived"]) next.delete(key);
    router.replace(`${pathname}?${next.toString()}`);
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
      <Field label="کلاس">
        <SearchPicker
          label="کلاس"
          value={classroomId}
          onChange={setClassroomId}
          allLabel="همه کلاس‌ها"
          options={classroomOptions.map((option) => ({ value: option.id, label: option.name }))}
        />
      </Field>
      <Field label="دسته">
        <SearchPicker
          label="دسته"
          value={category}
          onChange={setCategory}
          allLabel="همه دسته‌ها"
          options={ACTIVITY_CATEGORY_CODES.map((code) => ({ value: code, label: ACTIVITY_CATEGORY_LABELS[code] }))}
        />
      </Field>
      <Field label="از تاریخ">
        <JalaliDatePicker
          name="fromDate"
          defaultValue={values.fromDate ?? null}
          placeholder="از تاریخ"
          onValueChange={(iso) => setFromDate(iso ?? "")}
        />
      </Field>
      <Field label="تا تاریخ">
        <JalaliDatePicker
          name="toDate"
          defaultValue={values.toDate ?? null}
          placeholder="تا تاریخ"
          onValueChange={(iso) => setToDate(iso ?? "")}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2 pb-0.5">
        <button type="button" onClick={apply} className={buttonClasses({ variant: "secondary", size: "md" })}>اعمال فیلتر</button>
        {anySet ? <button type="button" onClick={clear} className="text-xs font-bold text-muted hover:text-primary">پاک کردن</button> : null}
      </div>
      <label className="flex items-center gap-2 whitespace-nowrap text-xs font-bold text-primary sm:col-span-2 lg:col-span-5">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(event) => setIncludeArchived(event.target.checked)}
          className="size-4 accent-[color:var(--color-secondary)]"
        />
        نمایش فعالیت‌های بایگانی‌شده
      </label>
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
              <span aria-hidden="true">·</span>
              <span>{activity.academicYearName}</span>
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
