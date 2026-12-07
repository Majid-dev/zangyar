"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { DigitsInput } from "@/components/ui/digit-input";
import { Field, Input, Textarea } from "@/components/ui/field";
import { addSchoolMembershipAction, createSchoolAction, setSchoolMembershipStatusAction, setSchoolStatusAction, updateSchoolIdentityAction } from "@/features/schools/actions";
import type { SchoolStatus } from "@/features/schools/policy";

/**
 * Register a school.
 *
 * The code is the one field with a rule the browser can state, and it is the platform's
 * own identifier rather than an official authority code — the hint says so, because an
 * operator who misreads it will paste a ministry number and wonder why it is refused.
 */
export function CreateSchoolDialog() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "md" })}>
        + ثبت مدرسه
      </button>
      {open ? (
        <DialogShell title="ثبت مدرسه" subtitle="مدرسه پیش از هر مدیری وجود دارد؛ مدیر بعد از ثبت به آن متصل می‌شود." onClose={() => setOpen(false)}>
          <ActionForm action={createSchoolAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <Field label="نام مدرسه" name="name"><Input name="name" required autoFocus /></Field>
            {/* The Ministry of Education code: digits only, and a `DigitsInput` is what makes a
                letter impossible to type rather than merely refused on submit. */}
            <Field label="کد مدرسه" name="code" hint="کد رسمی آموزش‌وپرورش؛ فقط رقم" message={null}>
              <DigitsInput name="code" required placeholder="مثلاً ۱۸۳۴۴۵۶۷" maxLength={32} className="min-h-11 w-full rounded-xl border border-border bg-surface px-3.5 text-sm" />
            </Field>
            <Field label="منطقه زمانی" name="timezone" hint="پیش‌فرض Asia/Tehran">
              <Input name="timezone" defaultValue="Asia/Tehran" required dir="ltr" className="text-start" />
            </Field>
            <Field label="تلفن" name="phone" hint="اختیاری"><Input name="phone" inputMode="tel" dir="ltr" className="text-start" /></Field>
            <Field label="نشانی" name="address" hint="اختیاری"><Textarea name="address" /></Field>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setOpen(false)}>انصراف</button>
              <SubmitButton size="sm" pendingLabel="در حال ثبت…">ثبت مدرسه</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}

/**
 * Suspend, reactivate, or archive a school.
 *
 * Archiving is a one-way door and destroying nothing, so it asks for confirmation;
 * suspension is reversible and does not. Both say what they do to the school's writes,
 * because "suspended" alone does not tell an operator that history stays readable.
 */
export function SchoolStatusControl({ schoolId, status }: { schoolId: string; status: SchoolStatus }) {
  const [confirming, setConfirming] = useState(false);
  const targets: { status: SchoolStatus; label: string; tone: "secondary" | "danger" | "ghost" }[] = [];
  if (status === "ACTIVE") {
    targets.push({ status: "SUSPENDED", label: "تعلیق مدرسه", tone: "secondary" });
    targets.push({ status: "ARCHIVED", label: "بایگانی مدرسه", tone: "danger" });
  } else if (status === "SUSPENDED") {
    targets.push({ status: "ACTIVE", label: "فعال‌سازی دوباره", tone: "secondary" });
    targets.push({ status: "ARCHIVED", label: "بایگانی مدرسه", tone: "danger" });
  }

  if (targets.length === 0) {
    return <p className="text-xs text-muted">این مدرسه بایگانی شده است؛ بازگشتی برای آن تعریف نشده و داده‌هایش خواندنی می‌مانند.</p>;
  }

  return (
    <div className="flex flex-wrap items-start gap-2">
      {targets.map((target) =>
        target.status === "ARCHIVED" ? (
          <div key={target.status} className="w-full">
            {confirming ? (
              <ActionForm action={setSchoolStatusAction} className="grid gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3">
                <input type="hidden" name="schoolId" value={schoolId} />
                <input type="hidden" name="status" value="ARCHIVED" />
                <p className="text-xs leading-6 text-muted">بایگانی مدرسه چیزی را حذف نمی‌کند و ثبت‌نام‌ها را نمی‌بندد؛ فقط مدرسه را از حالت عملیاتی خارج می‌کند.</p>
                <div className="flex items-center gap-2">
                  <SubmitButton size="sm" variant="danger" pendingLabel="در حال بایگانی…">تأیید بایگانی</SubmitButton>
                  <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setConfirming(false)}>انصراف</button>
                </div>
              </ActionForm>
            ) : (
              <button type="button" onClick={() => setConfirming(true)} className={buttonClasses({ size: "sm", variant: "danger" })}>{target.label}</button>
            )}
          </div>
        ) : (
          <ActionForm key={target.status} action={setSchoolStatusAction}>
            <input type="hidden" name="schoolId" value={schoolId} />
            <input type="hidden" name="status" value={target.status} />
            <SubmitButton size="sm" variant={target.tone} pendingLabel="در حال تغییر…">{target.label}</SubmitButton>
          </ActionForm>
        ),
      )}
    </div>
  );
}

