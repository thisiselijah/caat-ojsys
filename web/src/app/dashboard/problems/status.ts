import type { Verdict } from "@/db/schema";
import { languageLabel } from "@/lib/languages";

type CheckState = { verdict: Verdict; score: number | null; revision: number };

export type ProblemHealth = {
  testcaseCount: number;
  /** Cases without an answer: never used on students. */
  missingAnswers: number;
  judgeRevision: number;
  /**
   * The references to check: a whole program's (language null), or each language's of a
   * function problem; none = a function problem without languages. `check`: the latest
   * check of that reference (as the workbench shows it), if any.
   */
  references: { language: string | null; hasReference: boolean; check: CheckState | null }[];
};

/**
 * What keeps a problem from being used as is, most serious first; none = ready.
 * The same facts the workbench shows, in a sentence each.
 */
export function problemIssues(p: ProblemHealth): string[] {
  const issues: string[] = [];
  if (p.testcaseCount === 0) issues.push("還沒有測資：學生交什麼都是 0 分。");
  else if (p.missingAnswers === p.testcaseCount) issues.push("所有測資都沒有答案：學生交什麼都是 0 分。");
  else if (p.missingAnswers > 0) issues.push(`${p.missingAnswers} 筆測資沒有答案，評分時不會用到。`);

  if (p.references.length === 0) issues.push("函式題還沒有任何語言：學生無法提交。");
  for (const { language, hasReference, check } of p.references) {
    // 「C11 參考解…」: which language, when a function problem has its own per language.
    const ref = language ? `${languageLabel(language)} 參考解` : "參考解";
    if (!hasReference) issues.push(`沒有${ref}，無法驗證${language ? "這個語言" : "測資"}。`);
    else if (!check) issues.push(`${ref}還沒驗證過。`);
    else if (check.verdict === "PENDING" || check.verdict === "JUDGING") issues.push(`${ref}驗證中。`);
    else if (check.revision !== p.judgeRevision) issues.push(`題目改過，${ref}還沒重新驗證。`);
    else if (check.verdict !== "AC" || check.score !== 100) issues.push(`${ref}驗證沒有通過（${check.verdict}）。`);
  }
  return issues;
}
