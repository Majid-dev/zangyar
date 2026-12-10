"use client";

import { useId } from "react";

import { buttonClasses } from "./button";

/**
 * The product's switch.
 *
 * A real checkbox — the only element the browser and assistive technology already treat as
 * a binary control — with `role="switch"` so a screen reader announces on/off rather than
 * selected/not-selected. The styled track and thumb are decorative spans driven by
 * `peer-checked`; nothing hides interaction behind a click handler, so keyboard use
 * (`Space`), focus rings, disabled state, and form submission all work without extra code.
 *
 * Geometry, in RTL: the track is `w-12` and the thumb `size-5`, leaving ~2px inset, so the
 * thumb travels `track - thumb - 2 × inset` = 20px. `peer-checked` translates it by that
 * amount — positive on the inline-start side for LTR, negative for RTL — using logical
 * properties and an explicit `rtl:` variant, so it moves toward the reader's "on" direction
 * in both scripts rather than always to the physical right.
 *
 * `disabled` is used for a *visual* lock only. The disabled input is paired with a hidden
 * mirror input in `SwitchField` so the saved value is still posted — a disabled input
 * submits nothing, which on this page would silently erase the school's choice.
 */
export function Switch({
  id,
  name,
  checked,
  onChange,
  disabled,
  label,
}: {
  id?: string;
  name?: string;
  checked: boolean;
  onChange?: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  const generated = useId();
  const controlId = id ?? generated;

  // The input is the hit target *and* the semantics: it is absolutely positioned over the
  // track at full size with `opacity-0`, not `sr-only`. An sr-only input is clipped to a
  // 1×1 box, so a click aimed at the visible track misses it and only the label's own box
  // works — which is why the whole control felt dead. Covering the track means a click
  // anywhere on the switch lands on the real checkbox, and the ring is drawn on the label
  // via `peer-focus-visible`.
  return (
    <span className="relative inline-flex shrink-0 items-center">
      <input
        id={controlId}
        type="checkbox"
        role="switch"
        name={name}
        checked={checked}
        disabled={disabled}
        aria-checked={checked}
        aria-label={label}
        onChange={(event) => onChange?.(event.target.checked)}
        className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        style={{ width: 48, height: 28 }}
      />
      <label
        htmlFor={controlId}
        className={`pointer-events-none relative inline-flex h-7 w-12 items-center rounded-full border transition-colors duration-200 peer-focus-visible:ring-4 peer-focus-visible:ring-secondary/25 ${
          checked ? "border-secondary bg-secondary" : "border-border bg-sage"
        } ${disabled ? "opacity-55" : ""}`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute start-0.5 size-5 rounded-full bg-white shadow-[0_1px_3px_rgba(23,59,87,0.3)] transition-transform duration-200 ease-out ${
            checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0"
          }`}
        />
      </label>
    </span>
  );
}

/**
 * A labelled switch row, and its disabled-form problem.
 *
 * When the parent switch is off the child switches are visually disabled but must still
 * post their saved values, so each disabled control is followed by a hidden input carrying
 * the same name and value. The browser submits the hidden one; if the control is enabled it
 * submits itself and the hidden mirror is absent, so exactly one value is ever sent.
 */
export function SwitchField({
  name,
  label,
  description,
  checked,
  onChange,
  disabled,
}: {
  name: string;
  label: string;
  description?: string;
  checked: boolean;
  onChange?: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className={`flex items-start justify-between gap-4 ${disabled ? "opacity-70" : ""}`}>
      <div className="min-w-0">
        <p className="text-sm font-bold text-primary">{label}</p>
        {description ? <p className="mt-1.5 max-w-prose text-xs leading-6 text-muted">{description}</p> : null}
      </div>
      <div className="pt-0.5">
        <Switch name={name} checked={checked} onChange={onChange} disabled={disabled} label={label} />
        {disabled && name ? <input type="hidden" name={name} value={checked ? "on" : "off"} /> : null}
      </div>
    </div>
  );
}

/**
 * A row of single-choice chips.
 *
 * The chip *is* the product's `secondary` button — `buttonClasses({ size: "sm", variant:
 * "secondary" })` — so it matches every other small secondary action in height, radius,
 * border and focus ring instead of being a near-copy that drifts. The selected state is
 * drawn in the palette's teal (`secondary`, #159A91) with white text: the one accent this
 * page uses for a chosen option, and clearly distinct from the neutral unselected chip.
 *
 * Radios underneath, not buttons: a button group would need JavaScript to enforce "one of
 * many", while radios already do it, submit with the form, and move with the arrow keys. The
 * input is transparent and covers the chip so a click anywhere on it lands on the control.
 *
 * A disabled fieldset submits nothing, so the same mirror trick applies: a hidden input
 * carrying the current value, present only while the group is disabled.
 */
export function ChoiceChips<T extends string>({
  name,
  legend,
  value,
  onChange,
  options,
  disabled,
}: {
  name: string;
  legend: string;
  value: T;
  onChange: (next: T) => void;
  options: readonly { value: T; label: string }[];
  disabled?: boolean;
}) {
  return (
    <fieldset className="grid gap-5" disabled={disabled}>
      <legend className="mb-3 text-xs font-bold text-primary">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className={`relative ${buttonClasses({ size: "sm", variant: "secondary" })} cursor-pointer has-[:checked]:border-secondary has-[:checked]:bg-secondary has-[:checked]:text-white ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
            />
            {option.label}
          </label>
        ))}
      </div>
      {disabled ? <input type="hidden" name={name} value={value} /> : null}
    </fieldset>
  );
}

