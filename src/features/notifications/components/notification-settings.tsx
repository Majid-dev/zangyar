"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Panel } from "@/components/ui/panel";
import { buttonClasses } from "@/components/ui/button";
import { ChoiceChips, PeriodChips, SwitchField } from "@/components/ui/switch";
import {
  saveActivityNotificationSettingsAction,
  saveAttendanceNotificationSettingsAction,
} from "@/features/notifications/settings-actions";
import {
  ATTENDANCE_NOTIFICATION_PERIOD_LABELS,
  ATTENDANCE_STATUS_LABELS,
  EXAM_MODE_LABELS,
  GROUP_WORK_MODE_LABELS,
  HOMEWORK_MODE_LABELS,
  type AttendanceStatus,
  type ExamMode,
  type GroupWorkMode,
  type HomeworkMode,
} from "@/features/notifications/rules";

/** The confirmed state a save returns for the attendance card. */
type AttendanceSaved = { enabled: boolean; statuses: AttendanceStatus[]; periods: number[]; periodCount: number };
/** The confirmed state a save returns for the activity card. */
type ActivitySaved = {
  enabled: boolean;
  groupWork: { enabled: boolean; mode: GroupWorkMode };
  exam: { enabled: boolean; mode: ExamMode };
  homework: { enabled: boolean; mode: HomeworkMode };
};

type Settings = {
  attendance: { enabled: boolean; statuses: readonly AttendanceStatus[]; periods: readonly number[]; periodCount: number };
  activity: {
    enabled: boolean;
    groupWork: { enabled: boolean; mode: GroupWorkMode };
    exam: { enabled: boolean; mode: ExamMode };
    homework: { enabled: boolean; mode: HomeworkMode };
  };
};

const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = ["PRESENT", "ABSENT", "LATE", "EXCUSED"];

/**
 * The attendance statuses, as the same teal chips used elsewhere.
 *
 * A multi-select, so checkboxes rather than radios; the visual matches `ChoiceChips` by
 * borrowing the same secondary-button classes and teal checked state. Disabled under the
 * group switch, with mirrors so the saved selection is still posted.
 */
