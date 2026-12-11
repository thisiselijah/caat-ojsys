"use client";

import { useActionState, useState } from "react";
import { Flash } from "@/components/flash";

export type DeleteResult = { error: string } | undefined;
type Action = (prev: DeleteResult, formData: FormData) => Promise<DeleteResult>;

/**
 * A one-button form for a bound Server Action, e.g. `deleteCourse.bind(null, id)`.
 * With `confirmText`, the first click turns into an inline "confirm / cancel"
 * (no browser dialog). The server must re-check permissions.
 */
export function ActionButton({
  action,
  label,
  confirmText,
  tone = "default",
}: {
  action: Action;
  label: string;
  confirmText?: string;
  tone?: "default" | "danger";
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [confirming, setConfirming] = useState(false);

  const main =
    tone === "danger"
      ? "font-medium text-red-600 hover:underline disabled:opacity-60 dark:text-red-400"
      : "font-medium text-zinc-900 underline-offset-4 hover:underline disabled:opacity-60 dark:text-zinc-100";
  const muted = "text-zinc-500 hover:underline dark:text-zinc-400";

  return (
    <form action={formAction} className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {confirmText && confirming ? (
        <>
          <span className="text-zinc-600 dark:text-zinc-300">{confirmText}</span>
          <button type="submit" disabled={pending} className={main}>
            {pending ? "處理中…" : "確定"}
          </button>
          <button type="button" disabled={pending} onClick={() => setConfirming(false)} className={muted}>
            取消
          </button>
        </>
      ) : confirmText ? (
        <button type="button" onClick={() => setConfirming(true)} className={main}>
          {label}
        </button>
      ) : (
        <button type="submit" disabled={pending} className={main}>
          {pending ? "處理中…" : label}
        </button>
      )}
      {state?.error && (
        <Flash of={state} tone="error" as="span">
          {state.error}
        </Flash>
      )}
    </form>
  );
}

/** Red delete button that always asks for confirmation. */
export function DeleteButton({
  action,
  label = "刪除",
  confirmText = "確定刪除？",
  blocked,
}: {
  action: Action;
  label?: string;
  confirmText?: string;
  /** Why it can't be deleted; shown in place of the button. */
  blocked?: string | false;
}) {
  if (blocked) return <span className="text-sm text-zinc-500 dark:text-zinc-400">{blocked}</span>;
  return <ActionButton action={action} label={label} confirmText={confirmText} tone="danger" />;
}
