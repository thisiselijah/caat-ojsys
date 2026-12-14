// The load test behind scripts/loadtest.sh: can this server, as it is set up, take a
// class at once? On the server, as the app user, in web/:
//   node --env-file=.env.local --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/loadtest.ts [options]
//
// It makes a course, a problem (or uses --problems) and N students, all removed at the
// end (on Ctrl+C or an error too), and runs e2e/load/rush.mjs through Nginx from this
// machine: one IP, like a classroom behind NAT. Meanwhile it samples the CPU, memory,
// database connections and the judging queue. Then each check below is ✓ or ✗, and the
// exit status says whether the server copes: 0 yes, 1 no, 2 the test itself failed.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import { isIP } from "node:net";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { Pool } from "pg";
import { hashPassword } from "../src/lib/password.ts";

// Everything the test makes is found again by these, so a run that was cut short is
// cleaned up by the next one.
const PREFIX = "loadtest-";
const COURSE = "效能測試（結束後自動刪除）";
const PROBLEM = "效能測試 A+B（結束後自動刪除）";

// What "copes" means. A page that takes longer than this, students feel it.
const LIMITS = {
  loginP95: 10_000, // signing in, everyone at once at the start of class
  pageP95: 2_000, // pages and the result polling
  answerP99: 5_000, // pressing 提交 until the page says it was received
  drain: 5 * 60_000, // after the rush, the queue is empty within this
};

const USAGE = `用法：scripts/loadtest.sh [選項]
  --students N      同時幾個學生（預設：最大一門課的學生數，沒有課程時 100）
  --minutes M       持續幾分鐘（預設 3）
  --problems ID,…   用題庫裡的題目和它的參考解（預設：建一題 A+B）
  --pace A-B        每個學生每隔幾秒按一次提交（預設 20-60）
  --max-wait S      送出到看見結果，95% 要在幾秒內（預設 120）
  --yes             不要問，直接開始`;

const { values: opt } = parseArgs({
  options: {
    students: { type: "string" },
    minutes: { type: "string", default: "3" },
    problems: { type: "string" },
    pace: { type: "string", default: "20-60" },
    "max-wait": { type: "string", default: "120" },
    yes: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});
if (opt.help) {
  console.log(USAGE);
  process.exit(0);
}

const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const info = (s: string) => console.log(bold(`==> ${s}`));
class Stop extends Error {}
const stop = (message: string): never => {
  throw new Stop(message);
};

const minutes = Number(opt.minutes);
const maxWait = Number(opt["max-wait"]) * 1000;
const WEB = path.resolve(import.meta.dirname, "..");

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "caat-loadtest-"));
let child: ReturnType<typeof spawn> | null = null;
let report = ""; // printed last, after the test data is gone

/** Removes everything a run makes, in one transaction: this one's, or one cut short before. */
async function cleanup(): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const ours = `select id from users where account like '${PREFIX}%'`;
    await client.query(`delete from submissions where user_id in (${ours})`);
    await client.query(`delete from login_throttles where key in (select 'user:' || id from users where account like '${PREFIX}%')`);
    const users = (await client.query(`delete from users where account like '${PREFIX}%'`)).rowCount ?? 0;
    const courses = (await client.query("delete from courses where name_zh = $1", [COURSE])).rowCount ?? 0;
    // Only ours, and only if nothing else uses it.
    await client.query(
      `delete from problems p where title = $1 and created_by is null
         and not exists (select 1 from submissions s where s.problem_id = p.id)
         and not exists (select 1 from assignment_problems ap where ap.problem_id = p.id)`,
      [PROBLEM],
    );
    await client.query("commit");
    return users + courses;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Removes the test data, prints the report and exits. Once: Ctrl+C and the students'
 * program stopping because of it both get here, and the second waits for the first
 * (it must not end the pool under the first one's transaction).
 */
let finishing: Promise<void> | null = null;
function finish(code: number): Promise<void> {
  finishing ??= (async () => {
    child?.kill("SIGTERM");
    try {
      info("刪除測試資料");
      await cleanup();
    } catch (err) {
      console.error(`刪除測試資料失敗：${(err as Error).message}\n下次執行 scripts/loadtest.sh 會再刪一次。`);
      code = 2;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    await pool.end().catch(() => {});
    if (report) console.log(report);
    process.exit(code);
  })();
  return finishing;
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (!finishing) console.log("\n中斷了。");
    void finish(130);
  });
}

