"use client";

import { useId, useState, useTransition } from "react";
import { Flash } from "@/components/flash";
import { primaryButtonClass } from "@/components/form-styles";
import { SUBTASK_NAME_MAX, TESTCASE_MAX_BYTES, TESTCASES_MAX } from "@/app/dashboard/problems/constants";
import { importTestcases } from "./actions";
import { batches, chosenSubtask, pairFiles } from "./testcase-files";
import { linkButtonClass } from "./ui";

/** Per request: under the Server Action body limit (next.config.ts: 8 MB), and room for one largest case. */
const BATCH_BYTES = 2 * TESTCASE_MAX_BYTES;

/** Adds many test cases at once, from `.in` / `.out` files paired by name, after a look at the list. */
export function TestcaseImport({ problemId, existing, subtasks }: { problemId: number; existing: number; subtasks: string[] }) {
  const [files, setFiles] = useState<File[]>([]);
  const [samples, setSamples] = useState<ReadonlySet<string>>(new Set());
  /** The subtask for every file; blank: what each name suggests. */
  const [forAll, setForAll] = useState("");
  /** Typed over that, per case. */
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const subtaskList = useId();
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const listed = pairFiles(files, TESTCASE_MAX_BYTES);
  const ready = listed.flatMap((c) => (c.input && !c.problem ? [{ ...c, input: c.input }] : []));
  const shownSubtask = (name: string) => chosenSubtask(name, typed.get(name), forAll, subtasks);
  const subtaskOf = (name: string) => shownSubtask(name).trim();
  const fresh = [...new Set(ready.map((c) => subtaskOf(c.name)))].filter((s) => s && !subtasks.includes(s));
  const tooMany = existing + ready.length > TESTCASES_MAX;

  // Chosen in several goes (inputs, then answers): they add up; the same name again replaces.
  const choose = (chosen: File[]) => {
    if (chosen.length === 0) return;
    const names = new Set(chosen.map((f) => f.name));
    setFiles((now) => [...now.filter((f) => !names.has(f.name)), ...chosen]);
    setResult(null);
  };
  const drop = (gone: ReadonlySet<File>) => setFiles((now) => now.filter((f) => !gone.has(f)));
  const filesOf = (name: string) =>
    new Set(files.filter((f) => f.name === name || f.name.replace(/\.(in|out|ans)$/i, "") === name));
  const clear = () => {
    setFiles([]);
    setSamples(new Set());
    setTyped(new Map());
    setForAll("");
  };

  const upload = () =>
    start(async () => {
      let done = 0;
      const stop = (why: string) => setResult({ tone: "error", text: done > 0 ? `已匯入 ${done} 筆，其餘沒有匯入：${why}` : why });
      for (const batch of batches(ready, BATCH_BYTES)) {
        const form = new FormData();
        batch.forEach((c, i) => {
          form.set(`input${i}`, c.input);
          if (c.output) form.set(`output${i}`, c.output);
          form.set(`name${i}`, c.name);
          form.set(`subtask${i}`, subtaskOf(c.name));
          if (samples.has(c.name)) form.append("sample", String(i));
        });
        try {
          const saved = await importTestcases(problemId, form);
          if ("error" in saved) return stop(saved.error);
        } catch {
          return stop("連線失敗。請先看下面的測資列表，再決定要不要重試");
        }
        done += batch.length;
        // Off the list at once, so that trying again can't add them twice.
        drop(new Set(batch.flatMap((c) => (c.output ? [c.input, c.output] : [c.input]))));
      }
      setSamples(new Set());
      setTyped(new Map());
      setForAll("");
      setResult({ tone: "success", text: `已匯入 ${done} 筆測資` });
    });

  return (
    <div className="flex flex-col gap-3 text-sm">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!pending) choose([...e.dataTransfer.files]);
        }}
        className={
          "flex cursor-pointer flex-col items-center gap-1 rounded-md border border-dashed px-3 py-5 text-center focus-within:ring-2 focus-within:ring-zinc-900/20 dark:focus-within:ring-zinc-100/20 " +
          (dragging ? "border-zinc-500 bg-zinc-50 dark:bg-zinc-900" : "border-zinc-300 dark:border-zinc-700")
        }
      >
        <span className="font-medium">選擇檔案，或拖放到這裡</span>
        <span className="text-xs text-zinc-500">
          可一次選很多個，依檔名配對：<code>1.in</code> 配 <code>1.out</code> 或 <code>1.ans</code>，UTF-8。
        </span>
        <input
          type="file"
          multiple
          accept=".in,.out,.ans"
          disabled={pending}
          onChange={(e) => {
            choose([...(e.currentTarget.files ?? [])]);
            e.currentTarget.value = ""; // so that the same files can be chosen again
          }}
          className="sr-only"
        />
      </label>

      <datalist id={subtaskList}>
        {subtasks.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {listed.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-zinc-500">
          全部匯入到子題
          <input
            list={subtaskList}
            placeholder="依檔名判斷"
            value={forAll}
            maxLength={SUBTASK_NAME_MAX}
            disabled={pending}
            onChange={(e) => {
              setForAll(e.target.value);
              setTyped(new Map());
            }}
            className="w-32 rounded-md border border-zinc-300 bg-background px-2 py-1 text-foreground dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>
      )}
      {listed.length > 0 && (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-zinc-500">
              <tr>
                <th className="py-1 pr-2 font-medium">名稱</th>
                <th className="py-1 pr-2 font-medium">答案</th>
                <th className="py-1 pr-2 font-medium">子題</th>
                <th className="py-1 pr-2 font-medium">範例</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
              {listed.map((c) => (
                <tr key={c.name}>
                  <td className="py-1.5 pr-2 font-mono break-all">{c.name}</td>
                  {c.problem ? (
                    <td colSpan={3} className="py-1.5 pr-2 text-danger">
                      不會匯入：{c.problem}
                    </td>
                  ) : (
                    <>
                      <td className="py-1.5 pr-2">
                        {c.output ? "有" : <span className="text-warning">尚無答案</span>}
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          aria-label={`${c.name} 的子題`}
                          placeholder="無"
                          list={subtaskList}
                          value={shownSubtask(c.name)}
                          maxLength={SUBTASK_NAME_MAX}
                          disabled={pending}
                          onChange={(e) => setTyped(new Map(typed).set(c.name, e.target.value))}
                          className="w-20 rounded-md border border-zinc-300 bg-background px-2 py-0.5 dark:border-zinc-700 dark:bg-zinc-900"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="checkbox"
                          aria-label={`${c.name} 設為範例（學生看得到）`}
                          checked={samples.has(c.name)}
                          disabled={pending}
                          onChange={(e) => {
                            const next = new Set(samples);
                            if (e.currentTarget.checked) next.add(c.name);
                            else next.delete(c.name);
                            setSamples(next);
                          }}
                          className="size-4 align-middle"
                        />
                      </td>
                    </>
                  )}
                  <td className="py-1.5 text-right">
                    <button type="button" disabled={pending} onClick={() => drop(filesOf(c.name))} className={linkButtonClass}>
                      移除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {fresh.length > 0 && (
        <p className="text-xs text-info">會新增子題：{fresh.join("、")}（比重都是 1，匯入後可以修改）</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {listed.length > 0 && (
          <>
            <button type="button" onClick={upload} disabled={pending || ready.length === 0 || tooMany} className={primaryButtonClass}>
              {pending ? "匯入中…" : `匯入 ${ready.length} 筆`}
            </button>
            <button type="button" onClick={clear} disabled={pending} className={linkButtonClass}>
              全部清除
            </button>
          </>
        )}
        {tooMany && (
          <p role="alert" className="text-danger">
            每題最多 {TESTCASES_MAX} 筆，現有 {existing} 筆，最多再匯入 {Math.max(0, TESTCASES_MAX - existing)} 筆
          </p>
        )}
        {result && (
          <Flash of={result} tone={result.tone}>
            {result.text}
          </Flash>
        )}
      </div>
    </div>
  );
}
