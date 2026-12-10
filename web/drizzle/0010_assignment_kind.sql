CREATE TYPE "public"."assignment_kind" AS ENUM('homework', 'exam');--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "kind" "assignment_kind" DEFAULT 'homework' NOT NULL;