"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { ATTENDANCE_REPORT_STATUS_LABELS, type AttendanceStatusCounts } from "@/features/reports/attendance-policy";
import type { ClassroomSummary, StudentSummary } from "@/features/reports/summary-queries";
import { ACTIVITY_CATEGORY_LABELS, ACTIVITY_OUTCOME_LABELS, formatScore, type ActivityCategory, type ActivityOutcome } from "@/features/activities/policy";
import { formatPersianDate } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

/** A percentage, or a dash when nothing was recorded. */
function Percent({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted">—</span>;
  return <span className="tabular-nums font-black text-primary">{toPersianDigits(value.toFixed(1))}٪</span>;
}

function StatusLine({ counts }: { counts: AttendanceStatusCounts }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {(["PRESENT", "ABSENT", "LATE", "EXCUSED"] as const).map((status) => (
        <div key={status} className="flex items-baseline gap-2">
          <dt className="text-xs text-muted">{ATTENDANCE_REPORT_STATUS_LABELS[status]}</dt>
          <dd className="tabular-nums font-bold text-primary">{toPersianDigits(counts[status])}</dd>
        </div>
      ))}
      <div className="flex items-baseline gap-2">
        <dt className="text-xs text-muted">کل ثبت‌شده</dt>
        <dd className="tabular-nums font-bold text-primary">{toPersianDigits(counts.recorded)}</dd>
      </div>
    </dl>
  );
}

/**
 * One class's summary.
 *
 * Three bands, in the order a manager reads them: who the class is, how its attendance went,
 * and what was taught and marked. The activity band reports counts and the outcome
 * distribution and nothing else — the outcome vocabulary records what happened
 * ("مشارکت کرد", "تکلیف را انجام نداد") and holds no grade, so a score or a performance
 * percentage here would be the product inventing a rule it does not have.
 */
