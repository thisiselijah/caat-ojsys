-- Per-course TAs. The data steps were added by hand: they need the old identities,
-- so they come before the type is replaced.
--
-- A TA is now course_members.role = 'ta'. Global TAs become ordinary accounts and
-- manage nothing until a teacher appoints them in a course.
ALTER TABLE "submissions" ADD COLUMN "practice" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Until now only staff could submit outside an assignment.
UPDATE "submissions" s SET "practice" = true
  FROM "users" u
  WHERE u.id = s.user_id AND u.identity IN ('teacher', 'ta') AND s.assignment_id IS NULL AND s.check_revision IS NULL;--> statement-breakpoint
-- Until now the only way to become a member was through the school mailbox, so students
-- who are members have proved theirs. (Default true, then false, to leave their rows untouched.)
ALTER TABLE "users" ADD COLUMN "email_verified" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "email_verified" SET DEFAULT false;--> statement-breakpoint
UPDATE "users" u SET "email_verified" = false
  WHERE u.identity = 'ta'
     OR (u.identity = 'student' AND NOT EXISTS (SELECT 1 FROM "course_members" m WHERE m.user_id = u.id));--> statement-breakpoint
-- Their reset links were made for another kind of account.
DELETE FROM "password_resets" r USING "users" u WHERE u.id = r.user_id AND u.identity = 'ta' AND r.emailed;--> statement-breakpoint
UPDATE "users" SET "identity" = 'student' WHERE "identity" = 'ta';--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "identity" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "identity" SET DEFAULT 'student'::text;--> statement-breakpoint
DROP TYPE "public"."identity";--> statement-breakpoint
CREATE TYPE "public"."identity" AS ENUM('student', 'teacher');--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "identity" SET DEFAULT 'student'::"public"."identity";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "identity" SET DATA TYPE "public"."identity" USING "identity"::"public"."identity";--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_practice_check" CHECK (NOT "submissions"."practice" OR "submissions"."assignment_id" IS NULL);
