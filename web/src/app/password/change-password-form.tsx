"use client";

import { useActionState } from "react";
import { messageClass, primaryButtonClass } from "@/components/form-styles";
import { PasswordField } from "@/components/password-field";
import { changePassword } from "./actions";

export function ChangePasswordForm({ account }: { account: string }) {
  const [state, formAction, pending] = useActionState(changePassword, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {/* For password managers. */}
      <input type="text" autoComplete="username" value={account} readOnly hidden />
      <PasswordField name="current" label="目前的密碼" isNew={false} />
      <PasswordField name="password" label="新密碼" />
      <PasswordField name="confirm" label="確認新密碼" />
      {state && (
        <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
          {state.message}
        </p>
      )}
      <button type="submit" disabled={pending} className={primaryButtonClass}>
        {pending ? "處理中…" : "修改密碼"}
      </button>
    </form>
  );
}
