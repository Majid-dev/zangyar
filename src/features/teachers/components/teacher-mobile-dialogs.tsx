"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { ActionFeedback, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { DigitsInput } from "@/components/ui/digit-input";
import { Field } from "@/components/ui/field";
import type { ActionState } from "@/lib/actions/result";

import { registerTeacherMobilesAction, updateRegistrationMobileAction } from "../actions";
import { MOBILE_REJECTION_LABELS, splitMobileInput, type BulkRegistrationOutcome } from "../bulk";

const numberFormat = new Intl.NumberFormat("fa-IR");

/**
 * Correcting an unregistered teacher's number, in place.
 *
 * This used to be a link to the teacher's own page, which meant leaving the list,
 * finding the row again, and coming back — for an edit of one field, on a number that is
 * only an invitation and not yet anybody's login. The dialog keeps the administrator
 * where the work is.
 *
 * Offered only while the number is unclaimed, and the server decides that as well as the
 * row: once the person registers, the number *is* their login identity and changing it
 * is an identity operation rather than an authorization one (ADR-012), so the entry is
 * not rendered and the service refuses a hand-made request.
 *
 * The open state belongs to the caller rather than to this component, because the
 * trigger is the row's menu rather than a button drawn here.
 */
export function EditMobileDialog({
  registrationId,
  phoneNumber,
  teacherName,
  onClose,
}: {
  registrationId: string;
  phoneNumber: string;
  teacherName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, setState] = useState<ActionState<unknown>>(null);
  const [isPending, startTransition] = useTransition();

  function submit(formData: FormData) {
    startTransition(async () => {
      const result = await updateRegistrationMobileAction(null, formData);
      setState(result);
      // The row comes from the refreshed server render rather than from this result, so
      // the table shows the number that was stored rather than the one that was typed.
      if (result.ok) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <DialogShell title="ویرایش شماره همراه" subtitle={teacherName} onClose={onClose}>
      <p className="mt-3 text-xs leading-6 text-muted">
        پیش از ثبت‌نام می‌توانید شماره را اصلاح کنید. پس از ثبت‌نام، شماره نام کاربری دبیر می‌شود و از این‌جا قابل تغییر نیست.
      </p>
      {/* The same `DialogShell` and `Field` the class dialogs use, so the panel, its
          spacing, and where a refusal appears are identical across the managers. */}
      <form action={submit} className="mt-5 grid gap-4">
        <input type="hidden" name="registrationId" value={registrationId} />
        <Field label="شماره همراه تازه" name="mobile">
          <DigitsInput
            autoFocus
            name="mobile"
            required
            placeholder="09120000000"
            defaultValue={phoneNumber}
            maxLength={11}
            className="min-h-11 border border-border bg-surface px-3.5 text-sm"
          />
        </Field>

        {state && !state.ok ? (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/8 p-3 text-xs leading-6 text-danger">{state.message}</p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
          <SubmitButton size="sm" pendingLabel="در حال ذخیره…" disabled={isPending}>ذخیره تغییرات</SubmitButton>
        </div>
      </form>
    </DialogShell>
  );
}

/**
 * Authorizing several numbers at once, from the table.
 *
 * The dialog reads the pasted text back as it is typed, so the administrator sees what
 * the field understood before anything is sent — a list pasted out of a spreadsheet
 * arrives with separators nobody chose, and "how many numbers did that parse into" is
 * the question they need answered before they submit rather than after.
 *
 * It does not use `ActionForm`, because a batch is neither a success nor a failure and
 * the default feedback has one place for a message. What a batch needs is both counts
 * and, for each refusal, the entry and its reason — so the result is rendered here from
 * the action's own data.
 */
export function BulkAddMobileDialog() {
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);

  return (
    <>
      {/* The teachers page's primary action, so it wears the primary variant rather than
          the secondary one it carried while a single-number link stood beside it. The
          same button, the same size, and the same radius as every other main action in
          the product, because it is now the only one on this page. */}
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "sm", variant: "primary" })}>
        افزودن شماره همراه دبیران
      </button>
      {open ? (
        // Keyed on the round so "افزودن دسته دیگر" remounts with a fresh `useActionState`
        // — the hook does not reset on a same-route re-render, which is the trap the
        // single-number form already documents.
        <BulkForm
          key={round}
          onClose={() => setOpen(false)}
          onAddAnother={() => setRound((value) => value + 1)}
        />
      ) : null}
    </>
  );
}

