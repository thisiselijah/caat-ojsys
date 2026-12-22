import Link from "next/link";
import { Suspense } from "react";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { courseMembers, submissions, users, verdictEnum, type Verdict } from "@/db/schema";
import { AutoRefresh } from "@/app/(app)/submissions/auto-refresh";
import { VerdictBadge } from "@/app/(app)/verdict-badge";
import { fieldClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import { assignmentProblemsForGrading, formatPoints, pointsFor } from "@/lib/grades";
import { formatRef } from "@/lib/submission-ref";
import { isFinal, verdictInfo } from "@/lib/verdicts";
import { suspiciousCalls } from "@/lib/suspicious-calls";
import { AssignmentHeader } from "../assignment-header";
import { loadAssignment } from "../data";

const PAGE_SIZE = 50;

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const dateTimeFormat = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "short",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "Asia/Taipei",
});

export default function SubmissionsPage(
  props: PageProps<"/dashboard/courses/[id]/assignments/[assignmentId]/submissions">,
) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Submissions params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Submissions({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; assignmentId: string }>;
  searchParams: Promise<Search>;
}) {
  const data = await loadAssignment(params);
  const { assignment: a, course } = data;
  const search = await searchParams;
  const problems = await assignmentProblemsForGrading(a.id);

  // Filters; anything unknown is ignored rather than an error.
  const problemId = Number(one(search.problem));
  const problem = problems.find((p) => p.problemId === problemId);
  const verdict = (verdictEnum.enumValues as readonly string[]).includes(one(search.verdict))
    ? (one(search.verdict) as Verdict)
    : undefined;
  const student = one(search.student).trim().slice(0, 100);
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(one(search.page))) || 1));

  const scoreOf = new Map(problems.map((p) => [p.problemId, p.score]));
  const labelOf = new Map(problems.map((p) => [p.problemId, p]));
  const like = student.replace(/[\\%_]/g, (c) => `\\${c}`) + "%";

  const list = await db
    .select({
      ref: submissions.ref,
      account: users.account,
      role: courseMembers.role,
      problemId: submissions.problemId,
      language: submissions.language,
      code: submissions.code, // for suspiciousCalls() below; not sent to the page
      verdict: submissions.verdict,
      timeMs: submissions.timeMs,
      memoryKb: submissions.memoryKb,
      createdAt: submissions.createdAt,
      // In after the deadline as it is now (brought forward): not counted (src/lib/grades.ts).
      late: sql<boolean>`${submissions.createdAt} >= (SELECT ends_at FROM assignments WHERE id = ${a.id})`,
      passed: sql<number>`(SELECT count(*)::int FROM submission_results r WHERE r.submission_id = ${submissions.id} AND r.verdict = 'AC')`,
      total: sql<number>`(SELECT count(*)::int FROM submission_results r WHERE r.submission_id = ${submissions.id})`,
    })
    .from(submissions)
    .innerJoin(users, eq(users.id, submissions.userId))
    .leftJoin(courseMembers, and(eq(courseMembers.userId, submissions.userId), eq(courseMembers.courseId, course.id)))
    .where(
      and(
        eq(submissions.assignmentId, a.id),
        isNull(submissions.checkRevision),
        problem ? eq(submissions.problemId, problem.problemId) : undefined,
        verdict ? eq(submissions.verdict, verdict) : undefined,
        student ? sql`${users.account} ILIKE ${like}` : undefined,
      ),
    )
    .orderBy(desc(submissions.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);

  const hasNext = list.length > PAGE_SIZE;
  const shown = list.slice(0, PAGE_SIZE);
  const base = `/dashboard/courses/${course.id}/assignments/${a.id}/submissions`;
  const hrefFor = (p: number) => {
    const q = new URLSearchParams();
    if (problem) q.set("problem", String(problem.problemId));
    if (verdict) q.set("verdict", verdict);
    if (student) q.set("student", student);
    if (p > 1) q.set("page", String(p));
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  const filtered = Boolean(problem || verdict || student);

  return (
    <div className="flex flex-col gap-6">
      <AssignmentHeader data={data} tab="submissions" />
      <AutoRefresh active={shown.some((s) => !isFinal(s.verdict))} />

      <form method="get" action={base} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-500">題目</span>
          <Select
            name="problem"
            defaultValue={problem ? String(problem.problemId) : ""}
            options={[
              { value: "", label: "全部" },
              ...problems.map((p) => ({ value: String(p.problemId), label: `${p.label} ${p.title}` })),
            ]}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-500">結果</span>
          <Select
            name="verdict"
            defaultValue={verdict ?? ""}
            options={[
              { value: "", label: "全部" },
              ...verdictEnum.enumValues.map((v) => ({ value: v, label: isFinal(v) ? `${v} ${verdictInfo[v].label}` : verdictInfo[v].label })),
            ]}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-500">學號（開頭）</span>
          <input name="student" defaultValue={student} className={`${fieldClass} w-40`} autoComplete="off" />
        </label>
        <button
          type="submit"
          className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          篩選
        </button>
        {filtered && (
          <Link href={base} className="py-2 text-sm text-zinc-500 underline-offset-4 hover:underline">
            清除
          </Link>
        )}
      </form>

      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
          {filtered ? "沒有符合條件的提交。" : "還沒有提交。"}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2 font-medium">提交</th>
                <th className="px-3 py-2 font-medium">學號</th>
                <th className="px-3 py-2 font-medium">題目</th>
                <th className="px-3 py-2 font-medium">結果</th>
                <th className="px-3 py-2 text-right font-medium">得分</th>
                <th className="px-3 py-2 text-right font-medium whitespace-nowrap">時間／記憶體</th>
                <th className="px-3 py-2 font-medium">提交時間</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {shown.map((s) => {
                const p = labelOf.get(s.problemId);
                const score = scoreOf.get(s.problemId) ?? 0;
                const suspicious = suspiciousCalls(s.code, s.language);
                return (
                  <tr key={s.ref}>
                    <td className="px-3 py-2">
                      <Link href={`/submissions/${s.ref}`} className="font-mono underline-offset-4 hover:underline">
                        {formatRef(s.ref)}
                      </Link>
                    </td>
                    <td className="px-3 py-2 tabular-nums whitespace-nowrap">
                      {s.account}
                      {s.role === "ta" && <span className="ml-1 text-xs text-zinc-500">（助教）</span>}
                      {s.role === null && <span className="ml-1 text-xs text-warning">（已退出）</span>}
                    </td>
                    <td className="px-3 py-2" title={p?.title}>
                      <span className="font-semibold">{p?.label ?? "?"}</span> {p?.title}
                    </td>
                    <td className="px-3 py-2">
                      <VerdictBadge verdict={s.verdict} />
                      {suspicious.length > 0 && (
                        <span
                          className="ml-2 text-xs whitespace-nowrap text-warning"
                          title="自動檢查：程式碼裡有解題用不到的呼叫（等待、開新程式、連網路、干擾其他程式、讀系統檔案）。只是提醒，不影響結果與成績"
                        >
                          使用 {suspicious.join("、")}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {isFinal(s.verdict) ? (
                        <>
                          {formatPoints(pointsFor(score, s.passed, s.total, a.scoring))}
                          <span className="text-zinc-400">／{score}</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-zinc-500">
                      {s.timeMs !== null ? `${s.timeMs} ms · ${((s.memoryKb ?? 0) / 1024).toFixed(1)} MB` : "—"}
                    </td>
                    <td className="px-3 py-2 tabular-nums whitespace-nowrap text-zinc-500">
                      {dateTimeFormat.format(s.createdAt)}
                      {s.late && (
                        <span className="ml-1 text-xs text-warning" title="在目前的截止時間之後送出，成績不計">
                          （截止後，不計分）
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {(page > 1 || hasNext) && (
        <nav className="flex items-center justify-between text-sm" aria-label="分頁">
          {page > 1 ? (
            <Link href={hrefFor(page - 1)} className="underline-offset-4 hover:underline">
              ← 較新
            </Link>
          ) : (
            <span />
          )}
          <span className="text-zinc-500">第 {page} 頁</span>
          {hasNext ? (
            <Link href={hrefFor(page + 1)} className="underline-offset-4 hover:underline">
              較舊 →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
