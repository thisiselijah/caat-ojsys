import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { problems } from "@/db/schema";

/**
 * The languages a problem can be solved in, as SQL (a `language[]`): any for a whole
 * program; a function problem is linked into a C++ driver, so C++ only.
 * Kept here so that every query asks the same question. Needs `problems` in the query.
 */
export const problemLanguagesSql: SQL<string[]> = sql<string[]>`(CASE WHEN ${problems.mode} = 'function'
  THEN '{cpp}'::language[]
  ELSE '{c,cpp,python}'::language[] END)`;

/** The same, to select: as text[], which node-postgres turns into an array (a `language[]` it doesn't). */
export const problemLanguageListSql: SQL<string[]> = sql<string[]>`${problemLanguagesSql}::text[]`;
