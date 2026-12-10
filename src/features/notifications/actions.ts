"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { executeAction } from "@/lib/actions/execute";
import type { ActionResult } from "@/lib/actions/result";
import { requireSchoolRole } from "@/lib/auth/authorization";

import { resendNotificationForContext } from "./resend";

/**
 * Requests a manual re-send.
 *
 * The role check happens twice on purpose: once here so an unauthenticated or teacher
 * request fails before any parsing, and again inside the service, which is the boundary a
 * future caller cannot skip. The confirmation the interface shows is a courtesy; this
 * service is what actually decides.
 */
export async function resendNotificationAction(_previous: unknown, formData: FormData): Promise<ActionResult<{ id: string }>> {
  return executeAction(async () => {
    const context = await requireSchoolRole({ headers: await headers(), roles: ["SCHOOL_ADMIN"] });
    const created = await resendNotificationForContext(context, {
      notificationId: String(formData.get("notificationId") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    });
    revalidatePath("/notifications");
    revalidatePath("/notifications/history");
    return { id: created.id };
  }, "درخواست ارسال دوباره ثبت شد و پیام در صف قرار گرفت.");
}
