import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { problems, submissions, users, type Verdict } from "@/db/schema";
import { getSettings } from "@/lib/settings";
import { sharedNetworks } from "@/lib/shared-networks";
import { SUSPICIOUS_WORDS, suspiciousCalls } from "@/lib/suspicious-calls";

/** A submission that is due and still waiting this long, with none being judged, means nobody takes them. */
const STALLED_AFTER_SECONDS = 30;
const CONGESTED_AFTER_SECONDS = 120;
const SANDBOX_TIMEOUT_MS = 2000;
const LIST_LIMIT = 20;
/** How far back the per-minute chart goes. */
export const TIMELINE_MINUTES = 60;
/** Exams starting this soon are listed too: the time to check everything works. */
const EXAM_SOON_MINUTES = 60;

/** Suspicious submissions go back this far: long enough for an exam. */
export const SUSPICIOUS_HOURS = 3;
/** The latest of each student that are looked at: one who sends it again and again can't crowd out the others. */
export const SUSPICIOUS_PER_STUDENT = 10;
const SUSPICIOUS_STUDENTS = 100;
const SUSPICIOUS_ROWS = SUSPICIOUS_STUDENTS * SUSPICIOUS_PER_STUDENT;

/** down: nothing gets judged. warn: judged, but slowly. unknown: can't tell from here. */
export type HealthState = "ok" | "warn" | "down" | "unknown";
/** `fix`: what to do, for whoever looks at the page while it's red (commands on the server). */
type Health = { state: HealthState; text: string; detail: string; fix?: { say: string; run?: string }[] };

/** Where install.sh puts it; docs/deploy/operations.md. */
const COMPOSE = "cd /opt/caat-oj";

/**
 * A worker doesn't register anywhere, but each process holds one connection whose
 * last statement stays `LISTEN "submissions"` (worker/src/main.rs, listen()). When
 * sqlx reconnects it by itself (after the database restarts), it sends the same with
 * a semicolon: `LISTEN "submissions";`.
 */
async function workerHealth(): Promise<Health> {
  const { rows } = await db.execute<{ listeners: number; hidden: number }>(sql`
    SELECT count(*) FILTER (WHERE query IN ('LISTEN "submissions"', 'LISTEN "submissions";'))::int AS listeners,
           count(*) FILTER (WHERE query = '<insufficient privilege>')::int AS hidden
    FROM pg_stat_activity WHERE datname = current_database()`);
  const { listeners, hidden } = rows[0];
  if (listeners > 0) return { state: "ok", text: "已連線", detail: `${listeners} 個 worker 連著資料庫` };
  if (hidden > 0) {
    return {
      state: "unknown",
      text: "無法判斷",
      detail: "網站的資料庫帳號看不到其他連線",
      fix: [{ say: "給網站的資料庫帳號 pg_monitor 權限（見 docs/guide/monitor.md）" }],
    };
  }
  return {
    state: "down",
    text: "未連線",
    detail: "沒有 worker 連著資料庫，提交會一直等待",
    fix: [
      { say: "在主機上啟動 worker", run: `${COMPOSE} && sudo docker compose up -d worker` },
      { say: "仍然紅燈，看它的紀錄", run: "sudo docker compose logs --tail 50 worker" },
    ],
  };
}

