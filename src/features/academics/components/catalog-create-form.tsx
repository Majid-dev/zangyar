"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";

import { ActionForm, FieldErrors } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { DigitsInput } from "@/components/ui/digit-input";
import { Input } from "@/components/ui/field";
import type { ActionResult } from "@/lib/actions/result";
import { duplicateCodeMessage, findDuplicateCode } from "../validation";

type CatalogField = { name: string; label: string; placeholder?: string; dir?: "ltr" | "rtl"; digits?: boolean };

/**
 * The create form for a catalogue list, laid out as one row.
 *
 * A grade and a subject are created from the same shape — a code, a name, and for a
 * grade an order — so they share one form rather than two that differ only in their
 * labels. The fields and the Add button sit on a single horizontal line on a wide
 * screen, and stack on a narrow one; the form previously occupied two columns with the
 * button on a row of its own, which left a band of empty space under either form and
 * pushed the button away from the fields it belongs to.
 *
 * ## Where the refusal goes
 *
 * A duplicate code is named on the code field's own line, and the form's own
 * submission errors — a refusal the server raised that the live check could not
 * predict — appear directly beneath the Add button, which is the control the person
 * just pressed. Putting them anywhere else means reading an error in one place and
 * looking for its cause in another.
 *
 * The line the code message occupies is always reserved, so the row does not change
 * height as the administrator types and the neighbouring fields never move.
 *
 * The submit is disabled while the code collides, which is what makes the check
 * validation rather than a warning on a form that submits regardless. The server
 * enforces the same rule independently — the unique index decides it, not this — so the
 * two can only ever agree about *what* is a duplicate, never about whether it is allowed.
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
    <ActionForm action={action} className="mt-4">
      <div className="flex flex-wrap items-start gap-2">
        {fields.map((field) => (
          <label
            key={field.name}
            className={`grid gap-1.5 text-xs font-bold text-primary ${field.name === "code" ? "w-24" : field.name === "sortOrder" ? "w-20" : "min-w-40 flex-1"}`}
          >
            <span className="flex items-center justify-between gap-2">
              <span>{field.label}</span>
              {/* Server-side refusals ride on the label row for the fields that have no
                  live rule of their own, so a duplicate the index caught still lands
                  here even when the browser's check could not know about it. */}
              {field.name !== "code" ? <FieldErrors name={field.name} /> : null}
            </span>
            {field.digits ? (
              <DigitsInput name={field.name} placeholder={field.placeholder} maxLength={6} defaultValue={field.name === "sortOrder" ? "0" : undefined} className="min-h-10 border border-border bg-surface px-3 text-sm" />
            ) : (
              <Input
                name={field.name}
                placeholder={field.placeholder}
                dir={field.dir}
                className={`min-h-10 text-sm ${field.dir === "ltr" ? "text-start" : ""}`}
                required={field.name !== "sortOrder"}
                onChange={field.name === "code" ? (event) => {
                  const next = findDuplicateCode(peers, event.target.value, null);
                  setClash(next);
                  setCodeValid(next === null && event.target.value.trim().length > 0);
                } : undefined}
                aria-invalid={field.name === "code" && clash ? true : undefined}
              />
            )}
          </label>
        ))}

        <div className="grid gap-1.5">
          {/* An empty label row keeps the button aligned with the inputs rather than
              floating up beside the labels. */}
          <span className="min-h-4 text-xs font-bold text-primary" aria-hidden="true" />
          <SubmitForCatalog disabled={!codeValid} label={submitLabel} />
        </div>
      </div>

      {/* Reserved, so the row's height is the same with a message as without one. The
          code's own server refusal lands here beside the live message: the live check can
          only see the codes the page was rendered with, so a collision created by another
          administrator arrives from the server and must still be shown on the field it
          belongs to. */}
      <p className="mt-1.5 min-h-5 text-xs leading-5">
        {clash ? (
          <span role="alert" className="block text-danger">{duplicateCodeMessage(clash, peerLabel)}</span>
        ) : null}
        <FieldErrors name="code" />
        <FormRefusal />
      </p>
    </ActionForm>
  );
}

/** The Add button, which needs its own component to read the form's pending state. */
function SubmitForCatalog({ disabled, label }: { disabled: boolean; label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending || undefined}
      className={buttonClasses({ size: "md", className: "min-h-10 whitespace-nowrap text-xs" })}
    >
      {pending ? "در حال افزودن…" : label}
    </button>
  );
}

/**
 * A refusal the action itself reported.
 *
 * Read from the same field-error context the label rows use, under the key `form`:
 * `executeAction` puts a failure that belongs to no particular input there, and this is
 * where it is rendered. It sits below the Add button's reserved line because that
 * button is the control the person just pressed, so that is where they are looking.
 */
function FormRefusal() {
  return <FieldErrors name="form" />;
}
