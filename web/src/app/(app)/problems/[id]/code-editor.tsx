"use client";

import dynamic from "next/dynamic";

/**
 * The editor needs the DOM (and reads drafts from localStorage), so it is
 * loaded on the client only. This also keeps CodeMirror out of the initial
 * page bundle; the placeholder has the same height to avoid layout shift.
 */
export const CodeEditor = dynamic(() => import("./editor-panel").then((m) => m.EditorPanel), {
  ssr: false,
  // The same rows as the panel (toolbar, editor, status, buttons, records), so the page
  // doesn't jump when it arrives; when the panes are side by side it just fills its pane.
  loading: () => (
    <div aria-busy className="flex flex-col gap-2 @4xl:h-full">
      <div className="h-[30px]" />
      <div className="flex h-[420px] items-center justify-center rounded-lg border border-dashed border-zinc-300 text-sm text-zinc-500 @4xl:h-auto @4xl:flex-1 dark:border-zinc-700">
        載入編輯器…
      </div>
      <div className="h-4" />
      <div className="h-9" />
      <div className="h-44 rounded-lg border border-dashed border-zinc-200 @4xl:hidden dark:border-zinc-800" />
    </div>
  ),
});