async function sandboxHealth(): Promise<Health> {
  const { go_judge_url: base } = await getSettings();
  if (!base) {
    return { state: "unknown", text: "未設定", detail: "網站沒有 go-judge 網址", fix: [{ say: "在部署設定填 GO_JUDGE_URL（見 docs/deploy/install.md）" }] };
  }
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
    return {
      state: "down",
      text: "沒有回應",
      detail: "網站伺服器連不上 go-judge",
      fix: [
        { say: "在主機上啟動 go-judge", run: `${COMPOSE} && sudo docker compose up -d go-judge` },
        { say: "仍然紅燈，看它的紀錄", run: "sudo docker compose logs --tail 50 go-judge" },
      ],
    };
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

/**
 * Per minute over the last TIMELINE_MINUTES: submissions sent (checks left out), and
 * how long those already judged took, submit to result (median). Minutes without any
 * are there too, as zeros. Only rows still queued or judged within the window can be
 * that recent: the WHERE says so, for the partial indexes and the one on judged_at.
 */
async function timeline() {
  const { rows } = await db.execute<{ t: number; submitted: number; median: number | null }>(sql`
    WITH recent AS (
      SELECT created_at, judged_at FROM submissions
      WHERE check_revision IS NULL
        AND created_at >= date_trunc('minute', now()) - make_interval(mins => ${TIMELINE_MINUTES - 1})
        AND (verdict = 'PENDING' OR verdict = 'JUDGING' OR judged_at >= now() - make_interval(mins => ${TIMELINE_MINUTES}))
    )
    SELECT (extract(epoch from m) * 1000)::float8 AS t,
           count(r.created_at)::int AS submitted,
           (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch from r.judged_at - r.created_at))
              FILTER (WHERE r.judged_at IS NOT NULL))::float8 AS median
    FROM generate_series(date_trunc('minute', now()) - make_interval(mins => ${TIMELINE_MINUTES - 1}), date_trunc('minute', now()), interval '1 minute') m
    LEFT JOIN recent r ON r.created_at >= m AND r.created_at < m + interval '1 minute'
    GROUP BY m ORDER BY m`);
  return rows;
}

/**
 * Exams on now, or starting within EXAM_SOON_MINUTES: how many of their students have
 * sent something, and what of theirs is still waiting.
 */
async function exams() {
  const { rows } = await db.execute<{
    id: number;
    courseId: number;
    courseName: string;
    title: string;
    startsIn: number;
    endsIn: number;
    students: number;
    submitters: number;
    submissions: number;
    waiting: number;
    judging: number;
    oldestWait: number;
  }>(sql`
    SELECT a.id, a.course_id AS "courseId", c.name_zh AS "courseName", a.title,
           extract(epoch from a.starts_at - now())::float8 AS "startsIn",
           extract(epoch from a.ends_at - now())::float8 AS "endsIn",
           (SELECT count(*) FROM course_members m WHERE m.course_id = a.course_id AND m.role = 'student')::int AS students,
           count(DISTINCT s.user_id) FILTER (WHERE m.role = 'student')::int AS submitters,
           count(s.id)::int AS submissions,
           count(s.id) FILTER (WHERE s.verdict = 'PENDING')::int AS waiting,
           count(s.id) FILTER (WHERE s.verdict = 'JUDGING')::int AS judging,
           coalesce(max(extract(epoch from now() - s.created_at)) FILTER (WHERE s.verdict = 'PENDING'), 0)::float8 AS "oldestWait"
    FROM assignments a
    JOIN courses c ON c.id = a.course_id
    LEFT JOIN submissions s ON s.assignment_id = a.id
    LEFT JOIN course_members m ON m.course_id = a.course_id AND m.user_id = s.user_id
    WHERE a.kind = 'exam' AND a.ends_at > now() AND a.starts_at <= now() + make_interval(mins => ${EXAM_SOON_MINUTES})
    GROUP BY a.id, c.id
    ORDER BY a.starts_at, a.id`);
  return rows;
}

/**
 * Students whose recent code uses what no solution needs (src/lib/suspicious-calls.ts): one
 * entry each, the latest such submission and how many of their last ones do. The regular
 * expression only narrows down what is read; suspiciousCalls() decides. The code stays here.
 * The conditions on verdict and judged_at are for the indexes, as in timeline().
 */
async function suspicious() {
  const { rows } = await db.execute<{
    ref: string;
    userId: number;
    account: string;
    problemTitle: string;
    assignmentTitle: string | null;
    language: string;
    code: string;
    verdict: Verdict;
    ago: number;
  }>(sql`
    SELECT s.ref, s.user_id AS "userId", u.account, p.title AS "problemTitle", a.title AS "assignmentTitle",
           s.language, s.code, s.verdict, extract(epoch from now() - s.created_at)::float8 AS ago
    FROM (
      SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY id DESC) AS nth
      FROM submissions
      WHERE check_revision IS NULL
        AND created_at >= now() - make_interval(hours => ${SUSPICIOUS_HOURS})
        AND (verdict = 'PENDING' OR verdict = 'JUDGING' OR judged_at >= now() - make_interval(hours => ${SUSPICIOUS_HOURS}))
        AND code ~ ${SUSPICIOUS_WORDS}
    ) recent
    JOIN submissions s ON s.id = recent.id
    JOIN users u ON u.id = s.user_id AND u.identity = 'student'
    JOIN problems p ON p.id = s.problem_id
    LEFT JOIN assignments a ON a.id = s.assignment_id
    WHERE recent.nth <= ${SUSPICIOUS_PER_STUDENT}
    ORDER BY s.id DESC LIMIT ${SUSPICIOUS_ROWS}`);
  const students = new Map<number, Omit<(typeof rows)[number], "code" | "language"> & { calls: string[]; count: number }>();
  for (const { code, language, ...row } of rows) {
    const calls = suspiciousCalls(code, language);
    if (calls.length === 0) continue;
    const seen = students.get(row.userId);
    if (seen) seen.count++;
    else students.set(row.userId, { ...row, calls, count: 1 });
  }
  return {
    students: [...students.values()].slice(0, SUSPICIOUS_STUDENTS),
    total: students.size,
    more: rows.length === SUSPICIOUS_ROWS, // older ones weren't read: there may be more students
  };
}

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

  const [worker, sandbox, [queue], [day], verdicts, active, errors, perMinute, examsNow, suspiciousNow] = await Promise.all([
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
    timeline(),
    exams(),
    suspicious(),
  ]);

  const inQueue = queue.waiting + queue.judging + queue.retrying;
  let health: Health = { state: "ok", text: "正常", detail: "目前沒有提交在排隊" };
  const stopped = worker.state === "down" || sandbox.state === "down";
  if (stopped) {
    // An empty queue isn't fine when nothing could judge what comes next.
    health = {
      state: "down",
      text: "停擺",
      detail: inQueue ? `${inQueue} 筆在等，但 Judge 跑不了` : "現在送出的提交不會被 Judge",
      fix: [{ say: "先處理 Judge worker 或 go-judge 的紅燈" }],
    };
  } else if (queue.leaseExpired > 0) {
    health = { state: "down", text: "Judge 中斷", detail: `${queue.leaseExpired} 筆的 worker 失去回應，會自動重排` };
  } else if (queue.oldestWait > STALLED_AFTER_SECONDS && queue.judging === 0) {
    health = {
      state: "down",
      text: "沒有在處理",
      detail: "有提交在等，但沒有任何一筆在 Judge",
      fix: [{ say: "在主機上重新啟動 worker", run: `${COMPOSE} && sudo docker compose restart worker` }],
    };
  } else if (queue.oldestWait > CONGESTED_AFTER_SECONDS) {
    health = { state: "warn", text: "壅塞", detail: "有提交等了超過 2 分鐘，會變慢但仍在前進" };
  } else if (inQueue > 0) {
    health = { state: "ok", text: "處理中", detail: "佇列正常前進" };
  }

  return {
    worker,
    sandbox,
    health,
    overall: overall([
      ["Judge worker", worker],
      ["go-judge", sandbox],
      // Its 停擺 only repeats why: those two say it.
      ...(stopped ? [] : ([["Judge queue", health]] as [string, Health][])),
    ]),
    queue,
    day,
    verdicts,
    active,
    errors,
    hasMore: active.length === LIST_LIMIT,
    perMinute,
    exams: examsNow,
    suspicious: suspiciousNow,
  };
}

