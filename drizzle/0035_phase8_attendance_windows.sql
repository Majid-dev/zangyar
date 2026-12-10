-- Phase 8.6 refinement: a school may choose more than one attendance window.
--
-- The settings page exposes the four cumulative windows (زنگ ۱ … زنگ ۱ و ۲ و ۳ و ۴) as a
-- multi-select, so the model needs a set rather than one count. Five booleans, one per
-- window, replace the single integer: each window is independently on or off, and the
-- database can therefore state "at least one while the group switch is on" as a check.
--
-- The old column's value is carried across rather than dropped blindly: a school that had
-- chosen window N is migrated to exactly the windows up to N, which is the same set it was
-- asking for under the old meaning. Windows above it stay off, matching the previous
-- behaviour where a longer unselected window notified nothing.

ALTER TABLE "school_settings" ADD COLUMN "attendance_notify_period_1" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "attendance_notify_period_2" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "attendance_notify_period_3" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "attendance_notify_period_4" boolean DEFAULT false NOT NULL;
--> statement-breakpoint

UPDATE "school_settings" SET
  "attendance_notify_period_1" = ("attendance_notification_periods" >= 1),
  "attendance_notify_period_2" = ("attendance_notification_periods" >= 2),
  "attendance_notify_period_3" = ("attendance_notification_periods" >= 3),
  "attendance_notify_period_4" = ("attendance_notification_periods" >= 4);
--> statement-breakpoint

ALTER TABLE "school_settings" DROP CONSTRAINT "school_settings_attendance_notification_periods_check";
--> statement-breakpoint
ALTER TABLE "school_settings" DROP COLUMN "attendance_notification_periods";
--> statement-breakpoint

ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_attendance_notification_prefix_check" CHECK ((
  ("attendance_notify_period_1" or not "attendance_notify_period_2")
  and ("attendance_notify_period_2" or not "attendance_notify_period_3")
  and ("attendance_notify_period_3" or not "attendance_notify_period_4")
));
--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_attendance_notification_window_check" CHECK ((
  not "notify_on_attendance" or "attendance_notify_period_1"
));
