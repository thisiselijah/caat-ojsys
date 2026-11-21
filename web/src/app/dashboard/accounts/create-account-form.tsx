"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import { createAccount } from "./actions";

export function CreateAccountForm({ canCreateTeacher }: { canCreateTeacher: boolean }) {
  const [state, formAction, pending] = useActionState(createAccount, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <form
      action={formAction}
      className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <h2 className="font-medium">新增帳號</h2>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
        <label className="flex flex-col gap-1.5 text-sm">
          帳號
          <input
            name="account"
            required
            maxLength={64}
            autoComplete="off"
            defaultValue={prev?.account}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          密碼
          <input
            name="password"
            type="password"
            required
            minLength={8}
            maxLength={256}
            autoComplete="new-password"
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          身分
          <select
            name="identity"
            defaultValue={prev?.identity ?? "student"}
            className={fieldClass}
          >
            <option value="student">學生</option>
            <option value="ta">助教</option>
            {canCreateTeacher && <option value="teacher">教師</option>}
          </select>
        </label>
        <button
          type="submit"
          disabled={pending}
          className={primaryButtonClass}
        >
          {pending ? "建立中…" : "建立"}
        </button>
      </div>
      {state && (
        <p
          role={state.status === "error" ? "alert" : "status"}
          className={messageClass(state.status)}
        >
          {state.message}
        </p>
      )}
    </form>
  );
}
