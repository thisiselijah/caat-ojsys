"use client";

import { useState, useTransition } from "react";
import { CopyField } from "@/components/copy-field";
import { createResetLink, type ResetLinkState } from "./actions";
import { Flash } from "@/components/flash";

export function ResetLinkButton({ userId }: { userId: number }) {
  const [result, setResult] = useState<ResetLinkState>();
  const [pending, startTransition] = useTransition();

  if (result?.status === "success") {
    return (
      <div className="flex w-80 flex-col gap-1 whitespace-normal">
        <CopyField value={result.url} label="重設密碼連結" />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {result.hours} 小時內有效、只能用一次。拿到連結的人就能登入此帳號，請只交給本人。
          <button type="button" onClick={() => setResult(undefined)} className="ml-2 underline">
            收起
          </button>
        </p>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(async () => setResult(await createResetLink(userId)))}
        className="font-medium text-zinc-900 underline-offset-4 hover:underline disabled:opacity-60 dark:text-zinc-100"
      >
        {pending ? "產生中…" : "重設密碼連結"}
      </button>
      {result?.status === "error" && (
        <Flash of={result} tone="error" as="span">
          {result.message}
        </Flash>
      )}
    </>
  );
}
