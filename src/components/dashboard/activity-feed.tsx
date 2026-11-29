import { Panel, SectionHeading } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import type { DashboardActivity } from "@/features/dashboard/queries";

/**
 * What this user has actually done, newest first.
 *
 * Every row is an `audit_logs` event the viewer is the actor of, so an entry exists
 * only because an operation was performed and recorded. The component therefore has no
 * way to state something that did not happen — it renders what it was given, and the
 * only sentences it can produce are the ones the log's own actions produce.
 *
 * The empty state is the common case on a teacher's first visit of the day, and it is
 * the case the previous implementation got wrong: it announced completed registers from
 * a count of periods still owed. Saying plainly that nothing has been recorded yet is
 * the honest answer to the same screen.
 */
export function ActivityFeed({ activities }: { activities: readonly DashboardActivity[] }) {
  return (
    <Panel>
      <SectionHeading title="آخرین فعالیت‌های شما" action={<span className="text-xs text-muted">ثبت‌شده در سامانه</span>} />
      {activities.length === 0 ? (
        <p className="mt-5 rounded-xl bg-sage/60 p-5 text-sm leading-7 text-muted">
          هنوز فعالیتی برای شما ثبت نشده است. پس از ثبت حضور و غیاب یک زنگ، همان لحظه در همین فهرست نمایش داده می‌شود.
        </p>
      ) : (
        <div className="mt-5 space-y-4">
          {activities.map((activity) => (
            <div key={activity.id} className="flex items-start gap-3">
              <Badge tone={activity.tone} className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg p-0 text-sm">
                {activity.tone === "success" ? "✓" : activity.tone === "warning" ? "!" : "↗"}
              </Badge>
              <div className="min-w-0">
                <p className="text-sm font-bold leading-6 text-primary">{activity.title}</p>
                <p className="mt-0.5 text-xs text-muted">{activity.meta}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
