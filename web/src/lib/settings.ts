import "server-only";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";

/**
 * Settings editable from /dashboard/settings. A value saved there (a row in
 * system_settings) overrides the environment variable; otherwise the
 * environment variable is used.
 *
 * DATABASE_URL and SESSION_SECRET are deliberately NOT here: the first is
 * needed to read this table, and exposing the second would let anyone with
 * dashboard access forge a login as any user.
 */
export const settingKeys = [
  "app_url",
  "student_email_domain",
  "mail_from",
  "smtp_host",
  "smtp_port",
  "smtp_secure",
  "smtp_user",
  "smtp_password",
  "go_judge_url",
] as const;

export type SettingKey = (typeof settingKeys)[number];
export type Settings = Partial<Record<SettingKey, string>>;

function isSettingKey(key: string): key is SettingKey {
  return (settingKeys as readonly string[]).includes(key);
}

/**
 * Values saved in the DB (overrides only), the SMTP password among them.
 * Never "use cache" here: Next.js makes such a function callable over HTTP by its
 * id, with no session check, and it would hand all of this out.
 */
export async function getSettingOverrides(): Promise<Settings> {
  const rows = await db.select({ key: systemSettings.key, value: systemSettings.value }).from(systemSettings);
  return Object.fromEntries(rows.filter((r) => isSettingKey(r.key)).map((r) => [r.key, r.value]));
}

/** Fallback values from environment variables. SMTP_URL is split into its parts. */
export function getEnvSettings(): Settings {
  const env: Settings = {
    app_url: process.env.APP_URL,
    student_email_domain: process.env.STUDENT_EMAIL_DOMAIN,
    mail_from: process.env.MAIL_FROM,
    go_judge_url: process.env.GO_JUDGE_URL,
  };
  if (process.env.SMTP_URL) {
    try {
      const u = new URL(process.env.SMTP_URL);
      const secure = u.protocol === "smtps:";
      env.smtp_host = u.hostname;
      env.smtp_port = u.port || (secure ? "465" : "587");
      env.smtp_secure = secure ? "true" : "false";
      if (u.username) env.smtp_user = decodeURIComponent(u.username);
      if (u.password) env.smtp_password = decodeURIComponent(u.password);
    } catch {
      // Invalid SMTP_URL: leave SMTP unset so the error surfaces when sending.
    }
  }
  return env;
}

/** Effective settings: DB override, else environment variable. */
export async function getSettings(): Promise<Settings> {
  const overrides = await getSettingOverrides();
  const env = getEnvSettings();
  return Object.fromEntries(settingKeys.map((k) => [k, overrides[k] ?? env[k]]));
}
