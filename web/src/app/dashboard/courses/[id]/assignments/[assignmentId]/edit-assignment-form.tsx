"use client";

import { useActionState } from "react";
import { primaryButtonClass } from "@/components/form-styles";
import type { EditAssignmentState } from "../actions";
import { AssignmentFields, type AssignmentValues } from "../assignment-fields";
import { useExamConfirm } from "../use-exam-confirm";
import { Flash } from "@/components/flash";

/** `action` is `updateAssignment` bound to the course and assignment ids. */
export function EditAssignmentForm({
  action,
  version,
  hasSubmissions,
  values,
  released,
  myNetwork,
}: {
  myNetwork: { ip: string; network: string } | null;
  action: (prev: EditAssignmentState, formData: FormData) => Promise<EditAssignmentState>;
  version: string;
  hasSubmissions: boolean;
  /** As stored. */
  values: AssignmentValues;
  /** The exam's results are already out. */
  released: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;
  const confirm = useExamConfirm(values);

  return (
    <details className="group rounded-xl border border-zinc-200 dark:border-zinc-800" open={prev !== undefined || undefined}>
      <summary className="cursor-pointer px-5 py-3 font-medium">編輯作業／延長截止</summary>
      <form
        action={formAction}
        onSubmit={confirm.onSubmit}
        onChange={confirm.onChange}
        className="flex flex-col gap-4 border-t border-zinc-200 p-5 dark:border-zinc-800"
      >
        {/* After an error: still the version that was edited, or someone else's change would be overwritten. */}
        <input type="hidden" name="version" value={prev?.version ?? version} />
        {/* Remounted once saved, to start from what is stored. */}
        <div key={version}>
          <AssignmentFields values={prev ?? values} error={prev} myNetwork={myNetwork} released={released} />
        </div>
        {hasSubmissions && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">已有提交：開始時間不能改到未來。</p>
        )}
        {confirm.question && (
          <p role="alert" className="rounded-md border border-warning-line bg-warning-soft p-3 text-sm text-warning-strong">
            {confirm.question}確定要儲存嗎？
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className={primaryButtonClass}>
            {pending ? "儲存中…" : confirm.question ? "確定儲存" : "儲存"}
          </button>
          {state && (state.status === "success" || !state.field) && (
            <Flash of={state} tone={state.status}>
              {state.message}
            </Flash>
          )}
        </div>
      </form>
    </details>
  );
}
