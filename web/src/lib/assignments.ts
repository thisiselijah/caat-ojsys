import type { BadgeTone } from "@/components/badge";
import type { AssignmentKind, ScoringMode } from "@/db/schema";

export const kindLabels: Record<AssignmentKind, string> = { homework: "作業", exam: "考試" };

/** How a problem's points are earned (src/lib/grades.ts). */
export const scoringLabels: Record<ScoringMode, { label: string; detail: string }> = {
  proportional: { label: "按測資比例", detail: "通過幾筆測資，就拿該題配分的幾成；有子題的題目，子題全過才拿該子題的分數" },
  all_or_nothing: { label: "全對才給分", detail: "所有測資都通過才拿到該題配分，否則 0 分" },
};

/** Which submission counts per problem (src/lib/grades.ts): homework the best one, an exam the last. */
export type CountedRule = "best" | "last";
export const countedRule = (kind: AssignmentKind): CountedRule => (kind === "exam" ? "last" : "best");

/** For the UI: which submission counts, in a sentence. */
export const countedRuleLabels: Record<CountedRule, string> = {
  best: "每題取得分最高的那次提交（同分取較早的）",
  last: "每題以最後一次提交計分，即使比之前低",
};

/** A new exam lasts this long unless changed; homework is open for a week. */
export const EXAM_DEFAULT_MINUTES = 120;

/**
 * Whether saving this would put students into exam mode within the hour (or right
 * away): the forms ask first. Times as in the form; malformed ones don't count.
 */
export function examLocksSoon(kind: string, startsAt: string, endsAt: string, now = Date.now()): boolean {
  if (kind !== "exam") return false;
  const start = parseTaipeiInput(startsAt);
  const end = parseTaipeiInput(endsAt);
  if (!start || !end || end <= start) return false;
  return end.getTime() > now && start.getTime() <= now + 60 * 60 * 1000;
}

export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 50_000;
export const SCORE_MAX = 1000;

// Times are entered and shown in Taiwan time (UTC+8, no daylight saving).
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Date → "YYYY-MM-DDTHH:mm" in Taiwan time, the format of <input type="datetime-local">. */
export function toTaipeiInput(date: Date): string {
  return new Date(date.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(0, 16);
}

/** "YYYY-MM-DDTHH:mm" in Taiwan time → Date, or null if malformed (e.g. Feb 30). */
export function parseTaipeiInput(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+08:00`);
  // Round-trip check rejects dates JS would roll over or can't parse.
  return !Number.isNaN(date.getTime()) && toTaipeiInput(date) === value ? date : null;
}

/** Problem label inside an assignment by its order: A, B, …, Z, then 27, 28, … */
export function problemLabel(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

export type AssignmentStatus = "upcoming" | "open" | "ended";

export const statusLabels: Record<AssignmentStatus, { label: string; tone: BadgeTone }> = {
  upcoming: { label: "未開始", tone: "neutral" },
  open: { label: "進行中", tone: "success" },
  ended: { label: "已結束", tone: "muted" },
};
