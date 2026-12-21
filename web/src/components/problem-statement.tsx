import type { ReactNode } from "react";
import type { ProblemMode } from "@/db/schema";
import { Markdown } from "@/components/markdown";
import { getLanguage, type LanguageId } from "@/lib/languages";
import { functionLanguages } from "@/lib/problem-templates";

/**
 * The left pane of a problem as students get it. Used by the problem page and
 * by the "student view" of the problem workbench, so the two can't drift apart.
 */
export function ProblemStatement({
  problem,
  meta,
}: {
  problem: {
    id: number;
    title: string;
    description: string;
    timeLimitMs: number | string;
    memoryLimitMb: number | string;
    mode: ProblemMode;
    /** Function problems: what students start from, per language. */
    starters: { language: LanguageId; code: string }[];
    samples: { id: number; input: string; output: string }[];
  };
  meta?: ReactNode;
}) {
  return (
    <>
      <header className="flex flex-col gap-3 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <p className="text-sm tabular-nums text-zinc-500">#{problem.id}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{problem.title}</h1>
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex gap-2">
            <dt className="text-zinc-500">時間限制</dt>
            <dd className="tabular-nums">{problem.timeLimitMs} ms</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-zinc-500">記憶體限制</dt>
            <dd className="tabular-nums">{problem.memoryLimitMb} MB</dd>
          </div>
        </dl>
        {meta}
      </header>

      {problem.description ? (
        <Markdown>{problem.description}</Markdown>
      ) : (
        <p className="text-zinc-500">（此題尚未填寫敘述）</p>
      )}

      {problem.mode === "function" && problem.starters.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium">函式介面</h2>
          {/* <p className="text-xs text-zinc-500">
            這是函式題：只要完成下面的函式，不要寫 main()、不用讀取輸入或印出答案，也不要改函式介面。
          </p> */}
          {problem.starters.map((s) => (
            <div key={s.language} className="flex flex-col gap-1">
              {/* Only Python's note is about files: the C ones say what is already included. */}
              <p className="text-xs">
                <span className="font-medium">{getLanguage(s.language).label}</span>
                {s.language !== "python" && (
                  <span className="text-zinc-500">　{functionLanguages[s.language].prelude}</span>
                )}
              </p>
              <pre className="overflow-x-auto rounded-md bg-zinc-100 p-3 font-mono text-xs whitespace-pre dark:bg-zinc-900">
                {s.code}
              </pre>
            </div>
          ))}
        </section>
      )}

      {problem.samples.map((s, i) => (
        <section key={s.id} className="flex flex-col gap-2">
          <h2 className="font-medium">範例 {i + 1}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["輸入", s.input],
                ["輸出", s.output],
              ] as const
            ).map(([label, text]) => (
              <div key={label} className="flex min-w-0 flex-col gap-1">
                <span className="text-xs text-zinc-500">{label}</span>
                <pre className="max-h-64 overflow-auto rounded-md bg-zinc-100 p-3 font-mono text-xs whitespace-pre dark:bg-zinc-900">
                  {text}
                </pre>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
