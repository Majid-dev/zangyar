"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { ActionForm, ConfirmSubmitButton } from "@/components/ui/action-form";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { setActivityArchivedAction } from "@/features/activities/actions";
import { ACTIVITY_CATEGORY_LABELS } from "@/features/activities/policy";
import { formatPersianDate } from "@/lib/date";

import { ActivityForm, type ActivityLessonOption } from "./activity-form";

/**
 * An activity's detail, and the edit form behind a button.
 *
 * The record is the page's subject, so the fields are shown as text first; editing is a
 * deliberate act that swaps them for inputs. Archiving sits beside the edit control and
 * only appears when the server said this reader may manage the row — the same rule the
 * service enforces, read for presentation. The confirmation text differs by direction,
 * because archiving hides and restoring reveals; neither deletes anything.
 */
export function ActivityDetail({
  activity,
  minDate,
  maxDate,
  readOnlyNote,
}: {
  activity: {
    id: string;
    activityDate: string;
    subjectId: string | null;
    lessonName: string | null;
    /** The lessons the editor's own timetable assigns to this activity's class. */
    lessonOptions: readonly ActivityLessonOption[];
    category: string;
    title: string;
    description: string | null;
    status: "ACTIVE" | "ARCHIVED";
    classroomId: string;
    classroomName: string;
    gradeName: string;
    academicYearName: string;
    creatorName: string;
    /** The activity's archive date in the school's own calendar, already resolved server-side. */
    archivedOn: string | null;
    canManage: boolean;
  };
  /** The year's first day, and the school's today: the window an edit may move the date within. */
  minDate: string;
  maxDate: string;
  readOnlyNote?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const archived = activity.status === "ARCHIVED";

  return (
    <div className="space-y-4">
      <Panel>
        <SectionHeading
          eyebrow={formatPersianDate(activity.activityDate)}
          title={activity.title}
          description={`${activity.gradeName} · ${activity.classroomName} · ${activity.academicYearName}`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {archived ? <Badge tone="neutral">بایگانی‌شده</Badge> : <Badge tone="success">فعال</Badge>}
              <Badge tone="info">{ACTIVITY_CATEGORY_LABELS[activity.category as keyof typeof ACTIVITY_CATEGORY_LABELS] ?? activity.category}</Badge>
              {activity.lessonName ? <Badge tone="neutral">{activity.lessonName}</Badge> : null}
            </div>
          }
        />

        {!editing ? (
          <>
            <dl className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-bold text-muted">ثبت‌کننده</dt>
                <dd className="mt-1 text-sm text-primary">{activity.creatorName}</dd>
              </div>
              <div>
                <dt className="text-xs font-bold text-muted">تاریخ فعالیت</dt>
                <dd className="mt-1 text-sm text-primary">{formatPersianDate(activity.activityDate)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs font-bold text-muted">توضیحات</dt>
                <dd className="mt-1 whitespace-pre-line text-sm leading-7 text-foreground/90">
                  {activity.description ?? <span className="text-muted">توضیحی ثبت نشده است.</span>}
                </dd>
              </div>
              {archived && activity.archivedOn ? (
                <div className="sm:col-span-2">
                  <dt className="text-xs font-bold text-muted">تاریخ بایگانی</dt>
                  <dd className="mt-1 text-sm text-primary">{formatPersianDate(activity.archivedOn)}</dd>
                </div>
              ) : null}
            </dl>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              {activity.canManage && !archived ? (
                <button type="button" onClick={() => setEditing(true)} className="inline-flex min-h-9 items-center rounded-xl border border-secondary/25 bg-secondary/10 px-3 text-xs font-bold text-secondary transition-colors hover:bg-secondary/15">
                  ویرایش فعالیت
                </button>
              ) : null}

              {activity.canManage ? (
                <ActionForm action={setActivityArchivedAction} className="inline-flex items-center">
                  <input type="hidden" name="classActivityId" value={activity.id} />
                  <input type="hidden" name="archived" value={archived ? "false" : "true"} />
                  {archived ? (
                    <ConfirmSubmitButton variant="secondary" confirmLabel="بازگردانی" question="این فعالیت دوباره در فهرست فعال دیده می‌شود.">
                      بازگردانی از بایگانی
                    </ConfirmSubmitButton>
                  ) : (
                    <ConfirmSubmitButton variant="danger" confirmLabel="بایگانی" question="فعالیت از فهرست فعال حذف می‌شود؛ سوابقش می‌ماند.">
                      بایگانی فعالیت
                    </ConfirmSubmitButton>
                  )}
                </ActionForm>
              ) : null}

              {readOnlyNote}
            </div>

            {archived ? (
              <p className="mt-4 rounded-xl border border-warning/20 bg-warning/10 p-3 text-xs leading-6 text-[#8b5a08]">
                این فعالیت بایگانی شده است و قابل ویرایش نیست؛ سوابق آن حفظ می‌شود و با بازگردانی دوباره در دسترس قرار می‌گیرد.
              </p>
            ) : null}
            {!activity.canManage ? (
              <p className="mt-4 text-xs leading-6 text-muted">ثبت و ویرایش فعالیت با دبیر است؛ ویرایش و بایگانی این فعالیت فقط با ثبت‌کننده‌ی آن ممکن است.</p>
            ) : null}
          </>
        ) : (
          <div className="mt-5">
            <ActivityForm
              mode="edit"
              classroomOptions={[]}
              lessonOptions={activity.lessonOptions}
              defaultDate={activity.activityDate}
              minDate={minDate}
              maxDate={maxDate}
              activity={{
                id: activity.id,
                classroomId: activity.classroomId,
                subjectId: activity.subjectId,
                activityDate: activity.activityDate,
                category: activity.category,
                title: activity.title,
                description: activity.description,
              }}
              onSuccess={() => setEditing(false)}
            />
            <button type="button" onClick={() => setEditing(false)} className="mt-3 text-xs font-bold text-muted hover:text-primary">
              انصراف
            </button>
          </div>
        )}
      </Panel>
    </div>
  );
}
