"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { ActionForm, SubmitButton, type FormAction } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/field";
import { PasswordField, PasswordInput, PasswordRequirements } from "@/components/ui/password-field";
import { passwordRefusal } from "@/lib/password";
import { changeOwnPasswordAction, updateOwnProfileAction } from "../actions";

/**
 * Basic account information.
 *
 * Only the display name is editable, and the form says so rather than leaving the
 * mobile number looking like a field that merely failed to save: the number is
 * the login identity, and changing it is a separate, authorized operation. Role,
 * school membership, and account status are not inputs at all, so no crafted post
 * can reach them.
 *
 * The two name fields are controlled. React resets an uncontrolled form after an
 * action runs, so a rejected save would otherwise wipe what the user typed and
 * they would be correcting an empty form. A rejected value is also re-seeded from
 * the server's latest read, which only changes underneath them if an admin edited
 * them elsewhere meanwhile.
 *
 * On success the shell is refreshed, so the profile menu picks up the saved value
 * rather than optimistic client state.
 */
export function AccountProfileForm({
  firstName,
  lastName,
  mobile,
  mobileVerified,
  action = updateOwnProfileAction,
  mobileHint,
}: {
  firstName: string;
  lastName: string;
  mobile: string | null;
  mobileVerified: boolean;
  /**
   * The write path. The school and platform account pages render the same fields but
   * authorize and audit differently, so the caller supplies the action rather than the
   * component deciding which surface it is on.
   */
  action?: FormAction;
  /** The sentence under the read-only number, which differs between the two surfaces. */
  mobileHint?: string;
}) {
  const router = useRouter();
  const mobileId = useId();
  const [name, setName] = useState({ firstName, lastName });

  // Re-seed when the server's value changes, so the fields never silently reset to
  // stale text, while leaving anything the user is mid-edit alone.
  const [seeded, setSeeded] = useState({ firstName, lastName });
  if (seeded.firstName !== firstName || seeded.lastName !== lastName) {
    setSeeded({ firstName, lastName });
    setName({ firstName, lastName });
  }

  return (
    <ActionForm
      action={action}
      className="grid gap-4 sm:grid-cols-2"
      onSuccess={() => router.refresh()}
    >
      <Field label="نام" name="firstName">
        <Input
          name="firstName"
          value={name.firstName}
          onChange={(event) => setName((current) => ({ ...current, firstName: event.target.value }))}
          autoComplete="given-name"
          required
          maxLength={100}
        />
      </Field>
      {/* An account that has never saved a name pair has no last name to show, and
          the whole stored name is in the field above. The hint explains the empty
          field rather than letting a save fail on a required input with no reason
          given: splitting it is the user's call, which is the point. */}
      <Field
        label="نام خانوادگی"
        name="lastName"
        hint={name.lastName.length === 0 && name.firstName.trim().length > 0 ? "اگر نام شما بیش از یک بخش دارد، بخش دوم را این‌جا بنویسید" : undefined}
      >
        <Input
          name="lastName"
          value={name.lastName}
          onChange={(event) => setName((current) => ({ ...current, lastName: event.target.value }))}
          autoComplete="family-name"
          required
          maxLength={100}
        />
      </Field>

      {/* Read-only rather than disabled: a disabled control is skipped by keyboard
          navigation, and this value is worth reading and copying. */}
      <div className="grid gap-2 sm:col-span-2">
        <label htmlFor={mobileId} className="flex items-center justify-between gap-3 text-sm font-bold text-primary">
          <span>شماره همراه</span>
          <span className="text-xs font-normal text-muted">
            {mobileVerified ? "تأییدشده" : "تأییدنشده"} · نام کاربری ورود
          </span>
        </label>
        <input
          id={mobileId}
          dir="ltr"
          readOnly
          value={mobile ?? "—"}
          aria-describedby={`${mobileId}-hint`}
          className="min-h-11 w-full cursor-default rounded-xl border border-border bg-sage/50 px-3.5 text-start text-sm tracking-[0.04em] text-muted outline-none"
        />
        <p id={`${mobileId}-hint`} className="text-xs leading-6 text-muted">
          {mobileHint ?? "شماره همراه، نام کاربری ورود شماست و از این صفحه تغییر نمی‌کند. برای تغییر آن با مدیر مدرسه تماس بگیرید."}
        </p>
      </div>

      <div className="sm:col-span-2">
        <SubmitButton pendingLabel="در حال ذخیره…">ذخیره‌ی اطلاعات</SubmitButton>
      </div>
    </ActionForm>
  );
}

