"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { PasswordField, PasswordRequirements } from "@/components/ui/password-field";
import { RowMenu } from "@/components/ui/row-menu";
import { nameFieldsFor } from "@/features/account/profile";
import { passwordRefusal } from "@/lib/password";
import {
  createSchoolManagerAction,
  removeSchoolManagerAction,
  updateSchoolManagerAction,
} from "@/features/school-managers/actions";
import type { SchoolManagerRow } from "@/features/school-managers/services";

/** The identity fields every user dialog shares. */
function UserIdentityFields({ firstName, lastName, mobile }: { firstName?: string; lastName?: string; mobile?: string }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="نام" name="firstName"><Input name="firstName" defaultValue={firstName} required autoComplete="given-name" maxLength={100} /></Field>
        <Field label="نام خانوادگی" name="lastName"><Input name="lastName" defaultValue={lastName} required autoComplete="family-name" maxLength={100} /></Field>
      </div>
      <Field label="شماره همراه" name="mobile" hint="نام کاربری ورود">
        <Input name="mobile" defaultValue={mobile} required dir="ltr" className="text-start" placeholder="09XXXXXXXXX" inputMode="tel" maxLength={11} />
      </Field>
    </>
  );
}

/**
 * Creating a user account.
 *
 * No school and no role: this makes the account only. Which school the person belongs to, and
 * in what role, is decided on that school's own page — the two are separate decisions, and one
 * person may hold different roles at different schools. An account is still one identity per
 * mobile number, so a number that already has one is reused rather than duplicated.
 */