function BulkForm({ onClose, onAddAnother }: { onClose: () => void; onAddAnother: () => void }) {
  // No refresh call is needed on success: the action itself runs `revalidateTeachers`, so
  // the table behind the dialog is rebuilt by the server as part of this same request
  // rather than by a second round trip from here.
  const [state, formAction] = useActionState<ActionState<BulkRegistrationOutcome>, FormData>(registerTeacherMobilesAction, null);
  const [text, setText] = useState("");
  const read = readback(text);

  return (
    <DialogShell title="افزودن چند شماره همراه" onClose={onClose}>
      <form action={formAction} className="mt-5 grid gap-4" noValidate>
        <Field label="شماره‌های همراه" name="mobiles" hint="با کاما، فاصله یا خط تازه جدا کنید">
          <textarea
            name="mobiles"
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={4}
            required
            dir="ltr"
            placeholder={"09120000001\n09120000002, 09120000003"}
            className="min-h-28 w-full rounded-xl border border-border bg-surface px-3.5 py-3 text-sm text-foreground outline-none transition placeholder:text-muted/70 focus:border-secondary focus:ring-4 focus:ring-secondary/10"
          />
        </Field>

        <p className="text-xs leading-6 text-muted" aria-live="polite">
          {read.total === 0
            ? "هنوز شماره‌ای وارد نشده است."
            : `${numberFormat.format(read.total)} شماره خوانده شد${read.duplicates > 0 ? `؛ ${numberFormat.format(read.duplicates)} مورد در همین فهرست تکراری است` : ""}.`}
        </p>

        {state?.ok ? (
          <BatchReport outcome={state.data} />
        ) : (
          <ActionFeedback state={state} />
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>
            {state?.ok ? "بستن" : "انصراف"}
          </button>
          {state?.ok ? (
            <button type="button" className={buttonClasses({ size: "sm", variant: "secondary" })} onClick={onAddAnother}>
              افزودن دسته دیگر
            </button>
          ) : (
            <SubmitButton size="sm" pendingLabel="در حال ثبت…" disabled={read.total === 0}>ثبت شماره‌ها</SubmitButton>
          )}
        </div>
      </form>
    </DialogShell>
  );
}

/**
 * What became of each entry in the batch.
 *
 * Both counts are named, and every refusal is listed with its own reason, because the
 * whole design of the operation is that one bad entry does not cost the others: an
 * administrator who pasted twenty numbers and got eighteen in needs to know which two
 * did not go and why, or they will paste all twenty again.
 */
function BatchReport({ outcome }: { outcome: BulkRegistrationOutcome }) {
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2" role="status">
        <span className="rounded-full bg-success/12 px-2.5 py-1 text-xs font-bold text-success">
          {numberFormat.format(outcome.added.length)} شماره ثبت شد
        </span>
        {outcome.rejected.length > 0 ? (
          <span className="rounded-full bg-danger/12 px-2.5 py-1 text-xs font-bold text-danger">
            {numberFormat.format(outcome.rejected.length)} شماره رد شد
          </span>
        ) : null}
      </div>

      {/* Which of the added numbers were already known to the platform. It is read as a
          note rather than a warning: nothing went wrong, but an administrator who pasted a
          column benefits from seeing that some of those people already had accounts. */}
      {outcome.added.some((entry) => entry.existingAccount) ? (
        <ul className="rounded-xl bg-sage/60 px-3 py-2 text-xs leading-6 text-muted">
          {outcome.added.filter((entry) => entry.existingAccount).map((entry) => (
            <li key={entry.mobile}>
              <span dir="ltr" className="font-bold tabular-nums text-primary">{entry.mobile}</span>
              {" — "}
              حسابی با این نام از قبل وجود داشت: <span className="font-bold text-primary">{entry.existingAccount}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {outcome.rejected.length > 0 ? (
        <ul className="max-h-52 overflow-y-auto rounded-xl border border-border">
          {outcome.rejected.map((entry, index) => (
            <li key={`${entry.raw}:${index}`} className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0">
              <span dir="ltr" className="truncate text-xs font-bold tabular-nums text-primary">{entry.raw}</span>
              <span className="shrink-0 text-[0.7rem] text-danger">{MOBILE_REJECTION_LABELS[entry.reason]}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * How many entries the field currently holds, for the live readback.
 *
 * The splitting is `splitMobileInput` from `../bulk` rather than a second regular
 * expression here: the readback is a claim about what the service will see, and a copy of
 * the rule is exactly how the count shown and the count written come to differ. Only the
 * counts are taken — whether each number is valid, duplicated, or already authorized is
 * the service's verdict, and reproducing the classification here would be a second
 * opinion that could disagree with the one that decides.
 */
function readback(text: string): { total: number; duplicates: number } {
  const parts = splitMobileInput(text);
  const seen = new Set<string>();
  let duplicates = 0;
  for (const part of parts) {
    if (seen.has(part)) duplicates += 1;
    seen.add(part);
  }
  return { total: parts.length, duplicates };
}
