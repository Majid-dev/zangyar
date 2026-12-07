"use client";

import { useState, useTransition } from "react";

import { ActionFeedback, ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DigitsInput } from "@/components/ui/digit-input";
import { Field, Input } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { GuardianRelationshipField } from "./guardian-relationship-field";
import { birthDateWindow } from "../student-rules";
import type { ActionState } from "@/lib/actions/result";
import { formatPersianDate } from "@/lib/date";
import {
  closeEnrollmentAction,
  createEnrollmentAction,
  linkGuardianAction,
  transitionGuardianAction,
  transitionStudentAction,
  updateGuardianAction,
  updateStudentAction,
} from "../actions";

const studentStatusLabels = { ACTIVE: "فعال", WITHDRAWN: "ترک‌تحصیل", GRADUATED: "فارغ‌التحصیل", ARCHIVED: "بایگانی‌شده" } as const;

export function StudentProfileCard({ student }: { student: { id: string; admissionNumber: string; firstName: string; lastName: string; nationalId: string; birthDate: string; status: keyof typeof studentStatusLabels } }) {
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const { earliest: birthMin, latest: birthMax } = birthDateWindow();

  function closeEditor() {
    setEditing(false);
    setDirty(false);
    setConfirmingClose(false);
  }

  if (!editing) {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <div><p className="text-xs text-muted">کد ملی</p><p className="mt-1 text-sm font-bold text-primary tabular-nums" dir="ltr">{student.nationalId}</p></div>
        <div><p className="text-xs text-muted">تاریخ تولد</p><p className="mt-1 text-sm font-bold text-primary">{formatPersianDate(student.birthDate)}</p></div>
        <div><p className="text-xs text-muted">وضعیت</p><p className="mt-1"><Badge tone={student.status === "ACTIVE" ? "success" : "warning"}>{studentStatusLabels[student.status]}</Badge></p></div>
        <div className="flex items-end justify-end"><Button type="button" size="sm" variant="secondary" onClick={() => setEditing(true)}>ویرایش اطلاعات</Button></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ActionForm
        action={updateStudentAction}
        onChange={() => setDirty(true)}
        onSuccess={() => { setDirty(false); setEditing(false); }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <input type="hidden" name="studentId" value={student.id} />
        <Field label="شماره دانش‌آموزی" name="admissionNumber"><DigitsInput name="admissionNumber" defaultValue={student.admissionNumber} required maxLength={11} /></Field>
        <Field label="کد ملی" name="nationalId"><DigitsInput name="nationalId" defaultValue={student.nationalId} required maxLength={10} /></Field>
        <Field label="نام" name="firstName"><Input name="firstName" defaultValue={student.firstName} required /></Field>
        <Field label="نام خانوادگی" name="lastName"><Input name="lastName" defaultValue={student.lastName} required /></Field>
        <Field label="تاریخ تولد" name="birthDate"><JalaliDatePicker name="birthDate" defaultValue={student.birthDate} required min={birthMin} max={birthMax} /></Field>

        {/* Sits on the Birth Date row and matches the control height, so the pair
            lines up with the input instead of floating below it. */}
        <div className="flex flex-wrap items-center gap-2 self-end">
          <SubmitButton className="min-h-11" pendingLabel="در حال ذخیره…">ذخیره تغییرات</SubmitButton>
          {confirmingClose ? (
            <span className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/35 bg-warning/8 px-3 py-2 text-xs text-muted">
              تغییرات ذخیره‌نشده از دست می‌رود. بسته شود؟
              <Button type="button" size="sm" variant="danger" onClick={closeEditor}>بستن بدون ذخیره</Button>
              <button type="button" onClick={() => setConfirmingClose(false)} className="text-xs font-bold text-muted hover:text-primary">انصراف</button>
            </span>
          ) : (
            <Button type="button" size="md" variant="ghost" className="min-h-11" onClick={() => (dirty ? setConfirmingClose(true) : closeEditor())}>بستن</Button>
          )}
        </div>
      </ActionForm>
      <StudentStatusActions studentId={student.id} status={student.status} />
    </div>
  );
}

function StudentStatusActions({ studentId, status }: { studentId: string; status: keyof typeof studentStatusLabels }) {
  const [state, setState] = useState<ActionState<unknown>>(null);
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const targets: { value: string; label: string; question: string }[] = [
    { value: "WITHDRAWN", label: "ثبت ترک‌تحصیل", question: "دانش‌آموز ترک‌تحصیل شود؟ ثبت‌نام‌های فعال بسته می‌شوند." },
    { value: "GRADUATED", label: "ثبت فارغ‌التحصیلی", question: "دانش‌آموز فارغ‌التحصیل شود؟" },
    { value: "ARCHIVED", label: "بایگانی پرونده", question: "پرونده بایگانی شود؟" },
  ].filter((target) => target.value !== status);

  function run(target: string) {
    const data = new FormData();
    data.set("studentId", studentId);
    data.set("status", target);
    startTransition(async () => { setState(await transitionStudentAction(null, data)); setConfirming(false); });
  }

  // A non-active profile can be returned to ACTIVE. The confirmation explains
  // that this restores the profile only: past enrollments and history stay as
  // they are, and no class is assigned.
  if (status !== "ACTIVE") {
    return (
      <div className="border-t border-border pt-4">
        <p className="text-xs font-bold text-muted">فعال‌سازی مجدد پرونده</p>
        {confirming ? (
          <div className="mt-2 rounded-xl border border-warning/35 bg-warning/8 p-3" role="alertdialog" aria-modal="true" aria-label="فعال‌سازی مجدد پرونده">
            <p className="text-sm font-bold leading-6 text-primary">این پرونده دوباره فعال شود؟</p>
            <ul className="mt-2 list-disc space-y-1 pe-4 text-xs leading-6 text-muted">
              <li>وضعیت پرونده به «فعال» تغییر می‌کند.</li>
              <li>سوابق قبلی، ثبت‌نام‌ها و اطلاعات تحصیلی بدون تغییر باقی می‌مانند.</li>
              <li>هیچ ثبت‌نامی به‌صورت خودکار باز نمی‌شود و کلاسی تخصیص نمی‌یابد.</li>
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={isPending} onClick={() => run("ACTIVE")}>{isPending ? "…" : "فعال‌سازی پرونده"}</Button>
              <button type="button" onClick={() => setConfirming(false)} className="text-xs font-bold text-muted hover:text-primary">انصراف</button>
            </div>
          </div>
        ) : (
          <div className="mt-2"><Button type="button" size="sm" variant="secondary" onClick={() => setConfirming(true)}>فعال‌سازی مجدد پرونده</Button></div>
        )}
        <ActionFeedback state={state} />
      </div>
    );
  }

  return (
    <div className="border-t border-border pt-4">
      <p className="text-xs font-bold text-muted">تغییر وضعیت پرونده</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {targets.map((target) => <Button key={target.value} type="button" size="sm" variant="ghost" disabled={isPending} onClick={() => run(target.value)}>{isPending ? "…" : target.label}</Button>)}
      </div>
      <ActionFeedback state={state} />
    </div>
  );
}

export function GuardianPanel({ studentId, guardians }: { studentId: string; guardians: Array<{ id: string; firstName: string; lastName: string; normalizedMobile: string | null; email: string | null; status: "ACTIVE" | "ARCHIVED"; relationshipType: string; isPrimary: boolean; receivesSms: boolean; isEmergency: boolean }> }) {
  const [editingId, setEditingId] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      {guardians.length === 0 ? <p className="text-sm text-muted">ولی ثبت نشده است.</p> : null}
      {guardians.map((guardian) => (
        <div key={guardian.id} className="rounded-xl bg-background p-4">
          {editingId === guardian.id ? (
            <ActionForm action={updateGuardianAction} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="guardianId" value={guardian.id} />
              <input type="hidden" name="studentId" value={studentId} />
              <Field label="نام"><Input name="firstName" defaultValue={guardian.firstName} required /></Field>
              <Field label="نام خانوادگی"><Input name="lastName" defaultValue={guardian.lastName} required /></Field>
              <Field label="شماره همراه"><DigitsInput name="normalizedMobile" defaultValue={guardian.normalizedMobile ?? ""} maxLength={11} className="min-h-11 border border-border bg-surface px-3.5 text-sm" /></Field>
              <Field label="ایمیل" hint="اختیاری"><Input name="email" type="email" defaultValue={guardian.email ?? ""} dir="ltr" className="text-start" /></Field>
              <div className="sm:col-span-2">
                <GuardianRelationshipField label="رابطه" name="relationshipType" value={guardian.relationshipType} />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-bold text-primary sm:col-span-2">
                <label className="flex items-center gap-2"><input type="checkbox" name="isPrimary" defaultChecked={guardian.isPrimary} className="size-4" /> اصلی</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="receivesSms" defaultChecked={guardian.receivesSms} className="size-4" /> پیامک</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="isEmergency" defaultChecked={guardian.isEmergency} className="size-4" /> اضطراری</label>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2"><SubmitButton size="sm" pendingLabel="در حال ذخیره…">ذخیره</SubmitButton><Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>بستن</Button></div>
            </ActionForm>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-primary">{guardian.firstName} {guardian.lastName}</p>
                  <p className="mt-1 text-xs text-muted">{guardian.relationshipType}</p>
                  <p className="mt-1 text-xs text-muted" dir="ltr">{guardian.normalizedMobile ?? "شماره ثبت نشده"}{guardian.email ? ` · ${guardian.email}` : ""}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {guardian.isPrimary ? <Badge tone="info">ولی اصلی</Badge> : null}
                  {guardian.receivesSms ? <Badge tone="success">پیامک</Badge> : null}
                  {guardian.isEmergency ? <Badge tone="warning">اضطراری</Badge> : null}
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(guardian.id)}>ویرایش</Button>
                </div>
              </div>
              <div className="mt-3 flex items-center border-t border-border pt-3">
                <GuardianArchiveAction guardianId={guardian.id} studentId={studentId} status={guardian.status} />
              </div>
            </>
          )}
        </div>
      ))}
      <LinkGuardianForm studentId={studentId} existingCount={guardians.filter((guardian) => guardian.status === "ACTIVE").length} />
    </div>
  );
}

