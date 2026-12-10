ALTER TABLE "submissions" ADD COLUMN "attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "lease_token" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "lease_expires_at" timestamp with time zone;