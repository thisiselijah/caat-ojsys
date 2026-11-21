"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import type { CreateAssignmentState } from "./actions";
import { DESCRIPTION_MAX, TITLE_MAX } from "@/lib/assignments";

/** `action` is `createAssignment` bound to a course id. */
export function CreateAssignmentForm({
  action,
  defaultStartsAt,
  defaultEndsAt,
}: {
  action: (prev: CreateAssignmentState, formData: FormData) => Promise<CreateAssignmentState>;
  /** "YYYY-MM-DDTHH:mm" in Taiwan time. */
  defaultStartsAt: string;
  defaultEndsAt: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <form
      action={formAction}
      className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <h3 className="font-medium">新增作業／考試</h3>
      <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
        <label className="flex flex-col gap-1.5 text-sm">
          類型
          <select name="kind" defaultValue={prev?.kind ?? "homework"} className={fieldClass}>
            <option value="homework">作業</option>
            <option value="exam">考試</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          名稱
          <input
            name="title"
            required
            maxLength={TITLE_MAX}
            autoComplete="off"
            placeholder="HW1：迴圈練習"
            defaultValue={prev?.title}
            className={fieldClass}
          />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm">
          開始時間
          <input
            name="startsAt"
            type="datetime-local"
            required
            defaultValue={prev?.startsAt ?? defaultStartsAt}
            className={`tabular-nums ${fieldClass}`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          截止時間
          <input
            name="endsAt"
            type="datetime-local"
            required
            defaultValue={prev?.endsAt ?? defaultEndsAt}
            className={`tabular-nums ${fieldClass}`}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm">
        <span>
          說明 <span className="text-zinc-500">（Markdown，選填）</span>
        </span>
        <textarea
          name="description"
          rows={3}
          maxLength={DESCRIPTION_MAX}
          defaultValue={prev?.description}
          className={fieldClass}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "建立中…" : "建立"}
        </button>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">時間以台灣時間（UTC+8）計。</span>
        {state && (
          <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
