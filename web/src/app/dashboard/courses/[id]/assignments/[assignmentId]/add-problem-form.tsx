"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import type { AddProblemState } from "../actions";
import { SCORE_MAX } from "@/lib/assignments";

/** `action` is `addAssignmentProblem` bound to an assignment id. */
export function AddProblemForm({
  action,
  options,
}: {
  action: (prev: AddProblemState, formData: FormData) => Promise<AddProblemState>;
  /** Problems from the bank that aren't in this assignment yet. */
  options: { id: number; title: string }[];
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-zinc-500">
          從題庫選擇
          <select
            name="problemId"
            required
            key={prev?.problemId}
            defaultValue={prev?.problemId ?? ""}
            className={`min-w-48 ${fieldClass}`}
          >
            <option value="" disabled>
              選擇題目…
            </option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                #{p.id} {p.title}
              </option>
            ))}
          </select>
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
