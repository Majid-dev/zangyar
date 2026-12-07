"use client";

import { useId } from "react";

import { buttonClasses } from "./button";

const backdrop = "fixed inset-0 z-[70] flex items-center justify-center p-4";
const panel = "relative w-full max-w-sm overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-[0_18px_44px_rgba(23,59,87,0.18)]";

/**
 * The frame every confirmation and edit dialog is drawn in.
 *
 * Extracted because the same five lines were being written into each row action file — a
 * fixed backdrop, a centred panel, a heading, a close control — and three copies of a
 * layout is three places for the dialogs to drift apart in padding, radius, or shadow.
 *
 * Two details are the reason it is a component rather than a copied class list:
 *
 * - **The heading's id comes from `useId`, not from the title.** Deriving it from the
 *   title — which is what the first version did — made two dialogs with the same title
 *   produce the same id, and two elements sharing an id means `aria-labelledby` resolves
 *   to whichever the document happens to hold first. A stable unique id is what keeps the
 *   dialog's accessible name its own.
 * - **The dimmer is a real button.** Dismissing by clicking outside is then reachable
 *   from a keyboard and announced to assistive technology, rather than being a
 *   mouse-only affordance on a div.
 *
 * The width is fixed rather than passed in: every dialog in the product is the same
 * narrow panel over the content it belongs to, and a parameter that every caller set to
 * the same value would be a parameter with nothing to say.
 */
export function DialogShell({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  const titleId = useId();
  return (
    <div className={backdrop} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" aria-label="بستن" onClick={onClose} className="absolute inset-0 bg-foreground/40" />
      <div className={panel}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id={titleId} className="text-base font-black text-primary">{title}</h2>
            {subtitle ? <p className="mt-1 text-xs text-muted">{subtitle}</p> : null}
          </div>
          <button type="button" aria-label="بستن" onClick={onClose} className={buttonClasses({ size: "sm", variant: "ghost", className: "size-8 min-h-0 shrink-0 p-0" })}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