function GuardianArchiveAction({ guardianId, studentId, status }: { guardianId: string; studentId: string; status: "ACTIVE" | "ARCHIVED" }) {
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<ActionState<unknown>>(null);
  const [isPending, startTransition] = useTransition();
  const nextStatus = status === "ACTIVE" ? "ARCHIVED" : "ACTIVE";

  if (!confirming) {
    return (
      <div className="pb-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(true)}>{status === "ACTIVE" ? "بایگانی ولی" : "فعال‌سازی ولی"}</Button>
        <ActionFeedback state={state} />
      </div>
    );
  }

  return (
    <div className="pb-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">{status === "ACTIVE" ? "ولی بایگانی شود؟" : "ولی فعال شود؟"}</span>
        <Button type="button" size="sm" variant="danger" disabled={isPending} onClick={() => {
          const data = new FormData();
          data.set("guardianId", guardianId);
          data.set("studentId", studentId);
          data.set("status", nextStatus);
          startTransition(async () => { setState(await transitionGuardianAction(null, data)); setConfirming(false); });
        }}>{isPending ? "…" : "تأیید"}</Button>
        <button type="button" onClick={() => setConfirming(false)} className="text-xs font-bold text-muted hover:text-primary">انصراف</button>
      </div>
    </div>
  );
}

