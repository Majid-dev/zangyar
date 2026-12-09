-- Phase 8.6 fix: attendance windows must follow the school's period count.
--
-- The four boolean columns could only express windows 1 to 4, so a school with five periods
-- had no way to say "زنگ ۱ تا ۵", and a school with two was offered options it does not have.
-- The windows are a set whose size is the school's own period count, which is what an array
-- stores without assuming a maximum.
--
-- The existing selection is carried across: every enabled boolean becomes its window number,
-- so a school's choice survives the shape change exactly. No row is otherwise rewritten.

ALTER TABLE "school_settings" ADD COLUMN "attendance_notify_periods" integer[] DEFAULT '{1}' NOT NULL;
--> statement-breakpoint

UPDATE "school_settings" SET "attendance_notify_periods" = (
  SELECT coalesce(array_agg(n ORDER BY n), '{}'::integer[])
  FROM unnest(ARRAY[1,2,3,4]) AS n
  WHERE (n = 1 AND "attendance_notify_period_1")
     OR (n = 2 AND "attendance_notify_period_2")
     OR (n = 3 AND "attendance_notify_period_3")
     OR (n = 4 AND "attendance_notify_period_4")
);
--> statement-breakpoint

ALTER TABLE "school_settings" DROP CONSTRAINT IF EXISTS "school_settings_attendance_notification_window_check";
--> statement-breakpoint
ALTER TABLE "school_settings" DROP CONSTRAINT IF EXISTS "school_settings_attendance_notification_prefix_check";
--> statement-breakpoint
ALTER TABLE "school_settings" DROP COLUMN "attendance_notify_period_1";
--> statement-breakpoint
ALTER TABLE "school_settings" DROP COLUMN "attendance_notify_period_2";
--> statement-breakpoint
ALTER TABLE "school_settings" DROP COLUMN "attendance_notify_period_3";
--> statement-breakpoint
ALTER TABLE "school_settings" DROP COLUMN "attendance_notify_period_4";
--> statement-breakpoint

ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_attendance_notification_window_check" CHECK ((
  not "notify_on_attendance" or cardinality("attendance_notify_periods") > 0
));
--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_attendance_notification_positive_check" CHECK ((
  "attendance_notify_periods" <@ array[1,2,3,4,5,6,7,8,9,10,11,12]::integer[]
));
