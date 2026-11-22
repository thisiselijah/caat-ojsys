"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import { saveSettings } from "./actions";
import { fieldGroups, type FieldDef, type PlainKey } from "./fields";

type Values = Partial<Record<PlainKey, string>>;

export function SettingsForm({
  overrides,
  env,
  password,
}: {
  /** Values saved from this page. */
  overrides: Values;
  /** Fallback values from environment variables (never includes the password). */
  env: Values;
  /** Whether an SMTP password is saved here / set in the environment. */
  password: { override: boolean; env: boolean };
}) {
  const [state, formAction, pending] = useActionState(saveSettings, undefined);
  // After a failed save, show what the user typed; otherwise the saved values.
  const values = state?.status === "error" ? state.values : overrides;

  return (
    <form action={formAction} className="flex flex-col gap-6">
      {fieldGroups.map((group) => (
        <fieldset
          key={group.title}
          className="flex flex-col gap-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
        >
          <legend className="px-1 font-medium">{group.title}</legend>
          {group.description && (
            <p className="-mt-2 text-sm text-zinc-500 dark:text-zinc-400">{group.description}</p>
          )}
          {group.fields.map((f) => (
            <Field
              key={f.key}
              def={f}
              value={values[f.key] ?? ""}
              overridden={overrides[f.key] !== undefined}
              envValue={env[f.key]}
            />
          ))}
          {group.title.startsWith("寄信") && <PasswordField {...password} />}
        </fieldset>
      ))}

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "儲存中…" : "儲存設定"}
        </button>
        {state && (
          <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}

function SourceBadge({ overridden, envValue }: { overridden: boolean; envValue?: string }) {
  const [text, cls] = overridden
    ? ["此頁設定", "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"]
    : envValue
      ? ["環境變數", "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"]
      : ["未設定", "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-normal ${cls}`}>{text}</span>;
}

function Field({
  def,
  value,
  overridden,
  envValue,
}: {
  def: FieldDef;
  value: string;
  overridden: boolean;
  envValue?: string;
}) {
  const id = `setting-${def.key}`;
  const envText = envValue
    ? def.input === "secure"
      ? envValue === "true" ? "是" : "否"
      : envValue
    : undefined;

  return (
    <div className="grid gap-1.5 sm:grid-cols-[10rem_1fr] sm:items-start sm:gap-4">
      <label htmlFor={id} className="flex flex-wrap items-center gap-2 pt-2 text-sm font-medium">
        {def.label}
        <SourceBadge overridden={overridden} envValue={envValue} />
      </label>
      <div className="flex flex-col gap-1">
        {def.input === "secure" ? (
          <Select
            id={id}
            name={def.key}
            defaultValue={value}
            options={[
              { value: "", label: `使用環境變數（${envText ?? "未設定"}）` },
              { value: "true", label: "是" },
              { value: "false", label: "否" },
            ]}
          />
        ) : (
          <input
            id={id}
            name={def.key}
            // key: re-mount so defaultValue updates after a save
            key={value}
            defaultValue={value}
            type={def.input === "url" ? "url" : "text"}
            inputMode={def.input === "port" ? "numeric" : undefined}
            autoComplete="off"
            placeholder={envText ? `環境變數：${envText}` : def.placeholder}
            className={`${def.input === "port" ? "w-32" : "w-full"} ${fieldClass}`}
          />
        )}
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {def.hint && <>{def.hint} </>}留空則使用環境變數 <code>{def.env}</code>。
        </p>
      </div>
    </div>
  );
}

function PasswordField({ override, env }: { override: boolean; env: boolean }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[10rem_1fr] sm:items-start sm:gap-4">
      <label htmlFor="setting-smtp_password" className="flex flex-wrap items-center gap-2 pt-2 text-sm font-medium">
        密碼
        <SourceBadge overridden={override} envValue={env ? "set" : undefined} />
      </label>
      <div className="flex flex-col gap-1">
        <input
          id="setting-smtp_password"
          name="smtp_password"
          type="password"
          autoComplete="new-password"
          placeholder={override || env ? "已設定（留空表示不變更）" : "未設定"}
          className={`w-full ${fieldClass}`}
        />
        {override && (
          <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
            <input type="checkbox" name="smtp_password_clear" />
            清除此頁儲存的密碼（改用環境變數 <code>SMTP_URL</code> 中的密碼）
          </label>
        )}
        <p className="text-xs text-zinc-500 dark:text-zinc-400">密碼不會顯示在頁面上。</p>
      </div>
    </div>
  );
}
