"use client";

import { useId, useRef, useState } from "react";

import { Input } from "./field";
import { PICKER_CLOSED, pickerTransition, type PickerState } from "./search-picker-behavior";

export type SearchPickerOption = { value: string; label: string };

/**
 * The one picker, for every choice the interface offers.
 *
 * A native `<select>` is a small control that cannot be searched, cannot be styled to
 * match the rest of the form, and shows options in an OS-drawn list that ignores the
 * page's typography and direction. This replaces it wherever the choice is from a list
 * the school owns — classes, grades, subjects, academic years, statuses — and behaves
 * the same for a two-option list as for a two-hundred-option one.
 *
 * Three things make it a drop-in replacement rather than a control that looks nicer and
 * behaves worse:
 *
 * - **It carries the value, not the label.** A native select submits its `value`
 *   through the form; a text field would submit whatever is typed into it. So when
 *   `name` is given the component renders a hidden input holding the real value
 *   alongside the visible one, and the form sees exactly what the select would have
 *   sent. This is the detail that makes swapping the control safe for every form that
 *   already reads `formData.get(name)`.
 * - **`required` is honest about what it can do.** A hidden input is barred from
 *   browser constraint validation, so `required` cannot stop a submit the way a select
 *   could. It is reported to assistive technology through `aria-required` and the
 *   empty state is left for the server to reject — the schemas already do — rather than
 *   silently pretending the browser will catch it.
 * - **`allLabel` is what makes it clearable.** A picker given one gets a clear option
 *   listed first, so clearing is the same gesture as choosing; one without it offers
 *   exactly its options, for a choice that has no empty state.
 *
 * Keyboard: the field is a real input, so typing filters, Tab leaves, and Escape closes.
 * The list is a listbox with `aria-activedescendant` following the highlighted option,
 * so arrow keys move a visibly marked choice rather than moving nothing.
 */
