"use client";

import { useActionState } from "react";
import { fieldClass, primaryButtonClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import { createAccount } from "./actions";
import { Flash } from "@/components/flash";
import { PASSWORD_MAX, PASSWORD_MIN, TEACHER_PASSWORD_MIN } from "@/lib/password-rules";

export function CreateAccountForm() {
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
            minLength={PASSWORD_MIN}
            maxLength={PASSWORD_MAX}
            autoComplete="new-password"
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          身分
          <Select
            name="identity"
            defaultValue={prev?.identity ?? "student"}
            options={[
              { value: "student", label: "學生" },
              { value: "teacher", label: "教師" },
            ]}
          />
        </label>
        <button
          type="submit"
          disabled={pending}
          className={primaryButtonClass}
        >
          {pending ? "建立中…" : "建立"}
        </button>
      </div>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        密碼至少 {PASSWORD_MIN} 個字元（教師 {TEACHER_PASSWORD_MIN} 個），不能太常見，也不能包含帳號。助教不是一種身分：先建立帳號，再到「課程管理 → 管理成員」指派。在這裡建立的帳號要忘記密碼時，由教師提供重設連結。
      </p>
      {state && (
        <Flash of={state} tone={state.status}>
          {state.message}
        </Flash>
      )}
    </form>
  );
}
