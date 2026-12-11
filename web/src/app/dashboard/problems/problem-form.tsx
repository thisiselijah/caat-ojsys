"use client";

import { useActionState, useRef, useState } from "react";
import { useFieldErrors } from "@/components/field-errors";
import { primaryButtonClass } from "@/components/form-styles";
import { Markdown } from "@/components/markdown";
import type { ProblemField, ProblemFormState } from "./actions";
import { DESCRIPTION_MAX, MEMORY_LIMIT_MB, TIME_LIMIT_MS, TITLE_MAX } from "./constants";
import { Flash } from "@/components/flash";

// What 「插入範本」 puts in an empty statement.
const TEMPLATE = "輸入兩個整數 a、b，輸出 a + b。\n\n## 輸入\n一行，兩個整數 a、b（$|a|, |b| \\le 10^9$）。\n\n## 輸出\n一個整數。\n";

const tabClass = (active: boolean) =>
  "rounded-md px-2 py-0.5 text-xs font-medium " +
  (active ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800");

/** Title, limits and statement of a new problem; editing happens in its workbench ([id]/). */
export function ProblemForm({
  action,
  submitLabel,
}: {
  action: (prev: ProblemFormState, formData: FormData) => Promise<ProblemFormState>;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const { box, cls, props, message } = useFieldErrors<ProblemField>(state);
  const statement = useRef<HTMLTextAreaElement>(null);
  const [description, setDescription] = useState(state?.description ?? "");
  const [preview, setPreview] = useState(false);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div ref={box} className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem_9rem]">
          <label className="flex flex-col gap-1.5 text-sm">
            題目名稱
            <input
              name="title"
              required
              maxLength={TITLE_MAX}
              autoComplete="off"
              placeholder="A + B Problem"
              defaultValue={state?.title}
              className={cls("title")}
              {...props("title")}
            />
            {message("title")}
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            時間限制（ms）
            <input
              name="timeLimitMs"
              type="number"
              required
              min={TIME_LIMIT_MS.min}
              max={TIME_LIMIT_MS.max}
              // Any whole number of ms, as the server accepts (verification/limits.py).
              step={1}
              defaultValue={state?.timeLimitMs ?? TIME_LIMIT_MS.default}
              className={`tabular-nums ${cls("timeLimitMs")}`}
              {...props("timeLimitMs")}
            />
            {message("timeLimitMs")}
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            記憶體限制（MB）
            <input
              name="memoryLimitMb"
              type="number"
              required
              min={MEMORY_LIMIT_MB.min}
              max={MEMORY_LIMIT_MB.max}
              defaultValue={state?.memoryLimitMb ?? MEMORY_LIMIT_MB.default}
              className={`tabular-nums ${cls("memoryLimitMb")}`}
              {...props("memoryLimitMb")}
            />
            {message("memoryLimitMb")}
          </label>
        </div>

        <div className="flex flex-col gap-1.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="problem-description">
              題目敘述 <span className="text-zinc-500">（Markdown；數學式用 $…$。範例測資會自動顯示在題目頁，不必寫在這裡）</span>
            </label>
            <div className="flex items-center gap-1" role="group" aria-label="敘述的顯示方式">
              <button type="button" className={tabClass(!preview)} aria-pressed={!preview} onClick={() => setPreview(false)}>
                編輯
              </button>
              <button type="button" className={tabClass(preview)} aria-pressed={preview} onClick={() => setPreview(true)}>
                預覽
              </button>
            </div>
          </div>
          {/* Hidden, not removed, while previewing: it is what the form sends. */}
          <textarea
            id="problem-description"
            ref={statement}
            name="description"
            rows={14}
            maxLength={DESCRIPTION_MAX}
            hidden={preview}
            defaultValue={state?.description}
            onChange={(e) => setDescription(e.currentTarget.value)}
            className={`font-mono ${cls("description")}`}
            {...props("description")}
          />
          {preview && (
            <div className="min-h-[14rem] rounded-md border border-zinc-200 p-4 dark:border-zinc-800">
              {description.trim() ? <Markdown>{description}</Markdown> : <p className="text-zinc-500">（還沒有敘述）</p>}
            </div>
          )}
          {message("description")}
          {!preview && description === "" && (
            <button
              type="button"
              className="self-start text-xs text-zinc-500 underline-offset-4 hover:underline"
              onClick={() => {
                if (!statement.current) return;
                statement.current.value = TEMPLATE;
                setDescription(TEMPLATE);
                statement.current.focus();
              }}
            >
              插入範本（A + B）
            </button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "儲存中…" : submitLabel}
        </button>
        {state && !state.field && (
          <Flash of={state} tone={state.status}>
            {state.message}
          </Flash>
        )}
      </div>
    </form>
  );
}
