"use client";

import { useActionState } from "react";
import { login } from "@/app/actions/auth";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";

export function LoginForm() {
  const [state, formAction, pending] = useActionState(login, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="account" className="text-sm font-medium">
          帳號
        </label>
        <input
          id="account"
          name="account"
          autoComplete="username"
          required
          maxLength={64}
          defaultValue={state?.account}
          className={`w-full ${fieldClass}`}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-sm font-medium">
          密碼
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
          className={`w-full ${fieldClass}`}
        />
      </div>

      {state?.error && (
        <p role="alert" className={messageClass("error")}>
          {state.error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className={`mt-2 ${primaryButtonClass}`}
      >
        {pending ? "登入中…" : "登入"}
      </button>
    </form>
  );
}
