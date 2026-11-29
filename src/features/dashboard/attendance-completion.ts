/**
 * How much of a teacher's day has actually been recorded.
 *
 * This is the rule the dashboard's day panel renders, kept as a pure function for two
 * reasons. It is the place a completion claim is decided, so it should be readable on
 * its own rather than inferred from a chain of ternaries in a page; and it is decidable
 * from two numbers, which means the zero, partial, and complete cases can be tested
 * directly instead of by driving a school's clock into each state.
 *
 * The input is `recordedPeriodCount` — periods with a saved register — and never the
 * count of periods still owed or the count of periods whose *window* reports submitted.
 * Those are different facts and only the first is evidence of work: a period whose bell
 * has not rung is not a period the teacher failed to record, and a period registered by
 * someone else is not theirs to claim. Reporting completion from the other counts is
 * exactly the defect this replaces.
 */
export type AttendanceCompletion = "EMPTY" | "NONE" | "PARTIAL" | "COMPLETE";

export function attendanceCompletion(input: { recorded: number; total: number }): AttendanceCompletion {
  // No periods at all is not a finished day, it is a day with nothing scheduled, and
  // saying "complete" there would congratulate a teacher for an empty timetable.
  if (input.total <= 0) return "EMPTY";
  if (input.recorded <= 0) return "NONE";
  if (input.recorded >= input.total) return "COMPLETE";
  return "PARTIAL";
}

/** The Persian sentence for a completion state, given the two counts. */
export function attendanceCompletionLabel(input: { recorded: number; total: number; format: (value: number) => string }): string {
  const { recorded, total, format } = input;
  switch (attendanceCompletion({ recorded, total })) {
    case "EMPTY":
      return "برای امروز زنگی در برنامه شما نیست.";
    case "COMPLETE":
      return `هر ${format(total)} زنگ امروز شما ثبت شده است.`;
    case "PARTIAL":
      // Both numbers are named, because a teacher who has taken one of three registers
      // must not read this as a finished day.
      return `${format(recorded)} زنگ از ${format(total)} زنگ امروز شما ثبت شده است.`;
    case "NONE":
      return `هنوز هیچ‌کدام از ${format(total)} زنگ امروز شما ثبت نشده است.`;
  }
}

/**
 * The short status shown beside the heading, and how it is toned.
 *
 * A missed period outranks everything: a day with an unrecorded period past its
 * deadline is a problem whatever else has been recorded, and reporting "partial" for it
 * would bury the one thing needing attention.
 */
export function attendanceCompletionBadge(input: { state: AttendanceCompletion; missing: number; remaining: number; format: (value: number) => string }): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  if (input.missing > 0) return { label: `${input.format(input.missing)} از مهلت گذشته`, tone: "danger" };
  switch (input.state) {
    case "EMPTY":
      return { label: "زنگی نیست", tone: "neutral" };
    case "COMPLETE":
      return { label: "کامل", tone: "success" };
    default:
      return { label: `${input.format(input.remaining)} باقی‌مانده`, tone: "warning" };
  }
}
