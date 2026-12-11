"use client";

import { useActionState, useState, type ReactNode } from "react";
import { primaryButtonClass } from "@/components/form-styles";
import type { AssignmentKind } from "@/db/schema";
import type { CreateAssignmentState } from "./actions";
import { AssignmentFields, type Schedule } from "./assignment-fields";
import { useExamConfirm } from "./use-exam-confirm";
import { Flash } from "@/components/flash";

const secondaryButtonClass =
  "rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900";

/**
 * The list's heading, with 「新增作業／考試」 beside it; the form opens below it.
 * `action` is `createAssignment` bound to a course id: it goes to the new
 * assignment when it succeeds, so only errors come back.
 */
export function CreateAssignmentForm({
  action,
  defaults,
  myNetwork,
  heading,
  startOpen,
}: {
  action: (prev: CreateAssignmentState, formData: FormData) => Promise<CreateAssignmentState>;
  /** Times per kind, "YYYY-MM-DDTHH:mm" in Taiwan time. */
  defaults: Record<AssignmentKind, Schedule>;
  myNetwork: { ip: string; network: string } | null;
  heading: ReactNode;
  /** Open from the start: the course has nothing yet. */
  startOpen: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [open, setOpen] = useState(startOpen);
  const [openedHere, setOpenedHere] = useState(false);
  const confirm = useExamConfirm();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {heading}
        {!open && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setOpenedHere(true);
            }}
            className={primaryButtonClass}
          >
            ＋ 新增作業／考試
          </button>
        )}
      </div>
      {open && (
        <form
          action={formAction}
          onSubmit={confirm.onSubmit}
          onChange={confirm.onChange}
          className="flex flex-col gap-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
        >
          <h3 className="font-medium">新增作業／考試</h3>
          <AssignmentFields
            myNetwork={myNetwork}
            error={state}
            defaults={defaults}
            autoFocus={openedHere}
            values={
              state ? { ...state, scoring: state.scoring || "proportional" } : {
                kind: "homework",
                scoring: "proportional",
                languages: null,
                allowedIps: "",
                title: "",
                description: "",
                ...defaults.homework,
              }
            }
          />
          {confirm.question && (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {confirm.question}確定要建立嗎？記得在開始前加好題目。
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={pending} className={primaryButtonClass}>
              {pending ? "建立中…" : confirm.question ? "確定建立考試" : "建立並加入題目"}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={pending} className={secondaryButtonClass}>
              取消
            </button>
            {state && !state.field && (
              <Flash of={state} tone="error">
                {state.message}
              </Flash>
            )}
          </div>
        </form>
      )}
    </>
  );
}
