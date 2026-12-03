"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { PasswordField, PasswordRequirements } from "@/components/ui/password-field";
import { nameFieldsFor } from "@/features/account/profile";
import { passwordRefusal } from "@/lib/password";
import {
  createSchoolManagerAction,
  removeSchoolManagerAction,
  setSchoolManagerStatusAction,
  updateSchoolManagerAction,
} from "@/features/school-managers/actions";
import type { SchoolManagerRow } from "@/features/school-managers/services";

type SchoolOption = { id: string; name: string; code: string | null; status: "ACTIVE" | "SUSPENDED" | "ARCHIVED" };

/** The shared identity fields; the create and edit dialogs differ only in the school. */
function ManagerIdentityFields({ firstName, lastName, mobile }: { firstName?: string; lastName?: string; mobile?: string }) {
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
 * Registering a school's manager.
 *
 * One form for the two outcomes the platform actually has: the number is new, in which case
 * a verified account is created for it, or it already belongs to an account, which is
 * attached to the school instead of being duplicated. The choice of school comes first,
 * because a manager is created *for* a school — that is the relationship being established.
 */
export function CreateSchoolManagerDialog({ schools }: { schools: SchoolOption[] }) {
  const [open, setOpen] = useState(false);
  const passwordId = useId();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const mismatch = confirmation.length > 0 && password !== confirmation;
  const passwordOk = password.length === 0 ? confirmation.length === 0 : passwordRefusal(password) === null && !mismatch;
  // An archived school takes no members, so it is not offered.
  const selectable = schools.filter((school) => school.status !== "ARCHIVED");

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "md" })}>
        + افزودن مدیر مدرسه
      </button>
      {open ? (
        <DialogShell
          title="افزودن مدیر مدرسه"
          subtitle="حساب مدیر به مدرسه‌ی انتخاب‌شده متصل می‌شود. اگر شماره از قبل حساب داشته باشد، همان حساب استفاده می‌شود."
          onClose={() => setOpen(false)}
        >
          <ActionForm action={createSchoolManagerAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <Field label="مدرسه" name="schoolId">
              <select
                name="schoolId"
                required
                defaultValue={selectable[0]?.id ?? ""}
                className="min-h-11 w-full rounded-xl border border-border bg-surface px-3.5 text-sm text-foreground outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/10"
              >
                {selectable.map((school) => (
                  <option key={school.id} value={school.id}>{school.name}{school.code ? ` (${school.code})` : ""}</option>
                ))}
              </select>
            </Field>

            <ManagerIdentityFields />

            <div className="grid gap-3 border-t border-border pt-4">
              <p className="text-xs leading-6 text-muted">گذرواژه اختیاری است؛ اگر خالی بماند، مدیر خودش از صفحه‌ی تنظیمات حساب گذرواژه تعیین می‌کند.</p>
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
              <SubmitButton size="sm" pendingLabel="در حال افزودن…" disabled={!passwordOk}>افزودن مدیر</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}

/** Editing a manager's name and login number. Their schools and roles are unchanged. */
export function EditSchoolManagerDialog({ manager }: { manager: SchoolManagerRow }) {
  const [open, setOpen] = useState(false);
  const fields = nameFieldsFor({ firstName: manager.firstName, lastName: manager.lastName, name: manager.name });

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "sm", variant: "secondary" })}>ویرایش</button>
      {open ? (
        <DialogShell title="ویرایش مدیر مدرسه" subtitle="نام و شماره‌ی ورود تغییر می‌کند؛ مدرسه‌ها و دسترسی‌ها ثابت می‌مانند." onClose={() => setOpen(false)}>
          <ActionForm action={updateSchoolManagerAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <input type="hidden" name="userId" value={manager.userId} />
            <ManagerIdentityFields firstName={fields.firstName} lastName={fields.lastName} mobile={manager.mobile ?? ""} />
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
 * Suspending or restoring one membership.
 *
 * Reversible and history-preserving, so it asks for no confirmation: suspension only stops
 * access, and the membership stays on the row. The label names the school, because a person
 * may hold several and "suspend" alone would not say which.
 */
export function ManagerMembershipActions({ schoolId, membershipId, status, schoolName }: { schoolId: string; membershipId: string; status: string; schoolName: string }) {
  const next = status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
  return (
    <ActionForm action={setSchoolManagerStatusAction} className="inline-flex">
      <input type="hidden" name="schoolId" value={schoolId} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <input type="hidden" name="status" value={next} />
      <SubmitButton size="sm" variant={next === "SUSPENDED" ? "danger" : "secondary"} pendingLabel="…">
        {next === "SUSPENDED" ? `تعلیق دسترسی در ${schoolName}` : `فعال‌سازی در ${schoolName}`}
      </SubmitButton>
    </ActionForm>
  );
}

/**
 * Removing a manager's school access, with confirmation.
 *
 * The wording states what actually happens — memberships are ended and the account is kept
 * — because "delete" is what a danger control leads an operator to expect and this
 * deliberately does less. It is the same confirmation pattern the school archive control
 * uses: a reveal, a sentence, then the irreversible-looking button.
 */
export function RemoveSchoolManagerControl({ manager }: { manager: SchoolManagerRow }) {
  const [confirming, setConfirming] = useState(false);
  const router = useRouter();

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={buttonClasses({ size: "sm", variant: "danger" })}>
        حذف دسترسی
      </button>
    );
  }

  return (
    <ActionForm
      action={removeSchoolManagerAction}
      className="grid gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3"
      onSuccess={() => {
        setConfirming(false);
        router.refresh();
      }}
    >
      <input type="hidden" name="userId" value={manager.userId} />
      <p className="text-xs leading-6 text-muted">
        دسترسی «{manager.name}» به همه‌ی مدرسه‌ها لغو می‌شود. اگر این حساب هیچ سابقه‌ای نداشته باشد، با عضویت‌هایش حذف می‌شود؛ در غیر این صورت حساب می‌ماند و فقط دسترسی‌اش برداشته می‌شود.
      </p>
      <div className="flex items-center gap-2">
        <SubmitButton size="sm" variant="danger" pendingLabel="در حال لغو…">تأیید لغو دسترسی</SubmitButton>
        <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setConfirming(false)}>انصراف</button>
      </div>
    </ActionForm>
  );
}
