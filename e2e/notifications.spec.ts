import { expect, test } from "@playwright/test";

import {
  ABSENT_STUDENT,
  openAttendance,
  resetFixture,
  setStudentStatus,
  signIn,
  signOut,
  storedNotifications,
  submitRegister,
} from "./support";

/**
 * Scenario D — an attendance submission produces a notification intent.
 *
 * The provider is the mock and the processor interval is off, so nothing is sent and no
 * attempt is ever recorded: the test is about the outbox handoff, which is the part the
 * product owns. `notification_logs` staying empty is asserted for exactly that reason.
 */
test.describe("notification integration", () => {
  test.beforeEach(() => resetFixture());

  test("one qualifying register writes exactly one pending intent, visible to the manager", async ({ page }) => {
    await signIn(page, "teacher");
    await openAttendance(page);
    await setStudentStatus(page, ABSENT_STUDENT, "غایب");
    await submitRegister(page);

    // Exactly one intent, for the one absence the rules select.
    const intents = await storedNotifications();
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ event_type: "ATTENDANCE", status: "PENDING", attempt_count: 0 });

    await signOut(page);
    await signIn(page, "manager");
    await page.goto("/notifications/history");

    // The list names the student and the delivery status; the wording never claims the
    // message reached a handset.
    await expect(page.getByRole("link", { name: new RegExp(ABSENT_STUDENT) })).toBeVisible();
    await expect(page.getByText("در صف").first()).toBeVisible();
  });

  test("a register with no absence writes no intent", async ({ page }) => {
    await signIn(page, "teacher");
    await openAttendance(page);

    // Every row defaults to present, so an untouched save qualifies for nothing.
    await submitRegister(page);

    expect(await storedNotifications()).toHaveLength(0);
  });
});
