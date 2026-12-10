"use client";

import { useActionState } from "react";
import { messageClass, primaryButtonClass } from "@/components/form-styles";
import type { CreateAssignmentState } from "./actions";
import { AssignmentFields } from "./assignment-fields";

/** `action` is `createAssignment` bound to a course id. */
export function CreateAssignmentForm({
  action,
  defaultStartsAt,
  defaultEndsAt,
  myNetwork,
}: {
  myNetwork: { ip: string; network: string } | null;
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
      <AssignmentFields
        myNetwork={myNetwork}
        values={{
          kind: prev?.kind ?? "homework",
          scoring: prev?.scoring || "proportional",
          allowedIps: prev?.allowedIps ?? "",
          title: prev?.title ?? "",
          description: prev?.description ?? "",
          startsAt: prev?.startsAt ?? defaultStartsAt,
          endsAt: prev?.endsAt ?? defaultEndsAt,
        }}
      />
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
