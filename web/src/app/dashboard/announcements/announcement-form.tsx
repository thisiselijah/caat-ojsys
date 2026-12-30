"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { DateTimeInput } from "@/components/date-time-input";
import { fieldClass, primaryButtonClass } from "@/components/form-styles";
import { Flash } from "@/components/flash";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX } from "./constants";
import type { AnnouncementState, AnnouncementValues } from "./actions";

type Action = (prev: AnnouncementState, formData: FormData) => Promise<AnnouncementState>;

/**
 * Create (`createAnnouncement`) or edit (`updateAnnouncement` bound to the id).
 * `values`: what is stored, when editing.
 */
export function AnnouncementForm({ action, values }: { action: Action; values?: AnnouncementValues }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const editing = values !== undefined;
  // React resets the form after each submit, to these: after an error what was sent,
  // after publishing one an empty form.
  const shown = state?.status === "error" ? state : values;
  const shownTimes = { startsAt: shown?.startsAt ?? "", endsAt: shown?.endsAt ?? "" };
  const [times, setTimes] = useState(shownTimes);
  // The times are controlled, so the reset doesn't reach them: done here, once per answer.
  const [answered, setAnswered] = useState(state);
  if (state !== answered) {
    setAnswered(state);
    setTimes(shownTimes);
  }

  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <h2 className="font-medium">{editing ? "編輯公告" : "發布公告"}</h2>
      <label className="flex flex-col gap-1.5 text-sm">
        標題
        <input
          name="title"
          required
          maxLength={ANNOUNCEMENT_TITLE_MAX}
          autoComplete="off"
          placeholder="系統維護"
          defaultValue={shown?.title}
          className={fieldClass}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span>
          內容 <span className="text-zinc-500">（選填；Markdown，數學式用 $…$）</span>
        </span>
        <textarea
          name="body"
          rows={6}
          maxLength={ANNOUNCEMENT_BODY_MAX}
          defaultValue={shown?.body}
          className={`font-mono ${fieldClass}`}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 text-sm">
          <span>
            開始顯示 <span className="text-zinc-500">（留空為現在）</span>
          </span>
          <DateTimeInput
            name="startsAt"
            label="開始顯示"
            value={times.startsAt}
            onChange={(startsAt) => setTimes((t) => ({ ...t, startsAt }))}
            className={fieldClass}
          />
        </div>
        <div className="flex flex-col gap-1.5 text-sm">
          <span>
            結束顯示 <span className="text-zinc-500">（留空為一直顯示，直到刪除）</span>
          </span>
          <DateTimeInput
            name="endsAt"
            label="結束顯示"
            value={times.endsAt}
            onChange={(endsAt) => setTimes((t) => ({ ...t, endsAt }))}
            className={fieldClass}
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="pinned" defaultChecked={shown?.pinned} className="size-4" />
        置頂：排在其他公告前面
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "儲存中…" : editing ? "儲存" : "發布"}
        </button>
        {editing && (
          <Link href="/dashboard/announcements" className="text-sm text-zinc-500 hover:underline dark:text-zinc-400">
            取消
          </Link>
        )}
        {state && (
          <Flash of={state} tone={state.status}>
            {state.message}
          </Flash>
        )}
      </div>
    </form>
  );
}
