import type { AssignmentKind, ScoringMode } from "@/db/schema";

export const kindLabels: Record<AssignmentKind, string> = { homework: "作業", exam: "考試" };

/** How a problem's points are earned (src/lib/grades.ts). */
export const scoringLabels: Record<ScoringMode, { label: string; detail: string }> = {
  proportional: { label: "按測資比例", detail: "通過幾筆測資，就拿該題配分的幾成" },
  all_or_nothing: { label: "全對才給分", detail: "所有測資都通過才拿到該題配分，否則 0 分" },
};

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

export const dateTimeFormat = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "medium",
  timeStyle: "short",
  hourCycle: "h23",
  timeZone: "Asia/Taipei",
});

/** Problem label inside an assignment by its order: A, B, …, Z, then 27, 28, … */
export function problemLabel(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

export type AssignmentStatus = "upcoming" | "open" | "ended";

export const statusLabels: Record<AssignmentStatus, { label: string; className: string }> = {
  upcoming: {
    label: "未開始",
    className: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
  },
  open: {
    label: "進行中",
    className: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  },
  ended: {
    label: "已結束",
    className: "bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500",
  },
};
