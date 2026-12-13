-- Baseline: the whole schema in one file. It replaces the old migrations 0000–0025,
-- the two after them (announcements; testcases.group_name and name), and
-- 0001_submit_keys after the first baseline, whose timestamp it keeps. Their history
-- is in git: git log -- web/drizzle. scripts/deploy.sh stops on a database built by
-- older migrations: v0.1.1 brings one up to this baseline.
--
-- The functions and triggers are written by hand: drizzle-kit doesn't generate them
-- from src/db/schema.ts. The functions come first (a column default calls
-- gen_submission_ref), the triggers last.
CREATE FUNCTION public.bump_problem_revision() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW.mode, NEW.reference_code, NEW.time_limit_ms, NEW.memory_limit_kb)
     IS DISTINCT FROM
     (OLD.mode, OLD.reference_code, OLD.time_limit_ms, OLD.memory_limit_kb)
  THEN
    NEW.judge_revision := OLD.judge_revision + 1;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.bump_revision_for_language() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.starter_code, NEW.driver_code, NEW.reference_code) IS NOT DISTINCT FROM
       (OLD.starter_code, OLD.driver_code, OLD.reference_code) THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE problems SET judge_revision = judge_revision + 1
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.problem_id ELSE NEW.problem_id END;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.bump_revision_for_testcase() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.input, NEW.output, NEW.position) IS NOT DISTINCT FROM (OLD.input, OLD.output, OLD.position) THEN
      RETURN NULL;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    UPDATE problems SET judge_revision = judge_revision + 1 WHERE id = OLD.problem_id;
  ELSE
    UPDATE problems SET judge_revision = judge_revision + 1 WHERE id = NEW.problem_id;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.gen_submission_ref() RETURNS text
    LANGUAGE plpgsql
    AS $$
DECLARE
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  b bytea;
  i integer;
  result text;
BEGIN
  LOOP
    b := uuid_send(gen_random_uuid());
    result := '';
    FOREACH i IN ARRAY ARRAY[0, 1, 2, 3, 4, 5, 7, 9] LOOP
      result := result || substr(alphabet, 1 + get_byte(b, i) % 30, 1);
    END LOOP;
    -- The unique constraint is the real guard; this only makes a clash
    -- (about 1 in 10^6 at a million submissions) not fail the insert.
    EXIT WHEN NOT EXISTS (SELECT 1 FROM submissions WHERE submissions.ref = result);
  END LOOP;
  RETURN result;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.notify_submission_pending() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('submissions', NEW.id::text);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TYPE "public"."assignment_kind" AS ENUM('homework', 'exam');--> statement-breakpoint
