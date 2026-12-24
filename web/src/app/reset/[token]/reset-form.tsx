"use client";

import { useActionState } from "react";
import { primaryButtonClass } from "@/components/form-styles";
import { PasswordField, PasswordHint } from "@/components/password-field";
import type { CompleteResetState } from "../actions";
import { Flash } from "@/components/flash";

export function ResetForm({
  action,
  account,
  min,
}: {
  action: (prev: CompleteResetState, formData: FormData) => Promise<CompleteResetState>;
  account: string;
  min: number;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {/* For password managers. */}
      <input type="text" autoComplete="username" value={account} readOnly hidden />
      <PasswordField name="password" label="新密碼" min={min} />
      <PasswordField name="confirm" label="確認新密碼" min={min} />
      <PasswordHint min={min} />
      {state && (
        <Flash of={state} tone="error">
          {state.message}
        </Flash>
      )}
      <button type="submit" disabled={pending} className={primaryButtonClass}>
        {pending ? "處理中…" : "設定新密碼"}
      </button>
    </form>
  );
}
