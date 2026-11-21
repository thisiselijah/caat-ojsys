import "server-only";
import nodemailer from "nodemailer";
import { getSettings } from "@/lib/settings";

// SMTP settings come from /dashboard/settings or the environment (see
// src/lib/settings.ts). In development they point at Mailpit
// (http://localhost:8025), which catches every message instead of delivering it.
export async function sendMail(message: { to: string; subject: string; text: string; html: string }) {
  const s = await getSettings();
  if (!s.smtp_host) throw new Error("SMTP host is not configured");

  const secure = s.smtp_secure === "true";
  const transport = nodemailer.createTransport({
    host: s.smtp_host,
    port: Number(s.smtp_port) || (secure ? 465 : 587),
    secure,
    auth: s.smtp_user ? { user: s.smtp_user, pass: s.smtp_password ?? "" } : undefined,
  });
  await transport.sendMail({ from: s.mail_from ?? "CAAT OJ <no-reply@localhost>", ...message });
}

/**
 * Absolute URL for links in emails. Built from the configured site URL, never
 * from the request's Host header, so a forged Host can't redirect links.
 */
export async function appUrl(path: string): Promise<string> {
  const { app_url } = await getSettings();
  if (!app_url) throw new Error("APP_URL is not configured");
  return new URL(path, app_url).toString();
}
