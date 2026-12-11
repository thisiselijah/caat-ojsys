import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { problems, submissions, type Verdict } from "@/db/schema";
import { getSettings } from "@/lib/settings";

/** A submission that is due and still waiting this long, with none being judged, means nobody takes them. */
const STALLED_AFTER_SECONDS = 30;
const CONGESTED_AFTER_SECONDS = 120;
const SANDBOX_TIMEOUT_MS = 2000;
const LIST_LIMIT = 20;

type Health = { state: "ok" | "down" | "unknown"; text: string; detail: string };

/**
 * A worker doesn't register anywhere, but each process holds one connection whose
 * last statement stays `LISTEN "submissions"` (worker/src/main.rs, listen()).
 */
async function workerHealth(): Promise<Health> {
  const { rows } = await db.execute<{ listeners: number; hidden: number }>(sql`
    SELECT count(*) FILTER (WHERE query = 'LISTEN "submissions"')::int AS listeners,
           count(*) FILTER (WHERE query = '<insufficient privilege>')::int AS hidden
    FROM pg_stat_activity WHERE datname = current_database()`);
  const { listeners, hidden } = rows[0];
  if (listeners > 0) return { state: "ok", text: "已連線", detail: `${listeners} 個 worker 連著資料庫` };
  if (hidden > 0) return { state: "unknown", text: "無法判斷", detail: "網站的資料庫帳號需要 pg_monitor 權限" };
  return { state: "down", text: "未連線", detail: "沒有 worker 連著資料庫，提交會一直等待" };
}

async function sandboxHealth(): Promise<Health> {
  const { go_judge_url: base } = await getSettings();
  if (!base) return { state: "unknown", text: "未設定", detail: "網站沒有 go-judge 網址" };
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/version`, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(SANDBOX_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { buildVersion } = (await res.json()) as { buildVersion?: unknown };
    if (typeof buildVersion !== "string") throw new Error("not go-judge");
    return { state: "ok", text: "有回應", detail: `${buildVersion.slice(0, 32)}，由網站伺服器連線` };
  } catch {
    // The URL and the error stay out: they are for 系統設定 and the server log.
    return { state: "down", text: "沒有回應", detail: "網站伺服器連不上 go-judge" };
  }
}

const listColumns = {
  id: submissions.id,
  ref: submissions.ref,
  problemId: submissions.problemId,
  problemTitle: problems.title,
  assignmentId: submissions.assignmentId,
  isCheck: sql<boolean>`${submissions.checkRevision} IS NOT NULL`,
};

export async function getMonitor() {
  const waiting = sql`${submissions.verdict} = 'PENDING'`;
  const judging = sql`${submissions.verdict} = 'JUDGING'`;
  const due = sql`(${waiting} AND (${submissions.nextAttemptAt} IS NULL OR ${submissions.nextAttemptAt} <= now()))`;
  // In two halves so that each uses its partial index.
  const queued = sql`(${waiting} OR ${judging})`;
  const finishedIn24h = and(
    isNull(submissions.checkRevision),
    sql`${submissions.judgedAt} > now() - interval '24 hours'`,
  );

  const [worker, sandbox, [queue], [day], verdicts, active, errors] = await Promise.all([
    workerHealth(),
    sandboxHealth(),
    db
      .select({
        now: sql<number>`(extract(epoch from now()) * 1000)::float8`,
        waiting: sql<number>`count(*) filter (where ${due})::int`,
        retrying: sql<number>`count(*) filter (where ${waiting} and not ${due})::int`,
        judging: sql<number>`count(*) filter (where ${judging})::int`,
        leaseExpired: sql<number>`count(*) filter (where ${judging} and (${submissions.leaseExpiresAt} is null or ${submissions.leaseExpiresAt} < now()))::int`,
        oldestWait: sql<number>`coalesce(max(extract(epoch from now() - greatest(${submissions.createdAt}, ${submissions.nextAttemptAt}))) filter (where ${due}), 0)::float8`,
      })
      .from(submissions)
      .where(queued),
    db
      .select({
        total: sql<number>`count(*)::int`,
        lastHour: sql<number>`count(*) filter (where ${submissions.judgedAt} > now() - interval '1 hour')::int`,
        systemErrors: sql<number>`count(*) filter (where ${submissions.verdict} = 'SE')::int`,
        median: sql<number | null>`(percentile_cont(0.5) within group (order by extract(epoch from ${submissions.judgedAt} - ${submissions.createdAt})))::float8`,
        p95: sql<number | null>`(percentile_cont(0.95) within group (order by extract(epoch from ${submissions.judgedAt} - ${submissions.createdAt})))::float8`,
      })
      .from(submissions)
      .where(finishedIn24h),
    db
      .select({ verdict: submissions.verdict, n: count() })
      .from(submissions)
      .where(and(finishedIn24h, isNotNull(submissions.judgedAt)))
      .groupBy(submissions.verdict),
    db
      .select({
        ...listColumns,
        verdict: submissions.verdict,
        attempts: submissions.attempts,
        waited: sql<number>`extract(epoch from now() - ${submissions.createdAt})::float8`,
        retryIn: sql<number | null>`extract(epoch from ${submissions.nextAttemptAt} - now())::float8`,
      })
      .from(submissions)
      .innerJoin(problems, eq(problems.id, submissions.problemId))
      .where(queued)
      .orderBy(asc(submissions.id))
      .limit(LIST_LIMIT),
    db
      .select({ ...listColumns, judgedAt: submissions.judgedAt, message: sql<string | null>`left(${submissions.message}, 300)` })
      .from(submissions)
      .innerJoin(problems, eq(problems.id, submissions.problemId))
      .where(
        and(
          inArray(submissions.verdict, ["SE"] satisfies Verdict[]),
          sql`${submissions.judgedAt} > now() - interval '7 days'`,
        ),
      )
      .orderBy(desc(submissions.judgedAt))
      .limit(LIST_LIMIT),
  ]);

  let health: Health = { state: "ok", text: "正常", detail: "沒有積壓" };
  if (queue.leaseExpired > 0) {
    health = { state: "down", text: "Judge 中斷", detail: `${queue.leaseExpired} 筆的 worker 失去回應，會自動重排` };
  } else if (queue.oldestWait > STALLED_AFTER_SECONDS && queue.judging === 0) {
    health = { state: "down", text: "沒有在處理", detail: "有提交在等，但沒有任何一筆在 Judge" };
  } else if (queue.oldestWait > CONGESTED_AFTER_SECONDS) {
    health = { state: "down", text: "壅塞", detail: "等待超過 2 分鐘" };
  } else if (queue.waiting + queue.judging + queue.retrying > 0) {
    health = { state: "ok", text: "處理中", detail: "佇列正常前進" };
  }

  return { worker, sandbox, health, queue, day, verdicts, active, errors, hasMore: active.length === LIST_LIMIT };
}

export type Monitor = Awaited<ReturnType<typeof getMonitor>>;