/**
 * The cumulative attendance windows, as one bar.
 *
 * The windows are cumulative, so "زنگ ۱ و ۲ و ۳" already includes the earlier ones. Four
 * independent checkboxes would allow nonsense such as "only the third", so the control is a
 * bar of stops and the reader chooses how far it reaches; selecting the third saves windows
 * 1, 2, and 3, which is the prefix the server normalizes and the database checks.
 *
 * Each stop stays individually clickable — "lesson 1 only" is the first stop — and the bar
 * shows the covered stops behind the selected one, so the set being saved is visible.
 */
/**
 * The attendance windows, as the same multi-select chips the statuses use.
 *
 * Each option is an independent cumulative window: "زنگ ۱ و ۲" means one message when the
 * second lesson closes, and it does not imply "زنگ ۱". A school may therefore pick several
 * at once — a message after the first lesson and another at the end of the fourth — so this
 * is a group of checkboxes, not a single choice.
 *
 * The control is deliberately identical to the status group: the shared `secondary` button
 * classes, the palette's teal for a selected chip, and a transparent input covering the chip
 * so a click anywhere on it toggles. Clicking a selected chip deselects it, which a radio
 * could not do. A disabled group posts nothing, so the mirrors carry the saved set.
 */
export function PeriodChips({
  name,
  value,
  onChange,
  disabled,
  options,
  labels,
}: {
  name: string;
  value: readonly number[];
  onChange: (next: number[]) => void;
  disabled?: boolean;
  options: readonly number[];
  labels: Record<number, string>;
}) {
  function toggle(lessons: number) {
    const next = value.includes(lessons)
      ? value.filter((option) => option !== lessons)
      : [...value, lessons].sort((left, right) => left - right);
    onChange(next);
  }

  return (
    <fieldset className="grid gap-5" disabled={disabled}>
      <legend className="mb-3 text-xs font-bold text-primary">بازه‌ی زنگ‌ها</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((lessons) => {
          const selected = value.includes(lessons);
          return (
            <label
              key={lessons}
              className={`relative ${buttonClasses({ size: "sm", variant: "secondary" })} cursor-pointer has-[:checked]:border-secondary has-[:checked]:bg-secondary has-[:checked]:text-white ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
            >
              <input
                type="checkbox"
                name={name}
                value={lessons}
                checked={selected}
                onChange={() => toggle(lessons)}
                className="absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
              />
              {labels[lessons]}
            </label>
          );
        })}
      </div>
      {/* While enabled the checked boxes post themselves; when the group is disabled the
          fieldset submits nothing, so the mirrors stand in for it. */}
      {disabled
        ? value.map((lessons) => <input key={lessons} type="hidden" name={name} value={lessons} />)
        : null}
    </fieldset>
  );
}
