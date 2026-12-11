"use client";

import { useState, useTransition } from "react";
import { fieldClass } from "@/components/form-styles";
import type { DeleteResult } from "@/components/delete-button";
import { SCORE_MAX } from "@/lib/assignments";
import { Flash } from "@/components/flash";

/** A score that can be edited in place. Render with key={score}. */
export function ScoreInput({
  score,
  label,
  action,
}: {
  score: number;
  label: string;
  action: (to: number) => Promise<DeleteResult>;
}) {
  const [value, setValue] = useState(String(score));
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const changed = value !== String(score);

  return (
    <form
      className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) return;
        startTransition(async () => setError((await action(Number(value)))?.error));
      }}
    >
      {changed && (
        <button type="submit" disabled={pending} className="font-medium underline underline-offset-4 disabled:opacity-60">
          {pending ? "儲存中…" : "儲存"}
        </button>
      )}
      <input
        type="number"
        aria-label={label}
        required
        min={0}
        max={SCORE_MAX}
        step={1}
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        className={`w-20 text-right tabular-nums ${fieldClass}`}
      />
      {error && (
        <Flash of={error} tone="error" as="span" className="w-full">
          {error}
        </Flash>
      )}
    </form>
  );
}
