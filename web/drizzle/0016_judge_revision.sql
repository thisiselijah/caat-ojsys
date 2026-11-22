-- problems.judge_revision: changes whenever what a check proved may no longer hold.
-- Not bumped by title, statement or the sample flag.
CREATE FUNCTION bump_problem_revision() RETURNS trigger AS $$
BEGIN
  IF (NEW.mode, NEW.starter_code, NEW.driver_code, NEW.reference_code, NEW.time_limit_ms, NEW.memory_limit_kb)
     IS DISTINCT FROM
     (OLD.mode, OLD.starter_code, OLD.driver_code, OLD.reference_code, OLD.time_limit_ms, OLD.memory_limit_kb)
  THEN
    NEW.judge_revision := OLD.judge_revision + 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER problems_bump_revision
  BEFORE UPDATE ON problems
  FOR EACH ROW EXECUTE FUNCTION bump_problem_revision();
--> statement-breakpoint
CREATE FUNCTION bump_revision_for_testcase() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER testcases_bump_revision
  AFTER INSERT OR UPDATE OR DELETE ON testcases
  FOR EACH ROW EXECUTE FUNCTION bump_revision_for_testcase();
