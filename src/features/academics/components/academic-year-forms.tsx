"use client";

import { useActionState, useState } from "react";

import { ActionForm, FieldErrors, SubmitButton } from "@/components/ui/action-form";
import { Button, buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import type { ActionResult } from "@/lib/actions/result";

import { deleteAcademicYearAction, transitionAcademicYearAction, updateAcademicYearAction } from "../actions";
import { academicYearRangeError } from "../academic-year-rules";

export type AcademicYearPeer = { id: string; name: string; code: string; startDate: string; endDate: string };

/**
 * One year's dependency counts, as the interface reads them.
 *
 * The same six the service counts before refusing a delete, so the confirmation and the
 * rule are two statements of one list rather than two lists that drift.
 */
export type AcademicYearUsage = {
  classrooms: number;
  enrollments: number;
  timetableHours: number;
  sessions: number;
  activities: number;
  weeklyHours: number;
};

/**
 * Editing an academic year in place.
 *
 * The dates are checked as they change against the school's *other* years, and the year
 * being edited is excluded from that comparison — without the exclusion, re-saving a
 * form whose dates were not touched would report the year as overlapping itself, which is
 * precisely the false positive that makes an edit form untrustworthy.
 *
 * The dates are held in state rather than left to the pickers because the rule spans both
 * fields: the check only makes sense once both are known, so the component that owns both
 * values is the one that can run it. The pickers still submit Gregorian ISO through their
 * hidden inputs, so what the server receives is unchanged.
 */
export function AcademicYearEditDialog({
  year,
  peers,
  onClose,
}: {
  year: AcademicYearPeer & { status: string };
  peers: readonly AcademicYearPeer[];
  onClose: () => void;
}) {
  const [range, setRange] = useState({ startDate: year.startDate, endDate: year.endDate });
  const rangeError = academicYearRangeError(range, peers, year.id);

  return (
    <DialogShell title="ویرایش سال تحصیلی" subtitle={`کد فعلی: ${year.code}`} onClose={onClose}>
      <ActionForm action={updateAcademicYearAction} className="mt-5 grid gap-4" onSuccess={onClose}>
        <input type="hidden" name="academicYearId" value={year.id} />
        <Field label="کد" name="code"><Input name="code" defaultValue={year.code} required dir="ltr" className="text-start" /></Field>
        <Field label="نام سال" name="name"><Input name="name" defaultValue={year.name} required /></Field>
        <Field label="تاریخ شروع" name="startDate" message={null}>
          <JalaliDatePicker name="startDate" required defaultValue={year.startDate} onValueChange={(iso) => setRange((current) => ({ ...current, startDate: iso ?? "" }))} />
        </Field>
        <Field label="تاریخ پایان" name="endDate" message={null}>
          <JalaliDatePicker name="endDate" required defaultValue={year.endDate} onValueChange={(iso) => setRange((current) => ({ ...current, endDate: iso ?? "" }))} />
        </Field>

        {/* The live rule on its own reserved line, so the dialog does not change height
            as the dates are adjusted. A refusal the server raised lands on the same
            field through `FieldErrors` below it. */}
        {rangeError ? <p role="alert" className="text-xs font-bold text-danger">{rangeError}</p> : null}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
          <SubmitButton size="sm" pendingLabel="در حال ذخیره…" disabled={Boolean(rangeError)}>ذخیره تغییرات</SubmitButton>
        </div>
      </ActionForm>
    </DialogShell>
  );
}

/**
 * Removing an academic year, with its consequences stated.
 *
 * The dialog lists what it checked for, because the refusals the service can return are
 * the same list: an administrator who reads it before confirming knows why a year with
 * classes in it cannot go, and one whose delete is refused sees the same item named in
 * the error rather than an unfamiliar sentence.
 *
 * The counts are passed in from the page's own read, which is the same read its rows are
 * drawn from — so the dialog cannot claim a year is unused when the table beside it shows
 * a class in it.
 */
export function AcademicYearDeleteDialog({
  year,
  usage,
  onClose,
}: {
  year: AcademicYearPeer & { status: string };
  usage: AcademicYearUsage;
  onClose: () => void;
}) {
  // Every dependency the service counts, in the same order, so the dialog cannot promise
  // an unused year the service is about to refuse. A register is listed although it
  // usually implies an enrollment: a session can exist for a class nobody is enrolled in.
  const blocking = [
    usage.classrooms > 0 ? `${usage.classrooms} کلاس` : null,
    usage.enrollments > 0 ? `${usage.enrollments} ثبت‌نام دانش‌آموز` : null,
    usage.timetableHours > 0 ? `${usage.timetableHours} ساعت برنامه هفتگی` : null,
    usage.sessions > 0 ? `${usage.sessions} جلسه‌ی حضور و غیاب` : null,
    usage.activities > 0 ? `${usage.activities} فعالیت کلاسی` : null,
    usage.weeklyHours > 0 ? `${usage.weeklyHours} ساعت موظفی دبیر` : null,
  ].filter((item): item is string => item !== null);

  return (
    <DialogShell title="حذف سال تحصیلی" onClose={onClose}>
      <p className="mt-3 text-sm font-bold leading-6 text-primary">آیا از حذف سال تحصیلی «{year.name}» اطمینان دارید؟</p>

      {blocking.length > 0 ? (
        <div className="mt-4 rounded-xl border border-danger/25 bg-danger/8 p-3 text-xs leading-6 text-primary" role="alert">
          <p className="font-bold">این سال تحصیلی قابل حذف نیست، چون داده‌ی وابسته دارد:</p>
          <ul className="mt-1.5 list-disc space-y-1 pe-4">
            {blocking.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <p className="mt-2">ابتدا این موارد را حذف یا به سال دیگری منتقل کنید؛ در غیر این صورت از «بستن سال» استفاده کنید تا سابقه حفظ شود.</p>
        </div>
      ) : (
        <p className="mt-4 rounded-xl border border-danger/25 bg-danger/8 p-3 text-xs leading-6 text-primary">
          این سال تحصیلی هیچ کلاس، ثبت‌نام، برنامه هفتگی، حضور و غیاب، فعالیت کلاسی یا ساعت موظفی ندارد و برای همیشه حذف می‌شود.
          این کار قابل بازگشت نیست. نام و کد آن در گزارش‌های تغییرات باقی می‌ماند.
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
        {blocking.length === 0 ? (
          <ActionForm action={deleteAcademicYearAction} onSuccess={onClose}>
            <input type="hidden" name="academicYearId" value={year.id} />
            <SubmitButton size="sm" variant="danger" pendingLabel="در حال حذف…">حذف سال تحصیلی</SubmitButton>
          </ActionForm>
        ) : null}
      </div>
    </DialogShell>
  );
}

/**
 * Activating a draft year, with the failure reported where the button is.
 *
 * The activation is the one action on a year that fails for an ordinary reason: at most one
 * year per school may be active, so activating this one while another is active is refused.
 * That refusal has to land somewhere the administrator is already looking, and it has to
 * not move the control they just pressed.
 *
 * The first attempt at this put the message under the button in the row's flow, which fixed
 * nothing: the row is a wrapping flex container, so a sentence wide enough to be read wrapped
 * the controls onto a second line and pushed the button the administrator had just clicked
 * sideways and down — the whole row reflowed around a message about it. Reserving a line
 * could not help either, because the reserved line was inside the same wrapping row and had
 * no width of its own until the message arrived to give it one.
 *
 * So the failure is taken *out* of the row's flow entirely: the message is absolutely
 * positioned under the button, anchored to a wrapper that is only as wide as the button. It
 * reads as a line under the control, the row never reflows, and the surrounding table cannot
 * move — which is what "does not disrupt the surrounding UI" has to mean here. It is
 * bottom-anchored (`top-full`) so it grows downward, away from the row it belongs to.
 *
 * A tooltip would have been smaller still, but a refusal that only exists under a pointer is
 * a refusal a touch-screen administrator may never see. This is visible without interaction,
 * announced through `aria-live`, and positioned so that being visible costs no layout.
 */
export function AcademicYearActivateAction({
  academicYearId,
  academicYearName,
}: {
  academicYearId: string;
  academicYearName: string;
}) {
  const [state, formAction] = useActionState(transitionAcademicYearAction, null);
  const failure = state && !state.ok ? state.message : null;

  return (
    <form action={formAction} className="relative">
      <input type="hidden" name="academicYearId" value={academicYearId} />
      <input type="hidden" name="status" value="ACTIVE" />
      <SubmitButton size="sm" variant="secondary" pendingLabel="در حال فعال‌سازی…">فعال‌سازی</SubmitButton>
      {/* `role="status"` plus `aria-live` rather than a plain element: the failure arrives
          without a navigation, so nothing about the page announces it otherwise. The name is
          in the screen-reader half of the label so the refusal is unambiguous when two draft
          years are both actionable. */}
      {failure ? (
        <p
          role="status"
          aria-live="polite"
          className="absolute start-0 top-full z-10 mt-1 w-max max-w-[16rem] rounded-lg border border-danger/30 bg-surface px-2 py-1 text-[0.7rem] font-bold leading-4 text-danger shadow-[0_6px_16px_rgba(23,59,87,0.12)]"
        >
          <span className="sr-only">فعال‌سازی «{academicYearName}» انجام نشد: </span>
          {failure}
        </p>
      ) : null}
    </form>
  );
}

/** The row's Edit and Delete controls, and the dialogs they open. */
export function AcademicYearRowActions({
  year,
  peers,
  usage,
  deletable,
}: {
  year: AcademicYearPeer & { status: string };
  peers: readonly AcademicYearPeer[];
  usage: AcademicYearUsage;
  deletable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>ویرایش</Button>
      {/* Offered whenever the year is otherwise eligible, even with dependencies — the
          dialog names them and explains what to do, which is more useful than a control
          that silently is not there. A closed or archived year gets neither action. */}
      {deletable ? (
        <Button type="button" size="sm" variant="danger" className="border-transparent bg-transparent" onClick={() => setDeleting(true)}>حذف</Button>
      ) : null}

      {editing ? <AcademicYearEditDialog year={year} peers={peers} onClose={() => setEditing(false)} /> : null}
      {deleting ? <AcademicYearDeleteDialog year={year} usage={usage} onClose={() => setDeleting(false)} /> : null}
    </>
  );
}

/**
 * The create form, with the school's year set as a live check.
 *
 * The dates are *suggested*, not chosen: the pickers open empty with the suggested range
 * shown as placeholder text, so the administrator confirms the dates rather than
 * inheriting them. A pre-filled range reads as a value the school already decided, and a
 * form whose dates were submitted without being looked at is how a year ends up holding a
 * range nobody chose. The suggestion is still derived from the current Jalali year — 1
 * Mehr to 31 Khordad of the next — because that is what a school almost always wants, and
 * it is offered rather than imposed.
 *
 * An overlap with an existing year is reported on the form's own error line, directly
 * under the Create button. Nothing is cleared until either the value is corrected or the
 * form is submitted again: the sentence describes the dates that are still in the fields,
 * so removing it as the person types would make the message flicker around the input they
 * are looking at.
 */
export function AcademicYearCreateForm({
  action,
  peers,
  suggestedStartDate,
  suggestedEndDate,
}: {
  action: (previous: unknown, formData: FormData) => Promise<ActionResult<unknown>>;
  peers: readonly AcademicYearPeer[];
  /** Shown as the start field's placeholder — the range a school usually wants. */
  suggestedStartDate: string;
  /** Shown as the end field's placeholder. */
  suggestedEndDate: string;
}) {
  const [range, setRange] = useState({ startDate: "", endDate: "" });
  const rangeError = academicYearRangeError(range, peers);

  return (
    <ActionForm action={action} className="mt-5 grid gap-4">
      <Field label="کد" name="code"><Input name="code" placeholder="1405" required dir="ltr" className="text-start" /></Field>
      <Field label="نام سال" name="name"><Input name="name" placeholder="سال تحصیلی ۱۴۰۵–۱۴۰۶" required /></Field>
      <Field label="تاریخ شروع" name="startDate" message={null}>
        <JalaliDatePicker name="startDate" required placeholder={suggestedStartDate} onValueChange={(iso) => setRange((current) => ({ ...current, startDate: iso ?? "" }))} />
      </Field>
      <Field label="تاریخ پایان" name="endDate" message={null}>
        <JalaliDatePicker name="endDate" required placeholder={suggestedEndDate} onValueChange={(iso) => setRange((current) => ({ ...current, endDate: iso ?? "" }))} />
      </Field>

      <div>
        <SubmitButton
          className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white shadow-[0_8px_18px_rgba(23,59,87,0.16)] transition-colors hover:bg-primary/90"
          pendingLabel="در حال ایجاد…"
          disabled={Boolean(rangeError) || range.startDate.length === 0 || range.endDate.length === 0}
        >
          ایجاد سال تحصیلی
        </SubmitButton>
      </div>

      {/* Directly below the button that was pressed, which is where an error belongs. The
          live rule and any refusal the server reported share the space, and the block is
          only as tall as what it holds. */}
      {rangeError ? <p role="alert" className="text-xs font-bold text-danger">{rangeError}</p> : null}
      <FieldErrors name="code" />
      <FieldErrors name="name" />
      <FieldErrors name="startDate" />
      <FieldErrors name="endDate" />
      <FieldErrors name="form" />
    </ActionForm>
  );
}

/**
 * Stop or resume admitting students without ending the year.
 *
 * This is the state the four-value lifecycle adds: a school finishes a term with the
 * students it has, without declaring the year over. No dialog and no numbered
 * consequences list — unlike closing, it is reversible in both directions and closes no
 * enrollment, so the control states what changes and asks for a press.
 */
export function AcademicYearRegistrationAction({
  academicYearId,
  status,
}: {
  academicYearId: string;
  status: "ACTIVE" | "REGISTRATION_CLOSED";
}) {
  const [state, formAction] = useActionState(transitionAcademicYearAction, null);
  const failure = state && !state.ok ? state.message : null;
  const closing = status === "ACTIVE";

  return (
    <form action={formAction} className="relative">
      <input type="hidden" name="academicYearId" value={academicYearId} />
      <input type="hidden" name="status" value={closing ? "REGISTRATION_CLOSED" : "ACTIVE"} />
      <SubmitButton size="sm" variant="ghost" pendingLabel="در حال انجام…">
        {closing ? "بستن ثبت‌نام" : "بازکردن ثبت‌نام"}
      </SubmitButton>
      {failure ? (
        <p role="status" aria-live="polite" className="absolute end-0 top-full z-10 mt-1 w-max max-w-[16rem] rounded-lg bg-danger/10 px-2 py-1 text-[11px] font-bold text-danger">
          {failure}
        </p>
      ) : null}
    </form>
  );
}
