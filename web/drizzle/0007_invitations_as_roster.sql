ALTER TABLE "course_invitations" ALTER COLUMN "token_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "course_invitations" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "course_invitations" ADD COLUMN "role" "course_role" DEFAULT 'student' NOT NULL;--> statement-breakpoint
ALTER TABLE "course_invitations" ADD COLUMN "email_sent_at" timestamp with time zone;