function LinkGuardianForm({ studentId, existingCount }: { studentId: string; existingCount: number }) {
  return (
    <details className="rounded-xl border border-border p-4">
      <summary className="cursor-pointer text-sm font-bold text-secondary">افزودن ولی جدید</summary>
      <ActionForm action={linkGuardianAction} className="mt-4 grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="studentId" value={studentId} />
        <input type="hidden" name="guardianId" value="" />
        <p className="text-xs leading-6 text-muted sm:col-span-2">اگر ولی با همین شماره همراه از قبل در مدرسه ثبت شده باشد، همان پرونده بازاستفاده می‌شود.</p>
        <Field label="نام"><Input name="firstName" required /></Field>
        <Field label="نام خانوادگی"><Input name="lastName" required /></Field>
        <Field label="شماره همراه" hint="برای پیامک لازم است"><DigitsInput name="normalizedMobile" maxLength={11} className="min-h-11 border border-border bg-surface px-3.5 text-sm" /></Field>
        <GuardianRelationshipField label="رابطه" />
        <label className="flex items-center gap-2 text-xs font-bold text-primary"><input type="checkbox" name="isPrimary" defaultChecked={existingCount === 0} className="size-4" /> ولی اصلی</label>
        <label className="flex items-center gap-2 text-xs font-bold text-primary"><input type="checkbox" name="receivesSms" defaultChecked className="size-4" /> دریافت پیامک</label>
        <div className="sm:col-span-2"><SubmitButton size="sm" pendingLabel="در حال افزودن…">افزودن ولی</SubmitButton></div>
      </ActionForm>
    </details>
  );
}