/** GET through Nginx on this machine, as a student's browser would. */
function get(site: URL, pathname: string): Promise<number> {
  return new Promise((resolve) => {
    const req = https.get(
      {
        host: "127.0.0.1",
        port: Number(site.port || 443),
        servername: isIP(site.hostname) ? undefined : site.hostname,
        path: pathname,
        headers: { Host: site.host },
        rejectUnauthorized: false,
        timeout: 15_000,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(0));
  });
}

// ── Sampling the server ──
type Sample = { at: number; idle: number | null; memMb: number | null; queue: number; conns: number };
const sampled: Sample[] = [];
let lastCpu: number[] | null = null;
function cpuIdle(): number | null {
  try {
    const f = fs.readFileSync("/proc/stat", "utf8").split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
    const prev = lastCpu;
    lastCpu = f;
    if (!prev) return null;
    const d = f.map((x, i) => x - prev[i]);
    const total = d.reduce((a, b) => a + b, 0);
    return total > 0 ? ((d[3] + (d[4] ?? 0)) / total) * 100 : null; // idle + iowait
  } catch {
    return null; // not Linux
  }
}
function memUsedMb(): number | null {
  try {
    const m = Object.fromEntries(
      fs.readFileSync("/proc/meminfo", "utf8").split("\n").map((l) => [l.split(":")[0], parseInt(l.split(":")[1] ?? "0")]),
    );
    return Math.round((m.MemTotal - m.MemAvailable) / 1024);
  } catch {
    return Math.round((os.totalmem() - os.freemem()) / 1048576);
  }
}
async function sample() {
  const row = await one<{ queue: number; conns: number }>(
    `select (select count(*)::int from submissions s join users u on u.id = s.user_id
              where u.account like '${PREFIX}%' and s.verdict in ('PENDING', 'JUDGING')) as queue,
            (select count(*)::int from pg_stat_activity where datname = current_database()) as conns`,
  );
  sampled.push({ at: Date.now(), idle: cpuIdle(), memMb: memUsedMb(), queue: row.queue, conns: row.conns });
}

// ── The run ──
async function main() {
  if (!(minutes > 0 && minutes <= 60)) stop("--minutes 要在 0 到 60 之間");
  if (!(maxWait > 0)) stop("--max-wait 要是正數");
  const [paceMin, paceMax] = opt.pace.split("-").map(Number);
  if (!/^\d+-\d+$/.test(opt.pace) || paceMin > paceMax) stop("--pace 的格式是 A-B，例如 20-60");

  const leftover = await cleanup();
  if (leftover) info("刪掉上次沒刪完的測試資料");

  const site = new URL(
    (await one<{ value: string }>("select value from system_settings where key = 'app_url'"))?.value || process.env.APP_URL || "",
  );
  if (!site.host) stop("不知道網站的網址：web/.env.local 沒有 APP_URL，系統設定也沒有填「網站網址」");
  const health = await get(site, "/api/health");
  if (health !== 200) {
    stop(`從這台主機經過 Nginx 連 ${site.origin}/api/health 得到 ${health || "連線失敗"}：網站要先正常運作（scripts/deploy.sh）`);
  }

  // Not while it matters.
  const exams = await q<{ title: string }>("select title from assignments where kind = 'exam' and now() >= starts_at and now() < ends_at");
  if (exams.length) stop(`現在有考試進行中（${exams.map((e) => e.title).join("、")}）：考完再跑`);
  const recent = await one<{ n: number }>(
    `select count(*)::int as n from submissions s join users u on u.id = s.user_id
      where s.created_at > now() - interval '15 minutes' and u.account not like '${PREFIX}%'`,
  );

  const largest = await one<{ n: number | null }>(
    "select max(n)::int as n from (select count(*) as n from course_members where role = 'student' group by course_id) t",
  );
  const students = opt.students ? Number(opt.students) : largest?.n && largest.n >= 10 ? largest.n : 100;
  if (!(Number.isInteger(students) && students >= 1 && students <= 2000)) stop("--students 要是 1 到 2000 的整數");

  // The problems, and what the students send.
  type Program = { language: string; ok: string; wa?: string; ce: string };
  const programs: Record<string, Program> = {};
  let problemIds: number[] = [];
  let what = "A+B（C、C++、Python 混合；八成答對）";
  if (opt.problems) {
    problemIds = opt.problems.split(",").map((x) => Number(x.trim()));
    if (problemIds.some((id) => !Number.isInteger(id) || id <= 0)) stop("--problems 是逗號分隔的題號");
    const names: string[] = [];
    for (const id of problemIds) {
      const p = await one<{ title: string; mode: string; language: string | null; code: string | null }>(
        "select title, mode::text as mode, reference_language::text as language, reference_code as code from problems where id = $1",
        [id],
      );
      if (!p) stop(`找不到題目 #${id}`);
      let ref = p.mode === "program" && p.code ? { language: p.language!, code: p.code, starter: null as string | null } : null;
      if (p.mode === "function") {
        const langs = await q<{ language: string; code: string; starter: string }>(
          `select language::text as language, reference_code as code, starter_code as starter from problem_languages
            where problem_id = $1 and reference_code is not null
            order by case language when 'cpp' then 0 when 'c' then 1 else 2 end`,
          [id],
        );
        ref = langs[0] ?? null;
      }
      if (!ref) stop(`題目 #${id} 沒有參考解：先在題目的工作台填好並驗證`);
      const verified = await one<{ ok: boolean }>(
        `select exists (select 1 from submissions s join problems p on p.id = s.problem_id
           where s.problem_id = $1 and s.check_revision = p.judge_revision and s.verdict = 'AC' and s.score = 100
             and (p.mode = 'program' or s.language::text = $2)) as ok`,
        [id, ref!.language],
      );
      if (!verified.ok) stop(`題目 #${id} 的參考解還沒通過驗證：先在題目的工作台按「驗證」`);
      const broken = ref!.language === "python" ? "print(\n" : "int main( {\n";
      programs[id] = { language: ref!.language, ok: ref!.code, wa: ref!.starter ?? undefined, ce: broken };
      names.push(`#${id} ${p.title}`);
    }
    what = `${names.join("、")}（參考解${Object.values(programs).some((x) => x.wa) ? "、起始程式碼" : ""}、編譯錯誤混合）`;
  }

  console.log(`
這會在這台主機上：
  - 建立暫時的課程「${COURSE}」、${opt.problems ? "" : "一題 A+B、"}${students} 個學生帳號（${PREFIX}0001 起）
  - 讓他們從這台主機經過 Nginx 連 ${site.origin}（等於全班共用一個 IP）一起登入，
    ${minutes} 分鐘內每隔 ${opt.pace} 秒按一次提交，六成先按「測試」：${what}
  - 期間網站會變慢；結束後（包括按 Ctrl+C 或出錯時）刪除所有測試資料`);
  if (recent.n) console.log(`\n注意：最近 15 分鐘有 ${recent.n} 筆真正的提交，有人正在使用。`);
  if (!opt.yes) {
    if (!process.stdin.isTTY) stop("要確認才能開始：加 --yes");
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question("\n開始嗎？[y/N] ");
    rl.close();
    if (!/^y(es)?$/i.test(answer.trim())) stop("沒有開始");
  }

  // ── Set up ──
  info("建立測試資料");
  const password = randomBytes(18).toString("base64url");
  const hash = await hashPassword(password);
  const client = await pool.connect();
  let assignmentId: number;
  try {
    await client.query("begin");
    if (!problemIds.length) {
      const { id } = (
        await client.query(
          "insert into problems (title, description, time_limit_ms, mode) values ($1, $2, 1000, 'program') returning id",
          [PROBLEM, "輸入兩個整數 a、b，輸出 a + b。效能測試用，結束後自動刪除。"],
        )
      ).rows[0];
      problemIds = [id];
      for (let i = 1; i <= 10; i++) {
        const a = i * 7919 - 50_000;
        const b = i * 104_729;
        await client.query(
          "insert into testcases (problem_id, position, input, output, is_sample) values ($1, $2, $3, $4, $5)",
          [id, i, `${a} ${b}\n`, `${a + b}\n`, i <= 2],
        );
      }
    }
    const { id: courseId } = (
      await client.query(
        `insert into courses (name_zh, name_en, year, semester)
           values ($1, 'Load test (removed afterwards)', extract(year from now())::int - 1911, 1) returning id`,
        [COURSE],
      )
    ).rows[0];
    assignmentId = (
      await client.query(
        `insert into assignments (course_id, kind, title, starts_at, ends_at)
           values ($1, 'homework', '效能測試', now() - interval '1 minute', now() + make_interval(mins => $2)) returning id`,
        [courseId, Math.ceil(minutes) + 60],
      )
    ).rows[0].id;
    for (const [i, id] of problemIds.entries()) {
      await client.query("insert into assignment_problems (assignment_id, problem_id, position) values ($1, $2, $3)", [assignmentId, id, i + 1]);
    }
    await client.query(
      `with made as (
         insert into users (account, password, identity)
           select $1::text || lpad(i::text, 4, '0'), $2::text, 'student' from generate_series(1, $3::int) i
           returning id)
       insert into course_members (course_id, user_id) select $4, id from made`,
      [PREFIX, hash, students, courseId],
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  fs.writeFileSync(path.join(tmp, "pass"), password, { mode: 0o600 });
  if (Object.keys(programs).length) fs.writeFileSync(path.join(tmp, "programs.json"), JSON.stringify(programs));

  // ── Rush ──
  info(`${students} 個學生、${minutes} 分鐘（每 15 秒報一次進度）`);
  await sample();
  const sampler = setInterval(() => void sample().catch(() => {}), 2000);
  const summaryFile = path.join(tmp, "summary.json");
  const pressingEnds = Date.now() + minutes * 60_000; // students stop pressing then
  const code = await new Promise<number>((resolve) => {
    child = spawn(
      process.execPath,
      [
        "../e2e/load/rush.mjs",
        ...["--url", site.origin, "--connect", "127.0.0.1", "--insecure"],
        ...["--manifest", ".next/server/server-reference-manifest.json"],
        ...["--password-file", path.join(tmp, "pass"), "--accounts", `${PREFIX}%04d`],
        ...["--students", String(students), "--seconds", String(Math.round(minutes * 60))],
        ...["--problems", problemIds.join(","), "--assignment", String(assignmentId), "--pace", opt.pace],
        ...(Object.keys(programs).length ? ["--programs", path.join(tmp, "programs.json")] : []),
        ...["--json", summaryFile],
      ],
      { cwd: WEB, stdio: ["ignore", "inherit", "inherit"] },
    );
    child.on("exit", (c) => resolve(c ?? 1));
  });
  child = null;
  if (code !== 0 || !fs.existsSync(summaryFile)) {
    clearInterval(sampler);
    stop("模擬學生的程式（e2e/load/rush.mjs）出錯了，見上面的訊息");
  }

  // ── The queue empties? ── rush.mjs waits for every result it sent, so it is empty by
  // now unless something is stuck; how long it took is in the samples.
  info("確認評測都做完了");
  for (let i = 0; i < 30; i++) {
    await sample();
    if (sampled.at(-1)!.queue === 0) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  clearInterval(sampler);
  const emptied = sampled.find((x) => x.at >= pressingEnds && x.queue === 0);
  const drained = emptied && emptied.at - pressingEnds <= LIMITS.drain ? Math.max(0, emptied.at - pressingEnds) : null;

  // ── What happened ──
  const s = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
  const db = await one<{ n: number; found: number; se: number; judged: number; span: number | null; verdicts: Record<string, number> | null }>(
    `select count(*)::int as n,
            count(*) filter (where s.ref = any($1))::int as found,
            count(*) filter (where s.verdict = 'SE')::int as se,
            count(*) filter (where s.judged_at is not null)::int as judged,
            (extract(epoch from max(s.judged_at) - min(s.created_at)) * 1000)::float8 as span,
            (select jsonb_object_agg(v, c) from (select verdict::text as v, count(*)::int as c from submissions s2
               join users u2 on u2.id = s2.user_id where u2.account like '${PREFIX}%' group by 1) t) as verdicts
       from submissions s join users u on u.id = s.user_id
      where u.account like '${PREFIX}%'`,
    [s.refs],
  );
  const maxConns = Number((await one<{ max_connections: string }>("show max_connections")).max_connections);

  const sec = (ms: number | null) => (ms === null ? "-" : ms >= 10_000 ? `${Math.round(ms / 1000)} 秒` : `${(ms / 1000).toFixed(1)} 秒`);
  const req = (kind: string) => s.requests[kind] ?? { n: 0, p95: null, p99: null, statuses: {} };
  const failures = (kinds: string[]) => {
    let errors = 0;
    let limited = 0;
    for (const kind of kinds)
      for (const [status, n] of Object.entries(req(kind).statuses as Record<string, number>)) {
        if (status === "0" || Number(status) >= 500) errors += n;
        if (status === "429") limited += n;
      }
    return { errors, limited };
  };
  const page = req("page");
  const poll = req("poll");
  const pageP95 = Math.max(page.p95 ?? 0, poll.p95 ?? 0);
  const all = failures(Object.keys(s.requests));
  const accepted = s.answeredOk as number;

  type Check = { ok: boolean; label: string; hint: string };
  const checks: Check[] = [
    {
      ok: s.loginFailed === 0 && (req("login").p95 ?? Infinity) <= LIMITS.loginP95,
      label: `登入：${students - s.loginFailed}/${students} 成功，p95 ${sec(req("login").p95)}（上限 ${sec(LIMITS.loginP95)}）`,
      hint: "大家同時登入時太慢：登入要算密碼雜湊，吃 CPU；Nginx 也限制每個 IP 每秒 10 次登入（oj_signin）",
    },
    {
      ok: pageP95 <= LIMITS.pageP95,
      label: `頁面與結果輪詢：p95 ${sec(pageP95)}（上限 ${sec(LIMITS.pageP95)}）`,
      hint: "網站被評測搶走 CPU：把 .env 的 JUDGE_PARALLELISM 設成 CPU 數 − 1，留一顆核心給網站（docs/dev/worker.md）",
    },
    {
      ok: all.errors === 0 && all.limited === 0,
      label: `沒有錯誤：伺服器錯誤或連線失敗 ${all.errors} 次，被 Nginx 限流（429）${all.limited} 次`,
      hint: "看網站的 log：sudo journalctl -u caat-oj；429 是 Nginx 的限流（/etc/nginx/sites-available/caat-oj）",
    },
    {
      ok: s.gaveUp === 0 && (s.pressToAnswer.p99 ?? Infinity) <= LIMITS.answerP99,
      label: `按提交到收到回應：p99 ${sec(s.pressToAnswer.p99)}（上限 ${sec(LIMITS.answerP99)}），重送 ${s.resends} 次`,
      hint: "提交要等資料庫：看 CPU 與資料庫連線",
    },
    {
      ok: accepted === s.refs.length && db.n === accepted && db.found === accepted,
      label: `每次按下剛好一筆提交：收到 ${accepted} 次，資料庫裡 ${db.n} 筆`,
      hint: "提交重複或遺失：這是程式的錯誤，請回報",
    },
    {
      ok: drained !== null && s.pressToVerdict.n === accepted && (s.pressToVerdict.p95 ?? Infinity) <= maxWait,
      label:
        `評測：送出到看見結果 p95 ${sec(s.pressToVerdict.p95)}、最久 ${sec(s.pressToVerdict.max)}（上限 ${sec(maxWait)}）；` +
        (drained === null ? `停止提交 ${sec(LIMITS.drain)}後佇列還沒清空` : `停止提交後 ${sec(drained)}內佇列清空`),
      hint: "評測跟不上：加 CPU，或調 .env 的 WORKER_CONCURRENCY（同時評幾份）與 JUDGE_PARALLELISM（docs/dev/worker.md）",
    },
    {
      ok: db.se === 0,
      label: `沒有系統錯誤（SE）：${db.se} 筆`,
      hint: "看 worker 的 log：sudo docker compose logs worker",
    },
  ];

  const busy = req("test").statuses.busy ?? 0;
  const idle = sampled.map((x) => x.idle).filter((x): x is number => x !== null);
  const mem = sampled.map((x) => x.memMb).filter((x): x is number => x !== null);
  const throughput = db.span ? (db.judged / db.span) * 60_000 : null;
  const maxQueue = Math.max(0, ...sampled.map((x) => x.queue));
  // Saturated: from the first submission that had to wait until the queue emptied, something
  // was waiting nearly all the time, so it judged as fast as it can (sign-in at the start,
  // before anything is sent, doesn't count).
  const first = sampled.findIndex((x) => x.queue > 0);
  const window = first < 0 ? [] : sampled.slice(first, emptied ? sampled.indexOf(emptied) : undefined);
  const queued = window.length ? window.filter((x) => x.queue > 0).length / window.length : 0;
  const refused = Object.entries(s.refused as Record<string, number>);

  const lines: string[] = [];
  const out = (line: string) => lines.push(line);
  out(`\n${bold("效能測試結果")}  ${students} 個學生、${minutes} 分鐘、每 ${opt.pace} 秒提交一次\n`);
  for (const c of checks) out(`  ${c.ok ? "\x1b[32m✓\x1b[0m" : "\x1b[31m✗\x1b[0m"} ${c.label}${c.ok ? "" : `\n      → ${c.hint}`}`);
  out(`\n  參考：
    提交 ${s.pressed} 次${refused.length ? `，被拒 ${refused.map(([m, n]) => `「${m}」${n} 次`).join("、")}` : ""}；結果 ${JSON.stringify(db.verdicts ?? {})}
    「測試」${req("test").n} 次，評測忙碌、請學生稍後再試 ${busy} 次
    評測 ${db.judged} 份，平均每分鐘 ${throughput === null ? "-" : Math.round(throughput)} 份；佇列最多 ${maxQueue} 筆` +
    (queued >= 0.8 ? "（幾乎一直有人在排隊：評測已經滿載，這大約就是它的處理量）" : "（常有空檔：評測還沒到上限，這是學生送出的速度）") + `
    伺服器：CPU 最忙時閒置 ${idle.length ? `${Math.round(Math.min(...idle))}%` : "-"}（平均 ${idle.length ? `${Math.round(idle.reduce((a, b) => a + b, 0) / idle.length)}%` : "-"}），` +
    `記憶體最多用 ${mem.length ? `${(Math.max(...mem) / 1024).toFixed(1)} GB` : "-"} / ${(os.totalmem() / 1073741824).toFixed(1)} GB，` +
    `資料庫連線最多 ${Math.max(0, ...sampled.map((x) => x.conns))} / ${maxConns}`);
  if (busy > (req("test").n || 1) * 0.2) {
    out("    「測試」常回忙碌：評測優先，「測試」排在後面；學生會看到「請稍後再試」");
  }

  const ok = checks.every((c) => c.ok);
  out(
    ok
      ? `\n${bold(`結論：扛得住 ${students} 個學生同時使用。`)}`
      : `\n${bold(`結論：扛不住 ${students} 個學生同時使用`)}，見上面打 ✗ 的項目。`,
  );
  report = lines.join("\n");
  return ok ? 0 : 1;
}

main().then(
  (code) => finish(code),
  (err) => {
    if (finishing) return finishing; // Ctrl+C: the students' program stopping isn't an error
    if (err instanceof Stop) console.error(`\x1b[31merror:\x1b[0m ${err.message}`);
    else console.error(err);
    return finish(2);
  },
);
