"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { ActionFeedback } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { SearchPicker } from "@/components/ui/search-picker";
import type { ActionState } from "@/lib/actions/result";
import { recordActivityOutcomesAction, removeActivityOutcomeAction } from "@/features/activities/actions";
import { ACTIVITY_OUTCOME_CODES, ACTIVITY_OUTCOME_LABELS, type ActivityOutcome } from "@/features/activities/policy";
import { toPersianDigits } from "@/lib/jalali";

export type OutcomeStudent = {
  studentId: string;
  enrollmentId: string;
  name: string;
  code: string;
  outcome: string | null;
  note: string | null;
  recordedByName: string | null;
  updatedByName: string | null;
};

type Draft = { outcome: ActivityOutcome | ""; note: string };

/**
 * The outcome grid: one row per student, saved together.
 *
 * The workflow is the register's, because it is the same kind of work — a teacher sits with
 * a class list and marks it once. Each row carries a picker and an optional note; a row
 * left untouched is not sent, so a save writes only what the teacher decided and cannot
 * overwrite a colleague's marking of a student they skipped. The count above the button is
 * the number of rows that will actually be written, which is what makes a partial save
 * legible rather than mysterious.
 *
 * Recorded and unrecorded students are told apart by their badge and by the row's tone, not
 * by the picker alone: a teacher scanning the class needs to see at a glance who is still
 * unmarked, and the note field on a recorded row shows what was written before.
 *
 * Rows are removed individually rather than by clearing the picker, because "no outcome"
 * and "an outcome I have not chosen yet" are different statements and a blank save must not
 * be able to delete anything.
 */
