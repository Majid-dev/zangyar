import type { InputHTMLAttributes, TextareaHTMLAttributes } from "react";

import { FieldErrors } from "./action-form";

const controlClasses = "min-h-11 w-full rounded-xl border border-border bg-surface px-3.5 text-sm text-foreground outline-none transition placeholder:text-muted/70 focus:border-secondary focus:ring-4 focus:ring-secondary/10";

type LabelProps = { label: string; hint?: string; name?: string; message?: React.ReactNode; children: React.ReactNode };

/**
 * A field's label, its control, and — when the form asks to reserve it — the single line
 * a validation message goes on.
 *
 * `message` is what keeps a form still. A message written into the label's own row, or
 * dropped in beside the input, changes the field's height the moment it appears, so every
 * element below it moves as the administrator types — which is what made the class, grade,
 * and subject forms jump. Passing the message through this slot lays it out on a line that
 * is already there, so the form is the same height with the message as without it.
 *
 * Reserving the line is opt-in, by passing `message` — including passing `null`, which
 * reserves the line and leaves it empty. A field that does not pass it keeps the shape it
 * had: its server-side errors ride in the label row, and a form with no live rule of its
 * own grows no extra line. Reserving it everywhere would have added a line to every form
 * in the product to fix three of them.
 *
 * A server-side refusal arrives through the same slot as the live rule, so the two paths
 * land in the same place rather than one beside the label and one under the input.
 */
export function Field({ label, hint, name, message, children }: LabelProps) {
  const reservesMessageLine = message !== undefined;

  return (
    <label className="grid gap-2 text-sm font-bold text-primary">
      <span className="flex items-center justify-between gap-3">
        <span>{label}</span>
        {!reservesMessageLine && name ? <FieldErrors name={name} /> : null}
        {hint ? <span className="text-xs font-normal text-muted">{hint}</span> : null}
      </span>
      {children}
      {reservesMessageLine ? (
        <FieldMessage>
          {message}
          {name ? <FieldErrors name={name} /> : null}
        </FieldMessage>
      ) : null}
    </label>
  );
}

/**
 * The reserved line a field's validation message is written on.
 *
 * `min-h-5` holds exactly one line of the small text the messages use, so the slot keeps
 * its height whether it is empty or full — and a second message grows the slot's content
 * rather than moving whatever follows it. The colour and the announcement belong to the
 * message itself rather than to the slot, so an empty slot is genuinely empty rather than
 * an empty alert.
 */
export function FieldMessage({ children }: { children?: React.ReactNode }) {
  return <span className="block min-h-5 text-xs font-normal leading-5">{children}</span>;
}

/** One refusal, in the style every field message uses. */
export function FieldErrorMessage({ children }: { children: React.ReactNode }) {
  return <span role="alert" className="block text-danger">{children}</span>;
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${controlClasses} ${props.className ?? ""}`} aria-invalid={props["aria-invalid"] ?? undefined} {...props} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${controlClasses} min-h-28 py-3 ${props.className ?? ""}`} {...props} />;
}
