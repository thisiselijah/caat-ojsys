import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { db } from "@/db";

const PROBE_TIMEOUT_MS = 2000;
/** Answers shared for this long: every open error page asks, during an outage. */
const SHARED_MS = 2000;

let last = { at: 0, up: true };
let probing: Promise<boolean> | null = null;

async function probe(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), PROBE_TIMEOUT_MS)));
  try {
    await Promise.race([db.execute(sql`select 1`), timeout]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /api/health → { database: "up" | "down" }. No login (it can't be checked without
 * the database) and nothing but that. The error page asks it, to tell a database
 * outage (which fixes itself) from anything else (components/error-view.tsx).
 */
export async function GET() {
  await connection();
  if (Date.now() - last.at > SHARED_MS) {
    probing ??= probe().then((up) => {
      last = { at: Date.now(), up };
      probing = null;
      return up;
    });
    await probing;
  }
  return NextResponse.json({ database: last.up ? "up" : "down" }, { headers: { "cache-control": "no-store" } });
}
