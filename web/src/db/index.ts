import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const SECOND = 1000;
const envMs = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

/** Longest a single query may run, on the server. The web app has none that should come close. */
const STATEMENT_TIMEOUT_MS = envMs("DATABASE_STATEMENT_TIMEOUT_MS", 30 * SECOND);

const POOL_MAX = envMs("DATABASE_POOL_MAX", 10);

function createPool() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: POOL_MAX,
    // Shown in pg_stat_activity, to tell the site's connections from the worker's.
    application_name: "caat-oj-web",
    // Waiting for a free connection, or for a new one to open: give up instead of hanging.
    connectionTimeoutMillis: 10 * SECOND,
    idleTimeoutMillis: 30 * SECOND,
    // On the server: a stuck query is cancelled, and a transaction left open (a request
    // that died half-way) gives back its locks.
    statement_timeout: STATEMENT_TIMEOUT_MS,
    idle_in_transaction_session_timeout: 60 * SECOND,
    // On the client too: when the network dies, no answer ever comes back.
    query_timeout: STATEMENT_TIMEOUT_MS + 5 * SECOND,
  });
  // An idle connection that breaks (PostgreSQL restarted, network gone) is reported
  // here. Unheard, it would be an uncaught exception, which `next start` happens to
  // log rather than exit on; this says what it is. The pool has already dropped the
  // connection and opens a new one when needed.
  pool.on("error", (err) => console.error("PostgreSQL: an idle connection failed", err));
  return pool;
}

// Reuse the pool across hot reloads in development.
const globalForDb = globalThis as unknown as { pool?: Pool };

const pool = globalForDb.pool ?? createPool();

if (process.env.NODE_ENV !== "production") globalForDb.pool = pool;

export const db = drizzle({ client: pool });

/**
 * The site's connections right now. `waiting`: requests queued for one, all in use.
 * With the database up, a request that waits too long fails like an outage does
 * ("timeout exceeded when trying to connect"): this tells the two apart (src/db/health.ts).
 */
export function poolStats() {
  return { max: POOL_MAX, open: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
}

/** A transaction, as db.transaction() hands it over. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
