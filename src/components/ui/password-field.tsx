"use client";

import { useId, useState } from "react";

import { Icon } from "@/components/layout/icon";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordRefusal,
  passwordRequirementStatus,
} from "@/lib/password";

/**
 * A password input with a reveal control.
 *
 * The toggle is the whole reason this is a component rather than a class list: the
 * eye button has to be positioned over the field, name the field it controls, and
 * report its own pressed state, and those three details are what a copy of the markup
 * gets wrong. It is used for *every* password field, including the ones that are not
 * choosing a new password — entering an existing one benefits from the same second
 * chance at a mistyped keystroke.
 *
 * The input is always rendered left-to-right and with a Latin autocomplete hint: a
 * password is an opaque ASCII sequence, so laying it out in the RTL flow would put the
 * caret and the trailing character in the position the reader does not expect.
 */
export function PasswordInput({
  id,
  name,
  autoComplete,
  value,
  onChange,
  required = true,
  disabled = false,
  minLength = PASSWORD_MIN_LENGTH,
  maxLength = PASSWORD_MAX_LENGTH,
  invalid,
  describedBy,
  label,
}: {
  id?: string;
  name: string;
  autoComplete: "current-password" | "new-password" | "off";
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  minLength?: number;
  maxLength?: number;
  invalid?: boolean;
  describedBy?: string;
  /** The accessible name for the toggle, e.g. "نمایش گذرواژه". */
  label: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);

  return (
    // `dir="ltr"` on the wrapper, matching the input itself. The toggle is placed with
    // logical insets (`end-1.5`) and the input reserves room for it with `pe-12`, and both
    // of those resolve against the *wrapper's* direction. Inheriting the page's RTL put
    // the eye on the left while the password — an opaque LTR sequence — reads from the
    // left, so the control sat over the first characters. The wrapper states the direction
    // its contents are laid out in, which is what keeps the toggle on the right in an
    // otherwise right-to-left interface.
    <span dir="ltr" className="relative flex items-center">
      <input
        id={inputId}
        name={name}
        type={visible ? "text" : "password"}
        autoComplete={autoComplete}
        required={required}
        disabled={disabled}
        minLength={minLength}
        maxLength={maxLength}
        dir="ltr"
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-12 w-full rounded-xl border border-border bg-surface px-3.5 pe-12 text-start text-base tracking-[0.02em] text-foreground outline-none transition placeholder:text-muted/60 focus:border-secondary focus:ring-4 focus:ring-secondary/10 disabled:opacity-60"
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        disabled={disabled}
        aria-label={visible ? `پنهان کردن ${label}` : `نمایش ${label}`}
        aria-pressed={visible}
        aria-controls={inputId}
        className="absolute end-1.5 flex size-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-sage hover:text-primary disabled:opacity-50"
      >
        <Icon name={visible ? "eye-off" : "eye"} />
      </button>
    </span>
  );
}

/**
 * The checklist of password rules, for a field or for a form.
 *
 * Exported separately from `PasswordField` so a form with two password fields — a new
 * password and its confirmation — can show the list *once* rather than under both. Two
 * identical checklists stacked on one screen is noise: the person reads one, and the
 * second only adds height between the confirmation field and the button beneath it.
 *
 * `aria-live` so a requirement that just became satisfied is announced rather than only
 * coloured — the marking is a change in state, and a state a screen reader cannot
 * perceive is not feedback. An untouched field shows every rule as unmet rather than
 * vacuously satisfying the character-set ones.
 */
export function PasswordRequirements({ value, id }: { value: string; id?: string }) {
  return (
    <ul id={id} aria-live="polite" className="grid gap-1.5 text-xs leading-5">
      {passwordRequirementStatus(value).map(({ requirement, met }) => (
        <li key={requirement.key} className={`flex items-center gap-2 ${met ? "text-success" : "text-muted"}`}>
          <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-black ${met ? "bg-success/15 text-success" : "bg-sage text-muted"}`}>
            {met ? "✓" : "•"}
          </span>
          <span>{requirement.label}</span>
          <span className="sr-only">{met ? "رعایت شده" : "رعایت نشده"}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A password field that states its rules while they are being satisfied.
 *
 * The rules are shown rather than enforced silently, because the alternative is a
 * refused submission with no way to know which of several requirements failed. Each
 * line marks itself as it is met, so the person can see what is left instead of
 * guessing at the shape the field wants.
 *
 * The list is rendered from `PASSWORD_REQUIREMENTS` — the same data the server's
 * schemas refine against — so a rule cannot be shown here and not enforced there, or
 * the reverse.
 *
 * ## Why the value is never transformed
 *
 * A password is a secret the person chose, so it is submitted exactly as typed. The
 * requirements are *checked* — including the one that only English characters are
 * accepted — but nothing is rewritten on the way through, because silently altering a
 * password makes it one its owner cannot reproduce. A digit typed in Persian is
 * refused with a sentence; it is never quietly replaced.
 *
 * ## Showing the list once
 *
 * `showRequirements={false}` suppresses the field's own list so a form with two password
 * fields can render `PasswordRequirements` once, under the confirmation field, where the
 * instruction asks for it. The field still reports its verdict upward through
 * `onValidityChange`, so gating the submit is unaffected.
 */
export function PasswordField({
  label,
  name,
  autoComplete,
  hint,
  required = true,
  defaultValue,
  value: controlledValue,
  onChange: onControlledChange,
  serverError,
  onValidityChange,
  showRequirements = true,
}: {
  label: string;
  name: string;
  autoComplete: "current-password" | "new-password" | "off";
  hint?: string;
  required?: boolean;
  defaultValue?: string;
  /** Controlled value. Omit — with `defaultValue` — to let the field hold its own. */
  value?: string;
  onChange?: (value: string) => void;
  /** A refusal from the server, shown below the requirements it failed. */
  serverError?: string | null;
  /** Reports the field's own verdict upward, so a form can gate its submit. */
  onValidityChange?: (valid: boolean) => void;
  /** Whether this field renders the requirement list itself. */
  showRequirements?: boolean;
}) {
  const inputId = useId();
  const listId = useId();
  const [ownValue, setOwnValue] = useState(defaultValue ?? "");
  // Controlled when the caller passes a value: a form that has to check the password
  // before submitting needs the text itself, and one that only renders the checklist
  // does not, so both shapes are supported rather than forcing every caller to hold it.
  const value = controlledValue ?? ownValue;
  const refusal = value.length > 0 ? passwordRefusal(value) : null;

  function handleChange(next: string) {
    if (controlledValue === undefined) setOwnValue(next);
    onControlledChange?.(next);
    onValidityChange?.(next.length === 0 ? !required : passwordRefusal(next) === null);
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={inputId} className="text-sm font-bold text-primary">{label}</label>
        {hint ? <span className="text-xs font-normal text-muted">{hint}</span> : null}
      </div>

      <PasswordInput
        id={inputId}
        name={name}
        label={label}
        autoComplete={autoComplete}
        required={required}
        value={value}
        invalid={Boolean(refusal) || Boolean(serverError)}
        describedBy={showRequirements ? listId : undefined}
        onChange={handleChange}
      />

      {showRequirements ? <PasswordRequirements value={value} id={listId} /> : null}

      {serverError ? <p role="alert" className="text-xs font-bold text-danger">{serverError}</p> : null}
    </div>
  );
}
