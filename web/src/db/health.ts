import "server-only";
import { Client } from "pg";
import { poolStats } from "@/db";

const PROBE_TIMEOUT_MS = 2000;
/** Answers shared for this long: during an outage every open error page asks. */
const SHARED_MS = 2000;

let last = { at: 0, up: true };
let probing: Promise<boolean> | null = null;

/** `select 1` on a connection of its own: a pool with every connection in use can't say. */
async function probe(): Promise<boolean> {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    application_name: "caat-oj-web-health",
    connectionTimeoutMillis: PROBE_TIMEOUT_MS,
    query_timeout: PROBE_TIMEOUT_MS,
  });
  client.on("error", () => {});
  try {
    await client.connect();
    await client.query("select 1");
    return true;
  } catch {
    return false;
  } finally {
    void client.end().catch(() => {});
  }
}

/**
 * Whether the database answers, asked at most every 2 s however many ask.
 * `down`: it doesn't; `busy`: it does, but the site has no free connection
 * (requests queue for one, and the ones that wait too long fail);
 * `up`: neither.
 */
export async function databaseState(): Promise<"up" | "busy" | "down"> {
  if (Date.now() - last.at > SHARED_MS) {
    probing ??= probe().then((up) => {
      last = { at: Date.now(), up };
      probing = null;
      return up;
    });
    await probing;
  }
  if (!last.up) return "down";
  return poolStats().waiting > 0 ? "busy" : "up";
}
