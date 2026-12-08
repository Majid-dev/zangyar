import { z } from "zod";

import { isoDateSchema } from "@/lib/date-schema";

const uuid = z.string().uuid();

/**
 * A manual re-send request.
 *
 * The reason is required and short. It is stored in the audit record rather than on the
 * new notification row, because it explains a *decision*, and a decision is what the audit
 * trail is for. Bounded so a pasted essay cannot turn the field into a note column.
 */
export const resendNotificationSchema = z.object({
  notificationId: uuid,
  reason: z.string().trim().min(3, "دلیل ارسال دوباره را بنویسید.").max(500, "دلیل حداکثر ۵۰۰ نویسه است."),
});

export type ResendNotificationInput = z.infer<typeof resendNotificationSchema>;

/**
 * The list filter, from the query string.
 *
 * Every field is optional and every unknown value is refused by its own schema, so a
 * hand-edited URL degrades to "no filter" instead of throwing. `page` is coerced because
 * it arrives as a string and is compared as a number; the query layer clamps it.
 */
export const notificationListFilterSchema = z.object({
  status: z.enum(["PENDING", "PROCESSING", "SENT", "FAILED", "CANCELLED"]).optional(),
  eventType: z.enum(["ATTENDANCE", "ACTIVITY"]).optional(),
  classroomId: uuid.optional(),
  studentId: uuid.optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
});
