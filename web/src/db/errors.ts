/** PostgreSQL error code of a failed query (Drizzle wraps the driver error in `cause`). */
export function pgErrorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e.cause?.code ?? e.code;
}

/** True when a query failed on a UNIQUE / PRIMARY KEY constraint. */
export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === "23505";
}

/** True when a FOREIGN KEY refused the query: a row that doesn't exist, or one still in use. */
export function isForeignKeyViolation(err: unknown): boolean {
  const code = pgErrorCode(err);
  return code === "23503" || code === "23001"; // 23001: restrict_violation
}
