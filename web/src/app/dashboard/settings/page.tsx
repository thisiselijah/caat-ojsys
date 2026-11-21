import { Suspense } from "react";
import { requireStaff } from "@/lib/auth";
import { getEnvSettings, getSettingOverrides } from "@/lib/settings";
import { plainKeys } from "./fields";
import { SettingsForm } from "./settings-form";
import { TestMailForm } from "./test-mail-form";

export default function SettingsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  const me = await requireStaff();

  // TAs can open the tab but not see or change settings: whoever controls SMTP
  // could intercept verification emails and register as any student.
  if (me.identity !== "teacher") {
    return (
      <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
        只有教師可以檢視與修改系統設定。
      </p>
    );
  }

  const overrides = await getSettingOverrides();
  const env = getEnvSettings();
  // Only non-secret values go to the browser; the password is reduced to "is it set?".
  const pick = (s: typeof env) => Object.fromEntries(plainKeys.filter((k) => s[k]).map((k) => [k, s[k]]));

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        此頁的設定會覆寫伺服器的環境變數；欄位留空即改回使用環境變數。
        資料庫連線（<code>DATABASE_URL</code>）與登入金鑰（<code>SESSION_SECRET</code>）基於安全考量只能在伺服器上設定。
      </p>
      <SettingsForm
        overrides={pick(overrides)}
        env={pick(env)}
        password={{ override: !!overrides.smtp_password, env: !!env.smtp_password }}
      />
      <TestMailForm />
    </div>
  );
}
