import { ThemeToggle } from "@/components/theme-toggle";
import { BackToBank } from "./ui";

export default function ProblemNotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
      <p>找不到這個題目，可能已被刪除。</p>
      <BackToBank />
      <ThemeToggle />
    </main>
  );
}
