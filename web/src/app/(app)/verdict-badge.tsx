import { verdictInfo, verdictText, type ShownVerdict } from "@/lib/verdicts";

/** "AC 通過", "WA 答案錯誤", "Judge 中"… */
export function VerdictBadge({ verdict, size = "sm" }: { verdict: ShownVerdict; size?: "sm" | "lg" }) {
  const info = verdictInfo[verdict];
  return (
    <span
      className={
        `inline-block rounded font-medium whitespace-nowrap ${info.className} ` +
        (size === "lg" ? "px-2.5 py-1 text-base" : "px-1.5 py-0.5 text-xs")
      }
    >
      {verdictText(verdict)}
    </span>
  );
}
