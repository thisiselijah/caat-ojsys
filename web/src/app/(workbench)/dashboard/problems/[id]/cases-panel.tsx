"use client";

import { Fragment, useState, useTransition } from "react";
import { ActionButton, DeleteButton } from "@/components/delete-button";
import { TESTCASES_MAX } from "@/app/dashboard/problems/constants";
import { addTestcase, deleteTestcase, loadTestcase, setSample, setTestcaseSubtask } from "./actions";
import type { Workbench } from "./data";
import { Select } from "@/components/select";
import { SubtasksPanel, useAction } from "./subtasks-panel";
import { TestcaseEditor } from "./testcase-editor";
import { TestcaseForm } from "./testcase-form";
import { TestcaseImport } from "./testcase-import";
import { linkButtonClass } from "./ui";
import { Flash } from "@/components/flash";

type Loaded = { id: number } & NonNullable<Awaited<ReturnType<typeof loadTestcase>>>;

/**
 * With submissions already in, the panel opens locked: what is changed here counts
 * for them too, or judges new ones on something else than the old.
 */
export function CasesPanel({
  submissionCount,
  ...props
}: {
  problemId: number;
  cases: Workbench["cases"];
  subtasks: Workbench["subtasks"];
  submissionCount: number;
}) {
  const [unlocked, setUnlocked] = useState(false);
  if (submissionCount === 0) return <Cases {...props} />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-strong">
        <p>已有 {submissionCount} 筆學生提交。改子題或比重，成績會立刻依新的算法重算；增刪或修改測資，舊的提交不會重新評測。</p>
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" checked={unlocked} onChange={(e) => setUnlocked(e.target.checked)} className="size-4" />
          我知道會影響成績，允許修改
        </label>
      </div>
      <fieldset disabled={!unlocked} className="min-w-0 disabled:opacity-70">
        <Cases {...props} />
      </fieldset>
    </div>
  );
}

function Cases({ problemId, cases, subtasks }: { problemId: number; cases: Workbench["cases"]; subtasks: Workbench["subtasks"] }) {
  const [adding, setAdding] = useState(cases.length === 0);
  const [importing, setImporting] = useState(false);
  const [grouping, setGrouping] = useState(subtasks.length > 0);
  const regroup = useAction();
  const [editing, setEditing] = useState<Loaded | null>(null);
  /** Cases shown whole, not only their start. */
  const [whole, setWhole] = useState<ReadonlyMap<number, Loaded>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [loading, start] = useTransition();

  const load = (id: number, then: (loaded: Loaded) => void) =>
    start(async () => {
      try {
        const row = await loadTestcase(problemId, id);
        setError(row ? null : "這筆測資已被刪除");
        if (row) then({ id, ...row });
      } catch {
        setError("無法讀取測資，請再試一次");
      }
    });
  // It may have changed: back to the start of it, which is always current.
  const closeEditor = (id: number) => {
    setEditing(null);
    setWhole((now) => new Map([...now].filter(([each]) => each !== id)));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs text-zinc-500">
          依序執行（{cases.length}／{TESTCASES_MAX}）。「範例」學生看得到；沒有答案的測資不會用來 Judge。
        </p>
        <span className="flex gap-4">
          <button type="button" onClick={() => setAdding(!adding)} aria-expanded={adding} className={`text-sm ${linkButtonClass}`}>
            {adding ? "收起新增表單" : "＋ 新增一筆"}
          </button>
          <button type="button" onClick={() => setImporting(!importing)} aria-expanded={importing} className={`text-sm ${linkButtonClass}`}>
            {importing ? "收起匯入" : "匯入檔案"}
          </button>
          <button type="button" onClick={() => setGrouping(!grouping)} aria-expanded={grouping} className={`text-sm ${linkButtonClass}`}>
            {grouping ? "收起子題" : "子題"}
          </button>
        </span>
      </div>
      <div hidden={!adding} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <TestcaseForm action={addTestcase.bind(null, problemId)} />
      </div>
      <div hidden={!importing} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <TestcaseImport problemId={problemId} existing={cases.length} subtasks={subtasks.map((s) => s.name)} />
      </div>
      <div hidden={!grouping} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <SubtasksPanel problemId={problemId} subtasks={subtasks} cases={cases} />
      </div>
      {regroup.error && (
        <Flash of={regroup.error} tone="error">
          {regroup.error.error}
        </Flash>
      )}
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
                {subtasks.length > 0 && <th className="py-1 pr-2 font-medium">子題</th>}
                <th className="py-1 font-medium">範例</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 align-top dark:divide-zinc-800/60">
              {cases.map((c, i) => (
                <Fragment key={c.id}>
                  <tr>
                    <td className="py-2 pr-2 tabular-nums text-zinc-500">
                      {i + 1}
                      {c.name && <span className="block max-w-20 font-mono text-[10px] break-all">{c.name}</span>}
                    </td>
                    {([[c.input, whole.get(c.id)?.input], [c.output, whole.get(c.id)?.output]] as const).map(([preview, all], j) => (
                      <td key={j} className="max-w-48 py-2 pr-2">
                        {preview === null ? (
                          <span className="text-xs text-warning">尚無答案</span>
                        ) : (
                          <>
                            <pre className="max-h-40 overflow-auto rounded bg-zinc-50 px-2 py-1 font-mono text-xs whitespace-pre-wrap break-all dark:bg-zinc-900">
                              {(all ?? preview) || "（空）"}
                            </pre>
                            {all === undefined && preview.endsWith("…") && (
                              <button
                                type="button"
                                disabled={loading}
                                onClick={() => load(c.id, (row) => setWhole((now) => new Map(now).set(c.id, row)))}
                                className={`text-xs ${linkButtonClass}`}
                              >
                                顯示全部
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    ))}
                    {subtasks.length > 0 && (
                      <td className="py-2 pr-2">
                        <Select
                          size="sm"
                          className="w-24"
                          aria-label={`第 ${i + 1} 筆的子題`}
                          // "=" in front of a name: any name is allowed, "" is none.
                          options={[{ value: "none", label: "—" }, ...subtasks.map((s) => ({ value: `=${s.name}`, label: s.name }))]}
                          value={c.subtask === null ? "none" : `=${c.subtask}`}
                          disabled={regroup.pending}
                          onValueChange={(v) => regroup.run(() => setTestcaseSubtask(problemId, c.id, v === "none" ? null : v.slice(1)))}
                        />
                      </td>
                    )}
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
                      <button type="button" onClick={() => load(c.id, setEditing)} disabled={loading} className={`mr-3 ${linkButtonClass}`}>
                        編輯
                      </button>
                      <DeleteButton action={deleteTestcase.bind(null, problemId, c.id)} confirmText={`刪除第 ${i + 1} 筆？`} />
                    </td>
                  </tr>
                  {editing?.id === c.id && (
                    <tr>
                      <td colSpan={6}>
                        <TestcaseEditor
                          key={editing.version}
                          problemId={problemId}
                          testcase={editing}
                          onClose={() => closeEditor(c.id)}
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
