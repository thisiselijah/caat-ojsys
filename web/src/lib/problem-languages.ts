import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { problemLanguages, problems } from "@/db/schema";

/**
 * The languages a problem can be solved in, as SQL (a `language[]`): any for a whole
 * program; for a function problem, those it has a driver for (problem_languages).
 * Kept here so that every query asks the same question. Needs `problems` in the query.
 */
export const problemLanguagesSql: SQL<string[]> = sql<string[]>`(CASE WHEN ${problems.mode} = 'function'
  THEN ARRAY(SELECT ${problemLanguages.language} FROM ${problemLanguages} WHERE ${problemLanguages.problemId} = ${problems.id})
  ELSE '{c,cpp,python}'::language[] END)`;

/** The same, to select: as text[], which node-postgres turns into an array (a `language[]` it doesn't). */
export const problemLanguageListSql: SQL<string[]> = sql<string[]>`${problemLanguagesSql}::text[]`;

