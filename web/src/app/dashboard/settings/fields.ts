import type { SettingKey } from "@/lib/settings";

/** Every setting except smtp_password, which has its own write-only field. */
export type PlainKey = Exclude<SettingKey, "smtp_password">;

export type FieldDef = {
  key: PlainKey;
  label: string;
  env: string;
  hint?: string;
  input: "url" | "text" | "port" | "secure";
  placeholder?: string;
};

export const fieldGroups: { title: string; description?: string; fields: FieldDef[] }[] = [
  {
    title: "網站",
    fields: [
      {
        key: "app_url",
        label: "網站網址",
        env: "APP_URL",
        input: "url",
        placeholder: "https://oj.example.edu.tw",
        hint: "信件中的連結（驗證信、邀請連結）會以此為開頭。",
      },
    ],
  },
  {
    title: "學生信箱",
    fields: [
      {
        key: "student_email_domain",
        label: "學校信箱網域",
        env: "STUDENT_EMAIL_DOMAIN",
        input: "text",
        placeholder: "gs.example.edu.tw",
        hint: "驗證信寄往 <學號>@<網域>。",
      },
    ],
  },
  {
    title: "寄信（SMTP）",
    description: "註冊驗證信透過此伺服器寄出。",
    fields: [
      { key: "smtp_host", label: "主機", env: "SMTP_URL", input: "text", placeholder: "smtp.example.edu.tw" },
      { key: "smtp_port", label: "連接埠", env: "SMTP_URL", input: "port", placeholder: "587" },
      { key: "smtp_secure", label: "連線即使用 TLS", env: "SMTP_URL", input: "secure", hint: "連接埠 465 通常選「是」，587 選「否」（會自動升級 STARTTLS）。" },
      { key: "smtp_user", label: "帳號", env: "SMTP_URL", input: "text" },
      {
        key: "mail_from",
        label: "寄件者",
        env: "MAIL_FROM",
        input: "text",
        placeholder: "CAAT OJ <no-reply@example.edu.tw>",
      },
    ],
  },
  {
    title: "Judge",
    fields: [
      {
        key: "go_judge_url",
        label: "go-judge 網址",
        env: "GO_JUDGE_URL",
        input: "url",
        placeholder: "http://localhost:5050",
      },
    ],
  },
];

export const plainKeys: PlainKey[] = fieldGroups.flatMap((g) => g.fields.map((f) => f.key));
