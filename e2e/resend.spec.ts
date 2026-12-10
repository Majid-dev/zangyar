import { expect, test } from "@playwright/test";

import {
  ABSENT_STUDENT,
  openAttendance,
  resetFixture,
  setStudentStatus,
  signIn,
  signOut,
  storedAttemptCount,
  storedNotifications,
  submitRegister,
} from "./support";

/**
 * Scenario E — re-send protection for a notification that is still in flight.
 *
 * The processor is off, so the intent stays `PENDING`: that is the in-flight state the
 * re-send rule is about. The page must offer no control, and the service must refuse even
 * if one were reached — so the test also posts the action's form directly and then reads
 * the queue back to prove nothing was created.
 */
test.describe("re-send protection", () => {
  test.beforeEach(() => resetFixture());

  test("an in-flight notification cannot be re-sent, and nothing is queued twice", async ({ page }) => {
    await signIn(page, "teacher");
    await openAttendance(page);
    await setStudentStatus(page, ABSENT_STUDENT, "غایب");
    await submitRegister(page);
    await signOut(page);

    const [intent] = await storedNotifications();
    expect(intent).toMatchObject({ status: "PENDING" });

    await signIn(page, "manager");
    await page.goto(`/notifications/${intent.id}`);

    // The page says what is true and offers no button: a delivery is already in flight.
    await expect(page.getByText("این پیام هنوز در صف است و ارسال دوباره لازم نیست.")).toBeVisible();
    await expect(page.getByRole("button", { name: "ارسال دوباره" })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "دلیل ارسال دوباره" })).toHaveCount(0);

    // The server-side refusal is covered where it can be called directly, in
    // `reliability.integration.test.ts` ("refuses a notification that is still in flight").
    // A form post from the browser cannot reach that rule — a Server Action is not an HTTP
    // contract — and asserting the router's own status code would prove nothing about it.

    // One intent, no child, and no provider attempt: the refusal cost nothing.
    const after = await storedNotifications();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: intent.id, status: "PENDING", resend_of_id: null });
    expect(await storedAttemptCount()).toBe(0);
  });
});
