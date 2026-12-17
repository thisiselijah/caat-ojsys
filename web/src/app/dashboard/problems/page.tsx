import Link from "next/link";
import Form from "next/form";
import { Suspense } from "react";
import { desc, eq, not, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, assignments, courses, problemLanguages, problems, testcases, users, type Verdict } from "@/db/schema";
import { isTeacher, requireStaff } from "@/lib/auth";
import { heldBackSql } from "@/lib/exam";
import { assignmentStatusSql } from "@/lib/assignment-status";
import { kindLabels, statusLabels } from "@/lib/assignments";
import { languageLabel, languageNames, sortLanguages } from "@/lib/languages";
import { fieldClass, primaryButtonClass } from "@/components/form-styles";
import { HoverHint, WarningIcon } from "@/components/hover-hint";
import { Select } from "@/components/select";
import { problemIssues } from "./status";

const shows = {
  all: "全部題目",
  issues: "有問題的",
  unused: "沒有作業使用",
  used: "有作業使用",
} as const;
type Show = keyof typeof shows;

export default function ProblemsPage(props: PageProps<"/dashboard/problems">) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-medium">題庫</h2>
        <Link href="/dashboard/problems/new" className={primaryButtonClass}>
          新增題目
        </Link>
      </div>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <ProblemTable searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

