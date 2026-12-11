"use client";

import { useActionState, useState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import type { AssignTaState, CreateListedState, ImportCsvState, InviteOneState } from "./actions";
import { Flash } from "@/components/flash";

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
        <Flash of={state} tone={state.status}>
          {state.message}
        </Flash>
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
        第一欄為學號，第二欄為角色（{canInviteTa ? "student 或 ta，也可寫學生、助教" : "只能是 student，也可寫學生"}，留空為學生）；有標題列時會依 <code>student_id</code>、<code>role</code> 欄名對應（也接受「學號」「角色」），其他欄位會被忽略。
        支援 UTF-8 與 Big5 編碼，有任何一列錯誤時整份檔案都不會匯入。{" "}
        <a href="/templates/invite-list.csv" download className="whitespace-nowrap font-medium text-zinc-700 underline underline-offset-2 dark:text-zinc-300">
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
          className="text-sm file:mr-3 file:rounded-md file:border file:border-zinc-300 file:bg-background file:px-3 file:py-1.5 file:text-sm dark:file:border-zinc-700 dark:file:bg-zinc-900 dark:file:text-zinc-100"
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
          <Flash of={state} tone={state.status}>
            {state.message}
          </Flash>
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
        <Flash of={state} tone={state.status}>
          {state.message}
        </Flash>
      )}
    </form>
  );
}

/**
 * Teachers: every student on the invite list joins now, without the email.
 * `action` is `createListedAccounts` bound to a course id. The passwords of the
 * accounts it made download by themselves (this answer is the only copy the page
 * gets: the list is gone once they are made), and again from the button.
 */
export function CreateListedForm({
  action,
  listed,
}: {
  action: (prev: CreateListedState) => Promise<CreateListedState>;
  listed: number;
}) {
  const [state, formAction, pending] = useActionState(async (prev: CreateListedState) => {
    const next = await action(prev);
    // Here, not in an effect: once per answer, whatever React re-renders.
    if (next?.status === "success" && next.created.length > 0) downloadPasswords(next.created);
    return next;
  }, undefined);
  const [confirming, setConfirming] = useState(false);

  return (
    <form action={formAction} onSubmit={() => setConfirming(false)} className="flex flex-col gap-2">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        給沒辦法事先註冊的情況，例如只在考試當天開的伺服器。邀請名單上的<strong>學生</strong>
        立刻加入課程：還沒有帳號的建立帳號，已有帳號的直接加入（密碼不變）；名單上的助教不受影響。
      </p>
      <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-strong">
        新帳號的密碼是<strong>學號（大寫）SHA-256 的前 8 碼</strong>，知道學號的人都算得出來：發密碼時請核對身分，並請學生登入後修改密碼。
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {confirming ? (
          <>
            <span className="text-zinc-600 dark:text-zinc-300">確定為 {listed} 位學生建立帳號並加入課程？</span>
            <button type="submit" disabled={pending} className={primaryButtonClass}>
              {pending ? "建立中…" : "確定"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setConfirming(false)}
              className="text-zinc-500 hover:underline dark:text-zinc-400"
            >
              取消
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={pending || listed === 0}
              onClick={() => setConfirming(true)}
              className={secondaryButtonClass}
            >
              {pending ? "建立中…" : listed > 0 ? `為名單上的 ${listed} 位學生建立帳號並加入` : "建立帳號並加入"}
            </button>
            {listed === 0 && !pending && <span className="text-zinc-500 dark:text-zinc-400">邀請名單上沒有學生</span>}
          </>
        )}
      </div>
      {state?.status === "error" && (
        <Flash of={state} tone="error">
          {state.message}
        </Flash>
      )}
      {/* Stays: the passwords can't be had again once the page is left. */}
      {state?.status === "success" && (
        <p role="status" className={messageClass("success")}>
          {state.message}
          {state.created.length > 0 && (
            <>
              {" "}
              <button
                type="button"
                onClick={() => downloadPasswords(state.created)}
                className="font-medium underline underline-offset-2"
              >
                再下載一次帳號密碼 CSV
              </button>
            </>
          )}
        </p>
      )}
    </form>
  );
}

/** student_id,password of the accounts just made: English headers, like grades.csv. */
function downloadPasswords(rows: { account: string; password: string }[]) {
  const csv = "student_id,password\r\n" + rows.map((r) => `${r.account},${r.password}`).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "accounts.csv";
  a.click();
  URL.revokeObjectURL(url);
}
