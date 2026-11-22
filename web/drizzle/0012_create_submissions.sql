CREATE TYPE "public"."verdict" AS ENUM('PENDING', 'JUDGING', 'AC', 'WA', 'TLE', 'MLE', 'OLE', 'RE', 'CE', 'SE');--> statement-breakpoint
CREATE TABLE "submission_results" (
	"submission_id" integer NOT NULL,
	"position" integer NOT NULL,
	"testcase_id" integer,
	"verdict" "verdict" NOT NULL,
	"time_ms" integer NOT NULL,
	"memory_kb" integer NOT NULL,
	CONSTRAINT "submission_results_submission_id_position_pk" PRIMARY KEY("submission_id","position")
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "submissions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"problem_id" integer NOT NULL,
	"assignment_id" integer,
	"language" "language" NOT NULL,
	"code" text NOT NULL,
	"verdict" "verdict" DEFAULT 'PENDING' NOT NULL,
	"score" smallint,
	"time_ms" integer,
	"memory_kb" integer,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"judge_started_at" timestamp with time zone,
	"judged_at" timestamp with time zone,
	CONSTRAINT "submissions_score_check" CHECK ("submissions"."score" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE "submission_results" ADD CONSTRAINT "submission_results_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_results" ADD CONSTRAINT "submission_results_testcase_id_testcases_id_fk" FOREIGN KEY ("testcase_id") REFERENCES "public"."testcases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submissions_user_problem_idx" ON "submissions" USING btree ("user_id","problem_id");--> statement-breakpoint
CREATE INDEX "submissions_assignment_idx" ON "submissions" USING btree ("assignment_id");--> statement-breakpoint
CREATE INDEX "submissions_queue_idx" ON "submissions" USING btree ("id") WHERE "submissions"."verdict" = 'PENDING';