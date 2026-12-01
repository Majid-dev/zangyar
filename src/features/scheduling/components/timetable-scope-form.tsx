"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";

/**
 * The year and class a weekly timetable is shown for.
 *
 * These two are one decision, not two filters: the class list is the year's classes, so
 * choosing a year changes what the class list contains and the class that was selected in
 * the old year is usually no longer part of the new one. Kept as a plain `method="get"`
 * form they behaved as two independent fields — the year changed, nothing reloaded, and
 * the class picker went on offering the previous year's rooms until the administrator
 * pressed a submit button.
 *
 * So the year navigates on choice, immediately, and drops `classroomId` on the way: the
 * page then reads the year's own classes server-side and hands back a class list that
 * belongs to the year on screen. The class picker is *controlled* rather than given a
 * default, which is what makes a stale selection impossible — the value it shows comes
 * from the URL the server just resolved, so a class the new year does not hold simply is
 * not there to be shown.
 *
 * The class picker still navigates on choice rather than waiting for the button, because
 * with the year settled the two are the same decision and a form that needs confirming
 * for one of them and not the other is a form that needs explaining. The submit button
 * stays as the no-JavaScript path: with scripting off the pickers are ordinary fields
 * and `method="get"` submits both at once, which is exactly what the form did before.
 */
export function TimetableScopeForm({
  years,
  classrooms,
  selectedYearId,
  selectedClassroomId,
  allYearsValue,
}: {
  years: { id: string; name: string; code: string; status: string }[];
  classrooms: { id: string; name: string; code: string }[];
  /** The year the page resolved: a year id, or `allYearsValue` for every year at once. */
  selectedYearId: string;
  selectedClassroomId: string;
  /** What "every year" is spelled as in the URL, so the picker and the page agree. */
  allYearsValue: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function go(nextYearId: string, nextClassroomId: string | null) {
    const params = new URLSearchParams();
    params.set("academicYearId", nextYearId);
    // A class belongs to a year, so a class named while the year changes is a class of
    // the year being left. Dropping it here is what stops the page from asking for an
    // occurrence the new year does not have.
    if (nextClassroomId) params.set("classroomId", nextClassroomId);
    startTransition(() => router.replace(`?${params.toString()}`, { scroll: false }));
  }

  return (
    <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
      <div className="min-w-56 flex-1">
        <Field label="سال تحصیلی" name="academicYearId">
          <SearchPicker
            label="سال تحصیلی"
            name="academicYearId"
            value={selectedYearId}
            onChange={(value) => go(value || allYearsValue, null)}
            allLabel="همه سال‌ها"
            options={years.map((year) => ({ value: year.id, label: `${year.name} [${year.code}]` }))}
          />
        </Field>
      </div>
      <div className="min-w-56 flex-1">
        <Field label="کلاس" name="classroomId">
          <SearchPicker
            label="کلاس"
            name="classroomId"
            value={selectedClassroomId}
            onChange={(value) => go(selectedYearId, value || null)}
            allLabel="انتخاب کلاس"
            placeholder={classrooms.length === 0 ? "این سال کلاسی ندارد" : "انتخاب کلاس"}
            disabled={classrooms.length === 0}
            options={classrooms.map((classroom) => ({ value: classroom.id, label: `${classroom.name} [${classroom.code}]` }))}
          />
        </Field>
      </div>
      <Button type="submit" variant="secondary" disabled={isPending} aria-busy={isPending || undefined}>
        {isPending ? "در حال بارگذاری…" : "نمایش برنامه"}
      </Button>
    </form>
  );
}
