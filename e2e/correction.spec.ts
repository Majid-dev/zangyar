import { expect, test } from "@playwright/test";

import {
  ABSENT_STUDENT,
  openAttendance,
  resetFixture,
  setStudentStatus,
  signIn,
  signOut,
  submitRegister,
} from "./support";

/**
 * Scenario C — the manager corrects a register the teacher took.
 *
 * The manager's path differs from the teacher's in two ways the test is careful about: a
 * School Admin is exempt from the submission window, and a change they make to an existing
 * row is tagged as an office edit on the row itself.
 */
test.describe("manager correction", () => {
  test.beforeEach(() => resetFixture());

  test("the manager changes a recorded status and the row is tagged as an office edit", async ({ page }) => {
    // The teacher takes the register first: a correction needs something to correct.
    await signIn(page, "teacher");
    await openAttendance(page);
    await setStudentStatus(page, ABSENT_STUDENT, "غایب");
    await submitRegister(page);

    // Leave through the product's own sign-out, so the manager arrives as a fresh
    // sign-in rather than as a replaced cookie.
    await signOut(page);

    await signIn(page, "manager");
    // The manager browses the whole day rather than only what is in session, because the
    // register they are correcting may already be closed.
    await page.goto("/attendance?view=day");
    await expect(page.getByRole("button", { name: "ویرایش حضور و غیاب این زنگ" })).toBeVisible();

    await setStudentStatus(page, ABSENT_STUDENT, "موجه");
    await submitRegister(page, { correction: true });

    await expect(page.getByText("ثبت‌شده: موجه").first()).toBeVisible();
    await expect(page.getByText("اصلاح توسط مدیر").first()).toBeVisible();
  });
});
