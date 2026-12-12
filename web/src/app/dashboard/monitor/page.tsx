import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { isDatabaseUnavailable } from "@/db/errors";
import { requireTeacher } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { verdictInfo } from "@/lib/verdicts";
import { getMonitor, type HealthState, type Monitor, TIMELINE_MINUTES } from "./data";
import { MonitorRefresh } from "./monitor-refresh";
import { UsageChart } from "./usage-chart";
import { formatRef } from "@/lib/submission-ref";

export const metadata: Metadata = { title: "系統監控 | CAAT OJ" };

export default function MonitorPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <MonitorView />
    </Suspense>
  );
}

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
  let monitor: Monitor;
  try {
    await requireTeacher();
    monitor = await getMonitor();
  } catch (err) {
    // The database is down: say so here, the page that is open when it matters, and
    // keep refreshing. Who is looking can't be checked now; this shows nothing but that.
    if (isDatabaseUnavailable(err) && (await getSession())) return <DatabaseDown />;
    throw err;
  }
  const { worker, sandbox, health, overall, queue, day, verdicts, active, errors, hasMore, perMinute, exams } = monitor;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-medium">系統監控</h2>
        <MonitorRefresh serverNow={queue.now} />
      </div>

      <p
        role={overall.state === "ok" ? "status" : "alert"}
        data-overall={overall.state}
        className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 font-medium ${stateStyles[overall.state].banner}`}
      >
        <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${stateStyles[overall.state].dot}`} />
        {overall.text}
      </p>

      {exams.length > 0 && (
        <Section title="考試" note="進行中，以及 1 小時內開始的">
          <div className="grid gap-3 md:grid-cols-2">
            {exams.map((e) => (
              <ExamCard key={e.id} exam={e} />
            ))}
          </div>
        </Section>
      )}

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

      <Section title={`最近 ${TIMELINE_MINUTES} 分鐘`} note="不含參考解驗證">
        <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <UsageChart minutes={perMinute} />
        </div>
      </Section>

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

function DatabaseDown() {
  return (
    <div className="flex flex-col gap-6" data-database="down">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-medium">系統監控</h2>
        <MonitorRefresh serverNow={null} />
      </div>
      <p role="alert" data-overall="down" className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 font-medium ${stateStyles.down.banner}`}>
        <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${stateStyles.down.dot}`} />
        目前無法 Judge：資料庫無法連線
      </p>
      <StatusCard
        title="資料庫"
        health={{
          state: "down",
          text: "無法連線",
          detail:
            "網站的其他頁面也無法載入，會在資料庫恢復後自己回來。已送出的提交和成績都在資料庫裡，不會遺失；學生這段時間按的提交存在學生的電腦上，恢復後會自動送出。評到一半的提交，結果會在恢復後寫回。",
          fix: [
            { say: "在主機上確認資料庫有在執行，沒有的話啟動它：", run: "cd /opt/caat-oj && sudo docker compose up -d db" },
            { say: "還是不行，看資料庫的 log：", run: "cd /opt/caat-oj && sudo docker compose logs --tail 50 db" },
          ],
        }}
      />
    </div>
  );
}

function RunLink({ run }: { run: Run }) {
  // A check only shows in its problem's workbench.
  const href = run.isCheck ? `/dashboard/problems/${run.problemId}` : `/submissions/${run.ref}`;
  return (
    <Link href={href} className="font-mono underline-offset-4 hover:underline">
      {formatRef(run.ref)}
    </Link>
  );
}

/** Red: nothing gets judged. Amber: slow. Grey: can't tell from here. Each with its words, never color alone. */
const stateStyles: Record<HealthState, { dot: string; border: string; banner: string }> = {
  ok: {
    dot: "bg-success-solid",
    border: "border-zinc-200 dark:border-zinc-800",
    banner: "border-success-line bg-success-soft text-success-strong",
  },
  warn: {
    dot: "bg-warning-solid",
    border: "border-warning-line",
    banner: "border-warning-line bg-warning-soft text-warning-strong",
  },
  down: {
    dot: "bg-danger-solid",
    border: "border-danger-line",
    banner: "border-danger-line bg-danger-soft text-danger-strong",
  },
  unknown: {
    dot: "bg-zinc-400",
    border: "border-zinc-300 dark:border-zinc-700",
    banner: "border-zinc-300 bg-zinc-50 text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200",
  },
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
      {health.fix && (
        <ol className="mt-2 flex flex-col gap-2 border-t border-zinc-200 pt-2 text-xs dark:border-zinc-800">
          {health.fix.map((step) => (
            <li key={step.say} className="flex flex-col gap-1">
              <span className="text-zinc-700 dark:text-zinc-300">{step.say}</span>
              {step.run && (
                <code className="rounded bg-zinc-100 px-1.5 py-1 font-mono break-words select-all dark:bg-zinc-800">
                  {step.run}
                </code>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const minutes = (s: number) => `${Math.max(1, Math.ceil(s / 60))} 分`;

function ExamCard({ exam: e }: { exam: Monitor["exams"][number] }) {
  const started = e.startsIn <= 0;
  const slow = e.waiting > 0 && e.oldestWait > 120;
  const share = e.students > 0 ? Math.min(e.submitters / e.students, 1) : 0;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Link
          href={`/dashboard/courses/${e.courseId}/assignments/${e.id}/submissions`}
          className="font-medium underline-offset-4 hover:underline"
        >
          {e.courseName} · {e.title}
        </Link>
        <span className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
          {started ? `進行中，剩 ${minutes(e.endsIn)}` : `${minutes(e.startsIn)}後開始`}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400">
          <span>交過程式的學生</span>
          <span className="tabular-nums">
            {e.submitters}／{e.students} 人
          </span>
        </div>
        {/* A meter: the track a lighter step of the fill's own hue. */}
        <div
          role="meter"
          aria-label="交過程式的學生"
          aria-valuemin={0}
          aria-valuemax={e.students}
          aria-valuenow={e.submitters}
          className="h-2 overflow-hidden rounded-full bg-sky-100 dark:bg-sky-950"
        >
          <div className="h-full rounded-full bg-sky-600 dark:bg-sky-400" style={{ width: `${share * 100}%` }} />
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <dt className="text-zinc-500 dark:text-zinc-400">提交</dt>
          <dd className="text-base font-semibold">{e.submissions}</dd>
        </div>
        <div>
          <dt className="text-zinc-500 dark:text-zinc-400">等待／Judge 中</dt>
          <dd className="text-base font-semibold">
            {e.waiting}／{e.judging}
          </dd>
        </div>
        <div>
          <dt className="text-zinc-500 dark:text-zinc-400">最久等待</dt>
          <dd className={`text-base font-semibold ${slow ? "text-warning" : ""}`}>
            {e.waiting ? duration(e.oldestWait) : "—"}
            {slow && <span className="ml-1 text-xs font-normal">偏慢</span>}
          </dd>
        </div>
      </dl>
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
    <div className="flex flex-col gap-1 bg-background p-4 dark:bg-zinc-950">
      <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className={`text-xl font-semibold tabular-nums ${alert ? "text-danger" : ""}`}>{value}</dd>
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
