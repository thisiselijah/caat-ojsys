-- Exam mode (src/lib/exam.ts): results hidden until released, allowed IPs, one session.
ALTER TABLE "assignments" ADD COLUMN "results_released_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "allowed_ips" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "active_session" text;--> statement-breakpoint
-- Exams that are already over keep showing their results, as they did before.
UPDATE "assignments" SET "results_released_at" = "ends_at" WHERE "kind" = 'exam' AND "ends_at" <= now();
