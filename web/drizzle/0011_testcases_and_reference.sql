CREATE TYPE "public"."language" AS ENUM('c', 'cpp', 'python', 'java');--> statement-breakpoint
CREATE TABLE "testcases" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "testcases_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"problem_id" integer NOT NULL,
	"position" integer NOT NULL,
	"input" text NOT NULL,
	"output" text NOT NULL,
	"is_sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "problems" ADD COLUMN "reference_language" "language";--> statement-breakpoint
ALTER TABLE "problems" ADD COLUMN "reference_code" text;--> statement-breakpoint
ALTER TABLE "testcases" ADD CONSTRAINT "testcases_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "testcases_problem_idx" ON "testcases" USING btree ("problem_id","position");