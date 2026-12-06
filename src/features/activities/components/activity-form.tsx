"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Textarea } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { createClassActivityAction, updateClassActivityAction } from "@/features/activities/actions";
import { ACTIVITY_CATEGORY_CODES, ACTIVITY_CATEGORY_LABELS } from "@/features/activities/policy";

export type ActivityClassroomOption = { id: string; name: string; code: string; academicYearId: string; gradeName: string; yearStartDate: string };

/** One lesson the teacher's timetable assigns, carrying the class it belongs to. */
export type ActivityLessonOption = { subjectId: string; subjectName: string; classroomId: string };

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
 *
 * The lesson picker offers the subjects this teacher's own timetable assigns to the chosen
 * class, so it cannot propose a lesson the service would refuse. Changing the class clears
 * the chosen lesson rather than silently keeping a subject the new class may not be taught
 * — a stale lesson left in the form is exactly the mismatch the server refuses.
 */
export function ActivityForm({
  mode,
  classroomOptions,
  lessonOptions,
  defaultDate,
  minDate,
  maxDate,
  activity,
  onSuccess,
  onClose,
}: {
  mode: "create" | "edit";
  classroomOptions: readonly ActivityClassroomOption[];
  lessonOptions: readonly ActivityLessonOption[];
  defaultDate: string;
  minDate: string;
  maxDate: string;
  activity?: {
    id: string;
    classroomId: string;
    subjectId: string | null;
    activityDate: string;
    category: string;
    title: string;
    description: string | null;
  };
  onSuccess?: () => void;
  /** Dismissing the create form. The edit form is inline, so it passes none. */
  onClose?: () => void;
}) {
  const categoryOptions = ACTIVITY_CATEGORY_CODES.map((code) => ({ value: code, label: ACTIVITY_CATEGORY_LABELS[code] }));
  // The picker's lower bound follows the chosen class's academic year, because that is the
  // year the activity will be filed under — the choice is what makes the term knowable
  // before the server has answered. It is a hint for the operator, never the rule: the
  // service re-reads the year from the classroom row and refuses outside it.
  const [classroomId, setClassroomId] = useState(activity?.classroomId ?? "");
  const [subjectId, setSubjectId] = useState(activity?.subjectId ?? "");
  const chosenYearStart = classroomOptions.find((option) => option.id === classroomId)?.yearStartDate;
  const pickerMin = chosenYearStart && chosenYearStart > minDate ? chosenYearStart : minDate;

  // The lessons this class offers, keyed by the class the teacher chose. On an edit the
  // class is fixed, so the list is simply that class's.
  const lessonsForClass = lessonOptions.filter((lesson) => lesson.classroomId === classroomId);
  const lessonChoices = lessonsForClass.map((lesson) => ({ value: lesson.subjectId, label: lesson.subjectName }));

  function chooseClassroom(next: string) {
    setClassroomId(next);
    // A lesson belongs to one class; carrying it across a class change would offer a
    // subject the new class may not be taught.
    if (next !== classroomId) setSubjectId("");
  }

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
            onChange={chooseClassroom}
            required
            options={classroomOptions.map((option) => ({ value: option.id, label: `${option.gradeName} · ${option.name} (${option.code})` }))}
          />
        </Field>
      ) : null}

      <Field label="درس" name="subjectId" hint="از برنامه‌ی هفتگی شما برای این کلاس">
        {classroomId && lessonChoices.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-3 text-xs leading-6 text-muted">
            برای این کلاس در برنامه‌ی هفتگی شما درسی ثبت نشده است؛ ابتدا با مدیر مدرسه ساعت‌های خود را مشخص کنید.
          </p>
        ) : (
          <SearchPicker
            label="درس"
            name="subjectId"
            value={subjectId}
            onChange={setSubjectId}
            required
            disabled={!classroomId}
            allLabel={classroomId ? "انتخاب درس" : "ابتدا کلاس را انتخاب کنید"}
            options={lessonChoices}
          />
        )}
      </Field>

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

      {/* Submit and, on a phone, Close sit side by side on one row: the form is a
          disclosure rather than a page, and reaching the button that dismisses it should not
          mean scrolling past the whole form. Desktop keeps the form's own close control
          under the fields, where there is room for a quiet text link. */}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white">
          {mode === "create" ? "ثبت فعالیت" : "ذخیره تغییرات"}
        </SubmitButton>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-bold text-primary lg:hidden"
          >
            بستن
          </button>
        ) : null}
      </div>
    </ActionForm>
  );
}
