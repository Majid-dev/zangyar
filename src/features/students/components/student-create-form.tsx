import Link from "next/link";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { DigitsInput } from "@/components/ui/digit-input";
import { Field, Input } from "@/components/ui/field";
import { JalaliDatePicker } from "@/components/ui/jalali-date-picker";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { birthDateWindow } from "../student-rules";
import { createStudentAction } from "../actions";

export function StudentCreateForm() {
  // Computed on the server so the window matches what the schema will accept; the
  // picker refuses a day outside it and the action refuses it again.
  const { earliest, latest } = birthDateWindow();

  return (
    <Panel>
      <SectionHeading title="افزودن دانش‌آموز" description="اطلاعات پایه را ثبت کنید؛ guardian و ثبت‌نام از پرونده قابل تکمیل است." action={<Link href="/students" className="text-sm font-bold text-secondary">انصراف</Link>} />
      <ActionForm action={createStudentAction} className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field label="شماره دانش‌آموزی" name="admissionNumber"><DigitsInput name="admissionNumber" required maxLength={11} placeholder="۸ تا ۱۱ رقم" /></Field>
        <Field label="نام" name="firstName"><Input name="firstName" required /></Field>
        <Field label="نام خانوادگی" name="lastName"><Input name="lastName" required /></Field>
        <Field label="کد ملی" name="nationalId"><DigitsInput name="nationalId" required maxLength={10} placeholder="۱۰ رقم" /></Field>
        <Field label="تاریخ تولد" name="birthDate"><JalaliDatePicker name="birthDate" required min={earliest} max={latest} /></Field>
        <div className="flex items-end"><SubmitButton pendingLabel="در حال ثبت…">ثبت دانش‌آموز</SubmitButton></div>
      </ActionForm>
    </Panel>
  );
}
