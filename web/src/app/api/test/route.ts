import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { problemLanguages, problems, submissions } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { isLanguageId, languageNames, MAX_SOURCE_BYTES } from "@/lib/languages";
import { getVisibleProblem } from "@/lib/problems";
import { testOnSamples } from "@/lib/sample-test";
import { getSettings } from "@/lib/settings";
import type { TestResult } from "@/lib/test-run";
import { withTestSlot } from "@/lib/test-slots";
import { blockedForProblem, examLock } from "@/lib/exam";

/** JSON can take up to 6 bytes for one of the source. */
const MAX_BODY_BYTES = MAX_SOURCE_BYTES * 6 + 1024;

/** A test whose programs ran this long is logged: nothing else tells who holds the sandbox up. */
const LONG_TEST_MS = 10_000;

const reply = (body: TestResult | { error: string }, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * POST /api/test {problemId, language, code} → whether the code is right on the samples.
 * Stores nothing. A Route Handler, not a Server Action: the client runs those one after
 * the other, so a test would hold back 提交 and navigation until it's done.
 */
export async function POST(request: NextRequest) {
  // JSON only: a page of another site can't send that without being asked first (CORS).
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return reply({ error: "格式不正確" }, 415);
  }
  const user = await getCurrentUser();
  if (!user) return reply({ error: "請先登入" }, 401);

  const length = request.headers.get("content-length");
  if (!length || !(Number(length) <= MAX_BODY_BYTES)) return reply({ error: "程式碼太大" }, 413);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const { problemId, language, code } = body ?? {};
  if (typeof problemId !== "number" || !Number.isInteger(problemId) || problemId <= 0 || problemId > 2 ** 31 - 1) {
    return reply({ error: "參數錯誤" }, 400);
  }
  if (!isLanguageId(language)) return reply({ error: "不支援的語言" }, 400);
  // During an exam: its problems only, from where it may be taken (src/lib/exam.ts).
  const lock = await examLock(user.id);
  if (lock && !lock.problems.has(problemId)) return reply({ error: "考試期間只能測試這場考試的題目" }, 403);
  if (lock && blockedForProblem(lock, problemId)) return reply({ error: "這場考試只能在指定的考場電腦作答" }, 403);
  if (typeof code !== "string" || code.trim() === "") return reply({ error: "程式碼是空的" }, 400);
  const source = code.replace(/\r\n/g, "\n");
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    return reply({ error: `程式碼超過 ${MAX_SOURCE_BYTES / 1024} KB` }, 400);
  }

  // The same rule and the same samples as the problem page: never a hidden case.
  const problem = await getVisibleProblem(user, problemId);
  if (!problem) return reply({ error: "找不到這一題" }, 404);
  if (problem.samples.length === 0) {
    return reply({ status: "unavailable", message: "這題沒有範例測資，無法測試" });
  }

  if (!problem.languages.includes(language)) {
    return reply({ error: `這題只能用 ${languageNames(problem.languages)}` }, 400);
  }

  let driver: string | null = null;
  let verified = false;
  if (problem.mode === "function") {
    const [hidden] = await db
      .select({ driver: problemLanguages.driverCode, revision: problems.judgeRevision })
      .from(problemLanguages)
      .innerJoin(problems, eq(problems.id, problemLanguages.problemId))
      .where(and(eq(problemLanguages.problemId, problem.id), eq(problemLanguages.language, language)));
    if (!hidden?.driver) return reply({ status: "unavailable", message: "此題的 Judge 程式無法使用，請聯絡助教" });
    driver = hidden.driver;
    // This language's reference passed at the current revision: a failed link is the student's.
    const [passed] = await db
      .select({ id: submissions.id })
      .from(submissions)
      .where(
        and(
          eq(submissions.problemId, problem.id),
          eq(submissions.checkRevision, hidden.revision),
          eq(submissions.language, language),
          eq(submissions.verdict, "AC"),
          eq(submissions.score, 100),
        ),
      )
      .limit(1);
    verified = !!passed;
  }

  const { go_judge_url: base } = await getSettings();
  if (!base) return reply({ error: "系統尚未設定測試環境，請聯絡助教" }, 503);

  try {
    const result = await withTestSlot(user.id, async (meter) => {
      try {
        const asked = { memoryLimitKb: problem.memoryLimitKb, driver, verified, samples: problem.samples };
        return await testOnSamples(base, language, source, asked, meter);
      } finally {
        if (meter.ranMs >= LONG_TEST_MS) {
          console.warn(`long test: user ${user.id}, problem ${problem.id}, ran ${Math.round(meter.ranMs / 1000)} s`);
        }
      }
    });
    return "refused" in result ? reply({ error: result.refused }, 429) : reply(result);
  } catch (err) {
    console.error("testing on the samples failed", err);
    return reply({ error: "測試環境暫時無法使用，請稍後再試" }, 503);
  }
}
