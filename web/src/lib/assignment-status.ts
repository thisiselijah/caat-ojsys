import { sql } from "drizzle-orm";
import { assignments } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";

/** Assignment status computed by the DB, so rendering doesn't depend on the clock. */
export const assignmentStatusSql = sql<AssignmentStatus>`CASE
  WHEN now() < ${assignments.startsAt} THEN 'upcoming'
  WHEN now() < ${assignments.endsAt} THEN 'open'
  ELSE 'ended' END`;
