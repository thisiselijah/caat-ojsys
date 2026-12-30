"use client";

import { useState, useTransition } from "react";
import { DeleteButton, type DeleteResult } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { SUBTASK_NAME_MAX, SUBTASK_WEIGHT_MAX } from "@/app/dashboard/problems/constants";
import { sumWeights } from "@/lib/scoring";
import { addSubtask, deleteSubtask, moveSubtask, updateSubtask } from "./actions";
import type { Workbench } from "./data";
import { linkButtonClass } from "./ui";

const inputClass = "rounded-md border border-zinc-300 bg-background px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900";

/** Runs an action and keeps why it was refused. */
export function useAction() {
  const [error, setError] = useState<{ error: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (action: () => Promise<DeleteResult>, onDone?: () => void) =>
    start(async () => {
      try {
        const refused = await action();
        setError(refused ?? null);
        if (!refused) onDone?.();
      } catch {
        setError({ error: "連線失敗，請再試一次" });
      }
    });
  return { error, pending, run };
}

/** The problem's subtasks: name, weight, order. Which case is in which: the list of cases. */
export function SubtasksPanel({ problemId, subtasks, cases }: { problemId: number; subtasks: Workbench["subtasks"]; cases: Workbench["cases"] }) {
  const [draft, setDraft] = useState({ name: "", weight: "1" });
  const { error, pending, run } = useAction();

  // As src/lib/subtasks.ts counts: only those with a case to judge.
  const judged = (name: string) => cases.some((c) => c.subtask === name && c.output !== null);
  const counting = subtasks.filter((s) => judged(s.name));
  const whole = sumWeights(counting);
  const loose = counting.length > 0 ? cases.filter((c) => c.subtask === null && !c.isSample).length : 0;

  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="text-zinc-500">
        同一個子題的測資全部通過，才拿到該子題的比重。沒有子題時，每筆測資平均計分；有子題時，沒分組的測資照樣執行，但不計分。
      </p>
      {subtasks.length > 0 && (
        <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800/60">
          {subtasks.map((s, i) => (
            <SubtaskRow
              // What was saved is the row's start again.
              key={`${s.name} ${s.weight}`}
              problemId={problemId}
              subtask={s}
              first={i === 0}
              last={i === subtasks.length - 1}
              cases={cases.filter((c) => c.subtask === s.name).length}
              share={judged(s.name) ? s.weight / whole : null}
            />
          ))}
        </ul>
      )}
      {loose > 0 && <p className="text-warning">有 {loose} 筆不是範例的測資沒有子題，不會計分。</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => addSubtask(problemId, draft.name, Number(draft.weight)), () => setDraft({ name: "", weight: "1" }));
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          aria-label="新子題的名稱"
          placeholder="子題名稱"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          maxLength={SUBTASK_NAME_MAX}
          required
          className={`${inputClass} w-32`}
        />
        <WeightInput label="新子題的比重" value={draft.weight} onChange={(weight) => setDraft({ ...draft, weight })} />
        <button type="submit" disabled={pending} className={linkButtonClass}>
          ＋ 新增子題
        </button>
        {error && (
          <Flash of={error} tone="error" as="span">
            {error.error}
          </Flash>
        )}
      </form>
    </div>
  );
}

function SubtaskRow({
  problemId,
  subtask,
  first,
  last,
  cases,
  share,
}: {
  problemId: number;
  subtask: Workbench["subtasks"][number];
  first: boolean;
  last: boolean;
  cases: number;
  /** Of the problem's points; null: it doesn't count yet. */
  share: number | null;
}) {
  const [name, setName] = useState(subtask.name);
  const [weight, setWeight] = useState(String(subtask.weight));
  const { error, pending, run } = useAction();
  const edited = name.trim() !== subtask.name || weight !== String(subtask.weight);
  const move = (up: boolean) => run(() => moveSubtask(problemId, subtask.name, up));

  return (
    <li className="flex flex-wrap items-center gap-x-3 py-1.5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => updateSubtask(problemId, subtask.name, { name, weight: Number(weight) }));
        }}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
      >
        <input
          aria-label={`子題 ${subtask.name} 的名稱`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={SUBTASK_NAME_MAX}
          required
          className={`${inputClass} w-32`}
        />
        <WeightInput label={`子題 ${subtask.name} 的比重`} value={weight} onChange={setWeight} />
        <span className="tabular-nums text-zinc-500">
          {cases} 筆
          {share !== null ? `，占 ${Math.round(share * 1000) / 10}%` : <span className="text-warning">，沒有可評測的測資，不計分</span>}
        </span>
        <span className="ml-auto flex items-center gap-3">
          {edited && (
            <button type="submit" disabled={pending} className={linkButtonClass}>
              儲存
            </button>
          )}
          <button type="button" disabled={pending || first} onClick={() => move(true)} aria-label={`子題 ${subtask.name} 上移`} className={linkButtonClass}>
            ↑
          </button>
          <button type="button" disabled={pending || last} onClick={() => move(false)} aria-label={`子題 ${subtask.name} 下移`} className={linkButtonClass}>
            ↓
          </button>
        </span>
      </form>
      <DeleteButton action={deleteSubtask.bind(null, problemId, subtask.name)} confirmText={`刪除子題「${subtask.name}」？`} />
      {error && (
        <div className="w-full">
          <Flash of={error} tone="error" as="span">
            {error.error}
          </Flash>
        </div>
      )}
    </li>
  );
}

function WeightInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex items-center gap-1 text-zinc-500">
      比重
      <input
        type="number"
        aria-label={label}
        min={1}
        max={SUBTASK_WEIGHT_MAX}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        className={`${inputClass} w-20 tabular-nums`}
      />
    </label>
  );
}
