"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { ActionFeedback } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Panel, SectionHeading } from "@/components/ui/panel";
import type { ActionState } from "@/lib/actions/result";
import { recordActivityOutcomesAction, removeActivityOutcomeAction } from "@/features/activities/actions";
import {
  ACTIVITY_OUTCOME_LABELS,
  SCORE_MAX,
  SCORE_MIN,
  SCORE_STEP,
  formatScore,
  outcomeCodesFor,
  resultShapeFor,
  scoreBand,
  type ActivityCategory,
  type ActivityOutcome,
} from "@/features/activities/policy";
import { toPersianDigits } from "@/lib/jalali";

export type OutcomeStudent = {
  studentId: string;
  enrollmentId: string;
  name: string;
  /** The student's own number, not the enrollment's admission number. */
  studentNumber: string;
  outcome: string | null;
  score: string | null;
  note: string | null;
  recordedByName: string | null;
  updatedByName: string | null;
};

type Draft = { outcome: ActivityOutcome | ""; score: string; note: string };

/**
 * The result grid: one row per student, saved together.
 *
 * The control a row offers is decided by the activity's category, because the three
 * categories ask three different questions:
 *
 * - **Group work** is a two-way status. Two buttons, one click, no menu — a teacher
 *   sweeping a class list should never open a dropdown to answer "did they take part".
 * - **Homework** is a five-point judgement. The same one-click buttons, five of them.
 * - **An exam** is a number from 0 to 20. A slider, because the amendment asks for score
 *   entry without typing and a thumb is the fastest way to land on a value on a phone; the
 *   chosen number is echoed beside it in large type so a mis-drag is visible before saving.
 *
 * All three share the register's save model: a row left untouched is not sent, so a save
 * writes only what the teacher decided and cannot overwrite a colleague's marking of a
 * student they skipped. The count on the button is the number of rows that will actually be
 * written.
 *
 * The note stays for every category — it is the one place a teacher can explain a status or
 * a score — but it is never part of the SMS, which carries only the approved fields.
 */
