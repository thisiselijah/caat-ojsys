"use client";

import { useState } from "react";

/**
 * 「使用我目前的網路」: adds the network the page was opened from (worked out on
 * the server, src/lib/exam.ts currentNetwork) to the form's 考場 IP field. Meant
 * to be pressed in the exam room. `mine` null: no address (no Nginx in front).
 */
export function UseNetworkButton({ mine }: { mine: { ip: string; network: string } | null }) {
  const [added, setAdded] = useState(false);
  if (!mine) {
    // No address: no Nginx in front (development), see docs/deploy/install.md.
    return <span className="text-xs text-zinc-500">偵測不到你目前的 IP，請手動填寫考場的網段。</span>;
  }
  const add = (e: React.MouseEvent<HTMLButtonElement>) => {
    const field = e.currentTarget.form?.elements.namedItem("allowedIps");
    if (!(field instanceof HTMLTextAreaElement)) return;
    const lines = field.value.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.includes(mine.network)) field.value = [...lines, mine.network].join("\n");
    setAdded(true);
  };
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs">
      <button
        type="button"
        onClick={add}
        className="rounded-md border border-zinc-300 px-2 py-1 font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
      >
        使用我目前的網路（{mine.network}）
      </button>
      <span className="text-zinc-500">
        {added ? "已加入，記得儲存。" : `你的 IP 是 ${mine.ip}；請在考場的電腦上按，確認學生和你在同一個網段。`}
      </span>
    </span>
  );
}
