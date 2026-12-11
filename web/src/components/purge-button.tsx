"use client";

import { useActionState, useId, useRef, useState } from "react";
import type { DeleteResult } from "@/components/delete-button";
import { fieldClass } from "@/components/form-styles";
import { Flash } from "@/components/flash";

type Action = (prev: DeleteResult, formData: FormData) => Promise<DeleteResult>;

/**
 * Delete that takes more with it: a dialog says what goes (`consequences`, most
 * serious first) before anything is sent. With `confirmName`, it also has to be typed:
 * for deletes that take students' submissions and grades. The server re-checks
 * who may delete what.
 */
export function PurgeButton({
  action,
  label = "刪除",
  title,
  consequences,
  confirmName,
  blocked,
}: {
  action: Action;
  label?: string;
  /** 「刪除課程「演算法」？」 */
  title: string;
  consequences: string[];
  confirmName?: string;
  /** Why this user can't delete it; shown in place of the button. */
  blocked?: string | false;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [typed, setTyped] = useState("");
  const [state, formAction, pending] = useActionState(async (prev: DeleteResult, formData: FormData) => {
    const result = await action(prev, formData);
    // Gone: nothing left to confirm (a redirect never gets here).
    if (!result) dialog.current?.close();
    return result;
  }, undefined);

  if (blocked) return <span className="text-sm text-zinc-500 dark:text-zinc-400">{blocked}</span>;
  const ready = confirmName === undefined || typed.trim() === confirmName;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTyped("");
          dialog.current?.showModal();
        }}
        className="text-sm font-medium text-red-600 hover:underline dark:text-red-400"
      >
        {label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={heading}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl text-left font-normal border border-zinc-200 bg-white p-0 text-zinc-900 shadow-xl backdrop:bg-black/40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
      >
        <form action={formAction} className="flex flex-col gap-4 p-5 text-sm whitespace-normal">
          <h2 id={heading} className="text-base font-semibold">
            {title}
          </h2>
          <div className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
            <p className="font-medium">以下會永久刪除，無法復原：</p>
            <ul className="list-inside list-disc">
              {consequences.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
          {confirmName !== undefined && (
            <label className="flex flex-col gap-1.5">
              <span>
                請輸入 <span className="font-mono font-semibold">{confirmName}</span> 確認
              </span>
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={fieldClass}
              />
            </label>
          )}
          {state?.error && (
            <Flash of={state} tone="error">
              {state.error}
            </Flash>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => dialog.current?.close()}
              className="rounded-md border border-zinc-300 px-3 py-2 font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!ready || pending}
              className="rounded-md bg-red-600 px-3 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-40"
            >
              {pending ? "刪除中…" : "永久刪除"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
