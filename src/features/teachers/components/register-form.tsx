"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { ActionFeedback, SubmitButton } from "@/components/ui/action-form";
import { DigitsInput } from "@/components/ui/digit-input";
import { Field, Input } from "@/components/ui/field";
import { PasswordField, PasswordRequirements } from "@/components/ui/password-field";
import { normalizeIranianMobile } from "@/lib/mobile";
import type { ActionState } from "@/lib/actions/result";

import { completeRegistrationAction, requestRegistrationCodeAction } from "../actions";

/**
 * Public teacher registration.
 *
 * Three steps on one page: give the mobile number, prove it with a code, then
 * supply a name and password. The number must already have been authorized by a
 * School Admin — that is the whole eligibility rule, and it is enforced
 * server-side.
 *
 * The number is typed here rather than carried in a link, because no school needs
 * to send anything: the admin's registration of the number is the invitation.
 *
 * Every numeric field is a `DigitsInput`, so Persian and Arabic numerals are
 * translated and anything that is not a digit cannot be entered; the password field
 * carries the product's requirement checklist, because registration is where a
 * password is first chosen and a refusal with no visible rule is the one failure a
 * person cannot act on.
 */
export function TeacherRegistrationForm() {
  const [requestState, requestAction] = useActionState<ActionState<unknown>, FormData>(requestRegistrationCodeAction, null);
  const [completeState, completeAction] = useActionState<ActionState<unknown>, FormData>(completeRegistrationAction, null);

  // The number a code was sent to. Held here so the later steps submit the same
  // value; the server re-validates and re-normalizes it regardless.
  const [mobile, setMobile] = useState("");
  const [clientError, setClientError] = useState<string | null>(null);
  // The confirmation field's text, held only so the single requirement checklist below it
  // can track what is being typed. The password itself stays uncontrolled, because nothing
  // here needs to compare the two — the server does that, and its refusal is reported
  // under the confirmation field.
  const [confirmation, setConfirmation] = useState("");

  const codeSent = Boolean(requestState?.ok);
  // An unauthorized number is reported explicitly; the message names no school.
  const notAuthorized = Boolean(requestState && !requestState.ok);
  // The server's own refusal for a field, surfaced under that field. This form posts
  // through `useActionState` rather than `ActionForm`, so it has no field-error
  // context above it and reads the failure it needs directly.
  const passwordError = completeState && !completeState.ok ? completeState.fieldErrors?.password?.[0] ?? null : null;
  const confirmError = completeState && !completeState.ok ? completeState.fieldErrors?.confirmPassword?.[0] ?? null : null;

  if (completeState?.ok) {
    return (
      <div className="mt-8 space-y-5">
        <div className="rounded-2xl border border-success/25 bg-success/8 p-5">
          <p className="text-sm font-black text-success">ثبت‌نام شما انجام شد.</p>
          <p className="mt-2 text-sm leading-7 text-muted">
            مشخصات شما ثبت شد، اما دسترسی به منابع مدرسه پس از <span className="font-bold text-primary">تأیید مدیر مدرسه</span> فعال می‌شود.
            تا آن زمان می‌توانید وارد سامانه شوید، ولی به بخش‌های مدرسه دسترسی نخواهید داشت.
          </p>
        </div>
        <Link href="/login" className="inline-flex min-h-12 items-center rounded-xl bg-primary px-5 text-sm font-bold text-white hover:bg-primary/90">
          ورود به زنگ‌یار
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-8 space-y-6">
      {/* Step 1 — the mobile number */}
      <form
        action={requestAction}
        noValidate
        onSubmit={(event) => {
          // Guard the format locally for a faster round trip; the server validates
          // independently and the action still receives the raw field value.
          const normalized = normalizeIranianMobile(mobile);
          if (!normalized || !/^09\d{9}$/.test(normalized)) {
            event.preventDefault();
            setClientError("شماره همراه باید با ۰۹ شروع شود و ۱۱ رقم باشد.");
            return;
          }
          setClientError(null);
          setMobile(normalized);
        }}
      >
        <div className="grid gap-3">
          <label htmlFor="register-mobile" className="text-sm font-bold text-primary">شماره همراه</label>
          <DigitsInput
            id="register-mobile"
            name="mobile"
            autoComplete="tel"
            required
            value={mobile}
            onChange={setMobile}
            placeholder="09120000000"
            maxLength={11}
            className="min-h-12 border border-border bg-surface px-3.5 text-base tracking-[0.06em]"
          />
          {clientError ? <p role="alert" className="text-xs font-bold text-danger">{clientError}</p> : null}
          <div>
            <SubmitButton size="md" pendingLabel="در حال بررسی…">
              {codeSent ? "ارسال دوباره‌ی کد" : "دریافت کد تأیید"}
            </SubmitButton>
          </div>
        </div>
      </form>

      {/* A number no school authorized. Deliberately names no school. */}
      {notAuthorized ? (
        <p role="alert" className="rounded-xl border border-danger/25 bg-danger/8 px-3.5 py-3 text-sm font-bold leading-6 text-danger">
          این شماره همراه برای ثبت‌نام دبیر در هیچ مدرسه‌ای مجاز نشده است. برای عضویت، از مدیر مدرسه بخواهید شماره‌ی شما را ثبت کند.
        </p>
      ) : null}

      {/* Steps 2 and 3 — code, then identity and password. Shown once a code has
          gone out, so a code cannot be submitted for a number never checked. */}
      {codeSent ? (
        <form action={completeAction} className="grid gap-5 border-t border-border pt-6" noValidate>
          <input type="hidden" name="mobile" value={mobile} />

          <p className="rounded-xl bg-sage px-3.5 py-3 text-xs leading-6 text-primary">
            کد تأیید به شماره <span dir="ltr">{mobile}</span> ارسال شد. آن را وارد کنید و مشخصات خود را تکمیل کنید.
          </p>

          <Field label="کد تأیید" name="code" hint="رقم‌های ارسال‌شده">
            <DigitsInput name="code" required autoComplete="one-time-code" maxLength={10} className="min-h-11 px-3.5 text-sm tracking-[0.3em]" />
          </Field>
          <Field label="نام" name="firstName"><Input name="firstName" required autoComplete="given-name" /></Field>
          <Field label="نام خانوادگی" name="lastName"><Input name="lastName" required autoComplete="family-name" /></Field>
          <Field label="کد پرسنلی" name="personnelCode" hint="اختیاری؛ فقط رقم">
            <DigitsInput name="personnelCode" autoComplete="off" maxLength={50} className="min-h-11 px-3.5 text-sm" />
          </Field>

          <PasswordField label="گذرواژه" name="password" autoComplete="new-password" serverError={passwordError} showRequirements={false} />
          {/* The confirmation is held to the same character rules, so the two fields
              cannot disagree about what is acceptable — and revealing both is what
              makes a mismatch visible. The rules are listed once, below this field,
              rather than under both fields of the pair. */}
          <PasswordField
            label="تکرار گذرواژه"
            name="confirmPassword"
            autoComplete="new-password"
            serverError={confirmError}
            showRequirements={false}
            value={confirmation}
            onChange={setConfirmation}
          />
          <PasswordRequirements value={confirmation} />

          <SubmitButton size="lg" pendingLabel="در حال ثبت‌نام…">تکمیل ثبت‌نام</SubmitButton>
          <ActionFeedback state={completeState} />

          <p className="text-xs leading-6 text-muted">
            نام و کد پرسنلی خود را خودتان وارد می‌کنید؛ مدیر مدرسه فقط شماره همراه را مجاز کرده است. شماره همراه پس از تأیید کد قابل تغییر نیست، چون نام کاربری شماست. دسترسی شما پس از تأیید مدیر مدرسه فعال می‌شود.
          </p>
        </form>
      ) : null}

      <ActionFeedback state={requestState} />

      <p className="text-xs leading-6 text-muted">
        قبلاً ثبت‌نام کرده‌اید؟ <Link href="/login" className="font-bold text-secondary hover:text-primary">ورود به حساب</Link>
      </p>
    </div>
  );
}
