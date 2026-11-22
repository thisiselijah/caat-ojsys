CREATE TYPE "public"."problem_mode" AS ENUM('program', 'function');--> statement-breakpoint
ALTER TABLE "submission_results" ALTER COLUMN "verdict" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "testcases" ALTER COLUMN "output" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "problems" ADD COLUMN "mode" "problem_mode" DEFAULT 'program' NOT NULL;--> statement-breakpoint
ALTER TABLE "problems" ADD COLUMN "starter_code" text;--> statement-breakpoint
ALTER TABLE "problems" ADD COLUMN "driver_code" text;--> statement-breakpoint
ALTER TABLE "problems" ADD COLUMN "judge_revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "submission_results" ADD COLUMN "actual_output" text;--> statement-breakpoint
ALTER TABLE "submission_results" ADD COLUMN "stderr" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "check_revision" integer;--> statement-breakpoint
CREATE INDEX "submissions_check_idx" ON "submissions" USING btree ("problem_id","id") WHERE "submissions"."check_revision" IS NOT NULL;