/**
 * Centered card of the single-form pages (change password, reset password, join). No
 * appearance toggle: the theme set on the page before (or the device's) carries over.
 */
export function CenteredCard({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 p-8 shadow-sm dark:border-zinc-800">
        {children}
      </div>
    </main>
  );
}
