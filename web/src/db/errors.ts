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

// The driver's and the system's codes for "no database to talk to".
const UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EPIPE", "EHOSTUNREACH",
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now (starting up, shutting down, recovering)
  "53300", // too_many_connections
]);
const UNAVAILABLE_MESSAGES = [
  "Connection terminated",
  "timeout exceeded when trying to connect",
  "Query read timeout",
  "Client has encountered a connection error",
];

/**
 * True when a query failed because the database can't be reached (stopped, restarting,
 * network gone) or no connection to it was free in time (the site is busy: see
 * src/db/health.ts to tell which), not because of the query. Pages use it to say so, and keep what
 * doesn't need the database working, instead of failing as a whole.
 */
export function isDatabaseUnavailable(err: unknown): boolean {
  for (let e = err as { code?: unknown; message?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 5; depth++) {
    if (typeof e.code === "string" && (UNAVAILABLE_CODES.has(e.code) || e.code.startsWith("08"))) return true;
    if (typeof e.message === "string" && UNAVAILABLE_MESSAGES.some((m) => (e!.message as string).includes(m))) return true;
    e = e.cause as typeof e;
  }
  return false;
}

/**
 * `work()`, or `fallback` if the database can't be reached. For the parts of a layout
 * (sidebar, tabs, banners): thrown there, the error takes the whole layout with it,
 * and the page's own error view, which says what happened and retries, goes too.
 */
export async function unlessDatabaseDown<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (isDatabaseUnavailable(err)) return fallback;
    throw err;
  }
}
