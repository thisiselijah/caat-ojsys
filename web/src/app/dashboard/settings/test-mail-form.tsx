"use client";

import { useActionState } from "react";
import { fieldClass, messageClass } from "@/components/form-styles";
import { sendTestMail } from "./actions";

export function TestMailForm() {
  const [state, formAction, pending] = useActionState(sendTestMail, undefined);

  return (
    <form
      action={formAction}
      className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <div>
        <h2 className="font-medium">寄送測試信</h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">使用目前已儲存的設定寄出一封測試信。</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          name="to"
          type="email"
          required
          placeholder="收件者 email"
          defaultValue={state?.to}
          className={`min-w-0 flex-1 ${fieldClass}`}
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          {pending ? "寄送中…" : "寄送"}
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
