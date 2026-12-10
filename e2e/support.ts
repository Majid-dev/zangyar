import { spawnSync } from "node:child_process";
import process from "node:process";

import { expect, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * Shared helpers for the end-to-end scenarios.
 *
 * Sign-in goes through the real login form. That is not slower for its own sake: the
 * session cookie, the Better Auth CSRF origin check, and the root redirect are all part of
 * what these tests exist to prove, and seeding a cookie would skip exactly those.
 */

export const E2E = {
  managerMobile: "09121110001",
  teacherMobile: "09121110002",
} as const;

export const ABSENT_STUDENT = "آرین احمدی";
export const PRESENT_STUDENT = "سارا رضایی";

/**
 * Rebuilds the fixture.
 *
 * Every scenario starts from the same school rather than from whatever the previous
 * scenario left behind, which is what makes the suite order-independent. It shells out to
 * the seeding script instead of importing it: that keeps the E2E fixture in one place, on
 * the same code path the wrapper uses, rather than a second copy the browser tests could
 * drift from.
 */
export function resetFixture() {
  const result = spawnSync("corepack", ["pnpm", "tsx", "--conditions=react-server", "scripts/seed-e2e.ts"], {
    env: process.env,
    stdio: "pipe",
    shell: true,
  });
  if (result.status !== 0) {
    throw new Error(`Fixture seeding failed: ${result.stderr?.toString() ?? result.stdout?.toString() ?? "no output"}`);
  }
}

/** A connection to the e2e database, for the persistence assertions. */
async function withDatabase<T>(read: (client: Client) => Promise<T>): Promise<T> {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("E2E_DATABASE_URL is required for database assertions.");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await read(client);
  } finally {
    await client.end();
  }
}

/** The status the database holds for one student's register on the fixture's day. */
export async function storedAttendance(studentNumber: string) {
  return withDatabase(async (client) => {
    const { rows } = await client.query<{ status: string; admin_edited_at: string | null }>(
      `select ar.status, ar.admin_edited_at
       from attendance_records ar
       join enrollments e on e.id = ar.enrollment_id
       join students s on s.id = e.student_id
       where s.student_number = $1
       order by ar.updated_at desc
       limit 1`,
      [studentNumber],
    );
    return rows[0] ?? null;
  });
}

/** The school's notification intents, newest first. */
export async function storedNotifications() {
  return withDatabase(async (client) => {
    const { rows } = await client.query<{ id: string; status: string; event_type: string; attempt_count: number; resend_of_id: string | null }>(
      `select id, status, event_type, attempt_count, resend_of_id from notification_outbox order by created_at`,
    );
    return rows;
  });
}

/** How many register sessions exist — one per class, period, and day. */
export async function storedAttendanceSessionCount() {
  return withDatabase(async (client) => {
    const { rows } = await client.query<{ count: string }>(`select count(*)::text as count from attendance_sessions`);
    return Number(rows[0]?.count ?? 0);
  });
}

/** How many provider attempts were recorded — should stay zero with the mock provider idle. */
export async function storedAttemptCount() {
  return withDatabase(async (client) => {
    const { rows } = await client.query<{ count: string }>(`select count(*)::text as count from notification_logs`);
    return Number(rows[0]?.count ?? 0);
  });
}

export async function signIn(page: Page, who: "manager" | "teacher") {
  const mobile = who === "manager" ? E2E.managerMobile : E2E.teacherMobile;
  // The wrapper generates these and hands them to the seed and the suite together; a
  // fixed literal here would be a credential in the repository.
  const password = who === "manager" ? process.env.E2E_MANAGER_PASSWORD : process.env.E2E_TEACHER_PASSWORD;
  if (!password) throw new Error("E2E_MANAGER_PASSWORD / E2E_TEACHER_PASSWORD are required; run `pnpm test:e2e`.");

  await page.goto("/login");
  await page.getByLabel("شماره همراه").fill(mobile);
  // By role, not by label: the password field and its reveal button share the accessible
  // name "گذرواژه"/"نمایش گذرواژه" closely enough that a label query matches both.
  await page.getByRole("textbox", { name: "گذرواژه" }).fill(password);
  await page.getByRole("button", { name: "ورود به زنگ‌یار" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/** Signs the current session out through the shell's own account menu. */
export async function signOut(page: Page) {
  await page.getByRole("button", { name: /^حساب کاربری/ }).first().click();
  await page.getByRole("button", { name: "خروج از حساب" }).first().click();
  await expect(page).toHaveURL(/\/login/);
}

/**
 * Sets one student's status in the open register.
 *
 * The status group is addressed by its accessible name, which the component builds from
 * the student's own name, so the selector says what it is doing rather than naming a CSS
 * class.
 */
export async function setStudentStatus(page: Page, studentName: string, status: "حاضر" | "غایب" | "تأخیر" | "موجه") {
  const group = page.getByRole("group", { name: `وضعیت حضور ${studentName}` });
  await group.getByRole("button", { name: status, exact: true }).click();
}

/** Opens the attendance register for today, from the dashboard's attendance link. */
export async function openAttendance(page: Page) {
  await page.getByRole("link", { name: "حضور و غیاب" }).first().click();
  await expect(page).toHaveURL(/\/attendance/);
}

/**
 * Submits the open register through the two-step confirmation.
 *
 * A first submission and a correction use different sentences on purpose, so the caller
 * says which it is doing rather than the helper guessing from state.
 */
export async function submitRegister(page: Page, options: { correction?: boolean } = {}) {
  await page.getByRole("button", {
    name: options.correction ? "ویرایش حضور و غیاب این زنگ" : "ثبت حضور و غیاب این زنگ",
  }).click();
  await page.getByRole("button", { name: options.correction ? "تأیید ویرایش" : "تأیید و ثبت نهایی" }).click();
  await expect(page.getByText("حضور و غیاب با موفقیت ثبت شد.")).toBeVisible();
}