export type Monitor = Awaited<ReturnType<typeof getMonitor>>;

const severity: Record<HealthState, number> = { ok: 0, unknown: 1, warn: 2, down: 3 };

/** The one line at the top: can submissions be judged right now, and if not, which part says why. */
function overall(parts: [name: string, health: Health][]): { state: HealthState; text: string } {
  const worst = parts.reduce((a, b) => (severity[b[1].state] > severity[a[1].state] ? b : a))[1].state;
  const named = (state: HealthState) => parts.filter(([, h]) => h.state === state).map(([name, h]) => `${name} ${h.text}`);
  switch (worst) {
    case "ok":
      return { state: "ok", text: "可以 Judge：worker、go-judge 與佇列都正常" };
    case "unknown":
      return { state: "unknown", text: `無法完整確認：${named("unknown").join("、")}` };
    case "warn":
      return { state: "warn", text: `可以 Judge，但比較慢：${named("warn").join("、")}` };
    case "down":
      return { state: "down", text: `目前無法 Judge：${named("down").join("、")}` };
  }
}

/**
 * The IPs many accounts use at once (src/lib/shared-networks.ts), with those accounts by
 * name, in order. An account deleted since it was seen is left out.
 */
export async function getSharedNetworks(): Promise<{ ip: string; accounts: string[] }[]> {
  const shared = sharedNetworks();
  const ids = [...new Set(shared.flatMap((n) => n.userIds))];
  if (ids.length === 0) return [];
  const rows = await db.select({ id: users.id, account: users.account }).from(users).where(inArray(users.id, ids));
  const names = new Map(rows.map((r) => [r.id, r.account]));
  return shared.map((n) => ({
    ip: n.ip,
    accounts: n.userIds.flatMap((id) => names.get(id) ?? []).sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
  }));
}
