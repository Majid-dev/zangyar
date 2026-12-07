"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { menuPlacement, type MenuPlacement } from "@/components/ui/menu-placement";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { ATTENDANCE_REPORT_STATUS_LABELS, type AttendanceReportStatus } from "@/features/reports/attendance-policy";
import { RING_SIZE, RING_STROKE, ringArcPath, ringSegments } from "@/features/reports/attendance-ring";
import type { StudentCalendarDay } from "@/features/reports/monthly-calendar";
import { formatPersianDate } from "@/lib/date";
import { JALALI_WEEKDAYS, isoToJalali, toPersianDigits } from "@/lib/jalali";

/** The status colours, one place, so the segment, the legend, and the tooltip agree. */
const STATUS_COLORS: Record<AttendanceReportStatus, string> = {
  PRESENT: "#56B86B",
  ABSENT: "#ED5752",
  LATE: "#F2AD36",
  EXCUSED: "#6488D8",
};
const UNRECORDED_COLOR = "#D9DEE6";
const LEGEND: { label: string; color: string }[] = [
  { label: ATTENDANCE_REPORT_STATUS_LABELS.PRESENT, color: STATUS_COLORS.PRESENT },
  { label: ATTENDANCE_REPORT_STATUS_LABELS.ABSENT, color: STATUS_COLORS.ABSENT },
  { label: ATTENDANCE_REPORT_STATUS_LABELS.LATE, color: STATUS_COLORS.LATE },
  { label: ATTENDANCE_REPORT_STATUS_LABELS.EXCUSED, color: STATUS_COLORS.EXCUSED },
  { label: "ثبت‌نشده", color: UNRECORDED_COLOR },
];

/** The school weekday (1 = Saturday … 7 = Friday) a stored date falls on. */
function weekdayOf(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return ((new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 1) % 7) + 1;
}

/**
 * One day's ring, divided into one segment per scheduled period.
 *
 * Stroked arcs on a centreline rather than filled wedges: the ring reads at the same
 * weight whatever the segment count, the centre stays clear so the date number beside it
 * is not competing with a filled disc, and the gap between segments is real whitespace
 * rather than an approximated notch. `stroke-linecap="butt"` keeps every boundary a
 * clean radial cut, so four segments and seven look equally precise.
 */
function DayRing({ periods, label }: { periods: StudentCalendarDay["periods"]; label: string }) {
  const center = RING_SIZE / 2;
  const radius = center - RING_STROKE / 2 - 1;
  const colorOf = (status: AttendanceReportStatus | null) => (status ? STATUS_COLORS[status] : UNRECORDED_COLOR);

  // The date sits on the ring's own centreline, which is the middle of the empty centre
  // whatever the stroke or the segment count; `dominantBaseline` is what centres it
  // vertically rather than leaving it on the baseline.
  const dateLabel = (
    <text
      x={center}
      y={center}
      textAnchor="middle"
      dominantBaseline="central"
      className="fill-muted text-[11px] font-bold tabular-nums"
    >
      {label}
    </text>
  );

  // A single period is the whole ring: an arc with a gap would leave a seam that reads
  // as a missing segment.
  if (periods.length === 1) {
    return (
      <svg viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} className="mx-auto block w-full max-w-10" aria-hidden>
        <circle cx={center} cy={center} r={radius} fill="none" stroke={colorOf(periods[0].status)} strokeWidth={RING_STROKE} />
        {dateLabel}
      </svg>
    );
  }

  return (
    <svg viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} className="mx-auto block w-full max-w-10" aria-hidden>
      {ringSegments(periods.length).map((segment, index) => (
        <path
          key={periods[index].ordinal}
          d={ringArcPath(radius, segment.start, segment.end, center)}
          fill="none"
          stroke={colorOf(periods[index].status)}
          strokeWidth={RING_STROKE}
          strokeLinecap="butt"
        />
      ))}
      {dateLabel}
    </svg>
  );
}

function Swatch({ color }: { color: string }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />;
}

