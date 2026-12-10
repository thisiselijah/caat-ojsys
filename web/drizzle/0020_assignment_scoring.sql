-- Scoring per assignment: proportional (as before) or all-or-nothing. Existing ones stay proportional.
CREATE TYPE "public"."scoring_mode" AS ENUM('proportional', 'all_or_nothing');--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "scoring" "scoring_mode" DEFAULT 'proportional' NOT NULL;