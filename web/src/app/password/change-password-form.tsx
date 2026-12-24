"use client";

import { useActionState } from "react";
import { primaryButtonClass } from "@/components/form-styles";
import { PasswordField, PasswordHint } from "@/components/password-field";
import { changePassword } from "./actions";
import { Flash } from "@/components/flash";

export function ChangePasswordForm({ account, min }: { account: string; min: number }) {
  const [state, formAction, pending] = useActionState(changePassword, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {/* For password managers. */}
      <input type="text" autoComplete="username" value={account} readOnly hidden />
      <PasswordField name="current" label="目前的密碼" isNew={false} />
      <PasswordField name="password" label="新密碼" min={min} />
      <PasswordField name="confirm" label="確認新密碼" min={min} />
      <PasswordHint min={min} />
      {state && (
        <Flash of={state} tone={state.status}>
          {state.message}
        </Flash>
      )}
      <button type="submit" disabled={pending} className={primaryButtonClass}>
        {pending ? "處理中…" : "修改密碼"}
      </button>
    </form>
  );
}