export function CreateSchoolUserDialog() {
  const [open, setOpen] = useState(false);
  const passwordId = useId();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const mismatch = confirmation.length > 0 && password !== confirmation;
  const passwordOk = password.length === 0 ? confirmation.length === 0 : passwordRefusal(password) === null && !mismatch;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "md" })}>
        + کاربر جدید
      </button>
      {open ? (
        <DialogShell
          title="کاربر جدید"
          subtitle="این حساب هنوز به هیچ مدرسه‌ای متصل نیست. اتصال به مدرسه و انتخاب نقش، از صفحه‌ی خود مدرسه انجام می‌شود."
          onClose={() => setOpen(false)}
        >
          <ActionForm action={createSchoolManagerAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <UserIdentityFields />

            <div className="grid gap-3 border-t border-border pt-4">
              <p className="text-xs leading-6 text-muted">گذرواژه اختیاری است؛ اگر خالی بماند، کاربر خودش از صفحه‌ی تنظیمات حساب گذرواژه تعیین می‌کند.</p>
              <PasswordField label="گذرواژه" name="password" autoComplete="new-password" required={false} showRequirements={false} value={password} onChange={setPassword} />
              <div className="grid gap-2">
                <label htmlFor={passwordId} className="text-sm font-bold text-primary">تکرار گذرواژه</label>
                <input
                  id={passwordId}
                  name="confirmPassword"
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  className="min-h-12 w-full rounded-xl border border-border bg-surface px-3.5 text-start text-base text-foreground outline-none transition focus:border-secondary focus:ring-4 focus:ring-secondary/10"
                />
              </div>
              {password.length > 0 ? <PasswordRequirements value={password} /> : null}
              {mismatch ? <p role="alert" className="text-xs font-bold text-danger">تکرار گذرواژه با گذرواژه یکسان نیست.</p> : null}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setOpen(false)}>انصراف</button>
              <SubmitButton size="sm" pendingLabel="در حال ساخت…" disabled={!passwordOk}>ساخت کاربر</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}

/** Editing a user's name and login number. Their school memberships are unchanged. */
export function EditSchoolUserDialog({ user, open, onClose }: { user: SchoolManagerRow; open: boolean; onClose: () => void }) {
  const fields = nameFieldsFor({ firstName: user.firstName, lastName: user.lastName, name: user.name });

  if (!open) return null;

  return (
    <DialogShell title="ویرایش کاربر" subtitle="نام و شماره‌ی ورود تغییر می‌کند؛ عضویت مدرسه‌ها ثابت می‌ماند." onClose={onClose}>
      <ActionForm action={updateSchoolManagerAction} className="mt-5 grid gap-4" onSuccess={onClose}>
        <input type="hidden" name="userId" value={user.userId} />
        <UserIdentityFields firstName={fields.firstName} lastName={fields.lastName} mobile={user.mobile ?? ""} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
          <SubmitButton size="sm" pendingLabel="در حال ذخیره…">ذخیره تغییرات</SubmitButton>
        </div>
      </ActionForm>
    </DialogShell>
  );
}

/**
 * Deleting a user, with confirmation.
 *
 * The dialog is honest about the rule before the button is pressed: an account that still
 * belongs to a school is refused, and the schools it belongs to are listed so the operator
 * knows what to resolve first and where. Removing a membership is the school page's decision,
 * not this one's, so it is not offered here.
 */
export function DeleteSchoolUserDialog({ user, open, onClose }: { user: SchoolManagerRow; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const hasMembership = user.memberships.length > 0;

  if (!open) return null;

  return (
    <DialogShell title="حذف کاربر" subtitle="حذف حساب بازگشت‌پذیر نیست." onClose={onClose}>
      <div className="mt-5 grid gap-4">
        <p className="text-sm leading-7 text-muted">حساب «{user.name}» برای همیشه حذف می‌شود.</p>

        {hasMembership ? (
          <>
            <div className="rounded-xl border border-danger/25 bg-danger/5 p-3 text-xs leading-6">
              <p className="font-bold text-danger">این کاربر هنوز عضو مدرسه است و حذف نمی‌شود.</p>
              <p className="mt-1 text-muted">ابتدا عضویت او را از صفحه‌ی مدرسه حذف کنید:</p>
              <ul className="mt-1.5 space-y-1 font-bold text-primary">
                {user.memberships.map((membership) => (
                  <li key={membership.membershipId}>· {membership.schoolName}</li>
                ))}
              </ul>
            </div>
            <div className="flex justify-end">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>بستن</button>
            </div>
          </>
        ) : (
          <ActionForm
            action={removeSchoolManagerAction}
            className="grid gap-2"
            onSuccess={() => {
              onClose();
              router.refresh();
            }}
          >
            <input type="hidden" name="userId" value={user.userId} />
            <div className="flex items-center gap-2">
              <SubmitButton size="sm" variant="danger" pendingLabel="در حال حذف…">تأیید حذف حساب</SubmitButton>
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
            </div>
          </ActionForm>
        )}
      </div>
    </DialogShell>
  );
}

/**
 * One user's actions, in the row's overflow menu.
 *
 * Two entries, both of which this page owns: correcting the person's identity, and deleting
 * the account. Suspending or reactivating is deliberately *not* here — that changes a
 * membership, and belongs on the school's page beside the rest of that school's people.
 */
export function SchoolUserRowActions({ user }: { user: SchoolManagerRow }) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      <RowMenu
        labelledBy={user.name}
        align="end"
        items={[
          { label: "ویرایش", onSelect: () => setEditing(true) },
          { label: "حذف حساب", tone: "danger", onSelect: () => setDeleting(true) },
        ]}
      >
        {({ toggle, triggerRef, open }) => (
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`اقدام‌های ${user.name}`}
            onClick={toggle}
            className={buttonClasses({ size: "sm", variant: "ghost", className: "size-9 min-h-0 p-0 text-base" })}
          >
            ⋮
          </button>
        )}
      </RowMenu>

      <EditSchoolUserDialog user={user} open={editing} onClose={() => setEditing(false)} />
      <DeleteSchoolUserDialog user={user} open={deleting} onClose={() => setDeleting(false)} />
    </>
  );
}