/** Change a school's own identity. Id, memberships, and every record stay where they are. */
export function EditSchoolIdentityDialog({ school }: { school: { id: string; name: string; code: string | null; timezone: string; phone: string | null; address: string | null } }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "sm", variant: "secondary" })}>ویرایش مشخصات</button>
      {open ? (
        <DialogShell title="ویرایش مشخصات مدرسه" subtitle="شناسه‌ی مدرسه و تمام داده‌های وابسته بدون تغییر می‌مانند." onClose={() => setOpen(false)}>
          <ActionForm action={updateSchoolIdentityAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <input type="hidden" name="schoolId" value={school.id} />
            <Field label="نام مدرسه" name="name"><Input name="name" defaultValue={school.name} required /></Field>
            <Field label="کد مدرسه" name="code" hint="خالی یعنی هنوز تعیین نشده" message={null}>
              <DigitsInput name="code" defaultValue={school.code ?? ""} placeholder="کد رسمی آموزش‌وپرورش" maxLength={32} className="min-h-11 w-full rounded-xl border border-border bg-surface px-3.5 text-sm" />
            </Field>
            <Field label="منطقه زمانی" name="timezone"><Input name="timezone" defaultValue={school.timezone} required dir="ltr" className="text-start" /></Field>
            <Field label="تلفن" name="phone"><Input name="phone" defaultValue={school.phone ?? ""} inputMode="tel" dir="ltr" className="text-start" /></Field>
            <Field label="نشانی" name="address"><Textarea name="address" defaultValue={school.address ?? ""} /></Field>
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
 * Connect an existing account to a school.
 *
 * The field is the mobile number because that is the login identity the platform uses;
 * no account is created here, so a number with no account is refused rather than
 * provisioned. The role is a two-option choice because a membership has exactly one.
 */
export function AddMemberDialog({ schoolId }: { schoolId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses({ size: "sm" })}>+ افزودن عضو</button>
      {open ? (
        <DialogShell title="افزودن عضو به مدرسه" subtitle="فقط حساب‌های موجود اضافه می‌شوند؛ این صفحه حساب نمی‌سازد." onClose={() => setOpen(false)}>
          <ActionForm action={addSchoolMembershipAction} className="mt-5 grid gap-4" onSuccess={() => setOpen(false)}>
            <input type="hidden" name="schoolId" value={schoolId} />
            <Field label="شماره همراه حساب" name="mobile"><Input name="mobile" required dir="ltr" className="text-start" placeholder="09XXXXXXXXX" inputMode="tel" /></Field>
            <Field label="نقش" name="role" hint="هر عضویت دقیقاً یک نقش دارد">
              <div className="grid grid-cols-2 gap-2">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm font-bold text-primary">
                  <input type="radio" name="role" value="SCHOOL_ADMIN" defaultChecked className="size-4" /> مدیر مدرسه
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm font-bold text-primary">
                  <input type="radio" name="role" value="TEACHER" className="size-4" /> دبیر
                </label>
              </div>
            </Field>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setOpen(false)}>انصراف</button>
              <SubmitButton size="sm" pendingLabel="در حال افزودن…">افزودن عضو</SubmitButton>
            </div>
          </ActionForm>
        </DialogShell>
      ) : null}
    </>
  );
}

/**
 * The access decision for one membership, in the row.
 *
 * Only the moves that make sense are offered: an active membership can be suspended or
 * revoked, a suspended one can be restored or revoked, and a revoked one can be
 * restored. A membership is never deleted — it is the record of the person's
 * relationship to the school.
 */
export function MemberStatusActions({ schoolId, membershipId, status }: { schoolId: string; membershipId: string; status: string }) {
  // Suspension is the one access decision offered here: it is reversible, and it already
  // says everything "revoke" would in this list. The moves are otherwise the status
  // transitions the membership allows.
  const moves: { status: "ACTIVE" | "SUSPENDED"; label: string }[] = [];
  if (status === "ACTIVE") {
    moves.push({ status: "SUSPENDED", label: "تعلیق" });
  } else if (status === "SUSPENDED" || status === "REVOKED" || status === "PENDING_ADMIN_APPROVAL" || status === "REJECTED") {
    moves.push({ status: "ACTIVE", label: "فعال‌سازی" });
  }

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {moves.map((move) => (
        <ActionForm key={move.status} action={setSchoolMembershipStatusAction}>
          <input type="hidden" name="schoolId" value={schoolId} />
          <input type="hidden" name="membershipId" value={membershipId} />
          <input type="hidden" name="status" value={move.status} />
          <SubmitButton size="sm" variant="ghost" pendingLabel="…">{move.label}</SubmitButton>
        </ActionForm>
      ))}
    </div>
  );
}
