"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { prepareTikz } from "@/app/actions/tikz";
import { tikzId } from "@/lib/tikz-id";

/** Typing in a preview: draw once the figure has stopped changing for this long. */
const SETTLE_MS = 600;

type Trouble = { id: string; phase: "drawing" } | { id: string; phase: "error"; message: string };

/**
 * A ```tikz block of the Markdown (src/lib/tikz.ts): /tikz/<id>.svg. Missing (a
 * preview, or the cache lost), it asks for it to be drawn and loads it again; what TeX
 * says when it can't is shown in its place. Dark mode shows <id>-dark.svg, its colours
 * turned light (src/lib/tikz.ts darkSvg): TeX draws in black.
 */
export function TikzFigure({ source }: { source: string }) {
  const id = useMemo(() => tikzId(source), [source]);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [reload, setReload] = useState<{ id: string; n: number } | null>(null);
  const light = useRef<HTMLImageElement>(null);
  const dark = useRef<HTMLImageElement>(null);
  const state = trouble?.id === id ? trouble : null;
  const attempt = reload?.id === id ? reload.n : 0;

  // An image that failed before React took over the page fired its error unheard.
  useEffect(() => {
    const failed = [light.current, dark.current].some((img) => img?.complete && img.naturalWidth === 0 && img.currentSrc);
    if (failed) setTimeout(() => setTrouble({ id, phase: "drawing" }));
  }, [id]);

  useEffect(() => {
    if (state?.phase !== "drawing") return;
    let gone = false;
    const timer = setTimeout(() => {
      prepareTikz(source).then(
        (r) => {
          if (gone) return;
          if ("error" in r) setTrouble({ id, phase: "error", message: r.error });
          else if (attempt >= 2) setTrouble({ id, phase: "error", message: "這張圖無法顯示" });
          else {
            setTrouble(null);
            setReload({ id, n: attempt + 1 });
          }
        },
        () => {
          if (!gone) setTrouble({ id, phase: "error", message: "連不到網站，請重新整理頁面" });
        },
      );
    }, SETTLE_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [state?.phase, id, source, attempt]);

  const query = attempt ? `?r=${attempt}` : "";
  const missing = () => setTrouble({ id, phase: "drawing" });

  if (state?.phase === "error") {
    return (
      <div role="alert" className="not-prose my-4 rounded border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger">
        <p className="font-medium">TikZ 圖無法顯示</p>
        <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-xs">{state.message}</pre>
      </div>
    );
  }
  return (
    <div className="not-prose my-4 flex justify-center">
      {state?.phase === "drawing" ? (
        <span className="text-sm text-zinc-500 dark:text-zinc-400">畫圖中…</span>
      ) : (
        <>
          {/* Lazy: the one of the other theme is hidden, and isn't loaded. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- an SVG of its own size: nothing for next/image to do */}
          <img
            ref={light}
            src={`/tikz/${id}.svg${query}`}
            alt="TikZ 圖"
            loading="lazy"
            className="h-auto max-w-full dark:hidden"
            onError={missing}
          />
          {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
          <img
            ref={dark}
            src={`/tikz/${id}-dark.svg${query}`}
            alt="TikZ 圖"
            loading="lazy"
            className="hidden h-auto max-w-full dark:block"
            onError={missing}
          />
        </>
      )}
    </div>
  );
}
