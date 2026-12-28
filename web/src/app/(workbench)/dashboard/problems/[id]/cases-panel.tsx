"use client";

import { Fragment, useState, useTransition } from "react";
import { ActionButton, DeleteButton } from "@/components/delete-button";
import { TESTCASES_MAX } from "@/app/dashboard/problems/constants";
import { addTestcase, deleteTestcase, loadTestcase, setSample } from "./actions";
import type { Workbench } from "./data";
import { TestcaseEditor } from "./testcase-editor";
import { TestcaseForm } from "./testcase-form";
import { TestcaseImport } from "./testcase-import";
import { formatBytes, linkButtonClass } from "./ui";
import { Flash } from "@/components/flash";

type Loaded = { id: number } & NonNullable<Awaited<ReturnType<typeof loadTestcase>>>;

export function CasesPanel({ problemId, cases }: { problemId: number; cases: Workbench["cases"] }) {
  const [adding, setAdding] = useState(cases.length === 0);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, start] = useTransition();

  const edit = (id: number) =>
    start(async () => {
      try {
        const row = await loadTestcase(problemId, id);
        setError(row ? null : "這筆測資已被刪除");
        if (row) setEditing({ id, ...row });
      } catch {
        setError("無法讀取測資，請再試一次");
      }
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs text-zinc-500">
          依序執行（{cases.length}／{TESTCASES_MAX}）。「範例」學生看得到；沒有答案的測資不會用來 Judge 學生。
        </p>
        <span className="flex gap-4">
          <button type="button" onClick={() => setAdding(!adding)} aria-expanded={adding} className={`text-sm ${linkButtonClass}`}>
            {adding ? "收起新增表單" : "＋ 新增一筆"}
          </button>
          <button type="button" onClick={() => setImporting(!importing)} aria-expanded={importing} className={`text-sm ${linkButtonClass}`}>
            {importing ? "收起匯入" : "匯入檔案"}
          </button>
        </span>
      </div>
      <div hidden={!adding} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <TestcaseForm action={addTestcase.bind(null, problemId)} />
      </div>
      <div hidden={!importing} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <TestcaseImport problemId={problemId} existing={cases.length} />
      </div>
      {error && (
        <Flash of={error} tone="error">
          {error}
        </Flash>
      )}
      {cases.length === 0 ? (
        <p className="text-sm text-warning">尚無測資，這題還不能 Judge。</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="w-8 py-1 font-medium">#</th>
                <th className="py-1 pr-2 font-medium">輸入</th>
                <th className="py-1 pr-2 font-medium">答案</th>
                <th className="py-1 font-medium">範例</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 align-top dark:divide-zinc-800/60">
              {cases.map((c, i) => (
                <Fragment key={c.id}>
                  <tr>
                    <td className="py-2 tabular-nums text-zinc-500">{i + 1}</td>
                    {(
                      [
                        [c.input, c.inputBytes],
                        [c.output, c.outputBytes],
                      ] as const
                    ).map(([preview, bytes], j) => (
                      <td key={j} className="max-w-48 py-2 pr-2">
                        {preview === null ? (
                          <span className="text-xs text-warning">尚無答案</span>
                        ) : (
                          <>
                            <pre className="max-h-16 overflow-hidden rounded bg-zinc-50 px-2 py-1 font-mono text-xs whitespace-pre-wrap break-all dark:bg-zinc-900">
                              {preview || "（空）"}
                            </pre>
                            <span className="text-xs tabular-nums text-zinc-400">{formatBytes(bytes ?? 0)}</span>
                          </>
                        )}
                      </td>
                    ))}
                    <td className="py-2 pr-2 whitespace-nowrap">
                      {c.isSample && (
                        <span className="mr-1 rounded bg-info-soft px-1.5 py-0.5 text-xs text-info-strong">
                          範例
                        </span>
                      )}
                      {c.isSample ? (
                        <ActionButton key="hide" action={setSample.bind(null, problemId, c.id, false)} label="取消" />
                      ) : (
                        // Keyed apart, so a finished confirmation doesn't carry over to the other button.
                        <ActionButton
                          key="publish"
                          action={setSample.bind(null, problemId, c.id, true)}
                          label="設為範例"
                          confirmText="學生會看到這筆的輸入與答案，確定公開？"
                        />
                      )}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      <button type="button" onClick={() => edit(c.id)} disabled={loading} className={`mr-3 ${linkButtonClass}`}>
                        編輯
                      </button>
                      <DeleteButton action={deleteTestcase.bind(null, problemId, c.id)} confirmText={`刪除第 ${i + 1} 筆？`} />
                    </td>
                  </tr>
                  {editing?.id === c.id && (
                    <tr>
                      <td colSpan={5}>
                        <TestcaseEditor
                          key={editing.version}
                          problemId={problemId}
                          testcase={editing}
                          onClose={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
