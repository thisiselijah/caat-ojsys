"use client";

import { useState } from "react";
import { fieldClass } from "@/components/form-styles";

/** Read-only text with a copy-to-clipboard button. */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false); // clipboard blocked (e.g. non-HTTPS); the text can still be selected
    }
  }

  return (
    <div className="flex gap-2">
      <input
        readOnly
        value={value}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
        className={`min-w-0 flex-1 font-mono text-xs ${fieldClass}`}
      />
      <button
        type="button"
        onClick={copy}
        className="shrink-0 rounded-md border border-zinc-300 px-3 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
      >
        {copied ? "已複製" : "複製"}
      </button>
    </div>
  );
}
