// The load test behind scripts/loadtest.sh: can this server, as it is set up, take a
// class at once, sitting an exam? On the server, as the app user, in web/:
//   node --env-file=.env.local --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/loadtest.ts [options]
//
// It makes a course with an exam (loadtest-exam.ts, or --problems) and N students, one in
// ten a troublemaker, all removed at the end (on Ctrl+C or an error too), and runs
// e2e/load/rush.mjs through Nginx from this machine: one IP, like a classroom behind NAT.
// Meanwhile it samples the CPU and memory, of the host and of each service, the database
// connections and the judging queue. The checks are about the other students only. Then each check below is ✓ or ✗, and the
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
import { EXPECTED, examProblems, type ExamProblem, type Kind, type Program } from "./loadtest-exam.ts";

// Everything the test makes is found again by these, so a run that was cut short is
// cleaned up by the next one.
const PREFIX = "loadtest-";
const COURSE = "效能測試（結束後自動刪除）";
const PROBLEM = "（效能測試，結束後自動刪除）"; // after the title of each problem
const BAD = `${PREFIX}bad-`;

// What "copes" means. A page that takes longer than this, students feel it.
const LIMITS = {
  loginP95: 10_000, // signing in, everyone at once at the start of class
  pageP95: 2_000, // pages and the result polling
  answerP99: 5_000, // pressing 提交 until the page says it was received
  drain: 5 * 60_000, // after the rush, the queue is empty within this
};

const USAGE = `用法：scripts/loadtest.sh [選項]
  -n, --students N  總人數，搗蛋的也算在內（預設：最大一門課的學生數，沒有課程時 100）
  --troublemakers P 百分之幾的人搗蛋（預設 10；0 = 沒有）
  --minutes M       持續幾分鐘（預設 5）
  --problems ID,…   用題庫裡的題目和它的參考解（預設：建四題中等難度的）
  --pace A-B        每個學生每隔幾秒按一次提交（預設 20-60）
  --max-wait S      送出到看見結果，95% 要在幾秒內（預設 120）
  --yes             不要問，直接開始`;

