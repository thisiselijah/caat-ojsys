-- Submissions get a random public reference (e.g. 7K2M9QXR, shown as 7K2M-9QXR)
-- for pages and URLs: the id gives away how many submissions there are and in what order.
-- 8 characters from 30 that can't be mistaken for each other (no 0 O 1 I L U):
-- keep in sync with src/lib/submission-ref.ts. Randomness from gen_random_uuid()
-- (bytes 6 and 8 hold its version and variant bits, so they are skipped).
CREATE FUNCTION gen_submission_ref() RETURNS text AS $$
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
$$ LANGUAGE plpgsql VOLATILE;
--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "ref" text;--> statement-breakpoint
-- One row at a time, so that each sees the references given before it.
DO $$
DECLARE
  s integer;
BEGIN
  FOR s IN SELECT id FROM submissions ORDER BY id LOOP
    UPDATE submissions SET ref = gen_submission_ref() WHERE id = s;
  END LOOP;
END;
$$;--> statement-breakpoint
ALTER TABLE "submissions" ALTER COLUMN "ref" SET DEFAULT gen_submission_ref();--> statement-breakpoint
ALTER TABLE "submissions" ALTER COLUMN "ref" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_ref_unique" UNIQUE("ref");
