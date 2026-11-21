"use client";

import dynamic from "next/dynamic";

/**
 * The editor needs the DOM (and reads drafts from localStorage), so it is
 * loaded on the client only. This also keeps CodeMirror out of the initial
 * page bundle; the placeholder has the same height to avoid layout shift.
 */
export const CodeEditor = dynamic(() => import("./editor-panel").then((m) => m.EditorPanel), {
  ssr: false,
  loading: () => (
    <div className="flex h-[490px] items-center justify-center rounded-lg border border-dashed border-zinc-300 text-sm text-zinc-500 @4xl:h-full dark:border-zinc-700">
      載入編輯器…
    </div>
  ),
});
