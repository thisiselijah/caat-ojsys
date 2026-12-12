-- Brings a database built by the old migrations up to web/drizzle/0000_baseline.sql.
-- It may have stopped at 0025 (e.g. 7445311) or at the announcements migration after it.
-- scripts/deploy.sh runs this in one transaction, then records the baseline as applied.
DO $$
BEGIN
  IF to_regclass('public.announcements') IS NULL THEN
    CREATE TABLE "announcements" (
      "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "announcements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
      "title" text NOT NULL,
      "body" text DEFAULT '' NOT NULL,
      "pinned" boolean DEFAULT false NOT NULL,
      "starts_at" timestamp with time zone DEFAULT now() NOT NULL,
      "ends_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "created_by" integer,
      CONSTRAINT "announcements_period_check" CHECK ("announcements"."ends_at" IS NULL OR "announcements"."ends_at" > "announcements"."starts_at")
    );
    ALTER TABLE "announcements" ADD CONSTRAINT "announcements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
    CREATE INDEX "announcements_starts_at_idx" ON "announcements" USING btree ("starts_at");
  END IF;
END $$;

ALTER TABLE "testcases" ADD COLUMN IF NOT EXISTS "group_name" text;
ALTER TABLE "testcases" ADD COLUMN IF NOT EXISTS "name" text;
