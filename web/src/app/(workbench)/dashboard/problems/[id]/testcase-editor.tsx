"use client";

import { useState, useTransition } from "react";
import { fieldClass, primaryButtonClass } from "@/components/form-styles";
import { TESTCASE_MAX_BYTES } from "@/app/dashboard/problems/constants";
import { updateTestcase, type SimpleResult } from "./actions";
import { linkButtonClass } from "./ui";
import { Flash } from "@/components/flash";

/** Edits one test case in place. */
export function TestcaseEditor({
  problemId,
  testcase,
  onClose,
}: {
  problemId: number;
  testcase: { id: number; input: string; output: string | null; version: string };
  onClose: () => void;
}) {
  const [text, setText] = useState({ input: testcase.input, output: testcase.output ?? "" });
  const [result, setResult] = useState<SimpleResult>();
  const [pending, start] = useTransition();
  const sides = [
    ["input", "輸入"],
    ["output", "答案（留空＝還沒有答案）"],
  ] as const;

  const save = () =>
    start(async () => {
      const form = new FormData();
      for (const [side] of sides) {
        // As files: multipart text fields would turn every LF into CRLF (and count against the body limit).
        const file = new File([text[side]], side);
        if (file.size > TESTCASE_MAX_BYTES) {
          setResult({ error: "輸入與輸出各自最多 3 MB" });
          return;
        }
        form.set(`${side}File`, file);
      }
      try {
        const saved = await updateTestcase(problemId, testcase.id, testcase.version, form);
        if ("error" in saved) setResult(saved);
        else onClose();
      } catch {
        setResult({ error: "連線失敗，沒有儲存，內容仍保留在這裡" });
      }
    });

  return (
    <div className="flex flex-col gap-2 py-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {sides.map(([side, label]) => (
          <label key={side} className="flex flex-col gap-1 text-xs text-zinc-500">
            {label}
            <textarea
              value={text[side]}
              onChange={(e) => setText({ ...text, [side]: e.target.value })}
              rows={6}
              spellCheck={false}
              className={`font-mono text-xs text-zinc-900 dark:text-zinc-100 ${fieldClass}`}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={save} disabled={pending} className={primaryButtonClass}>
          {pending ? "儲存中…" : "儲存測資"}
        </button>
        <button type="button" onClick={onClose} disabled={pending} className={linkButtonClass}>
          取消編輯
        </button>
        {result && "error" in result && (
          <Flash of={result} tone="error">
            {result.error}
          </Flash>
        )}
      </div>
    </div>
  );
}