export function SearchPicker({
  label,
  value,
  defaultValue = "",
  onChange,
  options,
  name,
  allLabel,
  placeholder,
  disabled = false,
  required = false,
  align = "start",
  className = "",
}: {
  /** The accessible name, and what the listbox is labelled by. */
  label: string;
  /**
   * Controlled value. Omit it — with `defaultValue` — to let the picker hold its own,
   * which is what lets it replace a `<select>` inside a server-rendered form: the
   * field is still submitted by name through the hidden input, but no page above it
   * has to become a client component to own the state.
   */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: readonly SearchPickerOption[];
  /** When given, the picked value is also submitted under this name. */
  name?: string;
  /** When given, a clear option with this label is offered first. */
  allLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  /** Which edge the list is anchored to; `end` suits a control at the end of a row. */
  align?: "start" | "end";
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  // Uncontrolled mode: the picker is its own source of truth when no `value` is given,
  // so it can stand in for a native select in a form that never had state.
  const [internal, setInternal] = useState(defaultValue);
  const isControlled = value !== undefined;
  const current = isControlled ? value : internal;
  const listboxId = useId();
  const blurTimer = useRef<number | null>(null);
  /**
   * The open/closed state, together with whether the gesture in progress has already
   * opened the list.
   *
   * One piece of state rather than two, because the rule connecting them is a small
   * machine — "a press that is what opened the list must not have its own click undo it,
   * but a press on an already-open list must" — and `pickerTransition` is that machine,
   * with tests. Keeping the claim in a `useRef` beside a separate `useState` is what let
   * the two disagree, and the disagreement was the first-click bug.
   */
  const [picker, setPicker] = useState<PickerState>(PICKER_CLOSED);
  const open = picker.open;

  const selected = options.find((option) => option.value === current) ?? null;
  const normalized = query.trim();
  const filtered = normalized.length === 0
    ? options
    : options.filter((option) => option.label.includes(normalized));
  // The clear option is a row in the list too, so arrow keys and Enter can reach it.
  const rows: SearchPickerOption[] = allLabel ? [{ value: "", label: allLabel }, ...filtered] : [...filtered];
  const active = rows[Math.min(activeIndex, Math.max(rows.length - 1, 0))];

  // What the field shows when the list is shut: the chosen label, or the clear option's
  // name so an unset filter says what it is doing instead of looking empty and broken.
  const displayValue = open ? query : selected?.label ?? allLabel ?? "";

  function close() {
    setPicker(PICKER_CLOSED);
    setQuery("");
    setActiveIndex(0);
  }

  /** Ask for the list to be shown. Idempotent, and claims the gesture's click. */
  function requestOpen() {
    setPicker((state) => pickerTransition(state, "open"));
  }

  function choose(next: string) {
    if (!isControlled) setInternal(next);
    onChange?.(next);
    close();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    // Typing is handled here rather than by the input's own change event, because the
    // field is read-only: a printable key opens the list and becomes the first
    // character of the search, so the control is searchable by typing while its clicks
    // stay unambiguous.
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      setQuery((current) => current + event.key);
      setActiveIndex(0);
      requestOpen();
      return;
    }
    if (event.key === "Backspace" && open) {
      event.preventDefault();
      setQuery((current) => current.slice(0, -1));
      setActiveIndex(0);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        requestOpen();
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => {
        const next = current + step;
        if (next < 0) return rows.length - 1;
        if (next >= rows.length) return 0;
        return next;
      });
      return;
    }
    if (event.key === "Enter" && open && active) {
      event.preventDefault();
      choose(active.value);
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
    }
  }

  const listAlignment = align === "end" ? "end-0" : "start-0";

  return (
    <div className={`relative ${className}`}>
      {/* The value the form reads. Without it a submission would carry the label the
          administrator sees — the class's name instead of its id — and every schema
          expecting a uuid would reject it. */}
      {name ? <input type="hidden" name={name} value={current} /> : null}
      <Input
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-autocomplete="list"
        aria-required={required || undefined}
        aria-activedescendant={open && active ? `${listboxId}-${active.value || "all"}` : undefined}
        role="combobox"
        autoComplete="off"
        disabled={disabled}
        value={displayValue}
        placeholder={placeholder ?? allLabel ?? label}
        // Read-only rather than editable: the field is a button that opens a list, so
        // every click is a request to see the options. A writable field could not tell
        // a click-as-toggle from a click-to-place-the-caret, and would need the caret
        // position to guess — which is the class of problem this control exists to
        // avoid. Typing still works: the key handler below opens the list and the
        // keystroke is applied to the query itself.
        readOnly
        // Two events ask to open the list, because one of them is not delivered
        // everywhere: `focus` is what keyboard navigation raises, and `pointerdown` is
        // what a press raises before the click behind it. Both go through the same
        // transition, so whichever arrives first claims the gesture's click and the
        // second is a no-op rather than a contradiction.
        onFocus={() => {
          if (disabled) return;
          requestOpen();
        }}
        onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); requestOpen(); }}
        onPointerDown={() => {
          if (disabled) return;
          setPicker((state) => pickerTransition(state, "press"));
        }}
        // The click behind the press, and the toggle that reopens a list closed while the
        // field kept focus — which is the state picking an option leaves behind, and the
        // only way back to the options. Which of the two this is, the transition decides.
        // No query to clear here either way: the only state that can hold one is an open
        // list, and every path that closes one resets it.
        onClick={() => {
          if (disabled) return;
          setPicker((state) => pickerTransition(state, "click"));
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          // A press whose click never completed — focus lost mid-gesture — must not leave
          // its claim behind to swallow the next click.
          setPicker((state) => pickerTransition(state, "blur"));
          // A short grace period, because the click that picks an option lands on the
          // list after the field has already lost focus; closing immediately would eat
          // the selection. Clearing on unmount keeps a stray timer from firing late.
          blurTimer.current = window.setTimeout(() => { close(); blurTimer.current = null; }, 120);
        }}
      />
      {open && !disabled ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label={label}
          className={`absolute z-50 mt-1 max-h-64 w-full min-w-[12rem] overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-[0_18px_44px_rgba(23,59,87,0.18)] ${listAlignment}`}
        >
          {rows.length === 0 ? (
            <p className="p-3 text-xs font-normal text-muted">موردی با این نام پیدا نشد.</p>
          ) : rows.map((option, index) => {
            const isSelected = option.value === current;
            const isActive = active?.value === option.value;
            return (
              <button
                key={option.value || "__all__"}
                id={`${listboxId}-${option.value || "all"}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                // The field must not lose focus before the click lands, or the blur
                // timer above closes the list under the pointer.
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option.value)}
                className={`block w-full truncate rounded-lg px-3 py-2 text-start text-sm transition ${
                  isSelected ? "bg-secondary/10 font-bold text-secondary"
                    : isActive ? "bg-sage/70 font-normal text-primary"
                      : "font-normal text-primary hover:bg-sage/60"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
