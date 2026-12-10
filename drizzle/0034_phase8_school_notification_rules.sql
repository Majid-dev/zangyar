-- Phase 8.6: school notification rules.
--
-- Two groups of settings, both additive.
--
-- Attendance already had four status flags but no group switch and no notion of *how many
-- lessons* one message covers. The spec needs both: a main switch that stops intents
-- without erasing the chosen statuses, and a cumulative lesson count (زنگ ۱ … زنگ ۱ و ۲ و
-- ۳ و ۴) over which a student's statuses are judged together.
--
-- Activities had one school-wide switch. The spec splits it into a group switch plus an
-- independent switch and a result rule per category, so a school can message about
-- homework without thereby agreeing to message about exams.
--
-- Defaults preserve today's behaviour as closely as the new shape allows: attendance and
-- per-category switches are `false`, so nothing new starts sending for an existing school
-- until an administrator turns it on. The mode columns default to the stricter rule each
-- category shipped with in Phase 7 (non-participation only, weak and zero, all scores).

ALTER TABLE "school_settings" ADD COLUMN "notify_on_attendance" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "attendance_notification_periods" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "notify_group_work" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "group_work_notification_mode" varchar(32) DEFAULT 'NON_PARTICIPATION_ONLY' NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "notify_classroom_exam" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "exam_notification_mode" varchar(32) DEFAULT 'ALL_SCORES' NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "notify_classroom_homework" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "homework_notification_mode" varchar(32) DEFAULT 'WEAK_AND_ZERO' NOT NULL;
--> statement-breakpoint

ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_attendance_notification_periods_check" CHECK ("attendance_notification_periods" between 1 and 4);
--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_group_work_notification_mode_check" CHECK ("group_work_notification_mode" in ('ALL_RESULTS', 'NON_PARTICIPATION_ONLY'));
--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_exam_notification_mode_check" CHECK ("exam_notification_mode" in ('ALL_SCORES', 'SCORES_BELOW_10'));
--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_homework_notification_mode_check" CHECK ("homework_notification_mode" in ('ALL_OUTCOMES', 'WEAK_AND_ZERO'));
