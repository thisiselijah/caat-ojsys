"use client";

import { useActionState } from "react";
import { fieldClass, primaryButtonClass } from "@/components/form-styles";
import { PasswordHint } from "@/components/password-field";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/password-rules";
import type { CompleteJoinState } from "../../actions";
import { Flash } from "@/components/flash";

/**
 * register: new student ID → set a password, then the account is created.
 * claim: account made by someone else → its owner sets the password.
 * join: account exists → just confirm.
 * already-member: account exists and is already in the course → confirm clears the request.
 */
export function CompleteJoinForm({
  action,
  mode,
}: {
  action: (prev: CompleteJoinState, formData: FormData) => Promise<CompleteJoinState>;
  mode: "register" | "claim" | "join" | "already-member";
}) {
  const [state, formAction, pending] = useActionState(action, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {mode === "register" || mode === "claim" ? (
        <>
          <p className="text-sm">
            {mode === "register"
              ? "驗證成功！設定密碼即可完成註冊並加入課程。"
              : "驗證成功！這個帳號是別人替你建立的，請設定只有你知道的密碼；原本的密碼會失效。"}
          </p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            密碼
            <input
              name="password"
              type="password"
              required
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              autoComplete="new-password"
              className={`w-full font-normal ${fieldClass}`}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            確認密碼
            <input
              name="confirm"
              type="password"
              required
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              autoComplete="new-password"
              className={`w-full font-normal ${fieldClass}`}
            />
          </label>
          <PasswordHint />
        </>
      ) : (
        <p className="text-sm">
          {mode === "join"
            ? "驗證成功！此學號已有帳號，確認後即加入課程，之後請用原本的密碼登入；不知道密碼時，可在首頁選「忘記密碼」或向教師索取重設連結。"
            : "你已經在這門課程中了。"}
        </p>
      )}

      {state?.status === "error" && (
        <Flash of={state} tone="error">
          {state.message}
        </Flash>
      )}

      <button type="submit" disabled={pending} className={primaryButtonClass}>
        {pending
          ? "處理中…"
          : mode === "register" || mode === "claim"
            ? mode === "register" ? "完成註冊" : "設定密碼並加入"
            : mode === "join"
              ? "確認加入"
              : "前往登入"}
      </button>
    </form>
  );
}
