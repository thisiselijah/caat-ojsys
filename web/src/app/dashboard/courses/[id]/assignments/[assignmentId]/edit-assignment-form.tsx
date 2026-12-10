"use client";

import { useActionState } from "react";
import { messageClass, primaryButtonClass } from "@/components/form-styles";
import type { EditAssignmentState } from "../actions";
import { AssignmentFields } from "../assignment-fields";

/** `action` is `updateAssignment` bound to the course and assignment ids. */
export function EditAssignmentForm({
  action,
  version,
  hasSubmissions,
  values,
  myNetwork,
}: {
  myNetwork: { ip: string; network: string } | null;
  action: (prev: EditAssignmentState, formData: FormData) => Promise<EditAssignmentState>;
  version: string;
  hasSubmissions: boolean;
  values: Parameters<typeof AssignmentFields>[0]["values"];
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <details className="group rounded-xl border border-zinc-200 dark:border-zinc-800">
      <summary className="cursor-pointer px-5 py-3 font-medium">編輯作業／延長截止</summary>
      <form action={formAction} className="flex flex-col gap-3 border-t border-zinc-200 p-5 dark:border-zinc-800">
        {/* After an error: still the version that was edited, or someone else's change would be overwritten. */}
        <input type="hidden" name="version" value={prev?.version ?? version} />
        {/* Remounted once saved, to start from what is stored. */}
        <div key={version} className="flex flex-col gap-3">
          <AssignmentFields values={prev ?? values} myNetwork={myNetwork} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className={primaryButtonClass}>
            {pending ? "儲存中…" : "儲存"}
          </button>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            時間以台灣時間（UTC+8）計{hasSubmissions && "；已有提交，開始時間不能改到未來"}。
          </span>
          {state && (
            <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
              {state.message}
            </p>
          )}
        </div>
      </form>
    </details>
  );
}
