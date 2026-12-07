"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";

import { ActivityForm, type ActivityClassroomOption, type ActivityLessonOption } from "./activity-form";

/**
 * The create form, behind one button.
 *
 * The list is the page's subject, so the form is reached rather than always open: a
 * teacher visiting to read this week's activities should not scroll past a full form to
 * reach them, and the form should not reserve space it does not yet need. Opening it is a
 * client state change and nothing else — the server renders the list either way, so a
 * reader without JavaScript still sees every activity.
 *
 * After a successful save the form closes and the server-rendered list refreshes through
 * the action's revalidation; the closing is deliberately delayed to the success signal, so
 * a refused save keeps the operator's text in front of them.
 */
export function NewActivityPanel({
  classroomOptions,
  lessonOptions,
  defaultDate,
  minDate,
  maxDate,
}: {
  classroomOptions: readonly ActivityClassroomOption[];
  lessonOptions: readonly ActivityLessonOption[];
  defaultDate: string;
  minDate: string;
  maxDate: string;
}) {
  const [open, setOpen] = useState(false);

  if (classroomOptions.length === 0) {
    return (
      <Panel>
        <p className="text-sm font-bold text-primary">کلاسی برای ثبت فعالیت ندارید.</p>
        <p className="mt-1 text-xs leading-6 text-muted">برای دبیر، کلاس‌ها از ساعت‌های برنامه هفتگی می‌آیند. تا وقتی ساعتی به شما تخصیص نیافته، فعالیتی هم نمی‌توانید ثبت کنید.</p>
      </Panel>
    );
  }

  return (
    <div>
      {!open ? (
        <Button type="button" onClick={() => setOpen(true)} variant="primary" size="md">ثبت فعالیت تازه</Button>
      ) : (
        <Panel>
          <ActivityForm
            mode="create"
            classroomOptions={classroomOptions}
            lessonOptions={lessonOptions}
            defaultDate={defaultDate}
            minDate={minDate}
            maxDate={maxDate}
            onSuccess={() => setOpen(false)}
            onClose={() => setOpen(false)}
          />
          {/* The phone's close control is beside the submit button, inside the form; this
              quiet link is the desktop one, where there is room under the fields. */}
          <button type="button" onClick={() => setOpen(false)} className="mt-3 hidden text-xs font-bold text-muted hover:text-primary lg:block">
            بستن فرم
          </button>
        </Panel>
      )}
    </div>
  );
}
