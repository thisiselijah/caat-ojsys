"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import type { RequestJoinState } from "../actions";
import { Flash } from "@/components/flash";

export function RequestJoinForm({
  action,
}: {
  action: (prev: RequestJoinState, formData: FormData) => Promise<RequestJoinState>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);

  if (state?.status === "success") {
    return (
      <p role="status" className={messageClass("success")}>
        {state.message}
      </p>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        學號
        <input
          name="account"
          required
          maxLength={20}
          autoComplete="username"
          autoCapitalize="characters"
          defaultValue={state?.account}
          className={`w-full font-normal ${fieldClass}`}
        />
      </label>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        送出後會寄一封驗證信到你的學校信箱。
      </p>
      {state?.status === "error" && (
        <Flash of={state} tone="error">
          {state.message}
        </Flash>
      )}
      <button type="submit" disabled={pending} className={primaryButtonClass}>
        {pending ? "寄送中…" : "寄送驗證信"}
      </button>
    </form>
  );
}