export function EnrollmentPanel({ studentId, years, classrooms, enrollments, activeYearId, unenrolledActiveYear }: {
  studentId: string;
  years: Array<{ id: string; name: string; code: string }>;
  classrooms: Array<{ id: string; name: string; academicYearId: string }>;
  enrollments: Array<{ id: string; classroomName: string; academicYearName: string; startDate: string; endDate: string | null; status: "ACTIVE" | "ARCHIVED" }>;
  activeYearId: string | null;
  unenrolledActiveYear: boolean;
}) {
  const [yearId, setYearId] = useState(activeYearId ?? "");
  const options = classrooms.filter((classroom) => classroom.academicYearId === yearId);

  return (
    <div className="space-y-5">
      {unenrolledActiveYear ? (
        <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs leading-6 text-[#8b5a08]">
          این دانش‌آموز در سال تحصیلی فعال ثبت‌نام نشده است.
        </p>
      ) : null}

      <div className="divide-y divide-border">
        {enrollments.length === 0 ? <p className="text-sm text-muted">ثبت‌نامی ثبت نشده است.</p> : enrollments.map((enrollment) => (
          <div key={enrollment.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
            <div className="min-w-0">
              <p className="text-sm font-bold text-primary">{enrollment.classroomName}</p>
              <p className="mt-1 text-xs text-muted">{enrollment.academicYearName} · {formatPersianDate(enrollment.startDate)} تا {enrollment.endDate ? formatPersianDate(enrollment.endDate) : "اکنون"}</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={enrollment.status === "ACTIVE" ? "success" : "neutral"}>{enrollment.status === "ACTIVE" ? "فعال" : "بسته"}</Badge>
              {enrollment.status === "ACTIVE" ? <CloseEnrollmentAction enrollmentId={enrollment.id} studentId={studentId} /> : null}
            </div>
          </div>
        ))}
      </div>

      <details className="rounded-xl border border-border p-4" open={enrollments.length === 0}>
        <summary className="cursor-pointer text-sm font-bold text-secondary">ثبت‌نام در سال تحصیلی</summary>
        {years.length === 0 ? (
          <p className="mt-3 text-sm text-muted">سال تحصیلی فعالی وجود ندارد.</p>
        ) : (
          <ActionForm action={createEnrollmentAction} className="mt-4 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="studentId" value={studentId} />
            <Field label="سال تحصیلی"><SearchPicker label="سال تحصیلی" name="academicYearId" value={yearId} onChange={setYearId} required allLabel="انتخاب سال" options={years.map((year) => ({ value: year.id, label: `${year.name} [${year.code}]` }))} /></Field>
            <Field label="کلاس"><SearchPicker label="کلاس" name="classroomId" required disabled={!yearId} allLabel={yearId ? "انتخاب کلاس" : "ابتدا سال را انتخاب کنید"} options={options.map((classroom) => ({ value: classroom.id, label: classroom.name }))} /></Field>
            <Field label="تاریخ شروع"><JalaliDatePicker name="startDate" required /></Field>
            <Field label="تاریخ پایان" hint="اختیاری"><JalaliDatePicker name="endDate" /></Field>
            <div className="sm:col-span-2"><SubmitButton size="sm" pendingLabel="در حال ثبت‌نام…">ثبت‌نام</SubmitButton></div>
          </ActionForm>
        )}
      </details>
    </div>
  );
}

function CloseEnrollmentAction({ enrollmentId, studentId }: { enrollmentId: string; studentId: string }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(true)}>بستن ثبت‌نام</Button>;
  }

  return (
    <ActionForm action={closeEnrollmentAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="enrollmentId" value={enrollmentId} />
      <input type="hidden" name="studentId" value={studentId} />
      <JalaliDatePicker name="endDate" required />
      <SubmitButton size="sm" variant="danger" pendingLabel="…">تأیید بستن</SubmitButton>
    </ActionForm>
  );
}