function DayTooltip({ day, id }: { day: StudentCalendarDay; id: string }) {
  return (
    <div id={id} role="tooltip" className="w-48 rounded-xl border border-border bg-surface p-3 shadow-[0_12px_28px_rgba(23,59,87,0.16)]">
      <p className="text-xs font-black text-primary">{formatPersianDate(day.date)}</p>
      <p className="mt-0.5 text-[11px] text-muted">{JALALI_WEEKDAYS[weekdayOf(day.date) - 1]}</p>
      <ul className="mt-2 space-y-1.5">
        {day.periods.map((period) => (
          <li key={period.ordinal} className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-muted">
              <Swatch color={period.status ? STATUS_COLORS[period.status] : UNRECORDED_COLOR} />
              زنگ {toPersianDigits(period.ordinal)}
            </span>
            <span className="font-bold text-primary">
              {period.status ? ATTENDANCE_REPORT_STATUS_LABELS[period.status] : "ثبت‌نشده"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One day: the circle, its date, and — while open — its tooltip.
 *
 * The tooltip is portalled to `document.body` and measured against the viewport, the same
 * way `RowMenu` places its panel: rendered inside the grid, a tooltip on the last row would
 * be clipped by the panel's box, and one near the page bottom would run off-screen. It
 * opens downwards when it fits and upwards when it does not.
 */
function DayCell({
  day,
  open,
  onToggle,
  onHover,
  onLeave,
}: {
  day: StudentCalendarDay;
  open: boolean;
  onToggle: () => void;
  onHover: () => void;
  onLeave: () => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const jalali = isoToJalali(day.date);
  const tooltipId = `attendance-day-${day.date}`;

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (!panel || !trigger) return;
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    if (width === 0 || height === 0) return;
    const next = menuPlacement({
      trigger: trigger.getBoundingClientRect(),
      panel: { width, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      align: "end",
      gap: 6,
      edge: 8,
      minHeight: 80,
    });
    setPlacement((current) =>
      current && current.top === next.top && current.left === next.left && current.maxHeight === next.maxHeight ? current : next,
    );
  }, [open]);

  return (
    <div className="relative flex flex-col items-center">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        aria-label={formatPersianDate(day.date)}
        onClick={onToggle}
        // Pointer type rather than a hover media query: a touch tap also fires a hover
        // event, and this keeps touch click-driven.
        onPointerEnter={(event) => { if (event.pointerType === "mouse") onHover(); }}
        onPointerLeave={(event) => { if (event.pointerType === "mouse") onLeave(); }}
        className="w-full rounded-full transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary"
      >
        <DayRing periods={day.periods} label={jalali ? toPersianDigits(jalali.jd) : ""} />
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
          <div
            ref={panelRef}
            style={{
              position: "fixed",
              top: placement?.top ?? 0,
              left: placement?.left ?? 0,
              maxHeight: placement?.maxHeight,
              visibility: placement ? "visible" : "hidden",
            }}
            className="z-50 overflow-y-auto"
          >
            <DayTooltip day={day} id={tooltipId} />
          </div>,
          document.body,
        )
        : null}
    </div>
  );
}

/**
 * Lays the days into weeks whose columns are the school's own operating weekdays.
 *
 * The columns come from the school's configuration rather than from Saturday-to-Wednesday,
 * so a school that also operates Thursday gets a Thursday column and a date always sits
 * under its own weekday. Every week is padded to the full column count as it is closed —
 * a half-empty week left short would let the next one start mid-row, out from under its
 * weekday.
 */
function weeksOf(days: readonly StudentCalendarDay[], columns: readonly number[]) {
  const weeks: (StudentCalendarDay | null)[][] = [];
  let week: (StudentCalendarDay | null)[] = [];
  for (const day of days) {
    const column = columns.indexOf(weekdayOf(day.date));
    if (column < 0) continue;
    if (column < week.length) {
      weeks.push(pad(week, columns.length));
      week = [];
    }
    while (week.length < column) week.push(null);
    week.push(day);
  }
  if (week.length > 0) weeks.push(pad(week, columns.length));
  return weeks;
}

function pad(week: (StudentCalendarDay | null)[], length: number) {
  while (week.length < length) week.push(null);
  return week;
}

export type MonthCalendarNavigation = { href: string };

/**
 * One student's month as a calendar of segmented circles.
 *
 * The month lives in the URL, so month navigation is plain links: the server re-reads the
 * month and the selected student travels with it.
 *
 * The tooltip is state, not CSS hover, because touch devices have no hover: a tap opens a
 * day, a second tap, Escape, or a click outside closes it. A mouse opens it on hover.
 */
export function StudentAttendanceCalendar({
  studentName,
  monthLabel,
  days,
  operatingDays,
  previous,
  next,
}: {
  studentName: string | null;
  monthLabel: string;
  days: readonly StudentCalendarDay[];
  operatingDays: readonly number[];
  previous?: MonthCalendarNavigation;
  next?: MonthCalendarNavigation;
}) {
  const [openDate, setOpenDate] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openDate) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenDate(null);
    }
    function onPointer(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpenDate(null);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [openDate]);

  const columns = [...operatingDays].sort((left, right) => left - right);
  const weeks = weeksOf(days, columns);

  return (
    <Panel>
      <div ref={containerRef}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <SectionHeading
            title={studentName ? `تقویم ماهانه‌ی ${studentName}` : "تقویم ماهانه"}
            description="هر حلقه یک روز و هر بخش آن یک زنگ برنامه‌ریزی‌شده است؛ روی روز بزنید تا جزئیات زنگ‌ها را ببینید."
          />
          <div className="flex items-center gap-1.5">
            {previous ? (
              <a href={previous.href} aria-label="ماه قبل" className="flex size-9 items-center justify-center rounded-xl border border-border text-lg font-bold text-muted hover:text-primary">›</a>
            ) : null}
            <span className="min-w-24 text-center text-sm font-bold text-primary">{monthLabel}</span>
            {next ? (
              <a href={next.href} aria-label="ماه بعد" className="flex size-9 items-center justify-center rounded-xl border border-border text-lg font-bold text-muted hover:text-primary">‹</a>
            ) : null}
          </div>
        </div>

        {days.length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted">
            در این ماه روز فعالیتی برای این دانش‌آموز نیست.
          </p>
        ) : (
          // Fixed-size columns, centred as a block: stretching seven columns across a wide
          // panel pulls the days apart until a week stops reading as a row. `w-fit` plus
          // `mx-auto` keeps the grid at its natural width and puts the even margins on both
          // sides; the same track list drives the header and every week row, so a weekday
          // name sits over its own dates by construction. The track width shrinks with the
          // viewport so a phone shows the whole month without sideways scrolling.
          <div className="mt-6 mx-auto w-fit max-w-full overflow-x-auto">
            <div
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${columns.length}, clamp(1.9rem, 10vw, 2.75rem))`,
                columnGap: "0.375rem",
                rowGap: "0.75rem",
              }}
            >
              {columns.map((dayOfWeek) => (
                <p key={dayOfWeek} className="pb-2 text-center text-[11px] font-bold text-muted">{JALALI_WEEKDAYS[dayOfWeek - 1]}</p>
              ))}
              {weeks.map((week, weekIndex) =>
                week.map((day, cellIndex) => day ? (
                  <DayCell
                    key={day.date}
                    day={day}
                    open={openDate === day.date}
                    onToggle={() => setOpenDate((current) => (current === day.date ? null : day.date))}
                    onHover={() => setOpenDate(day.date)}
                    onLeave={() => setOpenDate((current) => (current === day.date ? null : current))}
                  />
                ) : (
                  <span key={`blank-${weekIndex}-${cellIndex}`} className="aspect-square" aria-hidden />
                )),
              )}
            </div>
          </div>
        )}

        <ul className="mt-6 flex flex-wrap gap-x-4 gap-y-2 border-t border-border pt-4">
          {LEGEND.map((item) => (
            <li key={item.label} className="flex items-center gap-1.5 text-[11px] text-muted">
              <Swatch color={item.color} />
              {item.label}
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
