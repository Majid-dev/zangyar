-- Phase 8.6 fix: attendance windows are independent, not a prefix.
--
-- The previous migration treated the enabled windows as a cumulative prefix, so checking
-- "زنگ ۱ و ۲" also enabled "زنگ ۱" and produced two messages. The specification asks for
-- independently selectable combinations: a school that checks only the longer window wants
-- one message, when that window closes. The prefix check is therefore removed. No data is
-- rewritten — any prefix that already exists remains a valid independent selection.

ALTER TABLE "school_settings" DROP CONSTRAINT IF EXISTS "school_settings_attendance_notification_prefix_check";
--> statement-breakpoint

-- The remaining check required window 1 to be on whenever the group switch was on. That was
-- written for a cumulative prefix; with independent combinations a school may notify only at
-- the end of the fourth lesson, so the requirement becomes "at least one window" instead.
ALTER TABLE "school_settings" DROP CONSTRAINT IF EXISTS "school_settings_attendance_notification_window_check";
--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_attendance_notification_window_check" CHECK ((
  not "notify_on_attendance"
  or "attendance_notify_period_1" or "attendance_notify_period_2"
  or "attendance_notify_period_3" or "attendance_notify_period_4"
));
