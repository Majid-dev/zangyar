"use client";

import { useState } from "react";

import { Field, FieldErrorMessage, Input } from "@/components/ui/field";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import type { ActionResult } from "@/lib/actions/result";
import { duplicateCodeMessage, findDuplicateCode } from "../validation";

type CatalogField = { name: string; label: string; placeholder?: string; dir?: "ltr" | "rtl" };

/**
 * The create form for a catalogue list, with the code rule applied as you type.
 *
 * A grade and a subject are created from the same shape — a code, a name, and for a
 * grade an order — so they share one form rather than two that differ only in their
 * labels. What the form adds over a bare set of inputs is the duplicate check: the
 * school's existing codes are passed in, and a typed code that collides with one of them
 * is named on the spot with the record that holds it.
 *
 * The submit is disabled while the code collides, which is what makes the check
 * validation rather than a warning on a form that submits regardless. The server
 * enforces the same rule independently — the unique index decides it, not this — so the
 * two can only ever agree about *what* is a duplicate, never about whether it is allowed.
 *
 * The refusal is written on the field's own reserved line rather than into its label row.
 * It used to sit beside the label, which meant the sentence appeared and disappeared as
 * the administrator typed and the whole form moved with it — and on the two-column
 * layout it reflowed the neighbouring field as well. The line is reserved, so nothing
 * moves; see `Field`'s `message` slot.
 */
export function CatalogCreateForm({
  action,
  fields,
  peers,
  peerLabel,
  submitLabel,
}: {
  action: (previous: unknown, formData: FormData) => Promise<ActionResult<unknown>>;
  fields: CatalogField[];
  peers: readonly { id: string; code: string; name: string }[];
  peerLabel: string;
  submitLabel: string;
}) {
  const [codeValid, setCodeValid] = useState(true);
  const [clash, setClash] = useState<{ code: string; name: string } | null>(null);

  return (
    <ActionForm action={action} className="mt-5 grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
      {fields.map((field) => (
        <Field
          key={field.name}
          label={field.label}
          name={field.name}
          message={field.name === "code" && clash ? <FieldErrorMessage>{duplicateCodeMessage(clash, peerLabel)}</FieldErrorMessage> : null}
        >
          <Input
            name={field.name}
            placeholder={field.placeholder}
            dir={field.dir}
            className={field.dir === "ltr" ? "text-start" : undefined}
            required={field.name !== "sortOrder"}
            onChange={field.name === "code" ? (event) => {
              const next = findDuplicateCode(peers, event.target.value, null);
              setClash(next);
              setCodeValid(next === null && event.target.value.trim().length > 0);
            } : undefined}
            aria-invalid={field.name === "code" && clash ? true : undefined}
            defaultValue={field.name === "sortOrder" ? "0" : undefined}
            type={field.name === "sortOrder" ? "number" : undefined}
          />
        </Field>
      ))}
      <div className="sm:col-span-2">
        <SubmitButton
          className="inline-flex min-h-9 items-center justify-center rounded-xl bg-primary px-3 text-xs font-bold text-white transition-colors hover:bg-primary/90 disabled:opacity-60"
          pendingLabel="در حال افزودن…"
          disabled={!codeValid}
        >
          {submitLabel}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
