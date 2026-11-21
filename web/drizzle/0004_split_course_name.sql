ALTER TABLE "courses" RENAME COLUMN "name" TO "name_zh";--> statement-breakpoint
-- Existing rows get '' as their English name; the default is removed right after.
ALTER TABLE "courses" ADD COLUMN "name_en" text NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE "courses" ALTER COLUMN "name_en" DROP DEFAULT;