export function ActivityOutcomeGrid({
  classActivityId,
  students,
  writable,
  archived,
}: {
  classActivityId: string;
  students: readonly OutcomeStudent[];
  writable: boolean;
  archived: boolean;
}) {
  const [rows, setRows] = useState(() => students.map((student) => ({ ...student })));
  const [draft, setDraft] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(students.map((student) => [
      student.enrollmentId,
      { outcome: (student.outcome as ActivityOutcome | null) ?? "", note: student.note ?? "" },
    ])),
  );
  const [query, setQuery] = useState("");
  const [actionState, setActionState] = useState<ActionState<unknown>>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const filtered = useMemo(
    () => rows.filter((row) => row.name.includes(query) || row.code.includes(query)),
    [rows, query],
  );

  const recordedCount = rows.filter((row) => row.outcome !== null).length;
  const pendingCount = rows.filter((row) => row.outcome === null).length;

  /** Rows whose draft differs from what is on record, and that have an outcome chosen. */
  const changed = rows.filter((row) => {
    const current = draft[row.enrollmentId];
    if (!current?.outcome) return false;
    return current.outcome !== row.outcome || (current.note.trim() || null) !== row.note;
  });

  function setOutcome(enrollmentId: string, outcome: string) {
    setActionState(null);
    setDraft((current) => ({
      ...current,
      [enrollmentId]: { outcome: outcome as ActivityOutcome | "", note: current[enrollmentId]?.note ?? "" },
    }));
  }

  function setNote(enrollmentId: string, note: string) {
    setActionState(null);
    setDraft((current) => ({
      ...current,
      [enrollmentId]: { outcome: current[enrollmentId]?.outcome ?? "", note },
    }));
  }

  function save() {
    if (changed.length === 0) return;
    setActionState(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("classActivityId", classActivityId);
      formData.set("records", JSON.stringify(changed.map((row) => ({
        enrollmentId: row.enrollmentId,
        outcome: draft[row.enrollmentId].outcome,
        note: draft[row.enrollmentId].note.trim() || null,
      }))));
      const result = await recordActivityOutcomesAction(formData);
      setActionState(result);
      if (result.ok) {
        // Folding the server's answer back into the rows turns "changed" into "recorded"
        // immediately, so a second save is visibly a no-op rather than a resubmission. The
        // refresh then brings in what only the server knows — who recorded each row — which
        // is why the recorder line appears after a save rather than being guessed here.
        setRows((current) => current.map((row) => {
          const next = draft[row.enrollmentId];
          if (!changed.some((candidate) => candidate.enrollmentId === row.enrollmentId) || !next?.outcome) return row;
          return { ...row, outcome: next.outcome, note: next.note.trim() || null };
        }));
        router.refresh();
      }
    });
  }

  function remove(enrollmentId: string) {
    setActionState(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("classActivityId", classActivityId);
      formData.set("enrollmentId", enrollmentId);
      const result = await removeActivityOutcomeAction(formData);
      setActionState(result);
      if (result.ok) {
        setRows((current) => current.map((row) => (row.enrollmentId === enrollmentId ? { ...row, outcome: null, note: null, recordedByName: null, updatedByName: null } : row)));
        setDraft((current) => ({ ...current, [enrollmentId]: { outcome: "", note: "" } }));
        router.refresh();
      }
    });
  }

  return (
    <Panel>
      <SectionHeading
        eyebrow={`${toPersianDigits(recordedCount)} از ${toPersianDigits(rows.length)} دانش‌آموز ثبت شده`}
        title="نتیجه‌ی دانش‌آموزان"
        description={writable
          ? "نتیجه‌ی هر دانش‌آموز را انتخاب کنید و یک‌جا ذخیره کنید؛ ردیف‌های دست‌نخورده فرستاده نمی‌شوند."
          : "این فهرست فقط برای مشاهده است؛ نتایج ثبت‌شده در تاریخ فعالیت این دانش‌آموزان حفظ شده‌اند."}
        action={pendingCount > 0 ? <Badge tone="warning">{toPersianDigits(pendingCount)} بدون نتیجه</Badge> : <Badge tone="success">همه ثبت شده‌اند</Badge>}
      />

      {archived ? (
        <p className="mt-4 rounded-xl border border-warning/20 bg-warning/10 p-3 text-xs leading-6 text-[#8b5a08]">
          این فعالیت بایگانی شده است؛ نتایج ثبت‌شده حفظ می‌شوند اما تغییر یا ثبت تازه ممکن نیست. با بازگردانی، همان نتایج بدون تغییر برمی‌گردند.
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted">
          در تاریخ این فعالیت، دانش‌آموزی در این کلاس ثبت نشده است.
        </p>
      ) : (
        <>
          <div className="mt-4 max-w-sm">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="جستجوی نام یا شماره دانش‌آموزی"
              aria-label="جستجوی دانش‌آموز"
            />
          </div>

          <ul className="mt-3 divide-y divide-border">
            {filtered.map((row) => {
              const current = draft[row.enrollmentId];
              const isChanged = changed.some((candidate) => candidate.enrollmentId === row.enrollmentId);
              return (
                <li key={row.enrollmentId} className={`grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_13rem_minmax(0,1fr)] sm:items-start ${isChanged ? "rounded-xl bg-secondary/5 px-3" : ""}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-bold text-primary">{row.name}</span>
                      {row.outcome ? (
                        <Badge tone="success">{labelFor(row.outcome)}</Badge>
                      ) : (
                        <Badge tone="neutral">بدون نتیجه</Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {row.code}
                      {row.recordedByName ? <> · ثبت: {row.recordedByName}</> : null}
                      {row.updatedByName && row.updatedByName !== row.recordedByName ? <> · آخرین ویرایش: {row.updatedByName}</> : null}
                    </p>
                  </div>

                  <SearchPicker
                    label={`نتیجه‌ی ${row.name}`}
                    value={current?.outcome ?? ""}
                    onChange={(value) => setOutcome(row.enrollmentId, value)}
                    disabled={!writable}
                    allLabel="بدون نتیجه"
                    options={ACTIVITY_OUTCOME_CODES.map((code) => ({ value: code, label: ACTIVITY_OUTCOME_LABELS[code] }))}
                  />

                  <div className="flex items-start gap-2">
                    <Input
                      value={current?.note ?? ""}
                      onChange={(event) => setNote(row.enrollmentId, event.target.value)}
                      placeholder="یادداشت (اختیاری)"
                      aria-label={`یادداشت ${row.name}`}
                      disabled={!writable}
                      maxLength={500}
                      className="min-h-9 text-xs"
                    />
                    {writable && row.outcome ? (
                      <button
                        type="button"
                        onClick={() => remove(row.enrollmentId)}
                        disabled={isPending}
                        className="shrink-0 text-xs font-bold text-danger hover:underline disabled:opacity-50"
                      >
                        حذف
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          {writable ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={save}
                disabled={isPending || changed.length === 0}
                className={buttonClasses({ variant: "primary", size: "md" })}
              >
                {isPending ? "در حال ذخیره…" : changed.length === 0 ? "تغییری برای ذخیره نیست" : `ذخیره ${toPersianDigits(changed.length)} نتیجه`}
              </button>
              {filtered.length === 0 ? <span className="text-xs text-muted">دانش‌آموزی با این جستجو نیست.</span> : null}
            </div>
          ) : null}
        </>
      )}

      <ActionFeedback state={actionState} />
    </Panel>
  );
}

function labelFor(code: string) {
  return ACTIVITY_OUTCOME_LABELS[code as ActivityOutcome] ?? code;
}
