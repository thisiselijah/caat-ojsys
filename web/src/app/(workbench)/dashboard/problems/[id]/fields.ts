import type { Problem } from "@/db/schema";

/** The text a workbench edits, as strings ("" = not set). Shared by server and client. */
export const fieldLabels = {
  title: "題目名稱",
  description: "題目敘述",
  timeLimitMs: "時間限制",
  memoryLimitMb: "記憶體限制",
  mode: "題型",
  starterCode: "學生起始碼",
  driverCode: "Judge main",
  referenceCode: "參考解",
} as const;

export type Field = keyof typeof fieldLabels;
export type Fields = Record<Field, string>;
/** `from` is what the edit started from: a save fails if that is no longer what's stored. */
export type Edits = Partial<Record<Field, { from: string; to: string }>>;

export function toFields(p: Problem): Fields {
  return {
    title: p.title,
    description: p.description,
    timeLimitMs: String(p.timeLimitMs),
    memoryLimitMb: String(p.memoryLimitKb / 1024),
    mode: p.mode,
    starterCode: p.starterCode ?? "",
    driverCode: p.driverCode ?? "",
    referenceCode: p.referenceCode ?? "",
  };
}
