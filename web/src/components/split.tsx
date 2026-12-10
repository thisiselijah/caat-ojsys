"use client";

import { useRef, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

// Sizes are kept in localStorage, so they stay between pages and visits. The store is
// read through useSyncExternalStore: the server renders the default, the browser the saved one.
const CHANGE = "oj:split-change";
const memory = new Map<string, number>(); // when storage is blocked

function read(key: string, fallback: number): number {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? fallback;
  }
  const n = Number(saved);
  return saved !== null && Number.isFinite(n) ? n : fallback;
}

function write(key: string, value: number) {
  memory.set(key, value);
  try {
    localStorage.setItem(key, String(Math.round(value * 10) / 10));
  } catch {}
  window.dispatchEvent(new Event(CHANGE));
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener("storage", onChange);
  };
}

const KEY_STEP = 2; // percent per arrow key

/**
 * Two panes and a handle between them that is dragged, or moved with the arrow keys
 * (double-click: back to the default). Only from the `@4xl` container width up: below
 * that the panes stack and keep their own heights, and the handle is hidden.
 * `size` is the first pane's share in percent, kept within [min, max].
 */
export function Split({
  direction,
  storageKey,
  defaultSize,
  min,
  max,
  label,
  first,
  second,
  className = "",
  stackedGap = "gap-8",
}: {
  /** "row": side by side, the handle moves left and right. "column": one above the other. */
  direction: "row" | "column";
  storageKey: string;
  defaultSize: number;
  min: number;
  max: number;
  /** What the handle resizes, for screen readers. */
  label: string;
  first: ReactNode;
  second: ReactNode;
  className?: string;
  /** The gap between the panes when they stack (narrow). */
  stackedGap?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const size = clamp(useSyncExternalStore(subscribe, () => read(storageKey, defaultSize), () => defaultSize));
  const row = direction === "row";

  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const share = row ? (e.clientX - rect.left) / rect.width : (e.clientY - rect.top) / rect.height;
    write(storageKey, clamp(share * 100));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const back = row ? "ArrowLeft" : "ArrowUp";
    const forward = row ? "ArrowRight" : "ArrowDown";
    // From the store, not `size`: keys repeat faster than the re-render.
    const current = clamp(read(storageKey, defaultSize));
    const next =
      e.key === back ? current - KEY_STEP
      : e.key === forward ? current + KEY_STEP
      : e.key === "Home" ? min
      : e.key === "End" ? max
      : e.key === "Enter" ? defaultSize
      : null;
    if (next === null) return;
    e.preventDefault();
    write(storageKey, clamp(next));
  };

  return (
    <div
      ref={box}
      style={{ "--split": `${size}%` } as CSSProperties}
      className={`flex min-h-0 min-w-0 flex-col ${stackedGap} @4xl:gap-0 ${row ? "@4xl:flex-row" : ""} ${className}`}
    >
      <div className={`flex min-h-0 min-w-0 flex-col @4xl:shrink-0 @4xl:grow-0 @4xl:basis-[var(--split)]`}>{first}</div>
      <div
        role="separator"
        tabIndex={0}
        aria-label={label}
        aria-orientation={row ? "vertical" : "horizontal"}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(size)}
        title="拖曳調整大小，雙擊還原"
        // Pointer capture: the drag keeps going over the editor and outside the window.
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault(); // no text selection while dragging
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.focus();
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && fromPointer(e)}
        onDoubleClick={() => write(storageKey, defaultSize)}
        onKeyDown={onKeyDown}
        className={
          "group hidden shrink-0 touch-none items-center justify-center outline-none @4xl:flex " +
          (row ? "w-3 cursor-col-resize" : "h-3 cursor-row-resize")
        }
      >
        <div
          className={
            "rounded-full bg-zinc-200 transition-colors group-hover:bg-zinc-400 group-focus-visible:bg-sky-500 group-active:bg-sky-500 dark:bg-zinc-800 dark:group-hover:bg-zinc-600 " +
            (row ? "h-10 w-1" : "h-1 w-10")
          }
        />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{second}</div>
    </div>
  );
}
