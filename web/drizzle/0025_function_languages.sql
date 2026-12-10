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
ALTER TABLE "problem_languages" ADD CONSTRAINT "problem_languages_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- What function problems had (all C++) becomes their C++ row. A problem that is a
-- whole program now but was a function problem before keeps its row too (unused).
INSERT INTO "problem_languages" ("problem_id", "language", "starter_code", "driver_code", "reference_code")
SELECT "id", 'cpp', coalesce("starter_code", ''), coalesce("driver_code", ''),
       CASE WHEN "mode" = 'function' THEN "reference_code" END
  FROM "problems"
 WHERE "mode" = 'function' OR "driver_code" IS NOT NULL;--> statement-breakpoint
-- Moving the code changes nothing that a check proved: keep the revision, and so the checks.
ALTER TABLE "problems" DISABLE TRIGGER "problems_bump_revision";--> statement-breakpoint
UPDATE "problems" SET "reference_code" = NULL, "reference_language" = NULL WHERE "mode" = 'function';--> statement-breakpoint
ALTER TABLE "problems" ENABLE TRIGGER "problems_bump_revision";--> statement-breakpoint
CREATE OR REPLACE FUNCTION bump_problem_revision() RETURNS trigger AS $$
BEGIN
  IF (NEW.mode, NEW.reference_code, NEW.time_limit_ms, NEW.memory_limit_kb)
     IS DISTINCT FROM
     (OLD.mode, OLD.reference_code, OLD.time_limit_ms, OLD.memory_limit_kb)
  THEN
    NEW.judge_revision := OLD.judge_revision + 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
ALTER TABLE "problems" DROP COLUMN "starter_code";--> statement-breakpoint
ALTER TABLE "problems" DROP COLUMN "driver_code";--> statement-breakpoint
-- Any change to a language's code, or a language added or removed, invalidates the checks.
CREATE FUNCTION bump_revision_for_language() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER problem_languages_bump_revision
  AFTER INSERT OR UPDATE OR DELETE ON problem_languages
  FOR EACH ROW EXECUTE FUNCTION bump_revision_for_language();