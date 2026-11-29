"use client";

import { useState } from "react";

import { Field, FieldErrorMessage, Input } from "@/components/ui/field";
import { classroomCapacityError, duplicateCodeMessage, findDuplicateCode } from "../validation";

/** The sibling records a code could collide with, and what to call them in the message. */
export type CodePeer = { id: string; code: string; name: string };

/**
 * A code field that knows what the school's other codes are.
 *
 * The rule is checked here as well as on the server, and neither is redundant. The
 * server is the authority — a form cannot be trusted to enforce anything, and two
 * administrators saving at once are decided by the unique index rather than by what
 * their browsers believed. This side exists so the answer arrives as the administrator
 * types: a duplicate is a fact about data already on the page, and a round trip to be
 * told something the page could have said is a worse form.
 *
 * The comparison is the same function the server's constraint mapping leads to, so the
 * two cannot disagree about what counts as a duplicate — in particular it does not fold
 * case, because the stored index does not, and refusing a value the database would
 * accept is a worse failure than a near-miss the server still catches.
 *
 * The input stays uncontrolled and named, so the form submits exactly what is in it; the
 * component's own state exists only to decide whether that value is acceptable.
 */
export function CodeField({
  peers,
  excludeId,
  label,
  defaultValue = "",
  peerLabel,
  onValidityChange,
}: {
  peers: readonly CodePeer[];
  /** The record being edited, so re-saving its own code is not a duplicate. */
  excludeId?: string;
  label: string;
  defaultValue?: string;
  /** What the colliding record is called — "کلاس", "پایه" — for the message. */
  peerLabel: string;
  /** Reported upward so a form can disable its submit while the value is refused. */
  onValidityChange?: (valid: boolean) => void;
}) {
  const [clash, setClash] = useState(() => findDuplicateCode(peers, defaultValue, excludeId));

  return (
    <Field
      label={label}
      name="code"
      // The message goes in the field's reserved line rather than beside its label, so a
      // code typed into a two-column row does not grow one column and shove the other
      // down — which is what happened when this sentence was written into the label row.
      message={clash ? <FieldErrorMessage>{duplicateCodeMessage(clash, peerLabel)}</FieldErrorMessage> : null}
    >
      <Input
        name="code"
        defaultValue={defaultValue}
        onChange={(event) => {
          const next = findDuplicateCode(peers, event.target.value, excludeId);
          setClash(next);
          onValidityChange?.(next === null && event.target.value.trim().length > 0);
        }}
        required
        dir="ltr"
        className="text-start"
        aria-invalid={clash ? true : undefined}
      />
    </Field>
  );
}

/**
 * A capacity field that says why the number is unacceptable before it is submitted.
 *
 * Blank is valid: the column is nullable and a school that has not settled a room's
 * capacity is not making a mistake. What is refused is a number below the database's own
 * floor, above the product's ceiling, or not a number at all — each with its own
 * sentence, because "invalid capacity" tells the administrator nothing they can act on.
 */
export function CapacityField({
  defaultValue = "",
  onValidityChange,
}: {
  defaultValue?: string;
  onValidityChange?: (valid: boolean) => void;
}) {
  const [error, setError] = useState(() => classroomCapacityError(defaultValue));
  return (
    <Field
      label="ظرفیت"
      name="capacity"
      hint="اختیاری"
      // The same reserved line the code field uses, so the pair of fields in this row grow
      // and shrink together instead of one of them pushing the row's height around.
      message={error ? <FieldErrorMessage>{error}</FieldErrorMessage> : null}
    >
      <Input
        name="capacity"
        type="number"
        inputMode="numeric"
        min={1}
        dir="ltr"
        className="text-start"
        defaultValue={defaultValue}
        onChange={(event) => {
          const next = classroomCapacityError(event.target.value);
          setError(next);
          onValidityChange?.(next === null);
        }}
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}
