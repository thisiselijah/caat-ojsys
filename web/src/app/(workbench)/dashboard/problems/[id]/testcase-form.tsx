"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import type { TestcaseFormState } from "@/app/dashboard/problems/actions";
import { TESTCASE_MAX_BYTES } from "@/app/dashboard/problems/constants";

const fileClass =
  "text-xs file:mr-2 file:rounded-md file:border file:border-zinc-300 file:bg-white file:px-2 file:py-1 file:text-xs " +
  "dark:file:border-zinc-700 dark:file:bg-zinc-900 dark:file:text-zinc-100";

/** Add one test case: paste text or upload .in / .out files (a file wins over the textarea). */
export function TestcaseForm({
  action,
}: {
  action: (prev: TestcaseFormState, formData: FormData) => Promise<TestcaseFormState>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [, startSubmit] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  // Not <form action>: React resets such a form after every submit, which would
  // throw away the chosen files when the server refuses them. Cleared on success only.
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startSubmit(() => formAction(data));
  };
  useEffect(() => {
    if (state?.status === "success") formRef.current?.reset();
  }, [state]);

  // Checked here too: the Server Action body limit would reject huge files with a generic error.
  const checkSize = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (file && file.size > TESTCASE_MAX_BYTES) {
      e.currentTarget.value = "";
      setSizeError(`「${file.name}」超過 3 MB`);
    } else {
      setSizeError(null);
    }
  };

  return (
    <form ref={formRef} onSubmit={submit} className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-2">
        {(["input", "output"] as const).map((side) => (
          <div key={side} className="flex flex-col gap-1.5 text-sm">
            <label htmlFor={`tc-${side}`}>{side === "input" ? "輸入" : "答案（留空＝之後用參考解產生）"}</label>
            <textarea
              id={`tc-${side}`}
              name={side}
              rows={6}
              spellCheck={false}
              className={`font-mono text-xs ${fieldClass}`}
            />
            <input
              name={`${side}File`}
              type="file"
              aria-label={`或上傳${side === "input" ? "輸入" : "輸出"}檔`}
              onChange={checkSize}
              className={fileClass}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input name="isSample" type="checkbox" className="size-4" />
          範例測資（學生看得到）
        </label>
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "新增中…" : "新增測資"}
        </button>
        {sizeError ? (
          <p role="alert" className={messageClass("error")}>
            {sizeError}
          </p>
        ) : (
          state && (
            <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
              {state.message}
            </p>
          )
        )}
      </div>
      <p className="text-xs text-zinc-500">
        可直接貼上文字，或上傳檔案（例如 <code>1.in</code>／<code>1.out</code>，UTF-8，各 3 MB 以內）；有選檔案時以檔案為準。
      </p>
    </form>
  );
}
