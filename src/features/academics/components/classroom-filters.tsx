"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { Input } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";

/**
 * The class table's filters, one per column.
 *
 * Each column that a school actually compares by gets its own control: the name and
 * the code are free-text because they are typed values, and the grade and the academic
 * year are pickers because both are short fixed lists where picking one is exact. They
 * combine by intersection and are independent — setting a grade does not clear the
 * name — so "the rooms called الف in grade ten" is expressible and so is any single
 * one of them alone.
 *
 * The academic year is a filter on this table rather than only a property of a row,
 * because it is the coarsest way a school divides its classes: a school rolling over to
 * next year keeps both years' rooms in this table, and "show me this year's" is the
 * question asked most often. It is *not* the same control as the create form's year
 * picker above it — that one decides which year a new class belongs to, this one
 * narrows what is being read.
 *
 * The values live in the URL rather than in component state, so a filtered table is a
 * link an administrator can send, and the server decides which rows match. The
 * free-text fields are debounced so a typed word is one navigation rather than one per
 * keystroke, and written with `router.replace`, so the back button leaves the page
 * instead of unwinding the term a character at a time.
 *
 * Nothing here is a global search box: a single term over three columns cannot be
 * asked "the room whose *code* is B", which is a question a school has.
 */
export function ClassroomFilters({
  grades,
  years,
  name = "",
  code = "",
  gradeId = "",
  academicYearId = "",
  academicYearIsDefault = false,
}: {
  grades: { id: string; name: string }[];
  years: { id: string; name: string; code: string }[];
  name?: string;
  code?: string;
  gradeId?: string;
  academicYearId?: string;
  /**
   * Whether the year shown came from the page's default rather than from the address.
   *
   * The picker always has a value — the active year when the visitor has not chosen — so
   * the value alone cannot say whether a filter is in force. Without this the clear
   * control would be on screen for a page nobody has filtered, and pressing it would
   * appear to do nothing because it returns to exactly the year already shown.
   */
  academicYearIsDefault?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [nameValue, setNameValue] = useState(name);
  const [codeValue, setCodeValue] = useState(code);
  const timers = useRef<Record<string, number | null>>({});

  // Adopt a value that changed outside this component — the clear control, the back
  // button, a link into a filtered view — while never overwriting what is being typed.
  // The comparison is against the trimmed form because the URL stores the trimmed
  // search, so a trailing space mid-word is not treated as an external change.
  const [seenName, setSeenName] = useState(name);
  const [seenCode, setSeenCode] = useState(code);
  if (name !== seenName) {
    setSeenName(name);
    if (name !== nameValue.trim()) setNameValue(name);
  }
  if (code !== seenCode) {
    setSeenCode(code);
    if (code !== codeValue.trim()) setCodeValue(code);
  }

  useEffect(() => () => {
    for (const timer of Object.values(timers.current)) if (timer !== null) window.clearTimeout(timer);
  }, []);

  function write(changes: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    startTransition(() => router.replace(`${pathname}${params.size ? `?${params.toString()}` : ""}`, { scroll: false }));
  }

  /** A text column: update the field at once, the URL once the typing stops. */
  function onText(key: "name" | "code", value: string, setValue: (next: string) => void) {
    setValue(value);
    const existing = timers.current[key];
    if (existing !== null && existing !== undefined) window.clearTimeout(existing);
    timers.current[key] = window.setTimeout(() => write({ [key]: value.trim() || null }), 250);
  }

  const hasFilters = Boolean(name || code || gradeId || (academicYearId && !academicYearIsDefault));

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="grid min-w-0 flex-1 gap-2 text-xs font-bold text-primary sm:min-w-[8rem]">
        <span>سال تحصیلی</span>
        <SearchPicker
          label="سال تحصیلی"
          value={academicYearId}
          onChange={(next) => write({ academicYearId: next || null })}
          allLabel="همه سال‌ها"
          options={years.map((year) => ({ value: year.id, label: `${year.name} [${year.code}]` }))}
        />
      </div>
      <div className="grid min-w-0 flex-1 gap-2 text-xs font-bold text-primary sm:min-w-[10rem]">
        <label htmlFor="classroom-filter-name">نام کلاس</label>
        <Input
          id="classroom-filter-name"
          value={nameValue}
          onChange={(event) => onText("name", event.target.value, setNameValue)}
          placeholder="نام کلاس"
          type="search"
        />
      </div>
      <div className="grid min-w-0 flex-1 gap-2 text-xs font-bold text-primary sm:min-w-[8rem]">
        <label htmlFor="classroom-filter-code">کد کلاس</label>
        <Input
          id="classroom-filter-code"
          value={codeValue}
          onChange={(event) => onText("code", event.target.value, setCodeValue)}
          placeholder="کد کلاس"
          dir="ltr"
          className="text-start"
          type="search"
        />
      </div>
      <div className="grid min-w-0 flex-1 gap-2 text-xs font-bold text-primary sm:min-w-[10rem]">
        <span>پایه</span>
        <SearchPicker
          label="پایه"
          value={gradeId}
          onChange={(next) => write({ gradeId: next || null })}
          allLabel="همه پایه‌ها"
          options={grades.map((grade) => ({ value: grade.id, label: grade.name }))}
        />
      </div>
      <div className="flex items-center gap-3 pb-1">
        {hasFilters ? (
          <button
            type="button"
            disabled={isPending}
            onClick={() => {
              for (const timer of Object.values(timers.current)) if (timer !== null) window.clearTimeout(timer);
              setNameValue("");
              setCodeValue("");
              // Every filter is dropped, including the year — which puts the page back on
              // its default year rather than on "all years". Clearing means "back to how
              // this page opens", and the year picker still offers "all years" for the
              // school that wants every year at once.
              write({ name: null, code: null, gradeId: null, academicYearId: null });
            }}
            className="min-h-9 rounded-xl border border-border bg-surface px-3 text-xs font-bold text-primary transition-colors hover:border-secondary/40 hover:text-secondary disabled:opacity-60"
          >
            پاک کردن فیلترها
          </button>
        ) : null}
        {isPending ? <span className="text-xs font-bold text-secondary" role="status">در حال به‌روزرسانی…</span> : null}
      </div>
    </div>
  );
}
