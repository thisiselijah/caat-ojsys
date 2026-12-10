"use client";

import { useActionState, useState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import type { AddProblemState } from "../actions";
import { SCORE_MAX } from "@/lib/assignments";

/** `action` is `addAssignmentProblem` bound to an assignment id. */
export function AddProblemForm({
  action,
  options,
}: {
  action: (prev: AddProblemState, formData: FormData) => Promise<AddProblemState>;
  /** Problems from the bank that aren't in this assignment yet. */
  /** `judgeable`: cases with an answer. `only`: its languages, when none is open in this assignment. */
  options: { id: number; title: string; judgeable: number; only: string | null }[];
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(prev?.problemId ?? "");
  // Once added, a problem leaves `options`: the choice then goes back to none.
  const value = options.some((p) => String(p.id) === chosen) ? chosen : "";
  const needle = query.trim().replace(/^#/, "").toLowerCase();
  const shown = options.filter(
    (p) => needle === "" || String(p.id) === needle || p.title.toLowerCase().includes(needle) || String(p.id) === value,
  );

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex w-40 flex-col gap-1 text-xs text-zinc-500">
          搜尋題庫
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            // Enter here narrows the list; it doesn't add anything.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            placeholder="題號或名稱"
            className={fieldClass}
          />
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-zinc-500">
          從題庫選擇
          <Select
            name="problemId"
            required
            className="min-w-48"
            placeholder={needle ? `選擇題目…（符合 ${shown.length} 題）` : "選擇題目…"}
            value={value}
            onValueChange={setChosen}
            options={shown.map((p) => ({
              value: String(p.id),
              label:
                `#${p.id} ${p.title}` +
                (p.only ? `（只能用 ${p.only}，本作業沒開放）` : "") +
                (p.judgeable === 0 ? "（沒有可 Judge 的測資）" : ""),
            }))}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-500">
          配分
          <input
            name="score"
            type="number"
            required
            min={0}
            max={SCORE_MAX}
            defaultValue={prev?.score ?? 100}
            className={`w-24 tabular-nums ${fieldClass}`}
          />
        </label>
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "加入中…" : "加入"}
        </button>
      </div>
      {state && (
        <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
          {state.message}
        </p>
      )}
    </form>
  );
}
