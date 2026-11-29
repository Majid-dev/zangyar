"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { RowMenu } from "@/components/ui/row-menu";
import { deleteGradeAction, deleteSubjectAction, updateGradeAction, updateSubjectAction } from "../actions";

const dialogBackdrop = "fixed inset-0 z-[70] flex items-center justify-center p-4";
const dialogPanel = "relative w-full max-w-sm overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-[0_18px_44px_rgba(23,59,87,0.18)]";

function DialogShell({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  const titleId = `dialog-${title.replace(/\s+/g, "-")}`;
  return (
    <div className={dialogBackdrop} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" aria-label="بستن" onClick={onClose} className="absolute inset-0 bg-foreground/40" />
      <div className={dialogPanel}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id={titleId} className="text-base font-black text-primary">{title}</h2>
            {subtitle ? <p className="mt-1 text-xs text-muted">{subtitle}</p> : null}
          </div>
          <button type="button" aria-label="بستن" onClick={onClose} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-sage hover:text-primary">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * The row menu for a grade, and the two dialogs behind it.
 *
 * Delete is offered only when no class is filed under the grade, and the count that
 * decides it is passed in from the list the page already read rather than guessed. The
 * service enforces the same rule independently, so this decides what is shown and not
 * what is permitted: a stale page cannot delete a grade a class has since been built on.
 */
export function GradeRowMenu({
  grade,
  classroomCount,
}: {
  grade: { id: string; code: string; name: string; sortOrder: number };
  classroomCount: number;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletable = classroomCount === 0;

  const items = [
    { label: "ویرایش", onSelect: () => setEditing(true) },
    ...(deletable
      ? [{ label: "حذف", onSelect: () => setDeleting(true), tone: "danger" as const }]
      : []),
  ];

  return (
    <>
      <RowMenu items={items} labelledBy={`اقدام‌های پایه ${grade.name}`} align="end">
        {({ open, toggle, triggerRef }) => (
          <button
            ref={triggerRef}
            type="button"
            aria-label={`اقدام‌های پایه ${grade.name}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={toggle}
            className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface text-base leading-none text-muted transition-colors hover:border-secondary/40 hover:text-primary aria-expanded:border-secondary/40 aria-expanded:text-primary"
          >
            ⋮
          </button>
        )}
      </RowMenu>

      {editing ? (
        <DialogShell title="ویرایش پایه" subtitle={`کد فعلی: ${grade.code}`} onClose={() => setEditing(false)}>
          <ActionForm action={updateGradeAction} className="mt-5 grid gap-4" onSuccess={() => setEditing(false)}>
            <input type="hidden" name="gradeId" value={grade.id} />
            <Field label="کد"><Input name="code" defaultValue={grade.code} required dir="ltr" className="text-start" /></Field>
            <Field label="نام پایه"><Input name="name" defaultValue={grade.name} required /></Field>
            <Field label="ترتیب"><Input name="sortOrder" type="number" defaultValue={String(grade.sortOrder)} dir="ltr" className="text-start" /></Field>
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
    </>
  );
}

/**
 * The row menu for a subject.
 *
 * Delete is offered only when no timetable hour teaches the subject. The count comes
 * from the page's read of the timetable, and the service counts again inside its own
 * transaction, so a schedule built between the two still refuses the delete.
 */
export function SubjectRowMenu({
  subject,
  timetableUseCount,
}: {
  subject: { id: string; code: string; name: string };
  timetableUseCount: number;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletable = timetableUseCount === 0;

  const items = [
    { label: "ویرایش", onSelect: () => setEditing(true) },
    ...(deletable
      ? [{ label: "حذف", onSelect: () => setDeleting(true), tone: "danger" as const }]
      : []),
  ];

  return (
    <>
      <RowMenu items={items} labelledBy={`اقدام‌های درس ${subject.name}`} align="end">
        {({ open, toggle, triggerRef }) => (
          <button
            ref={triggerRef}
            type="button"
            aria-label={`اقدام‌های درس ${subject.name}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={toggle}
            className="flex size-8 items-center justify-center rounded-lg border border-border bg-surface text-base leading-none text-muted transition-colors hover:border-secondary/40 hover:text-primary aria-expanded:border-secondary/40 aria-expanded:text-primary"
          >
            ⋮
          </button>
        )}
      </RowMenu>

      {editing ? (
        <DialogShell title="ویرایش درس" subtitle={`کد فعلی: ${subject.code}`} onClose={() => setEditing(false)}>
          <ActionForm action={updateSubjectAction} className="mt-5 grid gap-4" onSuccess={() => setEditing(false)}>
            <input type="hidden" name="subjectId" value={subject.id} />
            <Field label="کد"><Input name="code" defaultValue={subject.code} required dir="ltr" className="text-start" /></Field>
            <Field label="نام درس"><Input name="name" defaultValue={subject.name} required /></Field>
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
    </>
  );
}
