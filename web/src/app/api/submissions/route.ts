import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listMySubmissions } from "@/lib/submissions";
import { examLock, examsHere } from "@/lib/exam";

/**
 * GET /api/submissions?problemId=123 → the logged-in user's latest
 * submissions for that problem. Polled by the editor while any is judging.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const problemId = Number(request.nextUrl.searchParams.get("problemId"));
  if (!Number.isInteger(problemId) || problemId <= 0) {
    return NextResponse.json({ error: "problemId is required" }, { status: 400 });
  }

  // During an exam: only its problems and its submissions, from where it may be taken (src/lib/exam.ts).
  const lock = await examLock(user.id);
  if (lock && !lock.problems.has(problemId)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const list = await listMySubmissions(user, { problemId, limit: 20, assignmentIds: lock ? examsHere(lock) : undefined });
  return NextResponse.json(
    list.map((s) => ({
      ref: s.ref,
      verdict: s.verdict,
      passed: s.passed,
      total: s.total,
      subtasks: s.subtasks,
      maxPoints: s.maxPoints,
      scoring: s.scoring,
      timeMs: s.timeMs,
      memoryKb: s.memoryKb,
      assignmentTitle: s.assignmentTitle,
      createdAt: s.createdAt.toISOString(),
    })),
    { headers: { "Cache-Control": "no-store" } },
  );
}
