"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { deleteGradeAction, deleteSubjectAction, updateGradeAction, updateSubjectAction } from "../actions";

/**
 * The actions for a grade row, as buttons in the row.
 *
 * These were behind a three-dot menu and are not any more, and the reason is the column
 * they live in: a catalogue table is short, its rows are dense, and one menu per row
 * turns two visible verbs into a gesture the administrator has to know about. A grade's
 * delete is already gated on having no classes under it, so what remains is at most two
 * small buttons, which is narrower than the menu trigger plus its own label.
 *
 * The styling is the menu's, kept deliberately: `ghost` and `danger` at `sm` size are
 * exactly what the entries inside the dropdown were, so the change moves the actions out
 * from behind the trigger without changing what they look like or what they do.
 */
export function GradeRowActions({
  grade,
  classroomCount,
}: {
  grade: { id: string; code: string; name: string; sortOrder: number };
  classroomCount: number;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletable = classroomCount === 0;

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <button type="button" onClick={() => setEditing(true)} className={buttonClasses({ size: "sm", variant: "ghost" })}>
        ویرایش
      </button>
      {/* Omitted rather than shown-and-refused: a class carries its grade, so a grade a
          class names cannot be deleted, and the service counts again inside its own
          transaction so a stale page cannot slip one through. */}
      {deletable ? (
        <button
          type="button"
          onClick={() => setDeleting(true)}
          className={buttonClasses({ size: "sm", variant: "danger", className: "border-transparent bg-transparent" })}
        >
          حذف
        </button>
      ) : null}

      {editing ? (
        <DialogShell title="ویرایش پایه" subtitle={`کد فعلی: ${grade.code}`} onClose={() => setEditing(false)}>
          <ActionForm action={updateGradeAction} className="mt-5 grid gap-4" onSuccess={() => setEditing(false)}>
            <input type="hidden" name="gradeId" value={grade.id} />
            <Field label="کد" name="code"><Input name="code" defaultValue={grade.code} required dir="ltr" className="text-start" /></Field>
            <Field label="نام پایه" name="name"><Input name="name" defaultValue={grade.name} required /></Field>
            <Field label="ترتیب" name="sortOrder"><Input name="sortOrder" type="number" defaultValue={String(grade.sortOrder)} dir="ltr" className="text-start" /></Field>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setEditing(false)}>انصراف</button>
              <SubmitButton size="sm" pendingLabel="در حال ذخیره…">ذخیره تغییرات</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}

      {deleting ? (
        <DialogShell title="حذف پایه" onClose={() => setDeleting(false)}>
          <p className="mt-3 text-sm font-bold leading-6 text-primary">آیا از حذف پایه «{grade.name}» اطمینان دارید؟</p>
          <p className="mt-4 rounded-xl border border-danger/25 bg-danger/8 p-3 text-xs leading-6 text-primary" role="status">
            این پایه برای همیشه حذف می‌شود و قابل بازگشت نیست. چون هیچ کلاسی روی این پایه ساخته نشده است، حذف آن کلاسی را از بین نمی‌برد.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setDeleting(false)}>انصراف</button>
            <ActionForm action={deleteGradeAction} onSuccess={() => setDeleting(false)}>
              <input type="hidden" name="gradeId" value={grade.id} />
              <SubmitButton size="sm" variant="danger" pendingLabel="در حال حذف…">حذف پایه</SubmitButton>
            </ActionForm>
          </div>
        </DialogShell>
      ) : null}
    </div>
  );
}

/**
 * The actions for a subject row, as buttons in the row.
 *
 * The counterpart of `GradeRowActions`, differing only in the rule that gates the
 * delete — a subject is held back by the timetable rather than by classes — and in the
 * dialog's wording. The gate is enforced by the service on a fresh count inside its own
 * transaction, so this decides what is offered and never what is permitted.
 */
export function SubjectRowActions({
  subject,
  timetableUseCount,
}: {
  subject: { id: string; code: string; name: string };
  timetableUseCount: number;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletable = timetableUseCount === 0;

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <button type="button" onClick={() => setEditing(true)} className={buttonClasses({ size: "sm", variant: "ghost" })}>
        ویرایش
      </button>
      {deletable ? (
        <button
          type="button"
          onClick={() => setDeleting(true)}
          className={buttonClasses({ size: "sm", variant: "danger", className: "border-transparent bg-transparent" })}
        >
          حذف
        </button>
      ) : null}

      {editing ? (
        <DialogShell title="ویرایش درس" subtitle={`کد فعلی: ${subject.code}`} onClose={() => setEditing(false)}>
          <ActionForm action={updateSubjectAction} className="mt-5 grid gap-4" onSuccess={() => setEditing(false)}>
            <input type="hidden" name="subjectId" value={subject.id} />
            <Field label="کد" name="code"><Input name="code" defaultValue={subject.code} required dir="ltr" className="text-start" /></Field>
            <Field label="نام درس" name="name"><Input name="name" defaultValue={subject.name} required /></Field>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setEditing(false)}>انصراف</button>
              <SubmitButton size="sm" pendingLabel="در حال ذخیره…">ذخیره تغییرات</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}

      {deleting ? (
        <DialogShell title="حذف درس" onClose={() => setDeleting(false)}>
          <p className="mt-3 text-sm font-bold leading-6 text-primary">آیا از حذف درس «{subject.name}» اطمینان دارید؟</p>
          <p className="mt-4 rounded-xl border border-danger/25 bg-danger/8 p-3 text-xs leading-6 text-primary" role="status">
            این درس برای همیشه حذف می‌شود و قابل بازگشت نیست. چون در هیچ برنامه هفتگی استفاده نشده است، حذف آن برنامه‌ای را از بین نمی‌برد.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setDeleting(false)}>انصراف</button>
            <ActionForm action={deleteSubjectAction} onSuccess={() => setDeleting(false)}>
              <input type="hidden" name="subjectId" value={subject.id} />
              <SubmitButton size="sm" variant="danger" pendingLabel="در حال حذف…">حذف درس</SubmitButton>
            </ActionForm>
          </div>
        </DialogShell>
      ) : null}
    </div>
  );
}
