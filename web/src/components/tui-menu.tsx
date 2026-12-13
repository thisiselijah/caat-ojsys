"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export type TuiMenuItem =
  | { label: string; href: string }
  /** Submits a form to this Server Action (e.g. logout). */
  | { label: string; action: () => Promise<void> }
  /** Runs a client-side callback (only from Client Components). */
  | { label: string; onSelect: () => void };

/**
 * Keyboard-driven menu: ↑/↓ or j/k move, Enter selects, number keys jump
 * straight to an item. Items are real links / buttons, so Tab, mouse and
 * screen readers work as usual; the arrow keys just move focus between them.
 */
export function TuiMenu({ items }: { items: TuiMenuItem[] }) {
  const [selected, setSelected] = useState(0);
  const refs = useRef<(HTMLAnchorElement | HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    refs.current[0]?.focus();
  }, []);

  useEffect(() => {
    const move = (to: number) => {
      const i = (to + items.length) % items.length;
      setSelected(i);
      refs.current[i]?.focus();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;

      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        move(selected + 1);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        move(selected - 1);
      } else if (e.key === "Home") {
        e.preventDefault();
        move(0);
      } else if (e.key === "End") {
        e.preventDefault();
        move(items.length - 1);
      } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= items.length) {
        e.preventDefault();
        move(Number(e.key) - 1);
        refs.current[Number(e.key) - 1]?.click();
      } else if (e.key === "Enter" && !target?.closest("a[href], button")) {
        // Focus is elsewhere (e.g. after clicking the background): act on the highlighted item.
        // When an item or another link (an announcement) has focus, the browser's own Enter
        // handling activates it.
        e.preventDefault();
        refs.current[selected]?.click();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items.length, selected]);

  return (
    <nav aria-label="主選單">
      <ul className="flex flex-col">
        {items.map((item, i) => {
          const active = i === selected;
          const className =
            "flex w-full items-center gap-2 px-2 py-1 text-left outline-none " +
            (active ? "bg-term-accent text-zinc-950" : "text-zinc-200 hover:text-white");
          const content = (
            <>
              <span aria-hidden className="w-3">
                {active ? "▸" : ""}
              </span>
              <span aria-hidden className={active ? "" : "text-zinc-400"}>
                {i + 1}.
              </span>
              {item.label}
            </>
          );
          const common = {
            ref: (el: HTMLAnchorElement | HTMLButtonElement | null) => {
              refs.current[i] = el;
            },
            onFocus: () => setSelected(i),
            onMouseEnter: () => setSelected(i),
            className,
          };

          return (
            <li key={item.label}>
              {"href" in item ? (
                <Link href={item.href} {...common}>
                  {content}
                </Link>
              ) : "onSelect" in item ? (
                <button type="button" onClick={item.onSelect} {...common}>
                  {content}
                </button>
              ) : (
                <form action={item.action}>
                  <button type="submit" {...common}>
                    {content}
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Key hints for the frame footer. */
export function TuiMenuHint() {
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1">
      <span>
        <kbd className="text-zinc-300">↑↓</kbd>/<kbd className="text-zinc-300">jk</kbd> 移動
      </span>
      <span>
        <kbd className="text-zinc-300">Enter</kbd> 選擇
      </span>
      <span>
        <kbd className="text-zinc-300">1–9</kbd> 快速鍵
      </span>
    </p>
  );
}