CREATE TYPE "public"."course_role" AS ENUM('student', 'ta', 'teacher');--> statement-breakpoint
CREATE TYPE "public"."identity" AS ENUM('student', 'teacher');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('c', 'cpp', 'python', 'java');--> statement-breakpoint
CREATE TYPE "public"."problem_mode" AS ENUM('program', 'function');--> statement-breakpoint
CREATE TYPE "public"."scoring_mode" AS ENUM('proportional', 'all_or_nothing');--> statement-breakpoint
CREATE TYPE "public"."verdict" AS ENUM('PENDING', 'JUDGING', 'AC', 'WA', 'TLE', 'MLE', 'OLE', 'RE', 'CE', 'SE');--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "assignment_problems" (
	"assignment_id" integer NOT NULL,
	"problem_id" integer NOT NULL,
	"position" integer NOT NULL,
	"score" integer DEFAULT 100 NOT NULL,
	CONSTRAINT "assignment_problems_assignment_id_problem_id_pk" PRIMARY KEY("assignment_id","problem_id"),
	CONSTRAINT "assignment_problems_score_check" CHECK ("assignment_problems"."score" >= 0)
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "assignments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"course_id" integer NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" "assignment_kind" DEFAULT 'homework' NOT NULL,
	"scoring" "scoring_mode" DEFAULT 'proportional' NOT NULL,
	"results_released_at" timestamp with time zone,
	"allowed_ips" text DEFAULT '' NOT NULL,
	"languages" "language"[] DEFAULT '{c,cpp,python}'::language[] NOT NULL,
	CONSTRAINT "assignments_time_range_check" CHECK ("assignments"."ends_at" > "assignments"."starts_at"),
	CONSTRAINT "assignments_languages_check" CHECK (cardinality("assignments"."languages") > 0 AND "assignments"."languages" <@ '{c,cpp,python}'::language[])
);
--> statement-breakpoint
CREATE TABLE "course_invitations" (
	"course_id" integer NOT NULL,
	"account" text NOT NULL,
	"token_hash" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" "course_role" DEFAULT 'student' NOT NULL,
	"email_sent_at" timestamp with time zone,
	CONSTRAINT "course_invitations_course_id_account_pk" PRIMARY KEY("course_id","account"),
	CONSTRAINT "course_invitations_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "course_members" (
	"user_id" integer NOT NULL,
	"course_id" integer NOT NULL,
	"role" "course_role" DEFAULT 'student' NOT NULL,
	"join_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_members_course_id_user_id_pk" PRIMARY KEY("course_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "courses" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "courses_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name_zh" text NOT NULL,
	"year" integer NOT NULL,
	"semester" smallint NOT NULL,
	"name_en" text NOT NULL,
	"join_token" text,
	CONSTRAINT "courses_join_token_unique" UNIQUE("join_token"),
	CONSTRAINT "courses_semester_check" CHECK ("courses"."semester" IN (1, 2))
);
--> statement-breakpoint
CREATE TABLE "login_throttles" (
	"key" text PRIMARY KEY NOT NULL,
	"attempts" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "password_resets" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"emailed" boolean NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "problem_languages" (
	"problem_id" integer NOT NULL,
	"language" "language" NOT NULL,
	"starter_code" text NOT NULL,
	"driver_code" text NOT NULL,
	"reference_code" text,
	CONSTRAINT "problem_languages_problem_id_language_pk" PRIMARY KEY("problem_id","language"),
	CONSTRAINT "problem_languages_language_check" CHECK ("problem_languages"."language" IN ('c', 'cpp', 'python'))
);
--> statement-breakpoint
CREATE TABLE "problems" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "problems_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"time_limit_ms" integer DEFAULT 1000 NOT NULL,
	"memory_limit_kb" integer DEFAULT 262144 NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reference_language" "language",
	"reference_code" text,
	"mode" "problem_mode" DEFAULT 'program' NOT NULL,
	"judge_revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "problems_time_limit_check" CHECK ("problems"."time_limit_ms" > 0),
	CONSTRAINT "problems_memory_limit_check" CHECK ("problems"."memory_limit_kb" > 0)
);
--> statement-breakpoint
CREATE TABLE "revoked_sessions" (
	"sid" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "submission_results" (
	"submission_id" integer NOT NULL,
	"position" integer NOT NULL,
	"testcase_id" integer,
	"verdict" "verdict",
	"time_ms" integer NOT NULL,
	"memory_kb" integer NOT NULL,
	"actual_output" text,
	"stderr" text,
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
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"check_revision" integer,
	"practice" boolean DEFAULT false NOT NULL,
	"ref" text DEFAULT gen_submission_ref() NOT NULL,
	CONSTRAINT "submissions_ref_unique" UNIQUE("ref"),
	CONSTRAINT "submissions_practice_check" CHECK (NOT "submissions"."practice" OR "submissions"."assignment_id" IS NULL),
	CONSTRAINT "submissions_score_check" CHECK ("submissions"."score" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "system_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" integer
);
--> statement-breakpoint
CREATE TABLE "testcases" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "testcases_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"problem_id" integer NOT NULL,
	"position" integer NOT NULL,
	"input" text NOT NULL,
	"output" text,
	"is_sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"group_name" text,
	"name" text
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"account" text NOT NULL,
	"password" text NOT NULL,
	"identity" "identity" DEFAULT 'student' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"session_version" integer DEFAULT 0 NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"active_session" text,
	CONSTRAINT "users_account_unique" UNIQUE("account")
);
--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_problems" ADD CONSTRAINT "assignment_problems_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_problems" ADD CONSTRAINT "assignment_problems_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_invitations" ADD CONSTRAINT "course_invitations_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_members" ADD CONSTRAINT "course_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_members" ADD CONSTRAINT "course_members_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problem_languages" ADD CONSTRAINT "problem_languages_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_results" ADD CONSTRAINT "submission_results_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_results" ADD CONSTRAINT "submission_results_testcase_id_testcases_id_fk" FOREIGN KEY ("testcase_id") REFERENCES "public"."testcases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_assignment_problem_fk" FOREIGN KEY ("assignment_id","problem_id") REFERENCES "public"."assignment_problems"("assignment_id","problem_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testcases" ADD CONSTRAINT "testcases_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcements_starts_at_idx" ON "announcements" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "assignment_problems_problem_idx" ON "assignment_problems" USING btree ("problem_id");--> statement-breakpoint
CREATE INDEX "assignments_course_idx" ON "assignments" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "course_members_user_idx" ON "course_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "login_throttles_started_idx" ON "login_throttles" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "password_resets_user_idx" ON "password_resets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "submission_results_testcase_idx" ON "submission_results" USING btree ("testcase_id");--> statement-breakpoint
CREATE INDEX "submissions_user_problem_idx" ON "submissions" USING btree ("user_id","problem_id");--> statement-breakpoint
CREATE INDEX "submissions_assignment_idx" ON "submissions" USING btree ("assignment_id");--> statement-breakpoint
CREATE INDEX "submissions_queue_idx" ON "submissions" USING btree ("id") WHERE "submissions"."verdict" = 'PENDING';--> statement-breakpoint
CREATE INDEX "submissions_judged_at_idx" ON "submissions" USING btree ("judged_at");--> statement-breakpoint
CREATE INDEX "submissions_judging_idx" ON "submissions" USING btree ("id") WHERE "submissions"."verdict" = 'JUDGING';--> statement-breakpoint
CREATE INDEX "submissions_check_idx" ON "submissions" USING btree ("problem_id","id") WHERE "submissions"."check_revision" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "submissions_kept_idx" ON "submissions" USING btree ("assignment_id","user_id") WHERE "submissions"."check_revision" IS NULL AND NOT "submissions"."practice";--> statement-breakpoint
CREATE INDEX "testcases_problem_idx" ON "testcases" USING btree ("problem_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "users_account_lower_idx" ON "users" USING btree (lower("account"));--> statement-breakpoint
CREATE TRIGGER problem_languages_bump_revision AFTER INSERT OR DELETE OR UPDATE ON public.problem_languages FOR EACH ROW EXECUTE FUNCTION public.bump_revision_for_language();
--> statement-breakpoint
CREATE TRIGGER problems_bump_revision BEFORE UPDATE ON public.problems FOR EACH ROW EXECUTE FUNCTION public.bump_problem_revision();
--> statement-breakpoint
CREATE TRIGGER submissions_notify_insert AFTER INSERT ON public.submissions FOR EACH ROW WHEN ((new.verdict = 'PENDING'::public.verdict)) EXECUTE FUNCTION public.notify_submission_pending();
--> statement-breakpoint
CREATE TRIGGER submissions_notify_requeue AFTER UPDATE OF verdict ON public.submissions FOR EACH ROW WHEN (((new.verdict = 'PENDING'::public.verdict) AND (old.verdict IS DISTINCT FROM 'PENDING'::public.verdict))) EXECUTE FUNCTION public.notify_submission_pending();
--> statement-breakpoint
CREATE TRIGGER testcases_bump_revision AFTER INSERT OR DELETE OR UPDATE ON public.testcases FOR EACH ROW EXECUTE FUNCTION public.bump_revision_for_testcase();
--> statement-breakpoint
CREATE TABLE "submit_keys" (
	"key" uuid PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"submission_id" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "submit_keys" ADD CONSTRAINT "submit_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submit_keys" ADD CONSTRAINT "submit_keys_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submit_keys_created_at_idx" ON "submit_keys" USING btree ("created_at");
