"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { Input, Select } from "@/components/ui/field";

/**
 * The class table's filters, one per column.
 *
 * Each column that a school actually compares by gets its own control: the name and
 * the code are free-text because they are typed values, and the grade is a select
 * because a school's grades are a short fixed list where picking one is exact. They
 * combine by intersection and are independent — setting a grade does not clear the
 * name — so "the rooms called الف in grade ten" is expressible and so is any single
 * one of them alone.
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
  name = "",
  code = "",
  gradeId = "",
}: {
  grades: { id: string; name: string }[];
  name?: string;
  code?: string;
  gradeId?: string;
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

  const hasFilters = Boolean(name || code || gradeId);

  return (
    <div className="flex flex-wrap items-end gap-3">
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
        <label htmlFor="classroom-filter-grade">پایه</label>
        <Select
          id="classroom-filter-grade"
          value={gradeId}
          onChange={(event) => write({ gradeId: event.target.value || null })}
        >
          <option value="">همه پایه‌ها</option>
          {grades.map((grade) => <option key={grade.id} value={grade.id}>{grade.name}</option>)}
        </Select>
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
              write({ name: null, code: null, gradeId: null });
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
