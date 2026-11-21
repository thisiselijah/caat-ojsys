import type { ReactNode } from "react";

/** Reading-width column for regular pages. The layout itself is full width so the problem page can split into two panes. */
export function Narrow({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-4xl">{children}</div>;
}
