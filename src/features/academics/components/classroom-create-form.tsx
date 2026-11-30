"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";
import { createClassroomAction } from "../actions";
import { CapacityField, CodeField, type CodePeer } from "./classroom-fields";

/**
 * Creating a class, with the two rules the school's own data can already answer.
 *
 * The submit is disabled while either rule is broken, which is what makes a frontend
 * check worth having: a warning under a field the form submits anyway is information
 * rather than validation. Both rules are enforced on the server as well — the schema
 * restates the capacity bounds and the unique index decides the code — so this decides
 * only when to stop asking, never what is permitted.
 *
 * The academic year is held here rather than left to the picker, because the code rule
 * depends on it: a class's code is unique *within its year*, so two years may each hold
 * a room called "A" and checking a new code against every year's classes would refuse a
 * class the school is entitled to create. The year still has to be chosen rather than
 * defaulted, because the code check has no collision set until it is known — a form that
 * pre-picked a year would disable its own submit until the administrator noticed.
 *
 * The name is a field of its own. It was removed at some point and the class table has a
 * "نام کلاس" column, so reading the list and then being unable to set the value it shows
 * is a form that cannot produce the record it sits beside.
 */
export function ClassroomCreateForm({
  years,
  grades,
  peersByYear,
}: {
  years: { id: string; name: string; code: string }[];
  grades: { id: string; name: string }[];
  /** The codes already used, grouped by academic year. */
  peersByYear: ReadonlyMap<string, readonly CodePeer[]>;
}) {
  const [yearId, setYearId] = useState("");
  // Both start valid: a capacity may legitimately be blank, and the code becomes a
  // problem only once something typed collides with a class in the chosen year.
  const [codeValid, setCodeValid] = useState(true);
  const [capacityValid, setCapacityValid] = useState(true);
  const peers = peersByYear.get(yearId) ?? [];

  return (
    <ActionForm action={createClassroomAction} className="mt-5 grid gap-4">
      <Field label="سال تحصیلی" name="academicYearId">
        <SearchPicker
          label="سال تحصیلی"
          name="academicYearId"
          required
          placeholder="انتخاب سال تحصیلی"
          value={yearId}
          onChange={setYearId}
          options={years.map((year) => ({ value: year.id, label: `${year.name} [${year.code}]` }))}
        />
      </Field>
      <Field label="نام کلاس" name="name"><Input name="name" placeholder="مثلاً کلاس اول الف" required /></Field>
      <Field label="پایه" name="gradeId">
        <SearchPicker label="پایه" name="gradeId" required placeholder="انتخاب پایه" options={grades.map((grade) => ({ value: grade.id, label: grade.name }))} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {/* Keyed on the year, so switching the year re-checks a code already typed in
            against the newly chosen year's classes instead of keeping the old verdict —
            the collision set is not the same set. */}
        <CodeField key={yearId} peers={peers} label="کد کلاس" peerLabel="کلاس" onValidityChange={setCodeValid} />
        <CapacityField onValidityChange={setCapacityValid} />
      </div>
      <div>
        <SubmitButton className="w-full" pendingLabel="در حال ایجاد…" disabled={!codeValid || !capacityValid}>
          ایجاد کلاس
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
