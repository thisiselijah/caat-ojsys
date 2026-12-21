/** Shared with the sidebar's bottom block, so that their top borders line up. */
export const footerHeightClass = "h-[49px]";

/**
 * Site footer. No 外觀 toggle: the sidebar holds it on the app's pages, and the
 * homepage (the login screen) does without.
 */
export function Footer({ className = "" }: { className?: string }) {
  return (
    <footer className={`${footerHeightClass} flex shrink-0 items-center justify-center border-t border-zinc-200 bg-background px-6 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 ${className}`}>
      <p>© CAAT Lab</p>
    </footer>
  );
}
