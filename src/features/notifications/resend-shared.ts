/**
 * The parts of manual re-send both the server and the confirmation dialog need.
 *
 * Kept out of `resend.ts` because that module is server-only: a client component importing
 * a constant from it would pull the database layer into the browser bundle. One number and
 * one row shape are all the dialog needs, so they live on their own.
 */

/** The approved MVP cap: two manual re-sends per original notification. */
export const MAX_MANUAL_RESENDS = 2;

export type ResendableNotification = {
  id: string;
  eventType: "ATTENDANCE" | "ACTIVITY";
  status: "PENDING" | "PROCESSING" | "SENT" | "FAILED" | "CANCELLED";
  message: string;
  recipientMobile: string;
  createdAt: Date;
  resendCount: number;
};