export function ClassroomSummaryView({
  summary,
  hrefFor,
  monthLabel,
}: {
  summary: ClassroomSummary;
  hrefFor: (updates: Record<string, string | undefined>) => string;
  monthLabel: string;
}) {
  const { activities } = summary;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel>
          <SectionHeading
            eyebrow={`${summary.classroom.gradeName} · ${summary.classroom.academicYearName}`}
            title={summary.classroom.name}
            description={`دوره‌ی ${monthLabel} · ${toPersianDigits(summary.operatingDayCount)} روز فعالیت در این ماه`}
            action={<Badge tone="info">{toPersianDigits(summary.enrolledCount)} دانش‌آموز</Badge>}
          />
          <div className="mt-5 flex flex-wrap items-end gap-x-8 gap-y-4">
            <div>
              <p className="text-xs text-muted">درصد حضور</p>
              <p className="mt-1 text-3xl"><Percent value={summary.percentage} /></p>
            </div>
            <div>
              <p className="text-xs text-muted">ثبت‌های ماه</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(summary.counts.recorded)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">فعالیت‌های ماه</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(activities.activityCount)}</p>
            </div>
          </div>
          <div className="mt-5 border-t border-border pt-4"><StatusLine counts={summary.counts} /></div>
          {summary.counts.recorded === 0 ? (
            <p className="mt-4 text-xs leading-6 text-muted">برای این کلاس در این ماه هیچ حضوری ثبت نشده است؛ درصدی محاسبه نمی‌شود.</p>
          ) : null}
        </Panel>

        <Panel>
          <SectionHeading title="زنگ‌ها و ثبت‌ها" description="زنگ‌های برنامه‌ریزی‌شده‌ی ماه در برابر ثبت‌های انجام‌شده." />
          <dl className="mt-5 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl bg-sage/40 p-3">
              <dt className="text-xs text-muted">برنامه‌ریزی‌شده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(summary.occurrences.scheduled)}</dd>
            </div>
            <div className="rounded-xl bg-success/10 p-3">
              <dt className="text-xs text-muted">ثبت‌شده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-success">{toPersianDigits(summary.occurrences.recorded)}</dd>
            </div>
            <div className="rounded-xl bg-warning/10 p-3">
              <dt className="text-xs text-muted">ثبت‌نشده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-[#8b5a08]">{toPersianDigits(summary.occurrences.unrecorded)}</dd>
            </div>
          </dl>
          <p className="mt-4 text-xs leading-6 text-muted">زنگ‌های ثبت‌نشده جدا شمرده می‌شوند و در درصد حضور وارد نمی‌شوند.</p>
        </Panel>
      </div>

      <Panel>
        <SectionHeading
          title="فعالیت‌های کلاسی"
          description="شمار فعالیت‌های ثبت‌شده برای این کلاس در این ماه و نتیجه‌هایی که برای دانش‌آموزان ثبت شده است."
          action={<Link href={`/activities?classroomId=${summary.classroom.id}`} className="text-xs font-bold text-secondary hover:underline">همه فعالیت‌ها</Link>}
        />
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl bg-sage/40 p-3">
            <p className="text-xs text-muted">فعالیت فعال</p>
            <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(activities.activityCount)}</p>
          </div>
          <div className="rounded-xl bg-sage/40 p-3">
            <p className="text-xs text-muted">فعالیت بایگانی‌شده</p>
            <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(activities.archivedCount)}</p>
          </div>
          <div className="rounded-xl bg-secondary/10 p-3">
            <p className="text-xs text-muted">فعالیت با نتیجه‌ی ثبت‌شده</p>
            <p className="mt-1 text-xl font-black tabular-nums text-secondary">{toPersianDigits(activities.activitiesWithOutcomes)}</p>
          </div>
          <div className="rounded-xl bg-secondary/10 p-3">
            <p className="text-xs text-muted">کل نتیجه‌های ثبت‌شده</p>
            <p className="mt-1 text-xl font-black tabular-nums text-secondary">{toPersianDigits(activities.outcomeCount)}</p>
          </div>
        </div>
        {/* An exam already carries a number the teacher chose, so averaging it reports their
            decision; the two categorical shapes contribute counts only and are never scored. */}
        {activities.scoredCount > 0 ? (
          <div className="mt-4 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-t border-border pt-4">
            <div className="flex items-baseline gap-2">
              <span className="text-xs text-muted">میانگین نمره‌های آزمون</span>
              <span className="tabular-nums text-lg font-black text-primary">
                {activities.scoreAverage === null ? "—" : toPersianDigits(activities.scoreAverage.toFixed(1))}
              </span>
              <span className="text-xs text-muted">از ۲۰</span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-xs text-muted">نمره‌های ثبت‌شده</span>
              <span className="tabular-nums font-bold text-primary">{toPersianDigits(activities.scoredCount)}</span>
            </div>
          </div>
        ) : null}
        {activities.outcomeCount > 0 ? (
          <dl className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-4 text-sm">
            {activities.outcomesByValue.map((outcome) => (
              <div key={outcome.code} className="flex items-baseline gap-2">
                <dt className="text-xs text-muted">{ACTIVITY_OUTCOME_LABELS[outcome.code as ActivityOutcome] ?? outcome.code}</dt>
                <dd className="tabular-nums font-bold text-primary">{toPersianDigits(outcome.count)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-4 text-xs leading-6 text-muted">برای فعالیت‌های این ماه هنوز نتیجه‌ای برای دانش‌آموزان ثبت نشده است.</p>
        )}
      </Panel>

      <Panel className="overflow-hidden p-0">
        <div className="p-4 sm:p-5">
          <SectionHeading
            title="دانش‌آموزان کلاس"
            description="حضور هر دانش‌آموز از ثبت‌های خودش؛ برای دیدن خلاصه‌ی کامل، روی نام او بزنید."
            action={<span className="text-xs text-muted">{toPersianDigits(summary.roster.length)} دانش‌آموز با ثبت</span>}
          />
        </div>
        {summary.roster.length === 0 ? (
          <p className="border-t border-border p-6 text-center text-sm text-muted">در این ماه برای این کلاس ثبتی انجام نشده است.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] border-collapse text-sm">
              <thead>
                <tr className="bg-sage/50 text-xs font-bold text-muted">
                  <th scope="col" className="p-3 text-start">دانش‌آموز</th>
                  <th scope="col" className="p-3 text-start">حاضر</th>
                  <th scope="col" className="p-3 text-start">غایب</th>
                  <th scope="col" className="p-3 text-start">تأخیر</th>
                  <th scope="col" className="p-3 text-start">موجه</th>
                  <th scope="col" className="p-3 text-start">کل ثبت</th>
                  <th scope="col" className="p-3 text-start">درصد</th>
                </tr>
              </thead>
              <tbody>
                {summary.roster.map((student) => (
                  <tr key={student.enrollmentId} className="border-t border-border">
                    <th scope="row" className="p-3 text-start">
                      <Link
                        href={hrefFor({ view: "student", studentId: student.studentId, classroomId: summary.classroom.id })}
                        className="font-bold text-primary hover:text-secondary"
                      >
                        {student.name}
                      </Link>
                      <span className="ms-2 text-xs text-muted">{student.admissionNumber}</span>
                    </th>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.PRESENT)}</td>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.ABSENT)}</td>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.LATE)}</td>
                    <td className="p-3 tabular-nums">{toPersianDigits(student.counts.EXCUSED)}</td>
                    <td className="p-3 tabular-nums text-muted">{toPersianDigits(student.counts.recorded)}</td>
                    <td className="p-3">
                      {student.counts.recorded === 0 ? <span className="text-muted">—</span> : (
                        <Percent value={student.counts.PRESENT / student.counts.recorded * 100} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/**
 * One student's summary.
 *
 * The per-class breakdown is the point of the middle band: a student who moved class mid-term
 * has attendance under both enrollments, and merging them into one figure without saying so
 * would make the term look simpler than it was. The activity list is chronological and
 * bounded, with an eligible-but-unmarked activity shown as such rather than omitted.
 */
export function StudentSummaryView({
  summary,
  monthLabel,
}: {
  summary: StudentSummary;
  monthLabel: string;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel>
          <SectionHeading
            eyebrow={summary.student.studentNumber}
            title={summary.student.name}
            description={`دوره‌ی ${monthLabel}${summary.student.admissionNumber ? ` · شماره‌ی ثبت‌نام ${summary.student.admissionNumber}` : ""}`}
            action={<Badge tone="info">{toPersianDigits(summary.enrollments.length)} ثبت‌نام در این سال</Badge>}
          />
          <div className="mt-5 flex flex-wrap items-end gap-x-8 gap-y-4">
            <div>
              <p className="text-xs text-muted">درصد حضور</p>
              <p className="mt-1 text-3xl"><Percent value={summary.percentage} /></p>
            </div>
            <div>
              <p className="text-xs text-muted">ثبت‌های دوره</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(summary.counts.recorded)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">فعالیت‌های با نتیجه</p>
              <p className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(summary.activities.recorded)}</p>
            </div>
          </div>
          <div className="mt-5 border-t border-border pt-4"><StatusLine counts={summary.counts} /></div>
          {summary.counts.recorded === 0 ? (
            <p className="mt-4 text-xs leading-6 text-muted">برای این دانش‌آموز در این دوره هیچ حضوری ثبت نشده است؛ درصدی محاسبه نمی‌شود.</p>
          ) : null}
        </Panel>

        <Panel>
          <SectionHeading title="فعالیت‌های کلاسی" description="فعالیت‌هایی که این دانش‌آموز در آن‌ها حضور داشت، و آن‌هایی که نتیجه‌ای برایش ثبت شده است." />
          <dl className="mt-5 grid grid-cols-2 gap-3 text-center">
            <div className="rounded-xl bg-sage/40 p-3">
              <dt className="text-xs text-muted">فعالیت واجد شرایط</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-primary">{toPersianDigits(summary.activities.eligible)}</dd>
            </div>
            <div className="rounded-xl bg-secondary/10 p-3">
              <dt className="text-xs text-muted">نتیجه‌ی ثبت‌شده</dt>
              <dd className="mt-1 text-xl font-black tabular-nums text-secondary">{toPersianDigits(summary.activities.recorded)}</dd>
            </div>
          </dl>
          <p className="mt-4 text-xs leading-6 text-muted">
            «واجد شرایط» فعالیت‌هایی است که در دوره‌ی ثبت‌نام این دانش‌آموز در کلاس انجام شده‌اند؛ نتیجه ممکن است هنوز ثبت نشده باشد.
          </p>
        </Panel>
      </div>

      <Panel>
        <SectionHeading title="ثبت‌نام‌ها" description="هر ثبت‌نام یک کلاس و یک بازه‌ی زمانی است؛ حضور به همان ثبت‌نام نسبت داده می‌شود." />
        <ul className="mt-4 divide-y divide-border">
          {summary.enrollments.map((enrollment) => (
            <li key={enrollment.enrollmentId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-bold text-primary">{enrollment.classroomName}</p>
                <p className="mt-1 text-xs text-muted">
                  {enrollment.gradeName} · از {formatPersianDate(enrollment.startDate)}
                  {enrollment.endDate ? ` تا ${formatPersianDate(enrollment.endDate)}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {enrollment.status === "CLOSED" ? <Badge tone="neutral">بسته‌شده</Badge> : <Badge tone="success">فعال</Badge>}
                <span className="text-xs text-muted">{toPersianDigits(enrollment.counts.recorded)} ثبت</span>
                <Percent value={enrollment.counts.recorded === 0 ? null : enrollment.counts.PRESENT / enrollment.counts.recorded * 100} />
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel>
        <SectionHeading title="فعالیت‌های اخیر" description="جدیدترین فعالیت‌ها به ترتیب تاریخ، با نتیجه‌ای که برای این دانش‌آموز ثبت شده است." />
        {summary.recentActivities.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted">در این دوره فعالیتی برای این دانش‌آموز نیست.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {summary.recentActivities.map((activity) => (
              <li key={`${activity.activityId}-${activity.outcome ?? "none"}`} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <Link href={`/activities/${activity.activityId}`} className="text-sm font-bold text-primary hover:text-secondary">{activity.title}</Link>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span>{formatPersianDate(activity.activityDate)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activity.classroomName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ACTIVITY_CATEGORY_LABELS[activity.category as ActivityCategory] ?? activity.category}</span>
                  </p>
                  {activity.note ? <p className="mt-1 text-xs leading-6 text-foreground/80">{activity.note}</p> : null}
                </div>
                {activity.score !== null ? (
                  <Badge tone="info">نمره {toPersianDigits(formatScore(Number(activity.score)))}</Badge>
                ) : activity.outcome ? (
                  <Badge tone="info">{ACTIVITY_OUTCOME_LABELS[activity.outcome as ActivityOutcome] ?? activity.outcome}</Badge>
                ) : (
                  <Badge tone="neutral">بدون نتیجه</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