async function ProblemTable({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff(); // reads the session, so everything below is request-time
  const params = await searchParams;
  const q = one(params.q).trim();
  const show: Show = one(params.show) in shows ? (one(params.show) as Show) : "all";

  const rows = await db
    .select({
      id: problems.id,
      title: problems.title,
      timeLimitMs: problems.timeLimitMs,
      memoryLimitKb: problems.memoryLimitKb,
      mode: problems.mode,
      referenceLanguage: problems.referenceLanguage,
      hasReference: sql<boolean>`${problems.referenceCode} IS NOT NULL`,
      judgeRevision: problems.judgeRevision,
      author: users.account,
      testcaseCount: sql<number>`(SELECT count(*)::int FROM ${testcases} WHERE ${testcases.problemId} = ${problems.id})`,
      sampleCount: sql<number>`(SELECT count(*)::int FROM ${testcases} WHERE ${testcases.problemId} = ${problems.id} AND ${testcases.isSample})`,
      missingAnswers: sql<number>`(SELECT count(*)::int FROM ${testcases} WHERE ${testcases.problemId} = ${problems.id} AND ${testcases.output} IS NULL)`,
    })
    .from(problems)
    .leftJoin(users, eq(problems.createdBy, users.id))
    // Not those held back from this TA: an exam not yet started in a course they take.
    .where(isTeacher(user) ? undefined : not(heldBackSql(user.id)))
    .orderBy(desc(problems.id));

  // The latest check of each problem's reference, in each language (submissions_check_idx).
  const { rows: checkRows } = await db.execute<{
    id: number;
    problem_id: number;
    language: string;
    verdict: Verdict;
    score: number | null;
    check_revision: number;
  }>(sql`
    SELECT DISTINCT ON (problem_id, language) id, problem_id, language::text, verdict, score, check_revision
      FROM submissions WHERE check_revision IS NOT NULL
     ORDER BY problem_id, language, id DESC`);
  const checkState = (c: (typeof checkRows)[number]) => ({ verdict: c.verdict, score: c.score, revision: c.check_revision });
  const checksOf = Map.groupBy(checkRows, (c) => c.problem_id);
  // A whole program: its latest check, whatever the language.
  const latestCheck = (id: number) =>
    checksOf.get(id)?.reduce((a, b) => (a.id > b.id ? a : b));
  const languageRows = Map.groupBy(
    await db
      .select({
        problemId: problemLanguages.problemId,
        language: problemLanguages.language,
        hasReference: sql<boolean>`${problemLanguages.referenceCode} IS NOT NULL`,
      })
      .from(problemLanguages),
    (r) => r.problemId,
  );

  const usageRows = await db
    .select({
      problemId: assignmentProblems.problemId,
      assignmentId: assignments.id,
      courseId: assignments.courseId,
      title: assignments.title,
      kind: assignments.kind,
      course: courses.nameZh,
      status: assignmentStatusSql,
    })
    .from(assignmentProblems)
    .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .orderBy(desc(assignments.startsAt));
  const usages = Map.groupBy(usageRows, (u) => u.problemId);

  const all = rows.map((p) => ({
    ...p,
    // Function problems: the languages they have, in the listed order.
    languages: sortLanguages((languageRows.get(p.id) ?? []).map((r) => r.language)),
    issues: problemIssues({
      ...p,
      references:
        p.mode === "function"
          ? sortLanguages((languageRows.get(p.id) ?? []).map((r) => r.language)).map((language) => {
              const check = checksOf.get(p.id)?.find((c) => c.language === language);
              return {
                language,
                hasReference: languageRows.get(p.id)!.find((r) => r.language === language)!.hasReference,
                check: check ? checkState(check) : null,
              };
            })
          : [{ language: null, hasReference: p.hasReference, check: latestCheck(p.id) ? checkState(latestCheck(p.id)!) : null }],
    }),
    usages: usages.get(p.id) ?? [],
  }));
  const needle = q.replace(/^#/, "").toLowerCase();
  const list = all.filter(
    (p) =>
      (needle === "" || String(p.id) === needle || p.title.toLowerCase().includes(needle)) &&
      (show === "all" ||
        (show === "issues" && p.issues.length > 0) ||
        (show === "unused" && p.usages.length === 0) ||
        (show === "used" && p.usages.length > 0)),
  );
  const filtered = q !== "" || show !== "all";

  if (all.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
        題庫中還沒有題目，按右上角「新增題目」開始。
      </p>
    );
  }

  return (
    <>
      <Form action="/dashboard/problems" className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="題號或名稱"
          aria-label="搜尋題號或名稱"
          className={`w-56 ${fieldClass}`}
        />
        <Select
          name="show"
          aria-label="篩選"
          defaultValue={show}
          options={(Object.keys(shows) as Show[]).map((s) => ({ value: s, label: shows[s] }))}
        />
        <button type="submit" className={primaryButtonClass}>
          搜尋
        </button>
        {filtered && (
          <Link href="/dashboard/problems" className="text-sm text-zinc-500 underline-offset-4 hover:underline">
            清除
          </Link>
        )}
        <span className="ml-auto text-sm tabular-nums text-zinc-500">
          {filtered ? `符合 ${list.length}／${all.length} 題` : `共 ${all.length} 題`}
        </span>
      </Form>

      {list.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          沒有符合的題目。
        </p>
      ) : (
        // Overflow stays visible on wide screens, or the hints would be cut off.
        <div className="overflow-x-auto rounded-xl border border-zinc-200 md:overflow-visible dark:border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="text-zinc-500 dark:text-zinc-400">
              <tr className="[&>th]:bg-zinc-50 dark:[&>th]:bg-zinc-900">
                <th className="w-16 rounded-tl-xl px-4 py-2 font-medium">題號</th>
                <th className="px-4 py-2 font-medium">題目</th>
                <th className="px-4 py-2 font-medium whitespace-nowrap">限制</th>
                <th className="px-4 py-2 font-medium">測資</th>
                <th className="px-4 py-2 font-medium whitespace-nowrap">參考解答</th>
                <th className="px-4 py-2 font-medium">使用中</th>
                <th className="rounded-tr-xl px-4 py-2 font-medium">出題者</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {list.map((p) => {
                const examNow = p.usages.filter((u) => u.kind === "exam" && u.status === "open");
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-3 tabular-nums text-zinc-500">#{p.id}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <Link href={`/dashboard/problems/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                          {p.title}
                        </Link>
                        {p.issues.length > 0 && (
                          <HoverHint trigger={<WarningIcon />} label={`${p.issues.length} 個問題`}>
                            <ul className="flex list-disc flex-col gap-1 pl-4">
                              {p.issues.map((issue) => (
                                <li key={issue}>{issue}</li>
                              ))}
                            </ul>
                            <p className="mt-1.5 text-zinc-500">到題目頁處理。</p>
                          </HoverHint>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums whitespace-nowrap text-zinc-500">
                      {p.timeLimitMs} ms · {p.memoryLimitKb / 1024} MB
                    </td>
                    <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                      {p.testcaseCount === 0 ? (
                        <span className="text-warning">尚無</span>
                      ) : (
                        <>
                          {p.testcaseCount} 筆
                          {p.sampleCount > 0 && <span className="text-zinc-500">（範例 {p.sampleCount}）</span>}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {p.mode === "function" ? (
                        p.languages.length > 0 ? (
                          <>
                            {languageNames(p.languages)}
                            <span className="ml-1 text-xs text-zinc-500">函式題</span>
                          </>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )
                      ) : p.referenceLanguage ? (
                        languageLabel(p.referenceLanguage)
                      ) : (
                        <span className="text-zinc-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-zinc-500">
                      {p.usages.length === 0 ? (
                        "—"
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <HoverHint
                            align="end"
                            label={`${p.usages.length} 份作業使用中`}
                            trigger={
                              <span className="tabular-nums underline decoration-dotted underline-offset-4">
                                {p.usages.length} 份作業
                              </span>
                            }
                          >
                            <ul className="flex flex-col gap-1">
                              {p.usages.map((u) => (
                                <li key={u.assignmentId}>
                                  <Link
                                    href={`/dashboard/courses/${u.courseId}/assignments/${u.assignmentId}`}
                                    className="underline-offset-4 hover:underline"
                                  >
                                    {u.course} · {kindLabels[u.kind]}「{u.title}」
                                  </Link>{" "}
                                  <span className="text-zinc-500">（{statusLabels[u.status].label}）</span>
                                </li>
                              ))}
                            </ul>
                          </HoverHint>
                          {examNow.length > 0 && (
                            <span className="rounded-full bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger-strong">
                              考試進行中
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                    {/* <td className="px-4 py-3 text-zinc-500">{p.author ?? "（帳號已刪除）"}</td> */}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
