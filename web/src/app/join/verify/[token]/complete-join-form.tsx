"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import type { CompleteJoinState } from "../../actions";

/**
 * register: new student ID → set a password, then the account is created.
 * join: account exists → just confirm.
 * already-member: account exists and is already in the course → confirm clears the request.
 */
export function CompleteJoinForm({
  action,
  mode,
}: {
  action: (prev: CompleteJoinState, formData: FormData) => Promise<CompleteJoinState>;
  mode: "register" | "join" | "already-member";
}) {
  const [state, formAction, pending] = useActionState(action, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {mode === "register" ? (
        <>
          <p className="text-sm">驗證成功！設定密碼即可完成註冊並加入課程。</p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            密碼
            <input
              name="password"
              type="password"
              required
              minLength={8}
              maxLength={256}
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
              minLength={8}
              maxLength={256}
              autoComplete="new-password"
              className={`w-full font-normal ${fieldClass}`}
            />
          </label>
        </>
      ) : (
        <p className="text-sm">
          {mode === "join"
            ? "驗證成功！此學號已有帳號，確認後即加入課程，之後請用原本的密碼登入。"
            : "你已經在這門課程中了。"}
        </p>
      )}

      {state?.status === "error" && (
        <p role="alert" className={messageClass("error")}>
          {state.message}
        </p>
      )}

      <button type="submit" disabled={pending} className={primaryButtonClass}>
        {pending
          ? "處理中…"
          : mode === "register"
            ? "完成註冊"
            : mode === "join"
              ? "確認加入"
              : "前往登入"}
      </button>
    </form>
  );
}
