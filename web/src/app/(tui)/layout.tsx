import { Footer } from "@/components/footer";

/**
 * Shared frame for the TUI pages (/, /courses …): big title on the left, the
 * terminal window on the right. Layouts don't re-render on navigation, so the
 * window stays put and only its contents change.
 */
export default function TuiLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <main className="flex flex-1 items-center justify-center bg-zinc-100 px-6 py-16 dark:bg-zinc-900">
        <div className="grid w-full max-w-5xl items-center gap-12 md:grid-cols-2">
          <h1 className="text-center text-5xl font-bold tracking-tight text-zinc-900 sm:text-6xl md:text-left dark:text-zinc-100">
            Online Judge System
          </h1>
          {/* Each page renders exactly one <TuiWindow> here. */}
          <div className="flex justify-center md:justify-end">{children}</div>
        </div>
      </main>
      <Footer />
    </>
  );
}
