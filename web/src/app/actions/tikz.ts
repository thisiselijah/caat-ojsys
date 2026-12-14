"use server";

import { getCurrentUser, isStaff } from "@/lib/auth";
import { renderTikz, savedTikzSource } from "@/lib/tikz";
import { tikzId } from "@/lib/tikz-id";

/**
 * Draws a figure that /tikz/<id>.svg didn't have (src/components/tikz-figure.tsx): any
 * figure for staff, who are writing it, so the preview shows it or TeX's error; for
 * anyone else only one of a saved text.
 */
export async function prepareTikz(code: string): Promise<{ ok: true } | { error: string }> {
  if (typeof code !== "string") return { error: "參數錯誤" };
  const user = await getCurrentUser();
  if (!user) return { error: "請重新登入" };
  if (!isStaff(user) && !(await savedTikzSource(tikzId(code)))) return { error: "這張圖無法顯示" };
  const rendered = await renderTikz(code);
  return rendered.ok ? { ok: true } : { error: rendered.error };
}
