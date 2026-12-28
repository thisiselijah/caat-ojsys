"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { login } from "@/app/actions/auth";
import { requestPasswordReset } from "@/app/reset/actions";
import { TuiWindow } from "@/components/tui-frame";
import { TuiMenu, TuiMenuHint } from "@/components/tui-menu";
import { clearDrafts } from "@/lib/draft-key";
import { releaseIdleLogoutHold } from "@/lib/exam-hold";
import { IDLE_LIMIT_MINUTES } from "@/components/idle-logout";
import { Flash } from "@/components/flash";

type Line = { text: string; tone?: "error" | "success" };

type Term = {
  step: "menu" | "account" | "password" | "forgot";
  account: string;
  lines: Line[]; // scrollback above the current prompt
};

type Input =
  | { type: "start" }
  | { type: "forgot" }
  | { type: "student-id"; value: string }
  | { type: "cancel" }
  | { type: "account"; value: string }
  | { type: "password"; value: string };

const MENU: Term = { step: "menu", account: "", lines: [] };
const MAX_LINES = 8;

const push = (lines: Line[], ...more: Line[]) => [...lines, ...more].slice(-MAX_LINES);

/**
 * Steps of the terminal session. Runs as a useActionState reducer so the
 * password step can await the login Server Action; on success that action
 * redirects to / and the page re-renders logged in.
 */
async function step(prev: Term, input: Input): Promise<Term> {
  switch (input.type) {
    case "start":
      return { step: "account", account: "", lines: [{ text: "$ login" }] };
    case "cancel":
      return MENU;
    case "forgot":
      return { step: "forgot", account: "", lines: [{ text: "$ forgot-password" }] };
    case "student-id": {
      const id = input.value.trim();
      const prompt = { text: `student id: ${id}` };
      if (!id) return { ...prev, lines: push(prev.lines, prompt) };
      const { ok, message } = await requestPasswordReset(id);
      if (!ok) return { ...prev, lines: push(prev.lines, prompt, { text: `✗ ${message}`, tone: "error" }) };
      return { ...MENU, lines: [{ text: `✓ ${message}`, tone: "success" }] };
    }
    case "account": {
      const account = input.value.trim();
      // Empty input just prints the prompt again, like a real login(1).
      if (!account) return { ...prev, lines: push(prev.lines, { text: "login:" }) };
      return { step: "password", account, lines: push(prev.lines, { text: `login: ${account}` }) };
    }
    case "password": {
      const formData = new FormData();
      formData.set("account", prev.account);
      formData.set("password", input.value);
      const result = await login(undefined, formData);
      return {
        step: "account",
        account: "",
        lines: push(prev.lines, { text: "Password:" }, { text: `✗ ${result?.error ?? "登入失敗"}`, tone: "error" }),
      };
    }
  }
}

/** Homepage window for logged-out visitors. Reads ?joined=1, so render inside <Suspense>. */
export function TuiLogin() {
  const [term, dispatch, pending] = useActionState(step, MENU);
  // Nobody is logged in here: drafts left on this computer go (src/lib/draft-key.ts), and
  // the last person's exam no longer holds the idle logout off (src/lib/exam-hold.ts).
  useEffect(() => {
    clearDrafts();
    releaseIdleLogoutHold();
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const params = useSearchParams();
  const joined = params.get("joined") === "1";
  const reset = params.get("reset") === "1";
  const idle = params.get("idle") === "1";
  const send = (input: Input) => startTransition(() => dispatch(input));

  // A done-and-dusted step fades; why you were logged out stays, for whoever comes back to it.
  const notice = (joined || reset) ? (
    <Flash of={params} tone="success" color="text-term-green" className="mb-4">
      {joined ? "✓ 已加入課程，請用原本的密碼登入。" : "✓ 已設定新密碼，請重新登入。"}
    </Flash>
  ) : idle ? (
    <p role="status" className="mb-4 text-term-orange">
      已超過 {IDLE_LIMIT_MINUTES} 分鐘沒有操作，為了安全已自動登出，請重新登入。
    </p>
  ) : null;

  if (term.step === "menu") {
    return (
      <TuiWindow footer={<TuiMenuHint />}>
        {term.lines.length === 0 && notice}
        {term.lines.map((line, i) => (
          <Flash key={i} of={term} tone="success" color="text-term-green" className="mb-4">
            {line.text}
          </Flash>
        ))}
        <p className="mb-4 text-zinc-400">尚未登入。</p>
        <TuiMenu
          items={[
            { label: "登入", onSelect: () => send({ type: "start" }) },
            { label: "忘記密碼", onSelect: () => send({ type: "forgot" }) },
          ]}
        />
      </TuiWindow>
    );
  }

  const isPassword = term.step === "password";
  const isForgot = term.step === "forgot";

  return (
    <TuiWindow
      footer={
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <span>
            <kbd className="text-zinc-300">Enter</kbd> 送出
          </span>
          <span>
            <kbd className="text-zinc-300">Esc</kbd>/<kbd className="text-zinc-300">Ctrl+C</kbd> 取消
          </span>
        </p>
      }
    >
      {/* Clicking anywhere in the terminal focuses the prompt. */}
      <div className="flex min-h-full cursor-text flex-col gap-1" onClick={() => inputRef.current?.focus()}>
        {notice}
        {term.lines.map((line, i) => (
          <p
            key={i}
            className={line.tone === "error" ? "text-term-red" : "text-zinc-300"}
          >
            {line.text.startsWith("$ ") ? (
              <>
                <span className="text-term-accent">$</span>
                {line.text.slice(1)}
              </>
            ) : (
              line.text
            )}
          </p>
        ))}

        <form
          // Remount per step so the field starts empty and focused.
          key={`${term.step}-${term.lines.length}`}
          onSubmit={(e) => {
            e.preventDefault();
            const value = inputRef.current?.value ?? "";
            send({ type: isPassword ? "password" : isForgot ? "student-id" : "account", value });
          }}
          className="flex items-baseline gap-2"
        >
          <label htmlFor="tui-login-input" className="shrink-0 text-zinc-300">
            {isPassword ? "Password:" : isForgot ? "student id:" : "login:"}
          </label>
          <span className="relative min-w-0 flex-1">
            <input
              ref={inputRef}
              id="tui-login-input"
              name={isPassword ? "password" : "account"}
              type={isPassword ? "password" : "text"}
              autoComplete={isPassword ? "current-password" : "username"}
              autoFocus
              autoCapitalize="none"
              spellCheck={false}
              maxLength={isPassword ? 256 : 64}
              disabled={pending}
              onKeyDown={(e) => {
                if (e.key === "Escape" || (e.ctrlKey && e.key === "c")) {
                  e.preventDefault();
                  send({ type: "cancel" });
                }
              }}
              className={
                "peer w-full bg-transparent p-0 outline-none " +
                // Like a real terminal, the password isn't echoed at all.
                (isPassword ? "text-transparent caret-transparent" : "text-zinc-100 caret-term-accent")
              }
            />
            {isPassword && (
              <span
                aria-hidden
                className="pointer-events-none absolute top-0 left-0 hidden animate-pulse text-term-accent peer-focus:inline"
              >
                █
              </span>
            )}
          </span>
        </form>
        {pending && <p className="text-zinc-400">{isForgot ? "寄送中…" : "驗證中…"}</p>}
      </div>
    </TuiWindow>
  );
}