export function ActivityOutcomeGrid({
  classActivityId,
  category,
  students,
  writable,
  archived,
}: {
  classActivityId: string;
  category: ActivityCategory;
  students: readonly OutcomeStudent[];
  writable: boolean;
  archived: boolean;
}) {
  const shape = resultShapeFor(category);
  const codes = outcomeCodesFor(category);
  const [rows, setRows] = useState(() => students.map((student) => ({ ...student })));
  const [draft, setDraft] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(students.map((student) => [
      student.enrollmentId,
      {
        outcome: (student.outcome as ActivityOutcome | null) ?? "",
        score: student.score === null ? "" : String(Number(student.score)),
        note: student.note ?? "",
      },
    ])),
  );
  const [query, setQuery] = useState("");
  const [actionState, setActionState] = useState<ActionState<unknown>>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const filtered = useMemo(
    () => rows.filter((row) => row.name.includes(query) || row.studentNumber.includes(query)),
    [rows, query],
  );

  const hasResult = (row: OutcomeStudent) => row.outcome !== null || row.score !== null;
  const recordedCount = rows.filter(hasResult).length;
  const pendingCount = rows.length - recordedCount;

  /** Rows whose draft differs from what is on record, and that carry a result. */
  const changed = rows.filter((row) => {
    const current = draft[row.enrollmentId];
    if (!current) return false;
    const noteDiffers = (current.note.trim() || null) !== row.note;
    if (shape === "SCORE") {
      if (current.score === "") return false;
      const currentScore = Number(current.score).toFixed(2);
      return currentScore !== (row.score ?? "") || noteDiffers;
    }
    if (!current.outcome) return false;
    return current.outcome !== row.outcome || noteDiffers;
  });

  function setOutcome(enrollmentId: string, outcome: string) {
    setActionState(null);
    setDraft((current) => ({
      ...current,
      [enrollmentId]: { ...current[enrollmentId], outcome: outcome as ActivityOutcome | "" },
    }));
  }

  function setScore(enrollmentId: string, score: string) {
    setActionState(null);
    setDraft((current) => ({
      ...current,
      [enrollmentId]: { ...current[enrollmentId], score },
    }));
  }

  function setNote(enrollmentId: string, note: string) {
    setActionState(null);
    setDraft((current) => ({
      ...current,
      [enrollmentId]: { ...current[enrollmentId], note },
    }));
  }

  function save() {
    if (changed.length === 0) return;
    setActionState(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("classActivityId", classActivityId);
      formData.set("records", JSON.stringify(changed.map((row) => {
        const current = draft[row.enrollmentId];
        const note = current.note.trim() || null;
        return shape === "SCORE"
          ? { enrollmentId: row.enrollmentId, score: Number(current.score), note }
          : { enrollmentId: row.enrollmentId, outcome: current.outcome, note };
      })));
      const result = await recordActivityOutcomesAction(formData);
      setActionState(result);
      if (result.ok) {
        // Folding the server's answer back into the rows turns "changed" into "recorded"
        // immediately, so a second save is visibly a no-op rather than a resubmission.
        setRows((current) => current.map((row) => {
          if (!changed.some((candidate) => candidate.enrollmentId === row.enrollmentId)) return row;
          const next = draft[row.enrollmentId];
          return {
            ...row,
            outcome: shape === "SCORE" ? null : (next.outcome || null),
            score: shape === "SCORE" ? Number(next.score).toFixed(2) : null,
            note: next.note.trim() || null,
          };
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
        setRows((current) => current.map((row) => (row.enrollmentId === enrollmentId
          ? { ...row, outcome: null, score: null, note: null, recordedByName: null, updatedByName: null }
          : row)));
        setDraft((current) => ({ ...current, [enrollmentId]: { outcome: "", score: "", note: "" } }));
        router.refresh();
      }
    });
  }

  const description = shape === "SCORE"
    ? "نمره‌ی هر دانش‌آموز را با لغزنده از ۰ تا ۲۰ انتخاب کنید؛ نیم‌نمره هم ممکن است. ردیف‌های دست‌نخورده فرستاده نمی‌شوند."
    : shape === "PARTICIPATION"
      ? "برای هر دانش‌آموز یکی از دو وضعیت را با یک کلیک انتخاب کنید؛ ردیف‌های دست‌نخورده فرستاده نمی‌شوند."
      : "برای هر دانش‌آموز یکی از پنج نتیجه را با یک کلیک انتخاب کنید؛ ردیف‌های دست‌نخورده فرستاده نمی‌شوند.";

  return (
    <Panel>
      <SectionHeading
        eyebrow={`${toPersianDigits(recordedCount)} از ${toPersianDigits(rows.length)} دانش‌آموز ثبت شده`}
        title="نتیجه‌ی دانش‌آموزان"
        description={writable
          ? description
          : archived
            // Why it is read-only matters: an archived activity is frozen history, while an
            // administrator's view is permanent by role.
            ? "این فعالیت بایگانی شده است؛ نتایج ثبت‌شده حفظ می‌شوند و تغییر تازه‌ای ممکن نیست."
            : "ثبت و ویرایش نتیجه با دبیران است. شما همه‌ی نتایج این فعالیت را می‌بینید."}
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
            {filtered.map((row, index) => {
              const current = draft[row.enrollmentId];
              const isChanged = changed.some((candidate) => candidate.enrollmentId === row.enrollmentId);
              return (
                // One line per student on a wide screen: number, identity, saved result, the
                // category's control, and the note. A phone folds the last two under the
                // identity instead of scrolling them sideways, because five outcome buttons
                // and a note field cannot share a row with a name at 390px.
                <li
                  key={row.enrollmentId}
                  className={`grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-1.5 sm:grid-cols-[1.5rem_minmax(9rem,1fr)_auto_minmax(10rem,1.4fr)_minmax(8rem,0.9fr)] ${
                    isChanged ? "rounded-lg bg-secondary/5 px-1.5" : ""
                  }`}
                >
                  <span className="text-xs tabular-nums text-muted" aria-hidden="true">{toPersianDigits(index + 1)}</span>

                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="truncate text-sm font-bold text-primary">{row.name}</span>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted">{row.studentNumber}</span>
                    </div>
                    {row.recordedByName ? (
                      <p className="truncate text-[11px] leading-4 text-muted">
                        ثبت: {row.recordedByName}
                        {row.updatedByName && row.updatedByName !== row.recordedByName ? ` · ویرایش: ${row.updatedByName}` : ""}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <Badge tone={hasResult(row) ? "success" : "neutral"}>{resultLabel(row, shape)}</Badge>
                    {writable && hasResult(row) ? (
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

                  {shape === "SCORE" ? (
                    <div className="col-span-3 min-w-0 sm:col-span-1">
                      <ScoreControl
                        value={current?.score ?? ""}
                        disabled={!writable}
                        onChange={(value) => setScore(row.enrollmentId, value)}
                        studentName={row.name}
                      />
                    </div>
                  ) : (
                    <div
                      role="group"
                      aria-label={`نتیجه‌ی ${row.name}`}
                      className="col-span-3 grid min-w-0 gap-1 sm:col-span-1"
                      style={{ gridTemplateColumns: `repeat(${codes.length}, minmax(0, 1fr))` }}
                    >
                      {codes.map((code) => {
                        const selected = current?.outcome === code;
                        return (
                          <button
                            key={code}
                            type="button"
                            disabled={!writable}
                            aria-pressed={selected}
                            onClick={() => setOutcome(row.enrollmentId, code)}
                            className={`min-h-9 rounded-lg border px-1 text-xs font-bold transition-colors ${
                              selected
                                ? "border-primary bg-primary text-white"
                                : "border-border bg-surface text-primary hover:border-secondary hover:text-secondary"
                            } disabled:opacity-50`}
                          >
                            {ACTIVITY_OUTCOME_LABELS[code]}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="col-span-3 min-w-0 sm:col-span-1">
                    <Input
                      value={current?.note ?? ""}
                      onChange={(event) => setNote(row.enrollmentId, event.target.value)}
                      placeholder="یادداشت (اختیاری)"
                      aria-label={`یادداشت ${row.name}`}
                      disabled={!writable}
                      maxLength={500}
                      className="min-h-9 text-xs"
                    />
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

/**
 * A 0–20 score, chosen with a slider.
 *
 * A range input rather than a number field, because the amendment asks for score entry
 * without typing and this is the control a thumb can use on a phone. It keeps a 36px track
 * so the touch target stays usable inside the compact row, and the chosen value is echoed
 * beside it so a mis-drag is visible without reading the thumb position.
 *
 * Half points come free: the slider's own `step` produces them, and the number beside it
 * shows the value exactly as it will be stored.
 */
function ScoreControl({
  value,
  disabled,
  onChange,
  studentName,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  studentName: string;
}) {
  const numeric = value === "" ? null : Number(value);
  const band = numeric === null ? null : scoreBand(numeric);
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={SCORE_MIN}
        max={SCORE_MAX}
        step={SCORE_STEP}
        value={value === "" ? SCORE_MIN : value}
        disabled={disabled}
        aria-label={`نمره‌ی ${studentName}`}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full flex-1 accent-[color:var(--color-secondary)] disabled:opacity-50"
      />
      <span
        className={`min-w-11 shrink-0 rounded-lg border px-1.5 py-0.5 text-center text-sm font-black tabular-nums ${
          numeric === null
            ? "border-border text-muted"
            : band === "low"
              ? "border-danger/30 bg-danger/10 text-danger"
              : band === "middle"
                ? "border-warning/30 bg-warning/10 text-[#8b5a08]"
                : "border-success/30 bg-success/10 text-success"
        }`}
      >
        {numeric === null ? "—" : toPersianDigits(formatScore(numeric))}
      </span>
    </div>
  );
}

function resultLabel(row: OutcomeStudent, shape: "PARTICIPATION" | "QUALITY" | "SCORE") {
  if (row.score !== null) return `نمره ${toPersianDigits(formatScore(Number(row.score)))}`;
  if (row.outcome) return ACTIVITY_OUTCOME_LABELS[row.outcome as ActivityOutcome] ?? row.outcome;
  return shape === "SCORE" ? "بدون نمره" : "بدون نتیجه";
}
