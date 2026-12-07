"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ActionFeedback, ActionFieldErrorsProvider, FieldErrors } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DigitsInput } from "@/components/ui/digit-input";
import { Field, Input } from "@/components/ui/field";
import { SearchPicker } from "@/components/ui/search-picker";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { GuardianRelationshipField } from "./guardian-relationship-field";
import type { ActionState } from "@/lib/actions/result";
import { formatPersianDate } from "@/lib/date";
import { lookupRegistrationIdentityAction, registerStudentWithLookupAction, resolveRegistrationIdentityAction } from "../actions";
import { lookupTransferSummaryAction } from "../transfer-actions";
import type { TransferSummary } from "../transfer-queries";
import { birthDateRefusal, birthDateWindow, nationalIdRefusal, studentIdRefusal } from "../student-rules";
import type { RegisterStudentInput } from "../schema";

type YearOption = { id: string; name: string; code: string; status: string };
type ClassroomOption = { id: string; name: string; code: string; academicYearId: string };
type GuardianDraft = RegisterStudentInput["guardians"][number];

type KnownIdentity = {
  id: string;
  studentNumber: string;
  nationalId: string;
  firstName: string;
  lastName: string;
  fatherName: string | null;
  gender: "MALE" | "FEMALE" | null;
  birthDate: string;
};
type KnownEnrollment = {
  id: string;
  admissionNumber: string;
  academicYearId: string;
  classroomId: string;
  status: "ACTIVE" | "CLOSED";
  closureReason: string | null;
  startDate: string;
  endDate: string | null;
};

type WizardProps = { years: YearOption[]; classrooms: ClassroomOption[] };

/**
 * `identified` is the state that makes this workflow lookup-first: the identifiers have
 * been resolved on the server, and the form now knows whether it is describing a new
 * person or registering an existing one. Nothing is written until the final submit.
 */
type LookupState =
  | { kind: "unchecked" }
  | { kind: "new" }
  | { kind: "existing"; identity: KnownIdentity; enrollments: KnownEnrollment[] }
  /**
   * A person this school has never enrolled, whose only running-enrollment answer came
   * back empty. That is exactly a transfer destination: the source school has already
   * closed its row, so the summary — identity plus the source's approved fields — is what
   * the operator needs, and nothing else about that school is exposed.
   */
  | { kind: "transfer"; identity: KnownIdentity; summary: TransferSummary }
  | { kind: "blocked" }
  | { kind: "conflict" };

const steps = ["شناسایی دانش‌آموز", "اولیا", "ثبت‌نام تحصیلی", "بازبینی"] as const;

const emptyGuardian = (): GuardianDraft => ({ firstName: "", lastName: "", normalizedMobile: null, email: null, relationshipType: "", isPrimary: false, receivesSms: true, isEmergency: false });

const closureReasonLabels: Record<string, string> = {
  TRANSFERRED: "منتقل‌شده",
  DROPPED_OUT: "ترک تحصیل",
  GRADUATED: "فارغ‌التحصیل",
  CANCELLED: "لغو‌شده",
  COMPLETED: "پایان سال",
};

