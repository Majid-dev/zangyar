import { expect, test } from "@playwright/test";

import {
  ABSENT_STUDENT,
  openAttendance,
  resetFixture,
  setStudentStatus,
  signIn,
  storedAttendance,
  storedAttendanceSessionCount,
  submitRegister,
} from "./support";

/**
 * Scenario B — the teacher's attendance workflow.
 *
 * The register is taken the way a teacher takes it: sign in through the form, open the
 * period the timetable assigns today, mark the class, confirm, and then read the saved
 * state back from both the interface and the database. The second read is what makes the
 * test about persistence rather than about optimistic rendering.
 */
test.describe("teacher attendance", () => {
  test.beforeEach(() => resetFixture());

  test("a teacher records today's register and it is stored", async ({ page }) => {
    await signIn(page, "teacher");
    await openAttendance(page);

    // The fixture's only period brackets the current school time, so the register is open.
    await expect(page.getByRole("button", { name: "ثبت حضور و غیاب این زنگ" })).toBeVisible();

    await setStudentStatus(page, ABSENT_STUDENT, "غایب");
    await submitRegister(page);

    // The interface now reports the register as taken, and the row says what was saved.
    await expect(page.getByRole("button", { name: "ویرایش حضور و غیاب این زنگ" })).toBeVisible();
    await expect(page.getByText("ثبت‌شده: غایب").first()).toBeVisible();

    expect(await storedAttendance("500000001")).toMatchObject({ status: "ABSENT" });
    // The two untouched students defaulted to present, which is what the register posts.
    expect(await storedAttendance("500000002")).toMatchObject({ status: "PRESENT" });
    expect(await storedAttendanceSessionCount()).toBe(1);
  });

  test("saving again corrects the same register instead of creating a second one", async ({ page }) => {
    await signIn(page, "teacher");
    await openAttendance(page);

    await setStudentStatus(page, ABSENT_STUDENT, "غایب");
    await submitRegister(page);

    // The row is now on record, so the same occurrence becomes a correction and the save
    // is an upsert on its single session.
    await setStudentStatus(page, ABSENT_STUDENT, "تأخیر");
    await submitRegister(page, { correction: true });

    await expect(page.getByText("ثبت‌شده: تأخیر").first()).toBeVisible();
    expect(await storedAttendance("500000001")).toMatchObject({ status: "LATE" });
    expect(await storedAttendanceSessionCount()).toBe(1);
  });
});
