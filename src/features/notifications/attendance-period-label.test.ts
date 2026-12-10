import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PeriodChips } from "@/components/ui/switch";
import { attendancePeriodLabel } from "@/features/notifications/rules";

/**
 * The attendance-window chips must be labelled for every option a school can have.
 *
 * The bug these cover: the label was a fixed four-entry map while the options are the
 * school's own period count, so a fifth-period chip rendered `undefined`. The database
 * allows up to twelve ordinals, which is the ceiling exercised below.
 */
describe("attendancePeriodLabel", () => {
  it("names the first two windows the way the school says them", () => {
    expect(attendancePeriodLabel(1)).toBe("زنگ ۱");
    expect(attendancePeriodLabel(2)).toBe("زنگ ۱ و ۲");
  });

  it("names longer windows as a range in Persian digits", () => {
    expect(attendancePeriodLabel(3)).toBe("زنگ ۱ تا ۳");
    expect(attendancePeriodLabel(4)).toBe("زنگ ۱ تا ۴");
    expect(attendancePeriodLabel(5)).toBe("زنگ ۱ تا ۵");
    expect(attendancePeriodLabel(10)).toBe("زنگ ۱ تا ۱۰");
    expect(attendancePeriodLabel(12)).toBe("زنگ ۱ تا ۱۲");
  });

  it("labels every option the database can store, with no empty chip", () => {
    for (let lessons = 1; lessons <= 12; lessons += 1) {
      expect(attendancePeriodLabel(lessons)).toContain("زنگ");
    }
  });
});

describe("PeriodChips", () => {
  const render = (options: number[]) =>
    renderToStaticMarkup(
      createElement(PeriodChips, {
        name: "attendancePeriods",
        value: [],
        onChange: () => {},
        options,
        label: attendancePeriodLabel,
      }),
    );

  it("renders a labelled chip for a five-period school", () => {
    const markup = render([1, 2, 3, 4, 5]);

    expect(markup).toContain("زنگ ۱ تا ۵");
    expect(markup).not.toContain("undefined");
  });

  it("renders all twelve chips for the maximum period count", () => {
    const markup = render(Array.from({ length: 12 }, (_, index) => index + 1));

    expect(markup).toContain("زنگ ۱ تا ۱۲");
    expect(markup.match(/name="attendancePeriods"/g)).toHaveLength(12);
    expect(markup).not.toContain("undefined");
  });
});
