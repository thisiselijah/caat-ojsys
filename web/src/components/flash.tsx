"use client";

import { useEffect, useState, type ReactNode } from "react";

/** How long a message stays: errors longer, they usually have to be acted on. */
const STAY_MS = { success: 4000, error: 8000 } as const;
const FADE_MS = 500;

/**
 * The answer to something the user just did ("已儲存", "學號格式不符"), fading away
 * so the page goes back to how it was. Not for what must stay on screen: warnings,
 * confirm questions, a lock, a result the user still has to act on.
 *
 * `of` is that answer (an action's state, say): each new one shows again for the full
 * time, even with the same text. Pointing at the message holds it.
 */
export function Flash({
  of,
  tone,
  as: Tag = "p",
  small = false,
  color,
  className = "",
  onGone,
  children,
}: {
  of: unknown;
  tone: "success" | "error";
  as?: "p" | "span";
  /** text-xs, for a toolbar. */
  small?: boolean;
  /** In place of the tone's colours (the login terminal is dark in either theme). */
  color?: string;
  className?: string;
  /** Once it has faded: for a caller that shows something else in its place. */
  onGone?: () => void;
  children: ReactNode;
}) {
  // The answer whose time is up / that is gone: compared by identity, so a new one
  // starts over without anything to reset.
  const [fading, setFading] = useState<unknown>(undefined);
  const [gone, setGone] = useState<unknown>(undefined);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!of || held) return;
    const fade = setTimeout(() => setFading(of), STAY_MS[tone]);
    const hide = setTimeout(() => {
      setGone(of);
      onGone?.();
    }, STAY_MS[tone] + FADE_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(hide);
    };
  }, [of, held, tone, onGone]);

  if (!of || gone === of) return null;
  return (
    <Tag
      role={tone === "error" ? "alert" : "status"}
      onMouseEnter={() => {
        setHeld(true);
        setFading(undefined);
      }}
      onMouseLeave={() => setHeld(false)}
      className={`${small ? "text-xs" : "text-sm"} transition-opacity duration-500 motion-reduce:transition-none ${
        color ?? (tone === "error" ? "text-danger" : "text-success")
      } ${fading === of ? "opacity-0" : "opacity-100"} ${className}`}
    >
      {children}
    </Tag>
  );
}
