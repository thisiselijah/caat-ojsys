/** Shared with the sidebar's bottom block, so that their top borders line up. */
export const footerHeightClass = "h-[49px]";

/** Site footer. */
export function Footer() {
  return (
    <footer className={`${footerHeightClass} shrink-0 border-t border-zinc-200 bg-white px-6 py-4 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400`}>
      <p>© CAAT Lab</p>
    </footer>
  );
}
