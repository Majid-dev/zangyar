import { Badge } from "@/components/ui/badge";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { ATTENDANCE_REPORT_STATUS_LABELS, type AttendanceReportStatus } from "@/features/reports/attendance-policy";
import { formatPersianDate } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

type DetailRow = {
  businessDate: string;
  periodOrdinal: number | null;
  classroomName: string;
  status: string;
  note: string | null;
};

const TONES: Record<string, "success" | "danger" | "warning" | "info"> = {
  PRESENT: "success",
  ABSENT: "danger",
  LATE: "warning",
  EXCUSED: "info",
};

/**
 * One student's days inside the month the summary already counted.
 *
 * A plain list rather than a table: a student's month is a few dozen rows of three facts
 * each, and a table on mobile would scroll sideways to say "غایب". The rows are read
 * through the same scope as the summary they sit under, so the detail cannot contain a
 * day the student's percentage did not include.
 */
export function StudentAttendanceDetail({ rows, studentName }: { rows: readonly DetailRow[]; studentName: string | null }) {
  return (
    <Panel className="overflow-hidden p-0">
      <div className="p-4 sm:p-5">
        <SectionHeading
          title={studentName ? `روزهای ${studentName}` : "روزهای دانش‌آموز"}
          description="هر ردیف یک ثبت در یک زنگ است؛ روزهای بدون ثبت در این فهرست نمی‌آیند."
          action={<span className="text-xs text-muted">{toPersianDigits(rows.length)} ثبت</span>}
        />
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-border p-6 text-center text-sm text-muted">برای این دانش‌آموز در این ماه ثبتی نیست.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row, index) => (
            <li key={`${row.businessDate}-${row.periodOrdinal}-${index}`} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="text-sm font-bold text-primary">{formatPersianDate(row.businessDate)}</p>
                <p className="mt-1 text-xs text-muted">
                  {row.classroomName}
                  {row.periodOrdinal ? <> · زنگ {toPersianDigits(row.periodOrdinal)}</> : null}
                  {row.note ? <> · {row.note}</> : null}
                </p>
              </div>
              <Badge tone={TONES[row.status] ?? "neutral"}>
                {ATTENDANCE_REPORT_STATUS_LABELS[row.status as AttendanceReportStatus] ?? row.status}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
