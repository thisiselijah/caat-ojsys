/** Shared with the sidebar's bottom block, so that their top borders line up. */
export const footerHeightClass = "h-[49px]";

import { ThemeToggle } from "@/components/theme-toggle";

/** Site footer. `toggle`: the 外觀 toggle, where no sidebar holds it. */
export function Footer({ toggle = true }: { toggle?: boolean }) {
  return (
    // Three columns, the outer two equal: the text stays in the middle, toggle or not.
    <footer className={`${footerHeightClass} grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-t border-zinc-200 bg-white px-6 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400`}>
      <p className="col-start-2">© CAAT Lab</p>
      {toggle && <ThemeToggle className="justify-self-end" />}
    </footer>
  );
}
