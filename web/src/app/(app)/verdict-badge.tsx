import type { Verdict } from "@/db/schema";
import { isFinal, verdictInfo } from "@/lib/verdicts";

/** "AC 通過", "WA 答案錯誤", "評測中"… */
export function VerdictBadge({ verdict, size = "sm" }: { verdict: Verdict; size?: "sm" | "lg" }) {
  const info = verdictInfo[verdict];
  return (
    <span
      className={
        `inline-block rounded font-medium whitespace-nowrap ${info.className} ` +
        (size === "lg" ? "px-2.5 py-1 text-base" : "px-1.5 py-0.5 text-xs")
      }
    >
      {isFinal(verdict) ? `${verdict} ${info.label}` : info.label}
    </span>
  );
}
