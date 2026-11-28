"use client";

import { useEffect, useRef, useState } from "react";

import { buttonClasses } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { archiveClassroomAction, deleteClassroomAction, updateClassroomAction } from "../actions";

const dialogBackdrop = "fixed inset-0 z-50 flex items-center justify-center p-4";
const dialogPanel = "relative w-full overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-[0_18px_44px_rgba(23,59,87,0.18)]";

/**
 * The row's actions, behind one menu.
 *
 * A class row is mostly data, and four separate buttons per row made the actions the
 * loudest thing in the table — so they collapse into a single trigger and the row's
 * width goes to the columns. The menu is ordered by how far-reaching each action is:
 * the two ways into the class's data, then the two that change the class itself.
 *
 * Delete is offered only where the server would accept it. A class with students or
 * with a register against it cannot be deleted — that history is what the school sends
 * home — so the entry is left out entirely rather than shown and refused, and
 * "بایگانی" takes its place for those rows, because a class that cannot be erased can
 * still be retired. The rule is enforced on the server as well: this decides what is
 * offered, not what is permitted.
 */
export function ClassroomRowMenu({
  classroom,
  grades,
  academicYearName,
  enrolledCount,
  timetableHourCount,
}: {
  classroom: { id: string; name: string; code: string; gradeId: string; capacity: number | null; academicYearId: string };
  grades: { id: string; name: string }[];
  academicYearName: string;
  enrolledCount: number;
  timetableHourCount: number;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState(false);

  // A menu that stays open after the user looks away is a menu covering the next row,
  // so any click outside it or any Escape closes it.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const deletable = enrolledCount === 0;

  function choose(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div ref={containerRef} className="relative flex justify-end">
      <button
        type="button"
        aria-label={`اقدام‌های کلاس ${classroom.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex size-9 items-center justify-center rounded-xl border border-border bg-surface text-lg leading-none text-muted transition-colors hover:border-secondary/40 hover:text-primary aria-expanded:border-secondary/40 aria-expanded:text-primary"
      >
        ⋮
      </button>

      {open ? (
        <div role="menu" className="absolute end-0 top-full z-30 mt-1 w-52 overflow-hidden rounded-xl border border-border bg-surface p-1 shadow-[0_18px_44px_rgba(23,59,87,0.18)]">
          <a role="menuitem" href={`/academics/timetable?classroomId=${classroom.id}&academicYearId=${classroom.academicYearId}`} className="block rounded-lg px-3 py-2 text-start text-xs font-bold text-primary transition hover:bg-sage/60">
            {timetableHourCount === 0 ? "تخصیص دبیران" : "برنامه هفتگی"}
          </a>
          <a role="menuitem" href={`/students?classroomId=${classroom.id}&academicYearId=${classroom.academicYearId}`} className="block rounded-lg px-3 py-2 text-start text-xs font-bold text-primary transition hover:bg-sage/60">
            دانش‌آموزان کلاس
          </a>
          <button type="button" role="menuitem" onClick={() => choose(() => setEditing(true))} className="block w-full rounded-lg px-3 py-2 text-start text-xs font-bold text-primary transition hover:bg-sage/60">
            ویرایش
          </button>
          {deletable ? (
            <button type="button" role="menuitem" onClick={() => choose(() => setDeleting(true))} className="block w-full rounded-lg px-3 py-2 text-start text-xs font-bold text-danger transition hover:bg-danger/10">
              حذف
            </button>
          ) : (
            <button type="button" role="menuitem" onClick={() => choose(() => setArchiving(true))} className="block w-full rounded-lg px-3 py-2 text-start text-xs font-bold text-muted transition hover:bg-sage/60">
              بایگانی کلاس
            </button>
          )}
        </div>
      ) : null}

      {editing ? <EditDialog classroom={classroom} grades={grades} academicYearName={academicYearName} onClose={() => setEditing(false)} /> : null}
      {deleting ? <DeleteDialog classroomId={classroom.id} classroomName={classroom.name} onClose={() => setDeleting(false)} /> : null}
      {archiving ? <ArchiveDialog classroomId={classroom.id} classroomName={classroom.name} onClose={() => setArchiving(false)} /> : null}
    </div>
  );
}

/**
 * Edit a class.
 *
 * The panel is deliberately narrow — one column, capped well inside the content area
 * — so it sits over the table it belongs to rather than across the sidebar or the
 * whole viewport. The academic year is stated as text and not offered as a field: a
 * class's enrollments are dated against its year and its timetable rows are keyed to
 * it, so moving the class would silently reassign both.
 */
function EditDialog({
  classroom,
  grades,
  academicYearName,
  onClose,
}: {
  classroom: { id: string; name: string; code: string; gradeId: string; capacity: number | null };
  grades: { id: string; name: string }[];
  academicYearName: string;
  onClose: () => void;
}) {
  const titleId = `edit-class-title-${classroom.id}`;
  return (
    <div className={dialogBackdrop} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" aria-label="بستن پنجره‌ی ویرایش" onClick={onClose} className="absolute inset-0 bg-foreground/40" />
      <div className={`${dialogPanel} max-w-sm`}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id={titleId} className="text-base font-black text-primary">ویرایش کلاس</h2>
            <p className="mt-1 text-xs text-muted">سال تحصیلی {academicYearName}</p>
          </div>
          <button type="button" aria-label="بستن" onClick={onClose} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-sage hover:text-primary">✕</button>
        </div>

        <ActionForm action={updateClassroomAction} className="mt-5 grid gap-4" onSuccess={onClose}>
          <input type="hidden" name="classroomId" value={classroom.id} />
          <Field label="پایه" name="gradeId">
            <Select name="gradeId" required defaultValue={classroom.gradeId}>
              {grades.map((grade) => <option key={grade.id} value={grade.id}>{grade.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="کد کلاس" name="code"><Input name="code" defaultValue={classroom.code} required dir="ltr" className="text-start" /></Field>
            <Field label="ظرفیت" name="capacity" hint="اختیاری"><Input name="capacity" type="number" min="1" dir="ltr" className="text-start" defaultValue={classroom.capacity ?? ""} /></Field>
          </div>
          <Field label="نام کلاس" name="name"><Input name="name" defaultValue={classroom.name} required /></Field>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
            <SubmitButton size="sm" pendingLabel="در حال ذخیره…">ذخیره تغییرات</SubmitButton>
          </div>
        </ActionForm>
      </div>
    </div>
  );
}

/**
 * Confirm deleting a class.
 *
 * Only reachable for a class the service will accept — no students, no register — so
 * the dialog's job is to make the irreversibility plain rather than to talk anyone out
 * of it. It says what goes with the class, because "delete" on a row does not by
 * itself suggest that a week's timetable goes too.
 */
function DeleteDialog({ classroomId, classroomName, onClose }: { classroomId: string; classroomName: string; onClose: () => void }) {
  const titleId = `delete-class-title-${classroomId}`;
  return (
    <div className={dialogBackdrop} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" aria-label="بستن پنجره‌ی تأیید" onClick={onClose} className="absolute inset-0 bg-foreground/40" />
      <div className={`${dialogPanel} max-w-sm`}>
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-base font-black text-primary">حذف کلاس</h2>
          <button type="button" aria-label="بستن" onClick={onClose} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-sage hover:text-primary">✕</button>
        </div>

        <p className="mt-3 text-sm font-bold leading-6 text-primary">آیا از حذف کلاس «{classroomName}» اطمینان دارید؟</p>
        <p className="mt-4 rounded-xl border border-danger/25 bg-danger/8 p-3 text-xs leading-6 text-primary" role="status">
          این کلاس و برنامه هفتگی آن برای همیشه حذف می‌شوند و قابل بازگشت نیست. چون این کلاس دانش‌آموز و سابقه‌ی حضور و غیاب ندارد، حذف آن سابقه‌ای را از بین نمی‌برد.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
          <ActionForm action={deleteClassroomAction} onSuccess={onClose}>
            <input type="hidden" name="classroomId" value={classroomId} />
            <SubmitButton size="sm" variant="danger" pendingLabel="در حال حذف…">حذف کلاس</SubmitButton>
          </ActionForm>
        </div>
      </div>
    </div>
  );
}

/**
 * Confirm retiring a class that has history.
 *
 * The other half of the delete rule: a class with a register against it is not
 * deletable, so it is offered this instead. The dialog says what archiving is — the
 * class leaves every list while its records stay — because an administrator who asked
 * to delete and is offered "archive" deserves to know what they are getting.
 */
function ArchiveDialog({ classroomId, classroomName, onClose }: { classroomId: string; classroomName: string; onClose: () => void }) {
  const titleId = `archive-class-title-${classroomId}`;
  return (
    <div className={dialogBackdrop} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" aria-label="بستن پنجره‌ی تأیید" onClick={onClose} className="absolute inset-0 bg-foreground/40" />
      <div className={`${dialogPanel} max-w-sm`}>
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-base font-black text-primary">بایگانی کلاس</h2>
          <button type="button" aria-label="بستن" onClick={onClose} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-sage hover:text-primary">✕</button>
        </div>

        <p className="mt-3 text-sm font-bold leading-6 text-primary">آیا از بایگانی کلاس «{classroomName}» اطمینان دارید؟</p>
        <p className="mt-4 rounded-xl border border-secondary/25 bg-secondary/8 p-3 text-xs leading-6 text-primary" role="status">
          کلاس بایگانی می‌شود، نه پاک: از فهرست کلاس‌ها، برنامه هفتگی و صفحه‌ی حضور و غیاب خارج می‌شود، اما اطلاعات دانش‌آموزان، برنامه‌ی هفتگی و سوابق حضور و غیاب آن محفوظ می‌مانند.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
          <ActionForm action={archiveClassroomAction} onSuccess={onClose}>
            <input type="hidden" name="itemId" value={classroomId} />
            <SubmitButton size="sm" pendingLabel="در حال بایگانی…">بایگانی کلاس</SubmitButton>
          </ActionForm>
        </div>
      </div>
    </div>
  );
}