/**
 * Password change.
 *
 * The current password is required and is proven by the auth server against the
 * stored hash; this form never learns or forwards a hash. The current password is
 * entered through a plain field with a reveal control — not the requirement
 * checklist — because it is whatever the account already has, and showing today's
 * rules beside an existing password would mark it as failing rules it was never
 * asked to satisfy.
 *
 * The new password gets the checklist, and both fields that hold a new password can be
 * revealed independently: confirming a mistyped secret is the whole reason the
 * confirmation field exists, and revealing both is what makes a mismatch visible.
 *
 * The checklist is rendered once, under the confirmation field. Each of the two fields
 * would otherwise draw its own copy, and two identical lists stacked between the
 * confirmation and the button is the duplication this page was asked to remove; the
 * requirement text is about the password being chosen, so it belongs at the end of the
 * pair rather than beside either one alone.
 */
export function AccountPasswordForm() {
  // Both new-password values are held here, because everything the submit depends on is a
  // fact about the pair: the single checklist renders from the field it sits under, and
  // the match between the two is something neither field can see on its own. Deriving the
  // verdicts from these two values rather than keeping three more pieces of state is what
  // keeps them from drifting out of step with what is in the inputs.
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const newPasswordValid = newPassword.length > 0 && passwordRefusal(newPassword) === null;
  const confirmed = confirmation.length > 0 && passwordRefusal(confirmation) === null;
  const mismatch = confirmation.length > 0 && newPassword !== confirmation;

  return (
    <ActionForm action={changeOwnPasswordAction} className="grid gap-4">
      <CurrentPasswordField />
      <PasswordField
        label="گذرواژه‌ی تازه"
        name="newPassword"
        autoComplete="new-password"
        showRequirements={false}
        value={newPassword}
        onChange={setNewPassword}
      />
      <PasswordField
        label="تکرار گذرواژه‌ی تازه"
        name="confirmPassword"
        autoComplete="new-password"
        showRequirements={false}
        value={confirmation}
        onChange={setConfirmation}
      />

      {/* A confirmation that does not match is stated before the submit, because the
          confirmation field's own rules cannot see what the first field holds. */}
      {mismatch ? <p role="alert" className="text-xs font-bold text-danger">تکرار گذرواژه با گذرواژه‌ی تازه یکسان نیست.</p> : null}

      {/* The one copy of the rules for this form, directly below the confirmation field. */}
      <PasswordRequirements value={confirmation} />

      <p className="rounded-xl bg-sage/70 px-3.5 py-3 text-xs leading-6 text-muted">
        پس از تغییر، همین نشست و نشست‌های دیگر شما فعال می‌مانند و لازم نیست دوباره وارد شوید. گذرواژه به‌صورت متن ساده ذخیره یا ثبت نمی‌شود.
      </p>

      <div>
        <SubmitButton pendingLabel="در حال تغییر…" disabled={!newPasswordValid || !confirmed || mismatch}>تغییر گذرواژه</SubmitButton>
      </div>
    </ActionForm>
  );
}

/**
 * The password the account already has, with a reveal control.
 *
 * Deliberately not held to the new password's rules: an account whose password
 * predates them must still be able to change it, and a checklist would tell someone
 * their working password is unacceptable without offering anything to do about it.
 * The reveal control is what makes a mistyped current password recoverable here,
 * rather than being reported as a wrong password by the server.
 */
function CurrentPasswordField() {
  const [value, setValue] = useState("");
  return (
    <div className="grid gap-2">
      <label htmlFor="current-password" className="text-sm font-bold text-primary">گذرواژه‌ی فعلی</label>
      <PasswordInput
        id="current-password"
        name="currentPassword"
        label="گذرواژه‌ی فعلی"
        autoComplete="current-password"
        value={value}
        onChange={setValue}
        minLength={1}
        maxLength={128}
      />
    </div>
  );
}