function StatusChips({ selected, disabled }: { selected: readonly AttendanceStatus[]; disabled: boolean }) {
  return (
    <fieldset className="grid gap-5" disabled={disabled}>
      <legend className="mb-3 text-xs font-bold text-primary">وضعیت‌هایی که پیام می‌سازند</legend>
      <div className="flex flex-wrap gap-2">
        {ATTENDANCE_STATUSES.map((status) => (
          <label
            key={status}
            className={`relative ${buttonClasses({ size: "sm", variant: "secondary" })} cursor-pointer has-[:checked]:border-secondary has-[:checked]:bg-secondary has-[:checked]:text-white ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
          >
            <input
              type="checkbox"
              name="attendanceStatuses"
              value={status}
              defaultChecked={selected.includes(status)}
              className="absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
            />
            {ATTENDANCE_STATUS_LABELS[status]}
          </label>
        ))}
      </div>
      {disabled ? selected.map((status) => <input key={status} type="hidden" name="attendanceStatuses" value={status} />) : null}
    </fieldset>
  );
}

/**
 * The school's notification rules, as two independent cards.
 *
 * Attendance and classroom activity are separate decisions with separate saves. The split is
 * not only visual: each card posts and writes only its own fields, so saving one cannot
 * overwrite unsaved edits in the other — the failure a single form would have produced the
 * moment the page grew two save buttons.
 *
 * Each card is a `Panel` — the shared white surface with the product's border, radius, and
 * shadow — rather than a bespoke container, so this page matches the academics settings page
 * instead of inventing a surface. The save buttons use the shared `SubmitButton`, whose
 * `primary` variant is the navy fill reserved for the final action on a card.
 *
 * Subordinate controls stay rendered while disabled and each disabled control is mirrored by
 * a hidden input, so the saved selection survives a parent being switched off. Where the
 * product ships `SwitchField` and `ChoiceChips`, the parent-off state is a visual lock, not a
 * data deletion.
 */
export function NotificationSettingsForm({ settings }: { settings: Settings }) {
  const router = useRouter();
  const [attendanceOn, setAttendanceOn] = useState(settings.attendance.enabled);
  const [activityOn, setActivityOn] = useState(settings.activity.enabled);
  const [groupWorkOn, setGroupWorkOn] = useState(settings.activity.groupWork.enabled);
  const [examOn, setExamOn] = useState(settings.activity.exam.enabled);
  const [homeworkOn, setHomeworkOn] = useState(settings.activity.homework.enabled);
  const [periods, setPeriods] = useState<number[]>([...settings.attendance.periods]);
  // The cumulative windows offered are exactly this school's lessons, counted from the
  // first. A three-period school gets three options; nothing is hardcoded, and a period
  // list that later grows or shrinks changes the choices with it.
  const periodOptions = Array.from({ length: settings.attendance.periodCount }, (_, index) => index + 1);
  // Each mode is its own state. A radio without a handler renders as inert — the browser
  // moves the dot and React re-renders it back — so these must be controlled to be usable.
  const [groupWorkMode, setGroupWorkMode] = useState<GroupWorkMode>(settings.activity.groupWork.mode);
  const [examMode, setExamMode] = useState<ExamMode>(settings.activity.exam.mode);
  const [homeworkMode, setHomeworkMode] = useState<HomeworkMode>(settings.activity.homework.mode);

  /**
   * The server's confirmed state, applied to this card's controls.
   *
   * Called from `onSuccess`, which runs only for a successful save — a rejected save returns
   * no data, so the administrator's edits stay on screen beside the error. Only this card is
   * reseeded; the other card's state is untouched, which is what keeps an unsaved edit there
   * alive across a save of this one.
   */
  function reseedAttendance(data: AttendanceSaved) {
    setAttendanceOn(data.enabled);
    setPeriods([...data.periods]);
    // The status checkboxes are uncontrolled, so their defaultChecked would not follow a
    // state change; refresh the server-rendered props instead. The switch and the windows
    // are controlled and update from the state above immediately.
    router.refresh();
  }

  function reseedActivity(data: ActivitySaved) {
    setActivityOn(data.enabled);
    setGroupWorkOn(data.groupWork.enabled);
    setExamOn(data.exam.enabled);
    setHomeworkOn(data.homework.enabled);
    setGroupWorkMode(data.groupWork.mode);
    setExamMode(data.exam.mode);
    setHomeworkMode(data.homework.mode);
  }

  return (
    <div className="grid gap-6">
      <section aria-labelledby="attendance-settings" className="grid gap-4">
        <div>
          <h2 id="attendance-settings" className="text-base font-black text-primary">تنظیمات اطلاع‌رسانی حضور و غیاب</h2>
          <p className="mt-1 max-w-prose text-sm leading-6 text-muted">کدام رویدادهای حضور و غیاب برای خانواده‌ها پیامک بسازند.</p>
        </div>
      <Panel>
        <ActionForm
          action={saveAttendanceNotificationSettingsAction}
          className="grid gap-6"
          onSuccess={(data) => reseedAttendance(data as AttendanceSaved)}
        >
          <SwitchField
            name="notifyOnAttendance"
            label="ارسال اطلاع‌رسانی حضور و غیاب"
            description="با خاموش‌کردن این کلید، هیچ پیامک حضور و غیابی ساخته نمی‌شود؛ انتخاب‌های زیر ذخیره می‌مانند."
            checked={attendanceOn}
            onChange={setAttendanceOn}
          />

          <div className="grid gap-5 border-t border-border pt-5">
            {/* The status chips are the same control as every other selection on the page,
                built from the shared multi-choice list so the three groups cannot drift. */}
            <div className="grid gap-5">
              <StatusChips selected={settings.attendance.statuses} disabled={!attendanceOn} />
            </div>

            <PeriodChips
              name="attendancePeriods"
              value={periods}
              onChange={setPeriods}
              disabled={!attendanceOn}
              options={periodOptions}
              labels={ATTENDANCE_NOTIFICATION_PERIOD_LABELS}
            />
            <p className="max-w-prose text-xs leading-6 text-muted">
              وضعیت‌های دانش‌آموز در همه‌ی زنگ‌های بازه با هم بررسی می‌شوند و پیام هنگام ثبت حضور آخرین زنگ همان بازه ساخته
              می‌شود. اگر آن روز آخرین زنگ بازه برگزار نشود، پیامی ساخته نمی‌شود.
            </p>
          </div>

          <footer className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
            <SubmitButton pendingLabel="در حال ذخیره…">ثبت تنظیمات</SubmitButton>
            <span className="text-xs text-muted">تغییرها فقط بر رویدادهای بعدی اثر دارند.</span>
          </footer>
        </ActionForm>
      </Panel>
      </section>

      <section aria-labelledby="activity-settings" className="grid gap-4">
        <div>
          <h2 id="activity-settings" className="text-base font-black text-primary">تنظیمات اطلاع‌رسانی فعالیت کلاسی</h2>
          <p className="mt-1 max-w-prose text-sm leading-6 text-muted">
            هر دسته‌بندی جداگانه فعال می‌شود و برای هر دسته می‌توانید تعیین کنید کدام نتیجه‌ها پیام بسازند.
          </p>
        </div>
      <Panel>
        <ActionForm
          action={saveActivityNotificationSettingsAction}
          className="grid gap-6"
          onSuccess={(data) => reseedActivity(data as ActivitySaved)}
        >
          <SwitchField
            name="notifyOnActivity"
            label="ارسال اطلاع‌رسانی فعالیت‌ها"
            description="با خاموش‌کردن این کلید، هیچ پیامک فعالیت کلاسی ساخته نمی‌شود؛ انتخاب‌های زیر ذخیره می‌مانند."
            checked={activityOn}
            onChange={setActivityOn}
          />

          {/* One row of three categories on wide screens; each column wraps on a phone
              rather than forcing a horizontal strip the controls cannot fit into. */}
          <div className="grid gap-5 border-t border-border pt-5 md:grid-cols-3 md:gap-6">
            <section className="grid content-start gap-4 md:border-e md:border-border md:pe-6 md:last:border-e-0 md:last:pe-0" aria-label="کار گروهی">
              <SwitchField
                name="notifyGroupWork"
                label="کار گروهی"
                checked={groupWorkOn}
                onChange={setGroupWorkOn}
                disabled={!activityOn}
              />
              <ChoiceChips<GroupWorkMode>
                name="groupWorkMode"
                legend="کدام نتیجه‌ها پیام بسازند"
                value={groupWorkMode}
                onChange={setGroupWorkMode}
                disabled={!activityOn || !groupWorkOn}
                options={(["ALL_RESULTS", "NON_PARTICIPATION_ONLY"] as const).map((mode) => ({
                  value: mode,
                  label: GROUP_WORK_MODE_LABELS[mode],
                }))}
              />
            </section>

            <section className="grid content-start gap-4 md:border-e md:border-border md:pe-6 md:last:border-e-0 md:last:pe-0" aria-label="آزمون کلاسی">
              <SwitchField
                name="notifyClassroomExam"
                label="آزمون کلاسی"
                checked={examOn}
                onChange={setExamOn}
                disabled={!activityOn}
              />
              <ChoiceChips<ExamMode>
                name="examMode"
                legend="کدام نمره‌ها پیام بسازند"
                value={examMode}
                onChange={setExamMode}
                disabled={!activityOn || !examOn}
                options={(["ALL_SCORES", "SCORES_BELOW_10"] as const).map((mode) => ({
                  value: mode,
                  label: EXAM_MODE_LABELS[mode],
                }))}
              />
            </section>

            <section className="grid content-start gap-4" aria-label="تکلیف کلاسی">
              <SwitchField
                name="notifyClassroomHomework"
                label="تکلیف کلاسی"
                checked={homeworkOn}
                onChange={setHomeworkOn}
                disabled={!activityOn}
              />
              <ChoiceChips<HomeworkMode>
                name="homeworkMode"
                legend="کدام معیارها پیام بسازند"
                value={homeworkMode}
                onChange={setHomeworkMode}
                disabled={!activityOn || !homeworkOn}
                options={(["ALL_OUTCOMES", "WEAK_AND_ZERO"] as const).map((mode) => ({
                  value: mode,
                  label: HOMEWORK_MODE_LABELS[mode],
                }))}
              />
            </section>
          </div>

          <footer className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
            <SubmitButton pendingLabel="در حال ذخیره…">ثبت تنظیمات</SubmitButton>
            <span className="text-xs text-muted">تغییرها فقط بر رویدادهای بعدی اثر دارند.</span>
          </footer>
        </ActionForm>
      </Panel>
      </section>
    </div>
  );
}
