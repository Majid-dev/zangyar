"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { PasswordField, PasswordRequirements } from "@/components/ui/password-field";
import { passwordRefusal } from "@/lib/password";
import { nameFieldsFor } from "@/features/account/profile";
import {
  createPlatformAdminAction,
  revokePlatformAdminAction,
  updatePlatformAdminAction,
} from "@/features/platform-admins/actions";

/**
 * The two name fields and the login number every administrator form shares.
 *
 * Extracted because the create and edit dialogs differ in one thing — the password, which
 * only creation offers — and a copy of three fields is a copy of their labels, hints, and
 * input modes. The mobile number is a `DigitsInput` so a number typed on a Persian keyboard
 * arrives in the same canonical spelling authentication looks up.
 */
function AdminIdentityFields({ firstName, lastName, mobile }: { firstName?: string; lastName?: string; mobile?: string }) {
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
 * Adding a platform administrator.
 *
 * Two outcomes behind one form: the number already has an account, which is granted the
 * authority, or it has none, in which case the account is created with a verified number.
 * The password is optional and says so — an operator may hand the account over and let its
 * owner choose one from the account page, and a password set here is still held to the
 * product's six rules.
 */
export function CreatePlatformAdminDialog() {
  const [open, setOpen] = useState(false);
  const passwordId = useId();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const mismatch = confirmation.length > 0 && password !== confirmation;
  const passwordOk = password.length === 0 ? confirmation.length === 0 : passwordRefusal(password) === null && !mismatch;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "md" })}>
        + افزودن مدیر سکو
      </button>
      {open ? (
        <DialogShell
          title="افزودن مدیر سکو"
          subtitle="اگر این شماره حساب داشته باشد فقط دسترسی مدیریت سکو به آن داده می‌شود؛ در غیر این صورت حساب ساخته می‌شود."
          onClose={() => setOpen(false)}
        >
          <ActionForm action={createPlatformAdminAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <AdminIdentityFields />

            <div className="grid gap-3 border-t border-border pt-4">
              <p className="text-xs leading-6 text-muted">گذرواژه اختیاری است؛ اگر خالی بماند، صاحب حساب خودش گذرواژه تعیین می‌کند.</p>
              <PasswordField
                label="گذرواژه"
                name="password"
                autoComplete="new-password"
                required={false}
                showRequirements={false}
                value={password}
                onChange={setPassword}
              />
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
              <SubmitButton size="sm" pendingLabel="در حال افزودن…" disabled={!passwordOk}>افزودن مدیر سکو</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}

/** Editing an administrator's name and login number in place. Authority is unchanged. */
export function EditPlatformAdminDialog({
  admin,
}: {
  admin: { userId: string; name: string; firstName: string | null; lastName: string | null; mobile: string | null };
}) {
  const [open, setOpen] = useState(false);
  // An account that never saved a pair stores only the whole name, which is kept losslessly
  // as the first field — the same rule `nameFieldsFor` follows, so editing never invents a
  // split the account does not have.
  const fields = nameFieldsFor({ firstName: admin.firstName, lastName: admin.lastName, name: admin.name });

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "sm", variant: "secondary" })}>ویرایش</button>
      {open ? (
        <DialogShell title="ویرایش مدیر سکو" subtitle="دسترسی مدیریت سکو بدون تغییر می‌ماند؛ فقط نام و نام کاربری ورود تغییر می‌کند." onClose={() => setOpen(false)}>
          <ActionForm action={updatePlatformAdminAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <input type="hidden" name="adminUserId" value={admin.userId} />
            <AdminIdentityFields firstName={fields.firstName} lastName={fields.lastName} mobile={admin.mobile ?? ""} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setOpen(false)}>انصراف</button>
              <SubmitButton size="sm" pendingLabel="در حال ذخیره…">ذخیره تغییرات</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}

/**
 * Ending an administrator's platform access.
 *
 * Revocation, not deletion: the account and its password survive, because the person may
 * belong to a school later or be re-granted. The confirmation states that, since "delete"
 * is what an operator expects a danger control to do and this deliberately does less.
 *
 * The current administrator is never offered this control — `isSelf` comes from the
 * server's own comparison against the authenticated account, and the service refuses the
 * same request even if it were forged.
 */
export function RevokePlatformAdminControl({ admin }: { admin: { userId: string; name: string; isSelf: boolean } }) {
  const [confirming, setConfirming] = useState(false);
  const router = useRouter();

  if (admin.isSelf) {
    return <span className="text-xs text-muted">حساب شما</span>;
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={buttonClasses({ size: "sm", variant: "danger" })}>
        لغو دسترسی
      </button>
    );
  }

  return (
    <ActionForm
      action={revokePlatformAdminAction}
      className="grid gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3"
      onSuccess={() => {
        setConfirming(false);
        router.refresh();
      }}
    >
      <input type="hidden" name="adminUserId" value={admin.userId} />
      <p className="text-xs leading-6 text-muted">
        دسترسی مدیریت سکوی «{admin.name}» لغو می‌شود. حساب و گذرواژه‌اش پاک نمی‌شود و بعداً می‌توان دوباره به او دسترسی داد.
      </p>
      <div className="flex items-center gap-2">
        <SubmitButton size="sm" variant="danger" pendingLabel="در حال لغو…">تأیید لغو دسترسی</SubmitButton>
        <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setConfirming(false)}>انصراف</button>
      </div>
    </ActionForm>
  );
}
