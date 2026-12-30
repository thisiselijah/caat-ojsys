-- group_name was never written before this; a value would need a subtask, and change grades.
DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM "testcases" WHERE "group_name" IS NOT NULL) THEN
		RAISE EXCEPTION 'testcases.group_name is already in use: set it to NULL, then migrate again';
	END IF;
END $$;--> statement-breakpoint
CREATE TABLE "subtasks" (
	"problem_id" integer NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"weight" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "subtasks_problem_id_name_pk" PRIMARY KEY("problem_id","name"),
	CONSTRAINT "subtasks_weight_check" CHECK ("subtasks"."weight" > 0),
	CONSTRAINT "subtasks_name_check" CHECK (btrim("subtasks"."name") <> '')
);
--> statement-breakpoint
ALTER TABLE "subtasks" ADD CONSTRAINT "subtasks_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testcases" ADD CONSTRAINT "testcases_subtask_fk" FOREIGN KEY ("problem_id","group_name") REFERENCES "public"."subtasks"("problem_id","name") ON DELETE no action ON UPDATE cascade;