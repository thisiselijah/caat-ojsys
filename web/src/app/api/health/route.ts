import { NextResponse } from "next/server";
import { connection } from "next/server";
import { databaseState } from "@/db/health";

/**
 * GET /api/health → { database: "up" | "busy" | "down" }. No login (it can't be checked
 * without the database) and nothing but that. The error page asks it, to tell a
 * database outage or a busy site (both pass by themselves) from anything else
 * (components/error-view.tsx).
 */
export async function GET() {
  await connection();
  return NextResponse.json({ database: await databaseState() }, { headers: { "cache-control": "no-store" } });
}
