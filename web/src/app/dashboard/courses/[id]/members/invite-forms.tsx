"use client";

import { useActionState, useState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import type { AssignTaState, ImportCsvState, InviteOneState } from "./actions";

const secondaryButtonClass =
  "rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-60 " +
  "dark:border-zinc-700 dark:hover:bg-zinc-900";

/** One student ID + role. `action` is `inviteOne` bound to a course id. */
export function InviteOneForm({
  action,
  canInviteTa,
}: {
  canInviteTa: boolean;
  action: (prev: InviteOneState, formData: FormData) => Promise<InviteOneState>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <h4 className="text-sm font-medium">單筆新增</h4>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-zinc-500">
          學號
          <input
            name="account"
            required
            maxLength={20}
            autoComplete="off"
            autoCapitalize="characters"
            key={prev?.account}
            defaultValue={prev?.account}
            className={`w-44 ${fieldClass}`}
          />
        </label>
        {canInviteTa ? (
          <label className="flex flex-col gap-1 text-xs text-zinc-500">
            角色
            <Select
              name="role"
              defaultValue={prev?.role ?? "student"}
              options={[
                { value: "student", label: "學生" },
                { value: "ta", label: "助教" },
              ]}
            />
          </label>
        ) : (
          <input type="hidden" name="role" value="student" />
        )}
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "加入中…" : "加入名單"}
        </button>
      </div>
      {state && (
        <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
          {state.message}
        </p>
      )}
    </form>
  );
}

// Same limit as the server (512 KB). Checked here too because Next.js rejects
// request bodies over 1 MB before the Server Action runs, with a generic error.
const MAX_CSV_BYTES = 512 * 1024;

/** CSV upload. `action` is `importInviteCsv` bound to a course id. */
export function ImportCsvForm({
  action,
  canInviteTa,
}: {
  canInviteTa: boolean;
  action: (prev: ImportCsvState, formData: FormData) => Promise<ImportCsvState>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [sizeError, setSizeError] = useState<string | null>(null);

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <h4 className="text-sm font-medium">CSV 匯入</h4>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        第一欄為學號，第二欄為角色（{canInviteTa ? "學生／助教" : "只能是學生"}，留空為學生）；有標題列時會依「學號」「角色」欄名對應，其他欄位會被忽略。
        支援 UTF-8 與 Big5 編碼，有任何一列錯誤時整份檔案都不會匯入。{" "}
        <a href="/templates/invite-list.csv" download className="font-medium text-zinc-700 underline underline-offset-2 dark:text-zinc-300">
          下載範本
        </a>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          name="file"
          type="file"
          required
          accept=".csv,text/csv"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file && file.size > MAX_CSV_BYTES) {
              e.currentTarget.value = "";
              setSizeError("檔案太大（上限 512 KB）");
            } else {
              setSizeError(null);
            }
          }}
          className="text-sm file:mr-3 file:rounded-md file:border file:border-zinc-300 file:bg-white file:px-3 file:py-1.5 file:text-sm dark:file:border-zinc-700 dark:file:bg-zinc-900 dark:file:text-zinc-100"
        />
        <button type="submit" disabled={pending} className={secondaryButtonClass}>
          {pending ? "匯入中…" : "匯入"}
        </button>
      </div>
      {sizeError ? (
        <p role="alert" className={messageClass("error")}>
          {sizeError}
        </p>
      ) : (
        state && (
          <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
            {state.message}
          </p>
        )
      )}
    </form>
  );
}

/** An existing account as TA. `action` is `assignTa` bound to a course id. */
export function AssignTaForm({
  action,
}: {
  action: (prev: AssignTaState, formData: FormData) => Promise<AssignTaState>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-zinc-500">
          帳號
          <input
            name="account"
            required
            maxLength={64}
            autoComplete="off"
            key={prev?.account}
            defaultValue={prev?.account}
            className={`w-44 ${fieldClass}`}
          />
        </label>
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "指派中…" : "設為助教"}
        </button>
      </div>
      {state && (
        <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
          {state.message}
        </p>
      )}
    </form>
  );
}
