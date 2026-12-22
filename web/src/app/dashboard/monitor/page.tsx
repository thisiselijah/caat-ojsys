import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { poolStats } from "@/db";
import { isDatabaseUnavailable } from "@/db/errors";
import { databaseState } from "@/db/health";
import { requireTeacher } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { SHARED_MIN_ACCOUNTS, SHARED_WINDOW_MINUTES } from "@/lib/shared-networks";
import { getMonitor, getSharedNetworks, type HealthState, type Monitor, SUSPICIOUS_HOURS, SUSPICIOUS_PER_STUDENT, TIMELINE_MINUTES } from "./data";
import { MonitorRefresh } from "./monitor-refresh";
import { UsageChart } from "./usage-chart";
import { VerdictGrid } from "./verdict-grid";
import { VerdictBadge } from "@/app/(app)/verdict-badge";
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
  let shared: Awaited<ReturnType<typeof getSharedNetworks>>;
  try {
    await requireTeacher();
    [monitor, shared] = await Promise.all([getMonitor(), getSharedNetworks()]);
  } catch (err) {
    // The database is down: say so here, the page that is open when it matters, and
    // keep refreshing. Who is looking can't be checked now; this shows nothing but that.
    if (isDatabaseUnavailable(err) && (await getSession())) return <DatabaseDown busy={(await databaseState()) !== "down"} />;
    throw err;
  }
  const { worker, sandbox, health, overall, queue, day, verdicts, active, errors, hasMore, perMinute, exams, suspicious } = monitor;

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

      {exams.length > 0 ? (
        <Section title="考試" note="進行中，以及 1 小時內開始的">
          <div className="grid gap-3 md:grid-cols-2">
            {exams.map((e) => (
              <ExamCard key={e.id} exam={e} />
            ))}
            <SuspiciousCard {...suspicious} />
          </div>
        </Section>
      ) : (
        suspicious.total > 0 && <SuspiciousCard {...suspicious} />
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatusCard title="Judge worker" health={worker} />
        <StatusCard title="go-judge sandbox" health={sandbox} />
        <StatusCard title="Judge queue" health={health} />
      </div>

      <Section title="Now">
        <StatCards>
          <Stat label="Waiting for judging" value={queue.waiting} />
          <Stat label="Judging" value={queue.judging} />
          <Stat label="Waiting for restart" value={queue.retrying} />
          <Stat label="Longest wait" value={queue.waiting ? duration(queue.oldestWait) : "—"} />
        </StatCards>
      </Section>

      <Section title={`最近 ${TIMELINE_MINUTES} 分鐘`} note="不含參考解驗證">
        <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <UsageChart minutes={perMinute} />
        </div>
      </Section>

      <Section title="過去 24 小時" note="不含參考解驗證">
        {/* Wide: the four numbers 2×2 beside the verdicts; narrower, one above the other. */}
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
          <StatCards wide={false}>
            <Stat label="完成 Judge" value={day.total} detail={`最近 1 小時 ${day.lastHour}`} />
            <Stat label="系統錯誤（SE）" value={day.systemErrors} alert={day.systemErrors > 0} />
            <Stat label="提交到出結果（中位數）" value={duration(day.median)} />
            <Stat label="最慢的 5% 等超過" value={duration(day.p95)} />
          </StatCards>
          {verdicts.length > 0 ? <VerdictGrid verdicts={verdicts} /> : <Empty>過去 24 小時沒有完成的 Judge。</Empty>}
        </div>
      </Section>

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

      <Section title="共用網路" note={`最近 ${SHARED_WINDOW_MINUTES} 分鐘，${SHARED_MIN_ACCOUNTS} 個帳號以上從同一個 IP 連線`}>
        {shared.length === 0 ? (
          <Empty>沒有。</Empty>
        ) : (
          <>
            <Table head={["IP", "帳號數", "帳號"]}>
              {shared.map((n) => (
                <tr key={n.ip} className="align-top">
                  <td className="px-4 py-2 font-mono">{n.ip}</td>
                  <td className="px-4 py-2 tabular-nums">{n.accounts.length}</td>
                  <td className="px-4 py-2">
                    <SharedAccounts accounts={n.accounts} />
                  </td>
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
              通常是教室或學校的 NAT：大家用同一個對外 IP。流量依帳號限制，彼此不影響；設考試的 IP 限制時，這個 IP 就是全班的。
            </p>
          </>
        )}
      </Section>
    </div>
  );
}

type Run = Pick<Monitor["active"][number], "ref" | "problemId" | "assignmentId" | "isCheck">;

const kindOf = (run: Run) => (run.isCheck ? "驗證" : run.assignmentId ? "提交" : "練習");

function DatabaseDown({ busy }: { busy: boolean }) {
  if (busy) {
    const pool = poolStats();
    return (
      <div className="flex flex-col gap-6" data-database="busy">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="font-medium">系統監控</h2>
          <MonitorRefresh serverNow={null} />
        </div>
        <StatusCard
          title="網站的資料庫連線"
          health={{
            state: "warn",
            text: "全部在使用中",
            detail: `資料庫有回應，但網站的 ${pool.max} 條連線都在忙，${pool.waiting} 個請求在排隊，等太久的會失敗並自動重試。提交和成績不會遺失。`,
            fix: [
              { say: "持續發生的話，在 web/.env.local 調高 DATABASE_POOL_MAX（見開發文件的「資料庫連線」），再重新啟動網站：", run: "sudo systemctl restart caat-oj" },
            ],
          }}
        />
      </div>
    );
  }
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

/** As tall as the exam's card beside it, whatever it holds: the list scrolls inside. */
function SuspiciousCard({ students, total, more }: Monitor["suspicious"]) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="font-medium" title="自動檢查：程式碼裡有解題用不到的呼叫（等待、開新程式、連網路、干擾其他程式、讀系統檔案）。不影響結果與成績，也不代表有惡意，請點進去看程式碼">
          可疑的提交
          {total > 0 && <span className="ml-2 text-sm text-warning tabular-nums">{`${total} 人${more ? "以上" : ""}`}</span>}
        </p>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          {more || total > students.length ? `只列最新的 ${students.length} 人` : `最近 ${SUSPICIOUS_HOURS} 小時`}
        </span>
      </div>
      {total === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">沒有。</p>
      ) : (
        <ul className="min-h-24 flex-1 basis-0 overflow-y-auto text-xs">
          {students.map((s) => (
            <li key={s.userId}>
              <Link href={`/submissions/${s.ref}`} className="group flex items-center gap-3 py-1">
                <span className="text-sm tabular-nums underline-offset-4 group-hover:underline">{s.account}</span>
                <span className="min-w-0 flex-1 truncate" title={`${s.assignmentTitle ?? "練習"} · ${s.problemTitle}`}>
                  <span className="text-warning">使用 {s.calls.join("、")}</span>
                  <span className="ml-2 text-zinc-500 dark:text-zinc-400">{s.problemTitle}</span>
                </span>
                {s.count > 1 && <span className="shrink-0 text-zinc-500 tabular-nums dark:text-zinc-400">{`${s.count} 筆${s.count >= SUSPICIOUS_PER_STUDENT ? "以上" : ""}`}</span>}
                <VerdictBadge verdict={s.verdict} />
                <span className="w-16 shrink-0 text-right text-zinc-500 tabular-nums dark:text-zinc-400">{ago(s.ago)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const ago = (s: number) =>
  s < 60 ? `${Math.max(0, Math.round(s))} 秒前` : s < 3600 ? `${Math.floor(s / 60)} 分前` : `${Math.floor(s / 3600)} 小時前`;

function StatCards({ wide = true, children }: { wide?: boolean; children: ReactNode }) {
  // Four cards, 2×2 on a phone and in a row otherwise; not wide: 2×2 again on a wide screen.
  return (
    <dl
      className={`grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-800 ${wide ? "" : "lg:grid-cols-2"}`}
    >
      {children}
    </dl>
  );
}

function Stat({
  label,
  value,
  detail,
  alert,
}: {
  label: string;
  value: ReactNode;
  detail?: string;
  alert?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 bg-background p-4 dark:bg-zinc-950">
      <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className={`text-xl font-semibold tabular-nums ${alert ? "text-danger" : ""}`}>{value}</dd>
      {/* Every card keeps the detail's line, so all of them are one height. */}
      <dd aria-hidden={!detail} className="min-h-4 text-xs tabular-nums text-zinc-500">
        {detail}
      </dd>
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

/** A whole class can share one IP: the first few, the rest behind a toggle. */
const SHARED_SHOWN = 8;
function SharedAccounts({ accounts }: { accounts: string[] }) {
  const list = (names: string[]) => <span className="font-mono text-xs leading-6">{names.join("、")}</span>;
  if (accounts.length <= SHARED_SHOWN) return list(accounts);
  return (
    <details className="group">
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        {list(accounts.slice(0, SHARED_SHOWN))}
        <span className="ml-2 text-xs text-zinc-500 underline-offset-4 hover:underline group-open:hidden dark:text-zinc-400">
          另外 {accounts.length - SHARED_SHOWN} 個
        </span>
      </summary>
      {list(accounts.slice(SHARED_SHOWN))}
    </details>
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
