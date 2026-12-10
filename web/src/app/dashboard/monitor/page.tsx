import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireTeacher } from "@/lib/auth";
import { verdictInfo } from "@/lib/verdicts";
import { getMonitor, type Monitor } from "./data";
import { MonitorRefresh } from "./monitor-refresh";
import { formatRef } from "@/lib/submission-ref";

export const metadata: Metadata = { title: "系統監控 | CAAT OJ" };

export default function MonitorPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <MonitorView />
    </Suspense>
  );
}

const clock = new Intl.DateTimeFormat("zh-TW", { timeStyle: "medium", hourCycle: "h23", timeZone: "Asia/Taipei" });
const dateTime = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "short",
  timeStyle: "short",
  hourCycle: "h23",
  timeZone: "Asia/Taipei",
});

function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 10) return `${Math.max(seconds, 0).toFixed(1)} 秒`;
  if (seconds < 60) return `${Math.round(seconds)} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${Math.floor(seconds % 60)} 秒`;
  return `${Math.floor(seconds / 3600)} 小時 ${Math.floor((seconds % 3600) / 60)} 分`;
}

async function MonitorView() {
  await requireTeacher();
  const { worker, sandbox, health, queue, day, verdicts, active, errors, hasMore } = await getMonitor();

  return (
    <div className="flex flex-col gap-6">
      <MonitorRefresh />
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-medium">系統監控</h2>
        <p className="text-xs tabular-nums text-zinc-500">更新於 {clock.format(new Date(queue.now))}，每 5 秒更新</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatusCard title="Judge worker" health={worker} />
        <StatusCard title="go-judge sandbox" health={sandbox} />
        <StatusCard title="Judge queue" health={health} />
      </div>

      <StatGroup title="Now">
        <Stat label="Waiting for judging" value={queue.waiting} />
        <Stat label="Judging" value={queue.judging} />
        <Stat label="Waiting for restart" value={queue.retrying} />
        <Stat label="Longest wait" value={queue.waiting ? duration(queue.oldestWait) : "—"} />
      </StatGroup>

      <StatGroup title="過去 24 小時" note="不含參考解驗證">
        <Stat label="完成 Judge" value={day.total} detail={`最近 1 小時 ${day.lastHour}`} />
        <Stat label="系統錯誤（SE）" value={day.systemErrors} alert={day.systemErrors > 0} />
        <Stat label="提交到出結果（中位數）" value={duration(day.median)} />
        <Stat label="提交到出結果（95%）" value={duration(day.p95)} />
      </StatGroup>

      {verdicts.length > 0 && (
        <ul aria-label="過去 24 小時的結果" className="-mt-3 flex flex-wrap gap-2 text-xs">
          {verdicts
            .toSorted((a, b) => b.n - a.n)
            .map((v) => (
              <li key={v.verdict} className={`rounded px-1.5 py-0.5 tabular-nums ${verdictInfo[v.verdict].className}`}>
                {v.verdict} {v.n}
              </li>
            ))}
        </ul>
      )}

      <Section title="佇列" note={hasMore ? `只列最早的 ${active.length} 筆` : undefined}>
        {active.length === 0 ? (
          <Empty>佇列是空的。</Empty>
        ) : (
          <Table head={["#", "類型", "題目", "狀態", "已經過", "次數"]}>
            {active.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-2 tabular-nums">
                  <RunLink run={s} />
                </td>
                <td className="px-4 py-2 whitespace-nowrap">{kindOf(s)}</td>
                <td className="px-4 py-2">{s.problemTitle}</td>
                <td className="px-4 py-2 whitespace-nowrap">
                  {s.verdict === "JUDGING"
                    ? "Judge 中"
                    : s.retryIn !== null && s.retryIn > 0
                      ? `${Math.ceil(s.retryIn)} 秒後重試`
                      : "等待中"}
                </td>
                <td className="px-4 py-2 tabular-nums whitespace-nowrap">{duration(s.waited)}</td>
                <td className="px-4 py-2 tabular-nums">{s.attempts}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title="最近 7 天的系統錯誤" note="最多 20 筆，含參考解驗證">
        {errors.length === 0 ? (
          <Empty>沒有系統錯誤。</Empty>
        ) : (
          <Table head={["#", "類型", "題目", "時間", "原因"]}>
            {errors.map((s) => (
              <tr key={s.id} className="align-top">
                <td className="px-4 py-2 tabular-nums">
                  <RunLink run={s} />
                </td>
                <td className="px-4 py-2 whitespace-nowrap">{kindOf(s)}</td>
                <td className="px-4 py-2">{s.problemTitle}</td>
                <td className="px-4 py-2 tabular-nums whitespace-nowrap">
                  {s.judgedAt ? dateTime.format(s.judgedAt) : "—"}
                </td>
                <td className="min-w-48 px-4 py-2 break-words text-zinc-500">{s.message ?? "—"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}

type Run = Pick<Monitor["active"][number], "ref" | "problemId" | "assignmentId" | "isCheck">;

const kindOf = (run: Run) => (run.isCheck ? "驗證" : run.assignmentId ? "提交" : "練習");

function RunLink({ run }: { run: Run }) {
  // A check only shows in its problem's workbench.
  const href = run.isCheck ? `/dashboard/problems/${run.problemId}` : `/submissions/${run.ref}`;
  return (
    <Link href={href} className="font-mono underline-offset-4 hover:underline">
      {formatRef(run.ref)}
    </Link>
  );
}

const stateStyles = {
  ok: { dot: "bg-green-500", border: "border-zinc-200 dark:border-zinc-800" },
  down: { dot: "bg-red-500", border: "border-red-300 dark:border-red-900" },
  unknown: { dot: "bg-amber-500", border: "border-amber-300 dark:border-amber-900" },
};

function StatusCard({ title, health }: { title: string; health: Monitor["worker"] }) {
  const style = stateStyles[health.state];
  return (
    <div data-state={health.state} className={`flex flex-col gap-1 rounded-xl border p-4 ${style.border}`}>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">{title}</p>
      <p className="flex items-center gap-2 text-lg font-semibold">
        <span aria-hidden className={`size-2.5 rounded-full ${style.dot}`} />
        {health.text}
      </p>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{health.detail}</p>
    </div>
  );
}

function StatGroup({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <Section title={title} note={note}>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-800">
        {children}
      </dl>
    </Section>
  );
}

function Stat({ label, value, detail, alert }: { label: string; value: ReactNode; detail?: string; alert?: boolean }) {
  return (
    <div className="flex flex-col gap-1 bg-white p-4 dark:bg-zinc-950">
      <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className={`text-xl font-semibold tabular-nums ${alert ? "text-red-600 dark:text-red-400" : ""}`}>{value}</dd>
      {detail && <dd className="text-xs tabular-nums text-zinc-500">{detail}</dd>}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">
        {title}
        {note && <span className="ml-2 text-xs font-normal text-zinc-500">{note}</span>}
      </h3>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
      {children}
    </p>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
      <table className="w-full text-left text-sm">
        <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-4 py-2 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">{children}</tbody>
      </table>
    </div>
  );
}
