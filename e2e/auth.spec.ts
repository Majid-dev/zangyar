import { expect, test } from "@playwright/test";

import { signIn } from "./support";

/**
 * Scenario A — authentication and access control.
 *
 * The workflow is the product's own: an unauthenticated visit to a protected page is
 * redirected, the seeded teacher signs in through the real form, and the role boundary
 * refuses the teacher at a manager-only page. Nothing here injects a session.
 */
test.describe("authentication and access control", () => {
  test("an unauthenticated visit to a protected page lands on the login form", async ({ page }) => {
    await page.goto("/attendance");

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "خوش آمدید" })).toBeVisible();
  });

  test("the seeded teacher signs in and reaches their dashboard", async ({ page }) => {
    await signIn(page, "teacher");

    await expect(page.getByRole("heading", { name: "روز کاری شما" })).toBeVisible();
    await expect(page.getByRole("link", { name: "حضور و غیاب" }).first()).toBeVisible();
  });

  test("the teacher is refused a manager-only page", async ({ page }) => {
    await signIn(page, "teacher");

    await page.goto("/students");

    await expect(page.getByRole("heading", { name: "دسترسی محدود است" })).toBeVisible();
    await expect(page.getByText("این صفحه فقط برای مدیر مدرسه در دسترس است.")).toBeVisible();
  });

  test("wrong credentials are refused without saying which field was wrong", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("شماره همراه").fill("09121110002");
    await page.getByRole("textbox", { name: "گذرواژه" }).fill("not-the-password");
    await page.getByRole("button", { name: "ورود به زنگ‌یار" }).click();

    await expect(page.getByText("شماره همراه یا گذرواژه درست نیست.")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });
});
