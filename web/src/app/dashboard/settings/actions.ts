"use server";

import { refresh, updateTag } from "next/cache";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { requireTeacher } from "@/lib/auth";
import { sendMail } from "@/lib/mail";
import { SETTINGS_TAG, type SettingKey } from "@/lib/settings";
import { plainKeys, type PlainKey } from "./fields";

export type SaveSettingsState =
  | { status: "error"; message: string; values: Partial<Record<PlainKey, string>> }
  | { status: "success"; message: string }
  | undefined;

const noNewline = (v: string) => !/[\r\n]/.test(v);

function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Returns an error message, or null when the (non-empty) value is valid. */
const validators: Record<PlainKey, (v: string) => string | null> = {
  app_url: (v) => (isHttpUrl(v) ? null : "網站網址需為 http(s):// 開頭的網址"),
  go_judge_url: (v) => (isHttpUrl(v) ? null : "go-judge 網址需為 http(s):// 開頭的網址"),
  student_email_domain: (v) =>
    /^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(v) ? null : "學校信箱網域格式不正確（例如 gs.example.edu.tw）",
  smtp_host: (v) => (/^[A-Za-z0-9.:-]{1,253}$/.test(v) ? null : "SMTP 主機格式不正確"),
  smtp_port: (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? null : "SMTP 連接埠需為 1–65535";
  },
  smtp_secure: (v) => (v === "true" || v === "false" ? null : "TLS 設定不正確"),
  smtp_user: (v) => (v.length <= 200 && noNewline(v) ? null : "SMTP 帳號格式不正確"),
  // No newlines: the value goes into an email header.
  mail_from: (v) =>
    v.length <= 200 && noNewline(v) && v.includes("@") ? null : "寄件者需包含 email，例如 CAAT OJ <no-reply@example.edu.tw>",
};

/**
 * Save all settings at once. An empty field deletes the override, so the
 * environment variable applies again. The SMTP password is write-only: blank
 * keeps it, the "clear" checkbox deletes it.
 */
export async function saveSettings(
  _prev: SaveSettingsState,
  formData: FormData,
): Promise<SaveSettingsState> {
  const me = await requireTeacher();

  const values = Object.fromEntries(
    plainKeys.map((k) => [k, String(formData.get(k) ?? "").trim()]),
  ) as Record<PlainKey, string>;
  const fail = (message: string) => ({ status: "error" as const, message, values });

  for (const key of plainKeys) {
    const error = values[key] && validators[key](values[key]);
    if (error) return fail(error);
  }
  if (values.app_url) values.app_url = values.app_url.replace(/\/+$/, "");
  if (values.go_judge_url) values.go_judge_url = values.go_judge_url.replace(/\/+$/, "");
  values.student_email_domain = values.student_email_domain.toLowerCase();

  const password = String(formData.get("smtp_password") ?? "");
  const clearPassword = formData.get("smtp_password_clear") === "on";
  if (password.length > 500 || !noNewline(password)) return fail("SMTP 密碼格式不正確");

  const upserts: { key: SettingKey; value: string }[] = [];
  const deletes: SettingKey[] = [];
  for (const key of plainKeys) {
    if (values[key]) upserts.push({ key, value: values[key] });
    else deletes.push(key);
  }
  if (clearPassword) deletes.push("smtp_password");
  else if (password) upserts.push({ key: "smtp_password", value: password });

  await db.transaction(async (tx) => {
    if (deletes.length) await tx.delete(systemSettings).where(inArray(systemSettings.key, deletes));
    for (const row of upserts) {
      await tx
        .insert(systemSettings)
        .values({ ...row, updatedBy: me.id })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { value: row.value, updatedAt: new Date(), updatedBy: me.id },
        });
    }
  });

  updateTag(SETTINGS_TAG); // drop the cached settings so the next read sees the new values
  refresh();
  return { status: "success", message: "已儲存系統設定" };
}

export type TestMailState = { status: "error" | "success"; message: string; to: string } | undefined;

/** Send a test email with the current (saved) settings. */
export async function sendTestMail(_prev: TestMailState, formData: FormData): Promise<TestMailState> {
  await requireTeacher();

  const to = String(formData.get("to") ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(to) || to.length > 254) {
    return { status: "error", message: "收件者 email 格式不正確", to };
  }

  try {
    await sendMail({
      to,
      subject: "【CAAT OJ】測試信",
      text: "這是一封測試信，代表 CAAT OJ 的寄信設定可以正常運作。",
      html: "<p>這是一封測試信，代表 CAAT OJ 的寄信設定可以正常運作。</p>",
    });
  } catch (err) {
    // Teachers only, and the SMTP error is what they need to fix the settings.
    return { status: "error", message: `寄送失敗：${err instanceof Error ? err.message : String(err)}`, to };
  }
  return { status: "success", message: `已寄出測試信到 ${to}`, to };
}
