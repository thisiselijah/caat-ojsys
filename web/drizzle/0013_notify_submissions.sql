-- Custom SQL migration file, put your code below! --
-- Wake judge workers (LISTEN submissions) whenever a submission enters the
-- queue: on insert, and when it is put back to PENDING (e.g. rejudge).
CREATE FUNCTION notify_submission_pending() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('submissions', NEW.id::text);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER submissions_notify_insert
  AFTER INSERT ON submissions
  FOR EACH ROW WHEN (NEW.verdict = 'PENDING')
  EXECUTE FUNCTION notify_submission_pending();
--> statement-breakpoint
CREATE TRIGGER submissions_notify_requeue
  AFTER UPDATE OF verdict ON submissions
  FOR EACH ROW WHEN (NEW.verdict = 'PENDING' AND OLD.verdict IS DISTINCT FROM 'PENDING')
  EXECUTE FUNCTION notify_submission_pending();