const { values: opt } = parseArgs({
  options: {
    students: { type: "string", short: "n" },
    troublemakers: { type: "string", default: "10" },
    minutes: { type: "string", default: "5" },
    problems: { type: "string" },
    pace: { type: "string", default: "20-60" },
    "max-wait": { type: "string", default: "120" },
    yes: { type: "boolean", default: false },
    cgroup: { type: "string", multiple: true, default: [] }, // name=directory, from scripts/loadtest.sh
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
const badShare = Number(opt.troublemakers);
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
      `delete from problems p where title like '%' || $1 and created_by is null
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
/** `cpu`: CPUs in use since the last sample; `memMb`: without the file cache, which gives way. */
type Usage = { cpu: number | null; memMb: number };
type Sample = {
  at: number;
  idle: number | null;
  memMb: number | null;
  swapMb: number;
  load: number;
  /** The other students' submissions waiting or being judged, and the troublemakers'. */
  queue: number;
  badQueue: number;
  /** Of both, those nobody judges yet. */
  waiting: number;
  conns: number;
  services: Record<string, Usage>;
};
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
function swapUsedMb(): number {
  try {
    const f = fs.readFileSync("/proc/meminfo", "utf8");
    const kb = (name: string) => Number(f.match(new RegExp(`^${name}:\\s+(\\d+)`, "m"))?.[1] ?? 0);
    return Math.round((kb("SwapTotal") - kb("SwapFree")) / 1024);
  } catch {
    return 0;
  }
}

const cgroups = opt.cgroup.map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)] as const);
const SIMULATOR = "模擬學生的程式";
const lastUsec = new Map<string, { at: number; usec: number }>();
function cpusSince(name: string, usec: number): number | null {
  const at = performance.now();
  const prev = lastUsec.get(name);
  lastUsec.set(name, { at, usec });
  return prev && usec >= prev.usec ? (usec - prev.usec) / 1000 / (at - prev.at) : null;
}
function services(): Record<string, Usage> {
  const used: Record<string, Usage> = {};
  for (const [name, dir] of cgroups) {
    try {
      const usec = Number(fs.readFileSync(`${dir}/cpu.stat`, "utf8").match(/^usage_usec (\d+)/m)![1]);
      const cache = Number(fs.readFileSync(`${dir}/memory.stat`, "utf8").match(/^inactive_file (\d+)/m)![1]);
      const bytes = Number(fs.readFileSync(`${dir}/memory.current`, "utf8"));
      used[name] = { cpu: cpusSince(name, usec), memMb: Math.max(0, bytes - cache) / 1048576 };
    } catch {
      // Restarted meanwhile, or cgroup v1: no numbers for it.
    }
  }
  try {
    // user and system time, in ticks of 1/100 s; after the name, which may have spaces in it.
    const f = fs.readFileSync(`/proc/${child!.pid}/stat`, "utf8").replace(/^.*\) /, "").split(" ");
    used[SIMULATOR] = { cpu: cpusSince(SIMULATOR, (Number(f[11]) + Number(f[12])) * 10_000), memMb: (Number(f[21]) * 4096) / 1048576 };
  } catch {}
  return used;
}

async function sample() {
  const row = await one<{ queue: number; bad: number; waiting: number; conns: number }>(
    `select count(*) filter (where u.account not like '${BAD}%')::int as queue,
            count(*) filter (where u.account like '${BAD}%')::int as bad,
            count(*) filter (where s.verdict = 'PENDING')::int as waiting,
            (select count(*)::int from pg_stat_activity where datname = current_database()) as conns
       from submissions s join users u on u.id = s.user_id
      where u.account like '${PREFIX}%' and s.verdict in ('PENDING', 'JUDGING')`,
  );
  sampled.push({
    at: Date.now(),
    idle: cpuIdle(),
    memMb: memUsedMb(),
    swapMb: swapUsedMb(),
    load: os.loadavg()[0],
    queue: row.queue,
    badQueue: row.bad,
    waiting: row.waiting,
    conns: row.conns,
    services: services(),
  });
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
  if (!(Number.isInteger(students) && students >= 1 && students <= 2000)) stop("-n（--students）要是 1 到 2000 的整數");
  if (!(badShare >= 0 && badShare <= 90)) stop("--troublemakers 是百分比，0 到 90");
  const bad = badShare > 0 && students > 1 ? Math.min(students - 1, Math.max(1, Math.round((students * badShare) / 100))) : 0;
  const good = students - bad;

  // The problems, and what the students send.
  const programs: Record<string, Program[]> = {};
  const titles: Record<string, string> = {};
  let made: ExamProblem[] = [];
  let problemIds: number[] = [];
  let what = "4 題中等題（四成答對，其餘是答錯、太慢、執行錯誤、編譯錯誤）";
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
      const language = ref!.language as Program["language"];
      programs[id] = [
        { kind: "ok", language, code: ref!.code },
        ...(ref!.starter ? [{ kind: "wa" as Kind, language, code: ref!.starter }] : []),
        { kind: "ce", language, code: broken },
      ];
      titles[id] = `#${id} ${p.title}`;
      names.push(titles[id]);
    }
    what = `${names.join("、")}（參考解${Object.values(programs).some((x) => x.length > 2) ? "、起始程式碼" : ""}、編譯錯誤混合）`;
  } else made = examProblems();

  console.log(`
這會在這台主機上：
  - 建立暫時的課程「${COURSE}」和一場考試，${students} 個學生帳號（${PREFIX} 開頭）
  - 讓 ${good} 個學生從這台主機經過 Nginx 連 ${site.origin}（等於全班共用一個 IP）一起登入，
    ${minutes} 分鐘內每隔 ${opt.pace} 秒按一次提交，六成先按「測試」：${what}${
      bad
        ? `
  - 另外 ${bad} 個學生搗蛋：不斷提交和測試佔著評測卻不計算的程式（各種 sleep、死結、等不到的
    資料），同時狂按重新整理、亂猜密碼`
        : ""
    }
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
    for (const p of made) {
      const { id } = (
        await client.query(
          "insert into problems (title, description, time_limit_ms, mode) values ($1, $2, $3, 'program') returning id",
          [p.title + PROBLEM, p.description, p.timeLimitMs],
        )
      ).rows[0];
      problemIds.push(id);
      programs[id] = p.programs;
      titles[id] = p.title;
      await client.query(
        `insert into testcases (problem_id, position, input, output, is_sample)
           select $1, i, input, output, i <= 2 from unnest($2::text[], $3::text[]) with ordinality as t(input, output, i)`,
        [id, p.cases.map((c) => c.input), p.cases.map((c) => c.output)],
      );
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
           values ($1, 'exam', '效能測試', now() - interval '1 minute', now() + make_interval(mins => $2)) returning id`,
        [courseId, Math.ceil(minutes) + 60],
      )
    ).rows[0].id;
    for (const [i, id] of problemIds.entries()) {
      await client.query("insert into assignment_problems (assignment_id, problem_id, position) values ($1, $2, $3)", [assignmentId, id, i + 1]);
    }
    await client.query(
      `with made as (
         insert into users (account, password, identity)
           select case when i <= $5::int then $1::text || lpad(i::text, 4, '0')
                       else $6::text || lpad((i - $5::int)::text, 4, '0') end, $2::text, 'student'
             from generate_series(1, $3::int) i
           returning id)
       insert into course_members (course_id, user_id) select $4, id from made`,
      [PREFIX, hash, students, courseId, good, BAD],
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  fs.writeFileSync(path.join(tmp, "pass"), password, { mode: 0o600 });
  fs.writeFileSync(path.join(tmp, "programs.json"), JSON.stringify(programs));

  // ── Rush ──
  info(`${good} 個學生${bad ? `、${bad} 個搗蛋的` : ""}，${minutes} 分鐘（每 15 秒報一次進度，不含搗蛋的）`);
  await sample();
  const sampler = setInterval(() => void sample().catch(() => {}), 1000);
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
        ...["--students", String(good), "--seconds", String(Math.round(minutes * 60))],
        ...["--problems", problemIds.join(","), "--assignment", String(assignmentId), "--pace", opt.pace],
        ...["--programs", path.join(tmp, "programs.json")],
        ...["--troublemakers", String(bad), "--bad-accounts", `${BAD}%04d`],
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
  type Row = { ref: string; bad: boolean; verdict: string; queued: number | null; judging: number | null; total: number | null };
  const rows = await q<Row>(
    `select s.ref, u.account like '${BAD}%' as bad, s.verdict::text as verdict,
            (extract(epoch from s.judge_started_at - s.created_at) * 1000)::float8 as queued,
            (extract(epoch from s.judged_at - s.judge_started_at) * 1000)::float8 as judging,
            (extract(epoch from s.judged_at - s.created_at) * 1000)::float8 as total
       from submissions s join users u on u.id = s.user_id where u.account like '${PREFIX}%'`,
  );
  const span = (
    await one<{ span: number | null }>(
      `select (extract(epoch from max(s.judged_at) - min(s.created_at)) * 1000)::float8 as span
         from submissions s join users u on u.id = s.user_id where u.account like '${PREFIX}%'`,
    )
  ).span;
  const mine = rows.filter((r) => !r.bad);
  const theirs = rows.filter((r) => r.bad);
  const byRef = new Map(mine.map((r) => [r.ref, r]));
  const found = (s.refs as string[]).filter((ref) => byRef.has(ref)).length;
  const count = (xs: string[]) => xs.reduce<Record<string, number>>((n, x) => ({ ...n, [x]: (n[x] ?? 0) + 1 }), {});
  const tally = (list: Row[]) =>
    Object.entries(count(list.map((r) => r.verdict)))
      .sort((a, b) => b[1] - a[1])
      .map(([v, n]) => `${v} ${n}`)
      .join("、") || "沒有";
  type Sent = { ref: string; problem: number; kind: Kind; pressedAt: number; seenAt: number | null };
  const sent = s.sent as Sent[];
  const settled = (v?: string) => v !== undefined && !["PENDING", "JUDGING", "SE"].includes(v);
  // Starter code (--problems) may fail in any way.
  const known = sent.filter((x) => !(opt.problems && x.kind === "wa"));
  const wrong = known.filter((x) => settled(byRef.get(x.ref)?.verdict) && byRef.get(x.ref)!.verdict !== EXPECTED[x.kind]);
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
      label: `登入：${good - s.loginFailed}/${good} 成功，p95 ${sec(req("login").p95)}（上限 ${sec(LIMITS.loginP95)}）`,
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
      ok: accepted === s.refs.length && mine.length === accepted && found === accepted,
      label: `每次按下剛好一筆提交：收到 ${accepted} 次，資料庫裡 ${mine.length} 筆`,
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
      ok: wrong.length === 0,
      label: `判定正確：${wrong.length} 筆和預期不同${
        wrong.length
          ? `（${Object.entries(count(wrong.map((x) => `${titles[x.problem]}：應為 ${EXPECTED[x.kind]}，判成 ${byRef.get(x.ref)!.verdict}`)))
              .map(([k, n]) => `${k}，${n} 筆`)
              .join("；")}）`
          : ""
      }`,
      hint: "主機太忙，程式跑得比平常慢，被冤枉成超時：把 WORKER_CONCURRENCY 與 JUDGE_PARALLELISM 設成 CPU 數 − 1 以下",
    },
    {
      ok: !mine.some((r) => r.verdict === "SE"),
      label: `沒有系統錯誤（SE）：${mine.filter((r) => r.verdict === "SE").length} 筆`,
      hint: "看 worker 的 log：sudo docker compose logs worker",
    },
  ];

  const busy = req("test").statuses.busy ?? 0;
  const mem = sampled.map((x) => x.memMb).filter((x): x is number => x !== null);
  const judged = rows.filter((r) => r.total !== null && r.verdict !== "PENDING" && r.verdict !== "JUDGING");
  const throughput = span ? (judged.length / span) * 60_000 : null;
  // Saturated: from the first submission that had to wait until the queue emptied, something
  // was waiting nearly all the time, so it judged as fast as it can (sign-in at the start,
  // before anything is sent, doesn't count).
  const first = sampled.findIndex((x) => x.waiting > 0);
  const window = first < 0 ? [] : sampled.slice(first, emptied ? sampled.indexOf(emptied) : undefined);
  const queued = window.length ? window.filter((x) => x.waiting > 0).length / window.length : 0;
  const refused = Object.entries(s.refused as Record<string, number>);

  // Tables: a Chinese character is two columns wide.
  const width = (text: string) => [...text].reduce((n, c) => n + (c.codePointAt(0)! >= 0x1100 ? 2 : 1), 0);
  const cell = (text: string, w: number) => " ".repeat(Math.max(0, w - width(text))) + text;
  const table = (head: string[], body: string[][]) => {
    const w = head.map((_, i) => Math.max(...[head, ...body].map((r) => width(r[i]))));
    for (const r of [head, ...body]) out(`    ${r[0]}${" ".repeat(w[0] - width(r[0]))}${r.slice(1).map((x, i) => `  ${cell(x, w[i + 1])}`).join("")}`);
  };
  const spread = (xs: (number | null)[]) => {
    const sorted = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
    const at = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : null);
    return [String(sorted.length), sec(at(50)), sec(at(95)), sec(at(100))];
  };
  const ofRequests = (r: { n: number; p50?: number | null; p95: number | null; max?: number | null }) => [String(r.n), sec(r.p50 ?? null), sec(r.p95), sec(r.max ?? null)];
  const waited = (xs: Sent[]) => spread(xs.map((x) => (x.seenAt === null ? null : x.seenAt - x.pressedAt)));

  const lines: string[] = [];
  const out = (line: string) => lines.push(line);
  out(`\n${bold("效能測試結果")}  ${students} 人考試（乖學生 ${good}、搗蛋 ${bad}）、${problemIds.length} 題、${minutes} 分鐘、每 ${opt.pace} 秒提交一次\n`);
  for (const c of checks) out(`  ${c.ok ? "\x1b[32m✓\x1b[0m" : "\x1b[31m✗\x1b[0m"} ${c.label}${c.ok ? "" : `\n      → ${c.hint}`}`);
  out(`\n  ${bold("等了多久")}（乖學生）`);
  table(
    ["", "次數", "一半在", "95% 在", "最久"],
    [
      ["登入", ...ofRequests(req("login"))],
      ["開頁面", ...ofRequests(page)],
      ["按「測試」到看見結果", ...ofRequests(req("test"))],
      ["按「提交」到收到回應", ...ofRequests({ ...s.pressToAnswer })],
      ["排隊等評測", ...spread(mine.map((r) => r.queued))],
      ["評測", ...spread(mine.map((r) => r.judging))],
      ["按「提交」到看見結果", ...waited(sent)],
      ...Object.entries(titles).map(([id, title]) => [`  ${title}`, ...waited(sent.filter((x) => String(x.problem) === id))]),
      ...(bad ? [["搗蛋學生：提交到評完", ...spread(theirs.map((r) => r.total))]] : []),
    ],
  );

  out(`\n  ${bold("每分鐘的變化")}（等待一直變長 = 評測跟不上）`);
  table(
    ["按下提交的時間", "提交", "95% 等", "最多幾份還沒評完", "其中搗蛋的"],
    Array.from({ length: Math.ceil(minutes) }, (_, i) => {
      const inMinute = (ms: number) => ms >= i * 60_000 && ms < (i + 1) * 60_000;
      const during = sampled.filter((x) => inMinute(x.at - s.startedAt));
      const longest = during.reduce((a, b) => (b.queue + b.badQueue > a.queue + a.badQueue ? b : a), { queue: 0, badQueue: 0 });
      const those = sent.filter((x) => inMinute(x.pressedAt));
      return [`第 ${i + 1} 分鐘`, String(those.length), waited(those)[2], String(longest.queue + longest.badQueue), String(longest.badQueue)];
    }),
  );

  const cpus = os.cpus().length;
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const cpu = (x: number | null) => (x === null ? "-" : x.toFixed(1));
  const size = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
  // While students press; the end, with the queue emptying, would water the averages down.
  const rushing = sampled.filter((x) => x.at <= pressingEnds);
  const hostCpu = rushing.flatMap((x) => (x.idle === null ? [] : [(1 - x.idle / 100) * cpus]));
  out(`\n  ${bold("資源用量")}（提交期間；${cpus} 顆 CPU、${(os.totalmem() / 1073741824).toFixed(1)} GB 記憶體）`);
  table(
    ["", "CPU 平均", "CPU 最高", "記憶體最多"],
    [
      ["整台主機", cpu(avg(hostCpu)), cpu(hostCpu.length ? Math.max(...hostCpu) : null), mem.length ? size(Math.max(...mem)) : "-"],
      ...[...cgroups.map(([name]) => name), SIMULATOR].flatMap((name) => {
        const used = rushing.flatMap((x) => x.services[name] ?? []);
        const cpuUsed = used.flatMap((u) => u.cpu ?? []);
        return used.length ? [[`  ${name}`, cpu(avg(cpuUsed)), cpu(cpuUsed.length ? Math.max(...cpuUsed) : null), size(Math.max(...used.map((u) => u.memMb)))]] : [];
      }),
    ],
  );
  out(`    CPU 的單位是顆。負載（load）最高 ${Math.max(...sampled.map((x) => x.load)).toFixed(1)}；swap 最多用 ${size(Math.max(...sampled.map((x) => x.swapMb)))}；資料庫連線最多 ${Math.max(0, ...sampled.map((x) => x.conns))} / ${maxConns}`);

  out(`\n  ${bold("其他")}
    提交 ${s.pressed} 次${refused.length ? `，被拒 ${refused.map(([m, n]) => `「${m}」${n} 次`).join("、")}` : ""}；結果：${tally(mine)}
    「測試」${req("test").n} 次，評測忙碌、請學生稍後再試 ${busy} 次
    評測 ${judged.length} 份${bad ? `（搗蛋的 ${judged.filter((r) => r.bad).length} 份）` : ""}，平均每分鐘 ${throughput === null ? "-" : Math.round(throughput)} 份` +
    (queued >= 0.8 ? "（幾乎一直有人在排隊：評測已經滿載，這大約就是它的處理量）" : "（常有空檔：評測還沒到上限，這是學生送出的速度）"));
  if (bad) {
    const time = (list: Row[]) => list.reduce((n, r) => n + (r.judging ?? 0), 0);
    const share = time(rows) ? Math.round((time(theirs) / time(rows)) * 100) : 0;
    out(`    搗蛋：按提交 ${s.bad.pressed} 次，收下 ${s.bad.accepted} 次（其餘被限制擋下）；測試 ${s.bad.tests} 次；猜密碼 ${s.bad.guesses} 次；重新整理 ${s.bad.requests.page?.n ?? 0} 次
          用掉 ${share}% 的評測時間`);
    const nameOf = new Map((s.bad.sent as { ref: string; name: string }[]).map((x) => [x.ref, x.name]));
    const names = [...new Set(nameOf.values())].sort();
    out(`\n  ${bold("搗蛋的程式")}（每份佔住一個評測位置多久）`);
    table(
      ["", "份數", "一半在", "95% 在", "最久", "結果"],
      names.map((name) => {
        const those = theirs.filter((r) => nameOf.get(r.ref) === name);
        return [name, String(those.length), ...spread(those.map((r) => r.judging)).slice(1), tally(those)];
      }),
    );
  }
  if (busy > (req("test").n || 1) * 0.2) {
    out("    「測試」常回忙碌：評測優先，「測試」排在後面；學生會看到「請稍後再試」");
  }

  const ok = checks.every((c) => c.ok);
  out(
    ok
      ? `\n${bold(`結論：扛得住 ${students} 人的考試${bad ? `，其中 ${bad} 人搗蛋` : ""}。`)}`
      : `\n${bold(`結論：扛不住 ${students} 人的考試${bad ? `（其中 ${bad} 人搗蛋）` : ""}`)}，見上面打 ✗ 的項目。`,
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
