"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useFieldErrors } from "@/components/field-errors";
import { Select } from "@/components/select";
import {
  DESCRIPTION_MAX,
  TITLE_MAX,
  countedRule,
  countedRuleLabels,
  kindLabels,
  parseTaipeiInput,
  scoringLabels,
} from "@/lib/assignments";
import type { AssignmentKind } from "@/db/schema";
import { dateTimeFormat } from "@/lib/dates";
import { ALL_LANGUAGES, languages as languageList } from "@/lib/languages";
import type { AssignmentField } from "./actions";
import { UseNetworkButton } from "./use-network-button";

export type Schedule = { startsAt: string; endsAt: string };

export type AssignmentValues = {
  kind: string;
  scoring: string;
  /** null: not sent back (an old form): all, as the server does. */
  languages: string[] | null;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  allowedIps: string | null;
  /** 「截止時自動公布成績」; null: not sent back (not an exam, or already released). */
  autoRelease: boolean | null;
};

const kindChoices: { value: AssignmentKind; summary: string }[] = [
  { value: "homework", summary: "每題取最高分，學生交了馬上看到結果。" },
  { value: "exam", summary: "考試模式：開放期間學生只能進這場考試。" },
];

const DAY_MS = 24 * 60 * 60 * 1000;

// The clock, to the half minute: the same value until it ticks.
const TICK_MS = 30_000;
const clockNow = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;
function subscribeClock(onTick: () => void) {
  const timer = setInterval(onTick, TICK_MS);
  return () => clearInterval(timer);
}

function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return [days && `${days} 天`, hours && `${hours} 小時`, rest && `${rest} 分`].filter(Boolean).join(" ") || "0 分";
}

/**
 * The fields that create and edit share.
 * `defaults`: only when creating. Switching the kind then also switches the times,
 * as long as they are still the other kind's defaults (an exam lasts hours, not a week).
 */
