"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import type { ProblemFormState } from "./actions";
import { DESCRIPTION_MAX, MEMORY_LIMIT_MB, TIME_LIMIT_MS, TITLE_MAX } from "./constants";

type Values = { title: string; description: string; timeLimitMs: number; memoryLimitMb: number };

/**
 * Title, limits and statement. Used to create a problem (`createProblem`) and
 * to edit one (`updateProblem` bound to its id, with `initial`).
 */
export function ProblemForm({
  action,
  initial,
  submitLabel,
}: {
  action: (prev: ProblemFormState, formData: FormData) => Promise<ProblemFormState>;
  initial?: Values;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_9rem_9rem]">
        <label className="flex flex-col gap-1.5 text-sm">
          題目名稱
          <input
            name="title"
            required
            maxLength={TITLE_MAX}
            autoComplete="off"
            placeholder="A + B Problem"
            defaultValue={prev?.title ?? initial?.title}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          時間限制（ms）
          <input
            name="timeLimitMs"
            type="number"
            required
            min={TIME_LIMIT_MS.min}
            max={TIME_LIMIT_MS.max}
            step={100}
            defaultValue={prev?.timeLimitMs ?? initial?.timeLimitMs ?? TIME_LIMIT_MS.default}
            className={`tabular-nums ${fieldClass}`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          記憶體限制（MB）
          <input
            name="memoryLimitMb"
            type="number"
            required
            min={MEMORY_LIMIT_MB.min}
            max={MEMORY_LIMIT_MB.max}
            defaultValue={prev?.memoryLimitMb ?? initial?.memoryLimitMb ?? MEMORY_LIMIT_MB.default}
            className={`tabular-nums ${fieldClass}`}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm">
        <span>
          題目敘述 <span className="text-zinc-500">（Markdown；數學式用 $…$。範例測資會自動顯示在題目頁，不必寫在這裡）</span>
        </span>
        <textarea
          name="description"
          rows={14}
          maxLength={DESCRIPTION_MAX}
          placeholder={"輸入兩個整數 a、b，輸出 a + b。\n\n## 輸入\n一行，兩個整數 a、b（$|a|, |b| \\le 10^9$）。\n\n## 輸出\n一個整數。"}
          defaultValue={prev?.description ?? initial?.description}
          className={`font-mono ${fieldClass}`}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "儲存中…" : submitLabel}
        </button>
        {state && (
          <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
