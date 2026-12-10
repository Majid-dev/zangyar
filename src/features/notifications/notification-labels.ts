/**
 * The notification vocabulary both the server reads and the browser renders.
 *
 * Kept apart from `queries.ts` because that module is server-only: a client component
 * importing a label from it would pull the database layer into the browser bundle. These
 * are strings and two types — nothing here touches the database.
 */

export const NOTIFICATION_STATUS_LABELS = {
  PENDING: "در صف",
  PROCESSING: "در حال ارسال",
  SENT: "پذیرفته‌شده توسط سرویس",
  FAILED: "ناموفق",
  CANCELLED: "لغوشده",
} as const;

export const NOTIFICATION_EVENT_LABELS = {
  ATTENDANCE: "حضور و غیاب",
  ACTIVITY: "فعالیت کلاسی",
} as const;

export const NOTIFICATION_CANCEL_REASON_LABELS: Record<string, string> = {
  CONSENT_WITHDRAWN: "خانواده دریافت پیامک را غیرفعال کرده است",
  GUARDIAN_INACTIVE: "سرپرست غیرفعال شده است",
  EXPIRED: "مهلت ارسال گذشته است",
  SOURCE_WITHDRAWN: "منبع پیام دیگر در دسترس نیست",
};

export const ATTEMPT_STATUS_LABELS = {
  SENT: "پذیرفته شد",
  RETRYABLE: "خطای موقت",
  PERMANENT: "خطای دائمی",
  // The enum has carried this value since Phase 6 though nothing writes it; kept so a
  // future intermediate noun has a label rather than rendering its code.
  FAILED: "ناموفق",
} as const;

export type NotificationStatus = keyof typeof NOTIFICATION_STATUS_LABELS;
export type NotificationEventType = keyof typeof NOTIFICATION_EVENT_LABELS;
export type AttemptStatus = keyof typeof ATTEMPT_STATUS_LABELS;

/**
 * A masked mobile: enough for an administrator to recognise the family, never a contact
 * list. Lives here rather than beside the list component because the detail page renders
 * it too, and a helper exported from a `"use client"` module cannot be called on the server.
 */
export function maskedMobile(mobile: string) {
  return mobile.length >= 7 ? `${mobile.slice(0, 4)}***${mobile.slice(-3)}` : "***";
}