export function AssignmentFields({
  values,
  myNetwork,
  error,
  defaults,
  released = false,
  autoFocus = false,
}: {
  /** Where the form was opened from, for 「使用我目前的網路」 (src/lib/exam.ts currentNetwork). */
  myNetwork: { ip: string; network: string } | null;
  values: AssignmentValues;
  /** The latest rejection; one about a field is shown, and focused, there. */
  error?: { field?: AssignmentField; message: string };
  defaults?: Record<AssignmentKind, Schedule>;
  /** Editing an exam whose results are already out: no 「截止時自動公布成績」 to choose. */
  released?: boolean;
  autoFocus?: boolean;
}) {
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState(values.kind);
  const [times, setTimes] = useState<Schedule>({ startsAt: values.startsAt, endsAt: values.endsAt });
  // Hints that depend on the clock wait for the browser (null on the server), so both render alike.
  const now = useSyncExternalStore(subscribeClock, clockNow, () => null);
  const { box, invalid, cls: fieldCls, props: fieldProps, message: errorText } = useFieldErrors(error);

  const chooseKind = (next: string) => {
    if (defaults && next !== kind && kind in defaults && next in defaults) {
      const from = defaults[kind as AssignmentKind];
      const to = defaults[next as AssignmentKind];
      const start = startRef.current;
      const end = endRef.current;
      if (start && end && start.value === from.startsAt && end.value === from.endsAt) {
        start.value = to.startsAt;
        end.value = to.endsAt;
        setTimes(to);
      }
    }
    setKind(next);
  };

  const start = parseTaipeiInput(times.startsAt);
  const end = parseTaipeiInput(times.endsAt);
  const span = start && end && end > start ? end.getTime() - start.getTime() : null;
  const exam = kind === "exam";

  return (
    <div ref={box} className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1.5">類型</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {kindChoices.map((c) => (
            <label
              key={c.value}
              className={
                "flex cursor-pointer items-start gap-2 rounded-md border p-3 " +
                (kind === c.value
                  ? c.value === "exam"
                    ? "border-warning-solid bg-warning-soft"
                    : "border-zinc-900 bg-zinc-50 dark:border-zinc-300 dark:bg-zinc-900"
                  : "border-zinc-300 dark:border-zinc-700")
              }
            >
              <input
                type="radio"
                name="kind"
                value={c.value}
                defaultChecked={values.kind === c.value}
                onChange={() => chooseKind(c.value)}
                className="mt-0.5"
                {...fieldProps("kind")}
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{kindLabels[c.value]}</span>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">{c.summary}</span>
              </span>
            </label>
          ))}
        </div>
        {errorText("kind")}
      </fieldset>

      {exam && (
        <div className="rounded-md border border-warning-line bg-warning-soft p-3 text-sm text-warning-strong">
          <p className="font-medium">考試期間（開始到截止），這門課的學生：</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>登入後只能看到這場考試；其他課程、題庫和以前的提交都打不開，題目還沒加好也一樣。</li>
            <li>同一個帳號只能在一處登入；設了考場 IP 的話，只能從考場作答。</li>
            <li>看不到自己的成績，要等你在「成績」頁公布，或勾選下面的「截止時自動公布成績」。</li>
          </ul>
          <p className="mt-1">助教與教師不受影響。</p>
        </div>
      )}

      <label className="flex flex-col gap-1.5 text-sm">
        名稱
        <input
          name="title"
          required
          maxLength={TITLE_MAX}
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={exam ? "期中考" : "HW1：迴圈練習"}
          defaultValue={values.title}
          className={fieldCls("title")}
          {...fieldProps("title")}
        />
        {errorText("title")}
      </label>

      <label className="flex flex-col gap-1.5 text-sm">
        計分方式
        <Select
          name="scoring"
          defaultValue={values.scoring}
          options={(["proportional", "all_or_nothing"] as const).map((v) => ({
            value: v,
            label: `${scoringLabels[v].label}：${scoringLabels[v].detail}`,
          }))}
          {...fieldProps("scoring")}
        />
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          交了好幾次時：{countedRuleLabels[countedRule(exam ? "exam" : "homework")]}（{exam ? "考試" : "作業"}的規則）。
        </span>
        {errorText("scoring")}
      </label>

      <fieldset className="flex flex-col gap-1.5 text-sm" {...fieldProps("languages")}>
        <legend className="mb-1.5">可用語言</legend>
        {/* Unticked boxes send nothing: this tells the server the field was in the form. */}
        <input type="hidden" name="languagesShown" value="1" />
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {languageList.map((l) => (
            <label key={l.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                name="languages"
                value={l.id}
                defaultChecked={(values.languages ?? ALL_LANGUAGES).includes(l.id)}
                className="size-4 accent-zinc-900 dark:accent-zinc-100"
              />
              {l.label}
              <span className="text-xs text-zinc-500">{l.toolchain}</span>
            </label>
          ))}
        </div>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          學生只能用勾選的語言提交。函式題另外只能用出題者寫了 Judge main 的語言。
        </span>
        {errorText("languages")}
      </fieldset>

      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1.5">
          開放時間 <span className="text-zinc-500">（台灣時間，UTC+8）</span>
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">開始</span>
            <input
              ref={startRef}
              name="startsAt"
              type="datetime-local"
              required
              defaultValue={values.startsAt}
              onChange={(e) => {
                const value = e.currentTarget.value; // read now: the event is cleared before the update runs
                setTimes((t) => ({ ...t, startsAt: value }));
              }}
              className={`tabular-nums ${fieldCls("startsAt")}`}
              {...fieldProps("startsAt")}
            />
            {errorText("startsAt")}
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">截止</span>
            <input
              ref={endRef}
              name="endsAt"
              type="datetime-local"
              required
              defaultValue={values.endsAt}
              onChange={(e) => {
                const value = e.currentTarget.value; // read now: the event is cleared before the update runs
                setTimes((t) => ({ ...t, endsAt: value }));
              }}
              className={`tabular-nums ${fieldCls("endsAt")}`}
              {...fieldProps("endsAt")}
            />
            {errorText("endsAt")}
          </label>
        </div>
        {start && end && end <= start && !invalid("endsAt") && (
          <p className="text-xs text-danger">截止時間要晚於開始時間。</p>
        )}
        {span !== null && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            共 {duration(span)}
            {now !== null && start && start.getTime() > now && start.getTime() - now < 7 * DAY_MS && (
              <>，{duration(start.getTime() - now)}後開始</>
            )}
            。
          </p>
        )}
        {exam && span !== null && span > DAY_MS && (
          <p className="text-xs text-warning">
            這場考試會持續 {duration(span)}，這段期間學生都只能進這場考試。確定不是作業嗎？
          </p>
        )}
        {defaults && now !== null && end && end.getTime() <= now && (
          <p className="text-xs text-warning">
            截止時間（{dateTimeFormat.format(end)}）已經過了，建立後學生不能提交。
          </p>
        )}
      </fieldset>

      {/* Exams only. Disabled otherwise, so it isn't sent: creating stores none, editing keeps what was there. */}
      <label className="flex flex-col gap-1.5 text-sm" hidden={!exam}>
        <span>
          考場 IP <span className="text-zinc-500">（選填；每行一個 IP 或網段，例如 140.116.1.0/24；留空＝不限制）</span>
        </span>
        <textarea
          name="allowedIps"
          rows={2}
          spellCheck={false}
          disabled={!exam}
          defaultValue={values.allowedIps ?? ""}
          className={`font-mono ${fieldCls("allowedIps")}`}
          {...fieldProps("allowedIps")}
        />
        {errorText("allowedIps")}
        <UseNetworkButton mine={myNetwork} />
      </label>

      {/* Exams only, like 考場 IP: disabled otherwise, so it isn't sent and nothing changes. */}
      {exam && released ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">成績已公布。要收回，到「成績」頁按「取消公布」。</p>
      ) : (
        <label className="flex items-start gap-2 text-sm" hidden={!exam}>
          {/* Unticked boxes send nothing: this tells the server the field was in the form. */}
          <input type="hidden" name="autoReleaseShown" value="1" disabled={!exam} />
          <input
            type="checkbox"
            name="autoRelease"
            value="1"
            disabled={!exam}
            defaultChecked={values.autoRelease ?? false}
            className="mt-0.5 size-4 accent-zinc-900 dark:accent-zinc-100"
          />
          <span className="flex flex-col gap-0.5">
            <span>截止時自動公布成績</span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              考試一截止，學生就看得到自己的結果與分數，不用再到「成績」頁按公布；之後仍可在那裡取消。延長截止時間，公布也跟著延後。
            </span>
          </span>
        </label>
      )}

      <label className="flex flex-col gap-1.5 text-sm">
        <span>
          說明 <span className="text-zinc-500">（Markdown，選填；開始前學生就看得到，不要寫考題內容）</span>
        </span>
        <textarea
          name="description"
          rows={3}
          maxLength={DESCRIPTION_MAX}
          defaultValue={values.description}
          className={fieldCls("description")}
          {...fieldProps("description")}
        />
        {errorText("description")}
      </label>
    </div>
  );
}
