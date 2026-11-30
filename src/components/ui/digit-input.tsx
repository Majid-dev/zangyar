"use client";

import type { InputHTMLAttributes } from "react";

import { toAsciiDigits, toDigitsOnly } from "@/lib/digits";

type DigitsInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "inputMode" | "type"> & {
  /** Controlled value. Omit — with `defaultValue` — to let the field hold its own. */
  value?: string;
  onChange?: (value: string) => void;
};

/**
 * A field that holds digits and nothing else.
 *
 * Every numeric identifier in the product is typed into one of these — mobile numbers,
 * one-time codes, personnel codes, admission numbers, national IDs — because a value that
 * reaches the server as an identifier must be stored in one canonical spelling or a lookup
 * will miss it.
 *
 * ## How a character gets in
 *
 * A single typed character is checked *before* it is inserted, so a letter never appears
 * in the field at all. The check is made after digit translation, so a Persian digit is
 * allowed through and normalized by the change handler below — which is what makes a value
 * typed on a Persian keyboard the same string as one pasted from anywhere else.
 *
 * Longer input — a paste, or a drop — is allowed through and normalized by the same change
 * handler instead of being refused. Refusing it would be the worse failure of the two: a
 * number copied out of a message routinely arrives with a trailing space or a dash from the
 * sentence around it, and discarding the whole paste because of a formatting character
 * loses the number the person was trying to enter. So the paste lands, the non-digits are
 * removed, and what remains is the number.
 *
 * `inputMode` and `dir` default to a numeric, left-to-right field. The visual direction
 * matters: a Persian interface lays text out right-to-left, but a mobile number is a
 * sequence whose meaning is in its order, so it is shown the way it is dialled.
 */
export function DigitsInput({ value, onChange, className = "", dir = "ltr", ...props }: DigitsInputProps) {
  const controlled = value !== undefined;

  return (
    <input
      {...props}
      type="text"
      inputMode="numeric"
      dir={dir}
      // Held uncontrolled when no `value` is passed, so a server-rendered form keeps its
      // own field values without the page above becoming a client component. React patches
      // the node's `value` setter, so correcting it in place below also updates the tracker
      // React compares against, and the next render sees the corrected text.
      {...(controlled ? { value } : {})}
      onBeforeInput={(event) => {
        const data = (event as unknown as InputEvent).data;
        // Only a single character is refused here, and only when it is not a digit. A
        // composition event carries no `data` and is passed through whole: an IME commits
        // its text in one go, and blocking it mid-composition would break the input method
        // rather than filter its result.
        if (data && data.length === 1 && toAsciiDigits(data) !== toDigitsOnly(data)) {
          event.preventDefault();
        }
      }}
      onChange={(event) => {
        const next = toDigitsOnly(event.target.value);
        // An uncontrolled field's DOM value is corrected in place, so a filtered character
        // leaves no trace even though React never re-renders it.
        if (!controlled && event.target.value !== next) event.target.value = next;
        onChange?.(next);
      }}
      className={`${className} tabular-nums`}
    />
  );
}
