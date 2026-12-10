"use client";

import { useEffect } from "react";

const MESSAGE = "有尚未儲存的修改，離開後會遺失。確定離開？";

/**
 * While `dirty`: the browser asks before a reload, closing the tab or leaving
 * the site, and a click on a link inside the page (← 題庫 and the like) asks
 * first. Client-side Back/Forward can't be held up this way.
 */
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ""; // older browsers need it set to show the prompt
    };
    // Capture phase: runs before next/link's own click handler, which skips a prevented event.
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
      // A jump within this page (#…) leaves nothing behind.
      if (link.origin === location.origin && link.pathname === location.pathname && link.search === location.search) return;
      if (!window.confirm(MESSAGE)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
    };
  }, [dirty]);
}
