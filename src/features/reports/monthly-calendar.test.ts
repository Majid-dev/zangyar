import { describe, expect, it } from "vitest";

import { buildStudentCalendarDays } from "./monthly-calendar";

/**
 * The calendar's arithmetic, without a database.
 *
 * The rules under test are the ones a hardcoded four-period week would get wrong: the
 * segment count follows the timetable per weekday, unrecorded periods stay null, and a
 * weekday the school does not operate never becomes a day.
 */
const periods = [
  { id: "p1", ordinal: 1 },
  { id: "p2", ordinal: 2 },
  { id: "p3", ordinal: 3 },
];
const enrollment = { classroomId: "class-a", startDate: "2026-11-01", endDate: null };

describe("buildStudentCalendarDays", () => {
  it("gives a day one segment per scheduled period, not a fixed four", () => {
    const days = buildStudentCalendarDays({
      start: "2026-11-21",
      endExclusive: "2026-11-23",
      operatingDays: [1, 2, 3, 4, 5, 6, 7],
      periods,
      enrollments: [enrollment],
      // Saturday (1) holds three periods, Sunday (2) holds one.
      timetable: [
        ...periods.map((period) => ({ classroomId: "class-a", periodId: period.id, dayOfWeek: 1 })),
        { classroomId: "class-a", periodId: "p1", dayOfWeek: 2 },
      ],
      records: [],
    });
    expect(days).toHaveLength(2);
    expect(days[0].periods.map((period) => period.ordinal)).toEqual([1, 2, 3]);
    expect(days[1].periods.map((period) => period.ordinal)).toEqual([1]);
  });

  it("leaves unrecorded periods null and never turns them into present or absent", () => {
    const days = buildStudentCalendarDays({
      start: "2026-11-21",
      endExclusive: "2026-11-22",
      operatingDays: [1],
      periods,
      enrollments: [enrollment],
      timetable: periods.map((period) => ({ classroomId: "class-a", periodId: period.id, dayOfWeek: 1 })),
      records: [{ businessDate: "2026-11-21", periodId: "p2", status: "LATE" }],
    });
    expect(days[0].periods).toEqual([
      { ordinal: 1, status: null },
      { ordinal: 2, status: "LATE" },
      { ordinal: 3, status: null },
    ]);
  });

  it("keeps a recorded period that the current timetable no longer schedules", () => {
    const days = buildStudentCalendarDays({
      start: "2026-11-21",
      endExclusive: "2026-11-22",
      operatingDays: [1],
      periods,
      enrollments: [enrollment],
      timetable: [],
      records: [{ businessDate: "2026-11-21", periodId: "p3", status: "ABSENT" }],
    });
    expect(days[0].periods).toEqual([{ ordinal: 3, status: "ABSENT" }]);
  });

  it("uses the enrollment in force on each date", () => {
    const days = buildStudentCalendarDays({
      start: "2026-11-21",
      endExclusive: "2026-11-24",
      operatingDays: [1, 2, 3],
      periods,
      enrollments: [
        { classroomId: "class-a", startDate: "2026-11-01", endDate: "2026-11-22" },
        { classroomId: "class-b", startDate: "2026-11-22", endDate: null },
      ],
      timetable: [
        { classroomId: "class-a", periodId: "p1", dayOfWeek: 1 },
        { classroomId: "class-b", periodId: "p1", dayOfWeek: 2 },
        { classroomId: "class-b", periodId: "p2", dayOfWeek: 2 },
      ],
      records: [],
    });
    expect(days.find((day) => day.date === "2026-11-21")?.periods.map((period) => period.ordinal)).toEqual([1]);
    expect(days.find((day) => day.date === "2026-11-22")?.periods.map((period) => period.ordinal)).toEqual([1, 2]);
  });

  it("skips weekdays the school does not operate", () => {
    const days = buildStudentCalendarDays({
      start: "2026-11-20",
      endExclusive: "2026-11-24",
      // 2026-11-20 is a Friday (school day 7); operate Saturday through Wednesday only.
      operatingDays: [1, 2, 3, 4, 5],
      periods,
      enrollments: [enrollment],
      timetable: [1, 2, 3, 4, 5].map((dayOfWeek) => ({ classroomId: "class-a", periodId: "p1", dayOfWeek })),
      records: [],
    });
    expect(days.map((day) => day.date)).toEqual(["2026-11-21", "2026-11-22", "2026-11-23"]);
  });

  it("leaves out an operating day with nothing scheduled and no record", () => {
    const days = buildStudentCalendarDays({
      start: "2026-11-21",
      endExclusive: "2026-11-23",
      operatingDays: [1, 2],
      periods,
      enrollments: [enrollment],
      timetable: [{ classroomId: "class-a", periodId: "p1", dayOfWeek: 1 }],
      records: [],
    });
    expect(days.map((day) => day.date)).toEqual(["2026-11-21"]);
  });
});
