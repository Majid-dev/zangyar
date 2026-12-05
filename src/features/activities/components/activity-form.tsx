"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Textarea } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { createClassActivityAction, updateClassActivityAction } from "@/features/activities/actions";
import { ACTIVITY_CATEGORY_CODES, ACTIVITY_CATEGORY_LABELS } from "@/features/activities/policy";

export type ActivityClassroomOption = { id: string; name: string; code: string; academicYearId: string; gradeName: string; yearStartDate: string };

/**
 * The activity form, for creating and for editing.
 *
 * One component rather than two, because the fields are the same and the difference — a
 * hidden target, the title, and which action runs — is small enough that two copies would
 * drift the moment one gained a field. The category list is read from the vocabulary
 * module rather than written here, so the picker and the server schema cannot disagree
 * about which values exist.
 *
 * The classroom is fixed on an edit: the picker is rendered only when creating, and the
 * edit path carries the existing classroom as a hidden field so the schema still sees the
 * value it pins. The service refuses a move regardless, which is why this is a
 * convenience rather than the guard.
 *
 * The date window is the year's start through today, passed in from the server — the
 * picker enforces it for the operator, and the service enforces it again, because a
 * browser is never the boundary.
 *
 * The date sits above the category, each on its own full-width row. A Jalali date is a
 * `۱۴۰۵/۰۹/۱۴` segment plus a calendar popover, and sharing a row with a second control on
 * a phone clipped it; the order also follows the form's own logic, because the date is what
 * bounds the choice of category's year.
 */
export function ActivityForm({
  mode,
  classroomOptions,
  defaultDate,
  minDate,
  maxDate,
  activity,
  onSuccess,
}: {
  mode: "create" | "edit";
  classroomOptions: readonly ActivityClassroomOption[];
  defaultDate: string;
  minDate: string;
  maxDate: string;
  activity?: {
    id: string;
    classroomId: string;
    activityDate: string;
    category: string;
    title: string;
    description: string | null;
  };
  onSuccess?: () => void;
}) {
  const categoryOptions = ACTIVITY_CATEGORY_CODES.map((code) => ({ value: code, label: ACTIVITY_CATEGORY_LABELS[code] }));
  // The picker's lower bound follows the chosen class's academic year, because that is the
  // year the activity will be filed under — the choice is what makes the term knowable
  // before the server has answered. It is a hint for the operator, never the rule: the
  // service re-reads the year from the classroom row and refuses outside it.
  const [classroomId, setClassroomId] = useState("");
  const chosenYearStart = classroomOptions.find((option) => option.id === classroomId)?.yearStartDate;
  const pickerMin = chosenYearStart && chosenYearStart > minDate ? chosenYearStart : minDate;

  return (
    <ActionForm
      action={mode === "create" ? createClassActivityAction : updateClassActivityAction}
      className="grid gap-4"
      onSuccess={onSuccess}
    >
      {activity ? <input type="hidden" name="classActivityId" value={activity.id} /> : null}
      {activity ? <input type="hidden" name="classroomId" value={activity.classroomId} /> : null}

      {mode === "create" ? (
        <Field label="کلاس" name="classroomId" hint="فقط کلاس‌هایی که دسترسی دارید">
          <SearchPicker
            label="کلاس"
            name="classroomId"
            value={classroomId}
            onChange={setClassroomId}
            required
            options={classroomOptions.map((option) => ({ value: option.id, label: `${option.gradeName} · ${option.name} (${option.code})` }))}
          />
        </Field>
      ) : null}

      <Field label="تاریخ فعالیت" name="activityDate" hint="امروز یا پیش‌تر">
        <JalaliDatePicker
          name="activityDate"
          defaultValue={activity?.activityDate ?? defaultDate}
          min={pickerMin}
          max={maxDate}
          required
        />
      </Field>

      <Field label="دسته" name="category" hint="نحوه‌ی ثبت نتیجه را تعیین می‌کند">
        <SearchPicker
          label="دسته فعالیت"
          name="category"
          defaultValue={activity?.category ?? "GROUP_WORK"}
          required
          options={categoryOptions}
        />
      </Field>

      <Field label="عنوان" name="title">
        <Input name="title" defaultValue={activity?.title ?? ""} maxLength={160} required placeholder="مثلاً تمرین صفحه ۴۲" />
      </Field>

      <Field label="توضیحات" name="description" hint="اختیاری">
        <Textarea name="description" defaultValue={activity?.description ?? ""} maxLength={2000} rows={3} placeholder="شرح کوتاه فعالیت یا نکته‌ای که باید بماند" />
      </Field>

      <div>
        <SubmitButton className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white">
          {mode === "create" ? "ثبت فعالیت" : "ذخیره تغییرات"}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
