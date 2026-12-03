"use client";

import { useActionState, useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { RowMenu } from "@/components/ui/row-menu";
import { createGlobalAcademicYearAction, transitionGlobalAcademicYearAction, updateGlobalAcademicYearAction } from "@/features/academic-years/actions";
import { GLOBAL_ACADEMIC_YEAR_STATUS_LABELS, type GlobalAcademicYearStatus } from "@/features/academic-years/policy";
import type { ActionState } from "@/lib/actions/result";

type YearRow = {
  id: string;
  code: string;
  title: string;
  startDate: string;
  endDate: string;
  status: GlobalAcademicYearStatus;
};

/**
 * Define a global year.
 *
 * The dates are the platform's canonical calendar; the form states that, because an
 * operator who reads them as one school's term will enter the wrong range. The default
 * is left empty rather than guessed — a year's boundaries are a decision, and a
 * prefilled range the operator does not notice is the kind of default that gets saved.
 */
export function CreateGlobalYearDialog() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "md" })}>+ تعریف سال تحصیلی</button>
      {open ? (
        <DialogShell title="تعریف سال تحصیلی جهانی" subtitle="این بازه برای همه‌ی مدرسه‌ها مبنای سال تحصیلی است." onClose={() => setOpen(false)}>
          <ActionForm action={createGlobalAcademicYearAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <Field label="کد" name="code" hint="یکتا در سطح سکو، مثلاً 1405" message={null}>
              <Input name="code" required dir="ltr" className="text-start" placeholder="1405" />
            </Field>
            <Field label="عنوان" name="title"><Input name="title" required placeholder="سال تحصیلی ۱۴۰۵–۱۴۰۶" /></Field>
            <Field label="تاریخ شروع" name="startDate" message={null}>
              <JalaliDatePicker name="startDate" required />
            </Field>
            <Field label="تاریخ پایان" name="endDate" message={null}>
              <JalaliDatePicker name="endDate" required />
            </Field>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setOpen(false)}>انصراف</button>
              <SubmitButton size="sm" pendingLabel="در حال ثبت…">ثبت سال تحصیلی</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}

/**
 * The row's actions, behind one menu.
 *
 * Which moves exist is derived from the year's status, so the menu, the service, and
 * the transition matrix cannot disagree: a draft can be published or archived, a
 * published year can only be archived, and an archived year offers nothing because
 * there is nowhere further to go.
 */
export function GlobalYearRowActions({ year }: { year: YearRow }) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState<"PUBLISHED" | "ARCHIVED" | null>(null);

  const items = [
    { label: "ویرایش", onSelect: () => setEditing(true) },
    ...(year.status === "DRAFT" ? [{ label: "انتشار", onSelect: () => setConfirming("PUBLISHED" as const) }] : []),
    ...(year.status !== "ARCHIVED" ? [{ label: "بایگانی", onSelect: () => setConfirming("ARCHIVED" as const), tone: "danger" as const }] : []),
  ];

  return (
    <>
      <RowMenu items={items} labelledBy={`اقدام‌های سال ${year.title}`} align="end">
        {({ open, toggle, triggerRef }) => (
          <button
            ref={triggerRef}
            type="button"
            aria-label={`اقدام‌های سال ${year.title}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={toggle}
            className="flex size-9 items-center justify-center rounded-xl border border-border bg-surface text-lg leading-none text-muted transition-colors hover:border-secondary/40 hover:text-primary aria-expanded:border-secondary/40 aria-expanded:text-primary"
          >
            ⋮
          </button>
        )}
      </RowMenu>

      {editing ? <EditGlobalYearDialog year={year} onClose={() => setEditing(false)} /> : null}
      {confirming ? <TransitionDialog year={year} target={confirming} onClose={() => setConfirming(null)} /> : null}
    </>
  );
}

/**
 * Edit a year.
 *
 * A draft's dates are editable and checked live against the other years is not possible
 * here — the other years are not in this payload — so the server's overlap refusal is
 * what the operator sees, under the end-date field. A published year's date fields are
 * disabled and explained: the service refuses the change anyway, and a control that
 * offers it would be a control that lies.
 */
function EditGlobalYearDialog({ year, onClose }: { year: YearRow; onClose: () => void }) {
  const editable = year.status === "DRAFT";

  return (
    <DialogShell
      title="ویرایش سال تحصیلی"
      subtitle={editable ? "پیش‌نویس است؛ همه‌ی فیلدها قابل تغییرند." : "منتشرشده است؛ فقط عنوان قابل اصلاح است."}
      onClose={onClose}
    >
      <ActionForm action={updateGlobalAcademicYearAction} className="mt-5 grid gap-4" onSuccess={onClose}>
        <input type="hidden" name="academicYearId" value={year.id} />
        <Field label="کد" name="code"><Input name="code" defaultValue={year.code} required dir="ltr" className="text-start" disabled={!editable} /></Field>
        <Field label="عنوان" name="title"><Input name="title" defaultValue={year.title} required /></Field>
        <Field label="تاریخ شروع" name="startDate" message={null}>
          <JalaliDatePicker name="startDate" required defaultValue={year.startDate} disabled={!editable} />
        </Field>
        <Field label="تاریخ پایان" name="endDate" message={null}>
          <JalaliDatePicker name="endDate" required defaultValue={year.endDate} disabled={!editable} />
        </Field>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
          <SubmitButton size="sm" pendingLabel="در حال ذخیره…">ذخیره تغییرات</SubmitButton>
        </div>
      </ActionForm>
    </DialogShell>
  );
}

/**
 * Publish or archive, with the consequence stated before it happens.
 *
 * Publishing does not activate the year for any school — the sentence says so, because
 * an operator who expects it to would stop looking for the per-school step that exists.
 */
function TransitionDialog({ year, target, onClose }: { year: YearRow; target: "PUBLISHED" | "ARCHIVED"; onClose: () => void }) {
  const [state, formAction] = useActionState<ActionState<unknown>, FormData>(transitionGlobalAcademicYearAction, null);

  return (
    <DialogShell title={`${target === "PUBLISHED" ? "انتشار" : "بایگانی"} سال تحصیلی`} onClose={onClose}>
      <form action={formAction} className="mt-4 grid gap-4">
        <input type="hidden" name="academicYearId" value={year.id} />
        <input type="hidden" name="status" value={target} />
        <p className="text-sm leading-7 text-muted">
          {target === "PUBLISHED"
            ? "پس از انتشار، تاریخ‌های این سال ثابت می‌مانند. انتشار، سال را برای هیچ مدرسه‌ای فعال نمی‌کند؛ هر مدرسه جداگانه در آن شرکت می‌کند."
            : "بایگانی چیزی را حذف نمی‌کند و سال را برای تاریخچه نگه می‌دارد، اما دیگر قابل ویرایش یا انتشار نیست."}
        </p>
        {state && !state.ok ? <p role="alert" className="text-xs font-bold text-danger">{state.message}</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
          <SubmitButton size="sm" variant={target === "ARCHIVED" ? "danger" : "primary"} pendingLabel="در حال انجام…">
            {GLOBAL_ACADEMIC_YEAR_STATUS_LABELS[target]}
          </SubmitButton>
        </div>
      </form>
    </DialogShell>
  );
}