export function StudentRegistrationWizard({ years, classrooms }: WizardProps) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [state, setState] = useState<ActionState<unknown>>(null);
  const [isPending, startTransition] = useTransition();
  const [student, setStudent] = useState<RegisterStudentInput["student"]>({ studentNumber: "", firstName: "", lastName: "", nationalId: "", birthDate: "" });
  const [guardians, setGuardians] = useState<GuardianDraft[]>([emptyGuardian()]);
  const [academicYearId, setAcademicYearId] = useState("");
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [classroomId, setClassroomId] = useState("");
  const [startDate, setStartDate] = useState<string | null>(null);
  const [lookup, setLookup] = useState<LookupState>({ kind: "unchecked" });

  const activeYears = years.filter((year) => year.status === "ACTIVE");
  const availableClassrooms = useMemo(() => classrooms.filter((classroom) => classroom.academicYearId === academicYearId), [academicYearId, classrooms]);
  const selectedYear = activeYears.find((year) => year.id === academicYearId);
  const selectedClassroom = availableClassrooms.find((classroom) => classroom.id === classroomId);
  const fieldErrors = state && !state.ok ? state.fieldErrors : undefined;
  const { earliest: birthMin, latest: birthMax } = birthDateWindow();

  const existingEnrollments = lookup.kind === "existing" ? lookup.enrollments : [];
  const duplicateEnrollment = Boolean(academicYearId) && existingEnrollments.some((enrollment) => enrollment.academicYearId === academicYearId && enrollment.status === "ACTIVE");
  const identityLocked = lookup.kind === "existing" || lookup.kind === "transfer";

  function updateStudent<K extends keyof RegisterStudentInput["student"]>(key: K, value: RegisterStudentInput["student"][K]) {
    setStudent((current) => ({ ...current, [key]: value }));
  }

  function updateGuardian(index: number, patch: Partial<GuardianDraft>) {
    setGuardians((current) => current.map((guardian, currentIndex) => currentIndex === index ? { ...guardian, ...patch } : guardian));
  }

  /**
   * Resolve both identifiers on the server, then decide what the form is allowed to do
   * next. The three refusals it can produce are deliberately different sentences:
   * a conflicting pair is an operator error to fix, while an identity enrolled
   * elsewhere is a restriction this school cannot lift by retyping anything.
   */
  function identify() {
    setState(null);
    const nationalIdValue = student.nationalId;
    const studentNumberValue = student.studentNumber;
    const refusal = nationalIdRefusal(nationalIdValue) ?? studentIdRefusal(studentNumberValue);
    if (refusal) {
      setState({ ok: false, kind: "validation", message: refusal });
      return;
    }

    startTransition(async () => {
      const resolution = await resolveRegistrationIdentityAction({ nationalId: nationalIdValue, studentNumber: studentNumberValue });
      if (!resolution.ok) {
        setLookup({ kind: "unchecked" });
        setState(resolution);
        return;
      }
      if (resolution.data.kind === "conflict") {
        setLookup({ kind: "conflict" });
        setState({ ok: false, kind: "conflict", message: "کد ملی و کد دانش‌آموزی به دو دانش‌آموز متفاوت تعلق دارند. ثبت‌نام متوقف شد تا دو پرونده به‌اشتباه ادغام نشوند." });
        return;
      }
      if (resolution.data.kind === "none") {
        setLookup({ kind: "new" });
        return;
      }

      // One identifier matched. Read the person through the tenancy-aware lookup, using
      // the identifier that actually exists: a person this school has never enrolled is
      // reported as found but not visible, and the workflow stops there rather than
      // exposing a record it does not own.
      const detail = await lookupRegistrationIdentityAction({ kind: resolution.data.matchedBy, value: resolution.data.matchedBy === "nationalId" ? nationalIdValue : studentNumberValue });
      if (!detail.ok) {
        setState(detail);
        return;
      }
      const found = detail.data;
      if (!found.found) {
        // The resolution said a person exists but the identifier lookup disagrees — a
        // concurrent delete, or a normalization mismatch. Ask the operator to re-check.
        setLookup({ kind: "unchecked" });
        setState({ ok: false, kind: "conflict", message: "نتیجه‌ی بررسی شناسه‌ها ناسازگار است؛ صفحه را دوباره بارگذاری کنید." });
        return;
      }
      if (!found.visible) {
        // Not visible through the registration path — but a transfer destination is
        // allowed a narrower read. Ask for the approved summary; the answer says whether
        // the person is actually available (no running enrollment anywhere).
        const summary = await lookupTransferSummaryAction({ kind: resolution.data.matchedBy, value: resolution.data.matchedBy === "nationalId" ? nationalIdValue : studentNumberValue });
        if (!summary.ok) {
          setLookup({ kind: "blocked" });
          setState(summary);
          return;
        }
        if (!summary.data.found || !summary.data.eligibleForEnrollment) {
          // Still running somewhere: this school cannot lift that, and naming the other
          // school is not its right. Show the restriction, not the record.
          setLookup({ kind: "blocked" });
          return;
        }
        setLookup({ kind: "transfer", identity: summary.data.student, summary: summary.data });
        setStudent((current) => ({
          ...current,
          studentNumber: summary.data.found ? summary.data.student.studentNumber : current.studentNumber,
          nationalId: summary.data.found ? summary.data.student.nationalId : current.nationalId,
          firstName: summary.data.found ? summary.data.student.firstName : current.firstName,
          lastName: summary.data.found ? summary.data.student.lastName : current.lastName,
          fatherName: summary.data.found ? summary.data.student.fatherName ?? undefined : current.fatherName,
          gender: summary.data.found ? summary.data.student.gender ?? undefined : current.gender,
          birthDate: summary.data.found ? summary.data.student.birthDate : current.birthDate,
        }));
        return;
      }
      setLookup({ kind: "existing", identity: found.student, enrollments: found.enrollments });
      // Fill the identity fields from the stored person for the review step, but keep
      // them read-only — this path never submits an identity payload.
      setStudent((current) => ({
        ...current,
        studentNumber: found.student.studentNumber,
        nationalId: found.student.nationalId,
        firstName: found.student.firstName,
        lastName: found.student.lastName,
        fatherName: found.student.fatherName ?? undefined,
        gender: found.student.gender ?? undefined,
        birthDate: found.student.birthDate,
      }));
    });
  }

  function next() {
    setState(null);
    if (step === 0) {
      if (lookup.kind === "unchecked") {
        setState({ ok: false, kind: "validation", message: "ابتدا شماره دانش‌آموزی و کد ملی را بررسی کنید." });
        return;
      }
      if (lookup.kind === "blocked" || lookup.kind === "conflict") return;
      if (!lookup.kind) return;
      if (lookup.kind === "new") {
        const identityRefusal = studentIdRefusal(student.studentNumber) ?? nationalIdRefusal(student.nationalId) ?? birthDateRefusal(student.birthDate);
        if (identityRefusal) {
          setState({ ok: false, kind: "validation", message: identityRefusal });
          return;
        }
        if (!student.firstName || !student.lastName) {
          setState({ ok: false, kind: "validation", message: "نام و نام خانوادگی را وارد کنید." });
          return;
        }
      }
    }
    if (step === 1 && guardians.some((guardian) => !guardian.firstName || !guardian.lastName || !guardian.relationshipType)) {
      setState({ ok: false, kind: "validation", message: "نام، نام خانوادگی و رابطه‌ی هر ولی را تکمیل کنید." });
      return;
    }
    if (step === 2) {
      if (!academicYearId || !classroomId || !startDate) {
        setState({ ok: false, kind: "validation", message: "سال تحصیلی، کلاس و تاریخ شروع ثبت‌نام را انتخاب کنید." });
        return;
      }
      if (duplicateEnrollment) {
        setState({ ok: false, kind: "validation", message: "این دانش‌آموز در همین سال تحصیلی ثبت‌نام فعال دارد؛ ثبت‌نام دوباره مجاز نیست." });
        return;
      }
    }
    setStep((current) => Math.min(3, current + 1));
  }

  function submit() {
    if (!startDate) return;
    setState(null);
    startTransition(async () => {
      const identity = lookup.kind === "new"
        ? { firstName: student.firstName, lastName: student.lastName, fatherName: student.fatherName ?? null, gender: student.gender ?? null, birthDate: student.birthDate }
        : null;
      const result = await registerStudentWithLookupAction({
        nationalId: student.nationalId,
        studentNumber: student.studentNumber,
        student: identity,
        guardians,
        enrollment: { admissionNumber, academicYearId, classroomId, startDate, endDate: null },
      });
      setState(result);
      if (!result.ok && result.fieldErrors) {
        const fields = Object.keys(result.fieldErrors);
        const owner = fields.some((field) => field.startsWith("student")) ? 0
          : fields.some((field) => field.startsWith("guardians")) ? 1
            : fields.some((field) => field.startsWith("enrollment")) ? 2
              : null;
        if (owner !== null) setStep(owner);
      }
      if (result.ok) {
        window.setTimeout(() => router.push(`/students/${result.data.studentId}`), 900);
      }
    });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <nav aria-label="مراحل ثبت دانش‌آموز" className="order-2 lg:order-1">
        <ol className="flex gap-2 overflow-x-auto pb-1 lg:block lg:space-y-2">
          {steps.map((label, index) => (
            <li key={label} className="min-w-max lg:min-w-0">
              <button type="button" disabled={index > step || isPending} onClick={() => index < step && setStep(index)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start text-xs font-bold ${index === step ? "bg-primary text-white" : index < step ? "bg-sage text-primary" : "text-muted"}`}>
                <span className="flex size-7 items-center justify-center rounded-lg border border-current tabular-nums">{index < step ? "✓" : index + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>
        {lookup.kind === "existing" ? (
          <Link href={`/students/${lookup.identity.id}`} className="mt-4 hidden rounded-xl border border-border p-3 text-xs font-bold text-secondary hover:text-primary lg:block">
            مشاهده‌ی پرونده‌ی موجود این دانش‌آموز
          </Link>
        ) : null}
      </nav>

      <ActionFieldErrorsProvider fieldErrors={fieldErrors}>
      <section className="order-1 min-w-0 rounded-2xl border border-border bg-surface p-5 shadow-[0_8px_24px_rgba(23,59,87,0.04)] lg:order-2 sm:p-6">
        <div className="mb-6 flex items-start justify-between gap-4 border-b border-border pb-5">
          <div><p className="text-xs font-bold text-secondary">گام {step + 1} از {steps.length}</p><h2 className="mt-1 text-xl font-black text-primary">{steps[step]}</h2></div>
          <span className="rounded-full bg-sage px-3 py-1.5 text-xs font-bold text-muted">پیش‌نویس در همین صفحه حفظ می‌شود</span>
        </div>

        {step === 0 ? (
          <div className="space-y-6">
            <div className="rounded-xl border border-border p-4">
              <p className="text-sm font-black text-primary">بررسی سابقه</p>
              <p className="mt-1 text-xs leading-6 text-muted">پیش از هر ثبت، کد ملی و شماره دانش‌آموزی را بررسی کنید تا پرونده‌ی تکراری ساخته نشود. اگر دانش‌آموز از قبل در سامانه باشد، همان پرونده بازاستفاده می‌شود.</p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label="شماره دانش‌آموزی" name="student.studentNumber" hint="۸ تا ۱۱ رقم">
                  <DigitsInput value={student.studentNumber} onChange={(value) => { updateStudent("studentNumber", value); setLookup({ kind: "unchecked" }); }} disabled={identityLocked} maxLength={11} placeholder="۸ تا ۱۱ رقم" />
                </Field>
                <Field label="کد ملی" name="student.nationalId" hint="۱۰ رقم">
                  <DigitsInput value={student.nationalId} onChange={(value) => { updateStudent("nationalId", value); setLookup({ kind: "unchecked" }); }} disabled={identityLocked} maxLength={10} placeholder="۱۰ رقم" />
                </Field>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button type="button" variant="secondary" onClick={identify} disabled={isPending || identityLocked}>{isPending ? "در حال بررسی…" : "بررسی سابقه"}</Button>
                {lookup.kind === "unchecked" && (student.nationalId || student.studentNumber) ? <span className="text-xs text-muted">پس از تکمیل هر دو شناسه، بررسی کنید.</span> : null}
              </div>
            </div>

            {lookup.kind === "blocked" ? (
              <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs leading-6 text-[#8b5a08]">
                این شناسه در سامانه به یک پرونده‌ی دانش‌آموزی تعلق دارد که شما مجاز به مشاهده یا ویرایش آن نیستید. برای ثبت‌نام، با مدیر سامانه هماهنگ کنید.
              </p>
            ) : null}

            {lookup.kind === "conflict" ? (
              <p className="rounded-xl border border-danger/20 bg-danger/10 p-3 text-xs leading-6 text-danger">
                کد ملی و شماره دانش‌آموزی به دو پرونده‌ی متفاوت تعلق دارند. برای جلوگیری از ادغام نادرست، ثبت‌نام متوقف شده است؛ شناسه‌ها را اصلاح کنید.
              </p>
            ) : null}

            {lookup.kind === "transfer" ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-secondary/30 bg-sage/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-black text-primary">دانش‌آموز منتقل‌شده پیدا شد</p>
                    <Badge tone="success">قابل ثبت‌نام</Badge>
                  </div>
                  <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                    <IdentityFact label="نام" value={`${lookup.identity.firstName} ${lookup.identity.lastName}`} />
                    <IdentityFact label="شماره دانش‌آموزی" value={lookup.identity.studentNumber} />
                    <IdentityFact label="کد ملی" value={lookup.identity.nationalId} />
                    <IdentityFact label="تاریخ تولد" value={formatPersianDate(lookup.identity.birthDate)} />
                  </dl>
                  <p className="mt-3 text-xs leading-6 text-muted">ثبت‌نام قبلی در مدرسه‌ی مبدأ بسته شده است؛ ادامه‌ی ثبت‌نام، پرونده‌ی جدیدی در این مدرسه می‌سازد و سابقه‌ی مدرسه‌ی قبل دست‌نخورده می‌ماند.</p>
                </div>

                {lookup.summary.found && lookup.summary.priorEnrollment ? (
                  <div className="rounded-xl border border-border p-4">
                    <p className="text-sm font-black text-primary">خلاصه‌ی انتقال</p>
                    <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                      <IdentityFact label="مدرسه‌ی مبدأ" value={lookup.summary.priorEnrollment.schoolName} />
                      <IdentityFact label="سال تحصیلی" value={`${lookup.summary.priorEnrollment.academicYearName} [${lookup.summary.priorEnrollment.academicYearCode}]`} />
                      <IdentityFact label="پایه" value={lookup.summary.priorEnrollment.gradeName ?? "—"} />
                      <IdentityFact label="کلاس" value={lookup.summary.priorEnrollment.classroomName} />
                      <IdentityFact label="شروع" value={formatPersianDate(lookup.summary.priorEnrollment.startDate)} />
                      <IdentityFact label="پایان" value={lookup.summary.priorEnrollment.endDate ? formatPersianDate(lookup.summary.priorEnrollment.endDate) : "—"} />
                      <IdentityFact label="دلیل پایان" value={lookup.summary.priorEnrollment.closureReason ? closureReasonLabels[lookup.summary.priorEnrollment.closureReason] ?? "—" : "—"} />
                    </dl>
                    <p className="mt-3 text-xs leading-6 text-muted">فقط اطلاعات تأییدشده‌ی انتقال نمایش داده می‌شود؛ اولیا، حضور و غیاب و یادداشت‌های مدرسه‌ی مبدأ در دسترس این مدرسه نیست.</p>
                  </div>
                ) : null}

                <div className="rounded-xl border border-border p-4">
                  <p className="text-sm font-black text-primary">هویت دانش‌آموز</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <Field label="نام"><Input value={student.firstName} disabled /></Field>
                    <Field label="نام خانوادگی"><Input value={student.lastName} disabled /></Field>
                    <Field label="نام پدر" hint="اختیاری"><Input value={student.fatherName ?? ""} disabled /></Field>
                    <Field label="تاریخ تولد"><Input value={formatPersianDate(lookup.identity.birthDate)} disabled /></Field>
                  </div>
                </div>
              </div>
            ) : null}

            {lookup.kind === "existing" ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-secondary/30 bg-sage/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-black text-primary">پرونده‌ی موجود پیدا شد</p>
                    <Badge tone="success">بازاستفاده از هویت</Badge>
                  </div>
                  <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                    <IdentityFact label="نام" value={`${lookup.identity.firstName} ${lookup.identity.lastName}`} />
                    <IdentityFact label="شماره دانش‌آموزی" value={lookup.identity.studentNumber} />
                    <IdentityFact label="کد ملی" value={lookup.identity.nationalId} />
                    <IdentityFact label="تاریخ تولد" value={formatPersianDate(lookup.identity.birthDate)} />
                  </dl>
                  <p className="mt-3 text-xs leading-6 text-muted">اطلاعات هویتی بازخوانی می‌شود و در این ثبت‌نام تغییر نمی‌کند. برای اصلاح آن از صفحه‌ی پرونده‌ی دانش‌آموز استفاده کنید.</p>
                </div>

                {lookup.enrollments.length > 0 ? (
                  <div className="rounded-xl border border-border p-4">
                    <p className="text-sm font-black text-primary">سابقه‌ی ثبت‌نام در این مدرسه</p>
                    <ul className="mt-3 space-y-2 text-xs text-muted">
                      {lookup.enrollments.map((enrollment) => (
                        <li key={enrollment.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-0 last:pb-0">
                          <span>شماره پذیرش {enrollment.admissionNumber} · {formatPersianDate(enrollment.startDate)} تا {enrollment.endDate ? formatPersianDate(enrollment.endDate) : "اکنون"}</span>
                          <Badge tone={enrollment.status === "ACTIVE" ? "success" : "neutral"}>{enrollment.status === "ACTIVE" ? "فعال" : `بسته${enrollment.closureReason ? ` · ${closureReasonLabels[enrollment.closureReason] ?? ""}` : ""}`}</Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="rounded-xl border border-border p-4">
                  <p className="text-sm font-black text-primary">هویت دانش‌آموز</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <Field label="نام"><Input value={student.firstName} disabled /></Field>
                    <Field label="نام خانوادگی"><Input value={student.lastName} disabled /></Field>
                    <Field label="نام پدر" hint="اختیاری"><Input value={student.fatherName ?? ""} disabled /></Field>
                    <Field label="تاریخ تولد"><Input value={formatPersianDate(lookup.identity.birthDate)} disabled /></Field>
                  </div>
                </div>
              </div>
            ) : null}

            {lookup.kind === "new" ? (
              <div className="space-y-3">
                <p className="rounded-xl border border-secondary/30 bg-sage/40 p-3 text-xs leading-6 text-primary">پرونده‌ای با این شناسه‌ها پیدا نشد. مشخصات هویتی دانش‌آموز جدید را وارد کنید.</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="نام" name="student.firstName"><Input value={student.firstName} onChange={(event) => updateStudent("firstName", event.target.value)} required /></Field>
                  <Field label="نام خانوادگی" name="student.lastName"><Input value={student.lastName} onChange={(event) => updateStudent("lastName", event.target.value)} required /></Field>
                  <Field label="نام پدر" hint="اختیاری"><Input value={student.fatherName ?? ""} onChange={(event) => updateStudent("fatherName", event.target.value || undefined)} /></Field>
                  <Field label="تاریخ تولد" name="student.birthDate"><JalaliDatePicker name="wizard-birth-date" defaultValue={student.birthDate} min={birthMin} max={birthMax} onValueChange={(value) => updateStudent("birthDate", value ?? "")} /></Field>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            {guardians.map((guardian, index) => (
              <div key={index} className="rounded-xl bg-background p-4">
                <div className="mb-4 flex items-center justify-between"><p className="text-sm font-black text-primary">ولی {index + 1}</p>{guardians.length > 1 ? <button type="button" onClick={() => setGuardians((current) => current.filter((_, currentIndex) => currentIndex !== index))} className="text-xs font-bold text-danger">حذف ولی</button> : null}</div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="نام"><Input value={guardian.firstName} onChange={(event) => updateGuardian(index, { firstName: event.target.value })} /></Field>
                  <Field label="نام خانوادگی"><Input value={guardian.lastName} onChange={(event) => updateGuardian(index, { lastName: event.target.value })} /></Field>
                  <Field label="شماره همراه" hint="برای پیامک لازم است"><DigitsInput value={guardian.normalizedMobile ?? ""} onChange={(value) => updateGuardian(index, { normalizedMobile: value || null })} maxLength={11} /><FieldErrors name={`guardians.${index}.normalizedMobile`} /></Field>
                  <Field label="ایمیل" hint="اختیاری"><Input value={guardian.email ?? ""} onChange={(event) => updateGuardian(index, { email: event.target.value || null })} type="email" dir="ltr" className="text-start" /><FieldErrors name={`guardians.${index}.email`} /></Field>
                  <GuardianRelationshipField label="رابطه با دانش‌آموز" name={`guardians.${index}.relationshipType`} value={guardian.relationshipType} onValueChange={(value) => updateGuardian(index, { relationshipType: value })} />
                  <div className="flex flex-wrap items-end gap-4 pb-2 text-xs font-bold text-primary sm:col-span-2"><label className="flex items-center gap-2"><input type="checkbox" checked={guardian.isPrimary} onChange={(event) => setGuardians((current) => current.map((item, currentIndex) => ({ ...item, isPrimary: currentIndex === index ? event.target.checked : false })))} className="size-4" /> ولی اصلی</label><label className="flex items-center gap-2"><input type="checkbox" checked={guardian.receivesSms} onChange={(event) => updateGuardian(index, { receivesSms: event.target.checked })} className="size-4" /> دریافت پیامک</label><label className="flex items-center gap-2"><input type="checkbox" checked={guardian.isEmergency} onChange={(event) => updateGuardian(index, { isEmergency: event.target.checked })} className="size-4" /> تماس اضطراری</label></div>
                </div>
              </div>
            ))}
            {guardians.length < 6 ? <Button type="button" variant="secondary" onClick={() => setGuardians((current) => [...current, emptyGuardian()])}>+ افزودن ولی دیگر</Button> : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="سال تحصیلی"><SearchPicker label="سال تحصیلی" value={academicYearId} onChange={(next) => { setAcademicYearId(next); setClassroomId(""); }} allLabel="انتخاب سال تحصیلی فعال" options={activeYears.map((year) => ({ value: year.id, label: `${year.name} [${year.code}]` }))} /></Field>
            <Field label="کلاس"><SearchPicker label="کلاس" value={classroomId} onChange={setClassroomId} disabled={!academicYearId} allLabel={academicYearId ? "انتخاب کلاس" : "ابتدا سال را انتخاب کنید"} options={availableClassrooms.map((classroom) => ({ value: classroom.id, label: classroom.name }))} /></Field>
            <Field label="شماره پذیرش" hint="یکتا در همین سال تحصیلی"><DigitsInput value={admissionNumber} onChange={setAdmissionNumber} required maxLength={64} /></Field>
            <Field label="تاریخ شروع ثبت‌نام"><JalaliDatePicker name="wizard-enrollment-date" required defaultValue={startDate} onValueChange={setStartDate} /></Field>
            {duplicateEnrollment ? (
              <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs leading-6 text-[#8b5a08] sm:col-span-2">
                این دانش‌آموز در سال تحصیلی انتخاب‌شده ثبت‌نام فعال دارد. برای دیدن یا بستن آن، {" "}
                {lookup.kind === "existing" ? <Link href={`/students/${lookup.identity.id}`} className="font-bold underline">پرونده‌ی دانش‌آموز</Link> : "پرونده‌ی دانش‌آموز"} را باز کنید.
              </p>
            ) : null}
            {!activeYears.length ? <p className="text-sm text-danger sm:col-span-2">سال تحصیلی فعالی برای ثبت‌نام وجود ندارد.</p> : null}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <ReviewRow label="دانش‌آموز" value={`${student.firstName} ${student.lastName} · شماره ${student.studentNumber}${lookup.kind === "existing" ? " · پرونده‌ی موجود" : lookup.kind === "transfer" ? " · انتقال از مدرسه‌ی دیگر" : " · پرونده‌ی جدید"}`} />
            <ReviewRow label="اولیا" value={guardians.map((guardian) => `${guardian.firstName} ${guardian.lastName} (${guardian.relationshipType})`).join("، ") || "بدون ولی"} />
            <ReviewRow label="ثبت‌نام" value={`${selectedYear?.name ?? "—"} · ${selectedClassroom?.name ?? "—"} · شماره پذیرش ${admissionNumber || "—"} · شروع ${startDate ? formatPersianDate(startDate) : "—"}`} />
            <ActionFeedback state={state} />
          </div>
        ) : null}

        {step < 3 ? <ActionFeedback state={state} /> : null}
        <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          {step > 0 ? <Button type="button" variant="ghost" disabled={isPending} onClick={() => { setState(null); setStep((current) => current - 1); }}>مرحله قبل</Button> : <span />}
          {step < 3 ? (
            <Button type="button" onClick={next} disabled={isPending || (step === 0 && (lookup.kind === "unchecked" || lookup.kind === "blocked" || lookup.kind === "conflict"))}>مرحله بعد</Button>
          ) : (
            <Button type="button" onClick={submit} disabled={isPending || !startDate || duplicateEnrollment}>{isPending ? "در حال ثبت پرونده…" : "ثبت نهایی پرونده"}</Button>
          )}
        </div>
      </section>
      </ActionFieldErrorsProvider>
    </div>
  );
}

function IdentityFact({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-3"><dt className="text-muted">{label}</dt><dd className="font-bold text-primary">{value}</dd></div>;
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return <div className="grid gap-1 rounded-xl bg-background p-4 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4"><dt className="text-xs font-bold text-muted">{label}</dt><dd className="text-sm font-bold text-primary">{value}</dd></div>;
}
