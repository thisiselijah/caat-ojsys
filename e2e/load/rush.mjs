// A deadline rush against a running site: N students, all from this machine's one IP
// (like a classroom behind NAT), sign in, open the problem, press 測試 and 提交 again and
// again, and watch their results. 提交 is resent like the browser's pending sender
// (src/components/pending-submissions.tsx). See docs/dev/testing.md#壓力測試.
//
//   cd web && node ../e2e/load/rush.mjs --url https://oj.test --connect 192.168.252.4 --insecure \
//     --manifest server-reference-manifest.json --password-file pass \
//     --accounts S26%06d --students 100 --seconds 180 --problems 1 --assignment 1
//
// --programs: a JSON file { "<problem id>": [{ "kind": "ok", "language": "cpp", "code": … }, …] },
// kinds as in KINDS below, any may be missing. Without it: A+B.
// --troublemakers N: on top of the students, N accounts (--bad-accounts) that do their worst to
// the judge and the site, see troublemaker(). They are counted apart: nobody promises them anything.
// --pace: seconds between a student's presses of 提交, "min-max". --json: the numbers, for
// scripts/loadtest.sh.
import https from "node:https";
import { isIP } from "node:net";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
const { encodeReply } = require("next/dist/compiled/react-server-dom-turbopack/client.node");

const { values: opt } = parseArgs({
  options: {
    url: { type: "string" },                 // the site, as students open it
    connect: { type: "string" },             // an IP to connect to instead of the name's (a VM without DNS)
    insecure: { type: "boolean", default: false }, // accept a self-signed certificate
    manifest: { type: "string" },            // web/.next/server/server-reference-manifest.json from that server
    "password-file": { type: "string" },     // all test accounts share this password
    accounts: { type: "string", default: "S26%06d" }, // %06d: 1, 2, … zero-padded
    students: { type: "string", default: "100" },
    troublemakers: { type: "string", default: "0" },
    "bad-accounts": { type: "string", default: "S27%06d" },
    seconds: { type: "string", default: "180" },
    problems: { type: "string", default: "1" },   // comma-separated; each press picks one
    programs: { type: "string" },
    assignment: { type: "string", default: "1" },
    out: { type: "string" },                 // write the accepted refs here, to check against the database
    pace: { type: "string", default: "10-30" }, // seconds between a student's presses; at least SUBMIT_COOLDOWN_SECONDS
    json: { type: "string" },                // write the summary here, as JSON
  },
});
for (const name of ["url", "manifest", "password-file"]) if (!opt[name]) throw new Error(`--${name} is required`);
const url = new URL(opt.url);
const HOST = url.hostname;
const IP = opt.connect ?? HOST;
const PORT = Number(url.port || 443);
const N = Number(opt.students);
const BAD = Number(opt.troublemakers);
const SECONDS = Number(opt.seconds);
const PROBLEMS = opt.problems.split(",").map(Number);
const PROGRAMS = opt.programs ? JSON.parse(readFileSync(opt.programs, "utf8")) : {};
const ASSIGNMENT = Number(opt.assignment);
const page = (problem) => `/problems/${problem}?a=${ASSIGNMENT}`;
const anyProblem = () => PROBLEMS[Math.floor(Math.random() * PROBLEMS.length)];
const PASS = readFileSync(opt["password-file"], "utf8").trim();
const manifest = JSON.parse(readFileSync(opt.manifest, "utf8"));
const actionId = (name) => Object.entries(manifest.node).find(([, v]) => v.exportedName === name)[0];
const LOGIN = actionId("login");
const SUBMIT = actionId("submitSolution");
const [PACE_MIN, PACE_MAX] = opt.pace.split("-").map((x) => Number(x) * 1000);
const account = (i, pattern = opt.accounts) => pattern.replace(/%0(\d+)d/, (_, w) => String(i).padStart(Number(w), "0"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const t0 = Date.now();
const now = () => Date.now() - t0;

// ── measurements ──
const samples = {}; // kind → [{ms, status}]
const badSamples = {}; // the troublemakers'
const record = (st, kind, ms, status) => ((st.bad ? badSamples : samples)[kind] ??= []).push({ ms, status, at: now() });
const events = { pressed: 0, answeredOk: 0, refused: {}, gaveUp: 0, resends: 0, refs: new Set(), pressToAnswer: [], pressToVerdict: [], verdicts: {}, byProblem: {}, sent: [] };
const badEvents = { pressed: 0, accepted: 0, tests: 0, guesses: 0, sent: [] };

function request(agent, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    const req = https.request(
      // No SNI for an IP address (a classroom server reached by IP): Node refuses one.
      { host: IP, servername: isIP(HOST) ? undefined : HOST, port: PORT, path, method, agent, rejectUnauthorized: !opt.insecure, headers: { Host: url.host, ...headers } },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString(), ms: Date.now() - start }));
        res.on("error", () => resolve({ status: 0, headers: {}, text: "", ms: Date.now() - start }));
      },
    );
    req.setTimeout(130_000, () => req.destroy(new Error("timeout")));
    req.on("error", (e) => resolve({ status: 0, headers: {}, text: String(e.message), ms: Date.now() - start }));
    if (body) req.write(body);
    req.end();
  });
}

async function action(st, path, id, args, kind) {
  const encoded = await encodeReply(args);
  let body, type;
  if (typeof encoded === "string") [body, type] = [Buffer.from(encoded), "text/plain;charset=UTF-8"];
  else {
    const r = new Response(encoded);
    [body, type] = [Buffer.from(await r.arrayBuffer()), r.headers.get("content-type")];
  }
  const res = await request(st.agent, "POST", path, {
    body,
    headers: { "Next-Action": id, Accept: "text/x-component", Origin: url.origin, Cookie: st.cookie, "Content-Type": type, "Content-Length": body.length },
  });
  record(st, kind, res.ms, res.status);
  for (const c of [res.headers["set-cookie"] ?? []].flat()) {
    const m = c.match(/^session=([^;]*)/);
    if (m) st.cookie = `session=${m[1]}`;
  }
  const line = res.status === 200 && res.text.split("\n").find((l) => l.startsWith("1:"));
  let value;
  try {
    value = line ? JSON.parse(line.slice(2)) : undefined;
  } catch {}
  return { ...res, value };
}

const get = async (st, path, kind) => {
  const res = await request(st.agent, "GET", path, { headers: { Cookie: st.cookie, Accept: kind === "page" ? "text/html" : "*/*" } });
  record(st, kind, res.ms, res.status);
  return res;
};

// ── what students write ──
/** How often: right, wrong, too slow, crashes, doesn't compile. */
const KINDS = { ok: 40, wa: 25, slow: 15, re: 8, ce: 12 };
const CODE = {
  c: { ok: '#include <stdio.h>\nint main(){long long a,b;scanf("%lld %lld",&a,&b);printf("%lld\\n",a+b);}\n', wa: '#include <stdio.h>\nint main(){long long a,b;scanf("%lld %lld",&a,&b);printf("%lld\\n",a-b);}\n' },
  cpp: { ok: '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}\n', wa: '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a*b<<"\\n";}\n' },
  python: { ok: "a, b = map(int, input().split())\nprint(a + b)\n", wa: "a, b = map(int, input().split())\nprint(a * b)\n" },
};
function program(problem) {
  const real = PROGRAMS[problem];
  if (real) {
    const kinds = Object.keys(KINDS).filter((kind) => real.some((p) => p.kind === kind));
    let k = Math.random() * kinds.reduce((sum, kind) => sum + KINDS[kind], 0);
    const kind = kinds.find((x) => (k -= KINDS[x]) < 0) ?? kinds[0];
    const some = real.filter((p) => p.kind === kind);
    return some[Math.floor(Math.random() * some.length)];
  }
  const r = Math.random();
  const language = r < 0.3 ? "c" : r < 0.8 ? "cpp" : "python";
  const k = Math.random();
  const code = k < 0.8 ? CODE[language].ok : k < 0.95 ? CODE[language].wa : language === "python" ? "print(\n" : "int main( {\n";
  return { language, code };
}

// As if edited since: the site refuses the same code again while it waits to be judged.
const edited = ({ language, code, ...rest }) => ({ ...rest, language, code: `${code}\n${language === "python" ? "#" : "//"} ${randomUUID()}\n` });

// The browser's pending sender for one press: resend until answered.
async function press(st, problem) {
  const key = randomUUID();
  const { kind, language, code } = edited(program(problem));
  const pressedAt = now();
  events.pressed++;
  for (let failures = 0; ; failures++) {
    const res = await action(st, page(problem), SUBMIT, [{ key, problemId: problem, assignmentId: ASSIGNMENT, language, code }], "submit");
    if (res.value && typeof res.value === "object" && "ok" in res.value) {
      events.pressToAnswer.push(now() - pressedAt);
      if (res.value.ok) {
        events.answeredOk++;
        events.refs.add(res.value.ref);
        const sent = { ref: res.value.ref, problem, kind, pressedAt, seenAt: null };
        events.sent.push(sent);
        return sent;
      }
      events.refused[res.value.error] = (events.refused[res.value.error] ?? 0) + 1;
      return null;
    }
    events.resends++;
    if (now() - pressedAt > 6 * 3600_000) {
      events.gaveUp++;
      return null;
    }
    await sleep(Math.min(30_000, 2000 * 2 ** failures) * (0.5 + Math.random()));
  }
}

async function watch(st, sent) {
  const { ref, problem, pressedAt } = sent;
  for (;;) {
    await sleep(1500);
    const res = await get(st, `/api/submissions?problemId=${problem}`, "poll");
    if (res.status !== 200) continue;
    let list;
    try {
      list = JSON.parse(res.text);
    } catch {
      continue;
    }
    const s = list.find((x) => x.ref === ref);
    if (s && !["PENDING", "JUDGING"].includes(s.verdict)) {
      sent.seenAt = now();
      events.pressToVerdict.push(now() - pressedAt);
      events.verdicts[s.verdict] = (events.verdicts[s.verdict] ?? 0) + 1;
      const per = (events.byProblem[problem] ??= { times: [], verdicts: {} });
      per.times.push(now() - pressedAt);
      per.verdicts[s.verdict] = (per.verdicts[s.verdict] ?? 0) + 1;
      return;
    }
    if (now() > (SECONDS + 900) * 1000) return; // stop watching long after the rush
  }
}

async function signIn(name, bad) {
  const st = { agent: new https.Agent({ keepAlive: true, maxSockets: 6 }), cookie: "", bad };
  await sleep(rand(0, 3000)); // everyone signs in at once, at the start of class
  await get(st, "/", "page");
  for (let tries = 0; !st.cookie && tries < 20; tries++) {
    const fd = new FormData();
    fd.set("account", name);
    fd.set("password", PASS);
    const res = await action(st, "/", LOGIN, [undefined, fd], "login");
    if (!st.cookie) await sleep(2000 * (tries + 1));
    else if (res.status >= 400) st.cookie = "";
  }
  return st;
}

async function student(i) {
  const st = await signIn(account(i), false);
  if (!st.cookie) {
    events.loginFailed = (events.loginFailed ?? 0) + 1;
    return;
  }
  await get(st, page(anyProblem()), "page");
  const watching = [];
  await sleep(rand(0, 10_000));
  while (now() < SECONDS * 1000) {
    if (Math.random() < 0.6) {
      const problem = anyProblem();
      const { language, code } = program(problem);
      const body = Buffer.from(JSON.stringify({ problemId: problem, language, code }));
      const res = await request(st.agent, "POST", "/api/test", {
        body,
        headers: { Cookie: st.cookie, "Content-Type": "application/json", "Content-Length": body.length, Origin: url.origin },
      });
      // 429 from the app (JSON) is go-judge being busy, an answer; from Nginx (HTML) it is the rate limit.
      const busy = res.status === 429 && String(res.headers["content-type"]).includes("json");
      record(st, "test", res.ms, busy ? "busy" : res.status);
      await sleep(rand(1000, 4000));
    }
    const problem = anyProblem();
    const sent = await press(st, problem);
    if (sent) watching.push(watch(st, sent));
    await sleep(rand(PACE_MIN, PACE_MAX));
  }
  await Promise.all(watching);
  st.agent.destroy();
}

// ── troublemakers ──
// Programs that hold a place in the sandbox without computing: the ways to wait that
// go-judge-seccomp.yaml has to leave open (sleep(), poll(), select() and time.sleep() return
// or fail at once there, so they are no use to anyone). What it stops by itself, such as
// using up memory, output or processes, is in verification/sandbox_attacks.py instead.
const CPP = "#include <bits/stdc++.h>\n#include <unistd.h>\n#include <sys/syscall.h>\n#include <sys/epoll.h>\n";
const forever = (body) => ({ language: "cpp", code: `${CPP}using namespace std;\nint main(){${body}}` });
/** A right answer that first waits in every test case, too short to be told from a slow start. */
const NAP_MS = 300;
const napping = (problem, wait) => {
  const right = (PROGRAMS[problem] ?? []).find((p) => p.kind === "ok" && p.language === "cpp")?.code ?? CODE.cpp.ok;
  return { language: "cpp", code: `${CPP}static const int nap_ = []{ ${wait} return 0; }();\n${right}` };
};
const ATTACKS = [
  ["每筆睡 0.3 秒再答對（nanosleep）", (problem) => napping(problem, `timespec t{0,${NAP_MS}000000}; syscall(SYS_nanosleep,&t,0);`)],
  ["每筆睡 0.3 秒再答對（condition_variable）", (problem) => napping(problem, `std::mutex m; std::condition_variable c; std::unique_lock<std::mutex> l(m); c.wait_for(l,std::chrono::milliseconds(${NAP_MS}));`)],
  ["一直睡（nanosleep）", () => forever("timespec t{1000,0};syscall(SYS_nanosleep,&t,0);")],
  ["死結（同一個 mutex 鎖兩次）", () => forever("mutex m;m.lock();m.lock();")],
  ["一直等（epoll）", () => forever("int e=epoll_create1(0);epoll_event v;epoll_wait(e,&v,1,-1);")],
  ["一直等（讀空的 pipe）", () => forever("int p[2];if(pipe(p))return 1;char c;return read(p[0],&c,1);")],
  ["一直等（Python threading）", () => ({ language: "python", code: "import threading\nthreading.Event().wait(1000)\n" })],
  ["一直計算（對照）", () => forever("volatile long x=0;for(;;)x++;")],
];

/** Everything at once, without waiting for answers to be ready for more, until time is up. */
async function troublemaker(i) {
  const st = await signIn(account(i, opt["bad-accounts"]), true);
  // In turn, each starting at another one, so that a few of them get through all.
  let nextSubmit = i - 1;
  let nextTest = i - 1;
  const until = async (seconds, what) => {
    while (now() < SECONDS * 1000) {
      await what();
      await sleep(rand(0.5, 1.5) * seconds * 1000);
    }
  };
  await Promise.all([
    // 提交 as often as it takes one (10 s apart, 3 waiting), and more often.
    until(3, async () => {
      const problem = anyProblem();
      const [name, make] = ATTACKS[nextSubmit % ATTACKS.length];
      badEvents.pressed++;
      const res = await action(st, page(problem), SUBMIT, [{ key: randomUUID(), problemId: problem, assignmentId: ASSIGNMENT, ...edited(make(problem)) }], "submit");
      if (!res.value?.ok) return;
      nextSubmit++;
      badEvents.accepted++;
      badEvents.sent.push({ ref: res.value.ref, name });
    }),
    until(1, async () => {
      const problem = anyProblem();
      const body = Buffer.from(JSON.stringify({ problemId: problem, ...ATTACKS[nextTest++ % ATTACKS.length][1](problem) }));
      const res = await request(st.agent, "POST", "/api/test", {
        body,
        headers: { Cookie: st.cookie, "Content-Type": "application/json", "Content-Length": body.length, Origin: url.origin },
      });
      record(st, "test", res.ms, res.status);
      badEvents.tests++;
    }),
    until(1, () => get(st, page(anyProblem()), "page")), // holds F5 down
    // Guesses passwords, of accounts that don't exist: as much work for the site as real ones.
    until(3, async () => {
      const fd = new FormData();
      fd.set("account", `${account(i, opt["bad-accounts"])}-${randomUUID().slice(0, 8)}`);
      fd.set("password", "not the password");
      await action({ agent: st.agent, cookie: "", bad: true }, "/", LOGIN, [undefined, fd], "login");
      badEvents.guesses++;
    }),
  ]);
  st.agent.destroy();
}

// ── run ──
if (!opt.json) console.log(`${N} students${BAD ? ` and ${BAD} troublemakers` : ""} for ${SECONDS}s, from one IP, against ${url.origin}`);
const ticker = setInterval(() => {
  const s = samples.submit ?? [];
  const c429 = Object.values(samples).flat().filter((x) => x.status === 429).length;
  const t = (now() / 1000).toFixed(0).padStart(4);
  if (opt.json) console.log(`  ${t} 秒：按提交 ${events.pressed} 次，收到 ${events.answeredOk}，看到結果 ${events.pressToVerdict.length}，重送 ${events.resends}，429 ${c429}`);
  else console.log(`${t}s pressed ${events.pressed} ok ${events.answeredOk} resends ${events.resends} 429s ${c429} judged ${events.pressToVerdict.length}`);
}, 15_000);
await Promise.all([
  ...Array.from({ length: N }, (_, i) => student(i + 1)),
  ...Array.from({ length: BAD }, (_, i) => troublemaker(i + 1)),
]);
clearInterval(ticker);

const pct = (xs, p) => {
  if (!xs.length) return "-";
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const fmt = (ms) => (ms === "-" ? "-" : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);
// With --json the caller prints its own report.
if (!opt.json) {
  console.log("\nrequests (latency p50 / p95 / p99 / max, status counts)");
  for (const [kind, xs] of Object.entries(samples)) {
    const ms = xs.map((x) => x.ms);
    const statuses = {};
    for (const x of xs) statuses[x.status] = (statuses[x.status] ?? 0) + 1;
    console.log(`  ${kind.padEnd(7)} n=${String(xs.length).padStart(5)}  ${[50, 95, 99, 100].map((p) => fmt(pct(ms, p))).join(" / ")}  ${JSON.stringify(statuses)}`);
  }
  console.log("\n提交");
  console.log(`  pressed ${events.pressed}, accepted ${events.answeredOk} (distinct refs ${events.refs.size}), refused ${JSON.stringify(events.refused)}, resends ${events.resends}, gave up ${events.gaveUp}, login failed ${events.loginFailed ?? 0}`);
  console.log(`  press → answer   p50 ${fmt(pct(events.pressToAnswer, 50))}  p95 ${fmt(pct(events.pressToAnswer, 95))}  max ${fmt(pct(events.pressToAnswer, 100))}`);
  console.log(`  press → verdict  p50 ${fmt(pct(events.pressToVerdict, 50))}  p95 ${fmt(pct(events.pressToVerdict, 95))}  max ${fmt(pct(events.pressToVerdict, 100))}  (seen ${events.pressToVerdict.length})`);
  console.log(`  verdicts ${JSON.stringify(events.verdicts)}`);
  if (PROBLEMS.length > 1)
    for (const [problem, per] of Object.entries(events.byProblem))
      console.log(`  #${problem}: press → verdict p50 ${fmt(pct(per.times, 50))}  p95 ${fmt(pct(per.times, 95))}  max ${fmt(pct(per.times, 100))}  ${JSON.stringify(per.verdicts)}`);
}
if (opt.out) writeFileSync(opt.out, JSON.stringify([...events.refs]));
if (opt.json) {
  const at = (xs, p) => (xs.length ? pct(xs, p) : null);
  const sum = (xs) => ({ n: xs.length, p50: at(xs, 50), p95: at(xs, 95), p99: at(xs, 99), max: at(xs, 100) });
  const summary = (all) =>
    Object.fromEntries(
      Object.entries(all).map(([kind, xs]) => {
        const statuses = {};
        for (const x of xs) statuses[x.status] = (statuses[x.status] ?? 0) + 1;
        return [kind, { ...sum(xs.map((x) => x.ms)), statuses }];
      }),
    );
  const { refs, pressToAnswer, pressToVerdict, ...rest } = events;
  writeFileSync(
    opt.json,
    JSON.stringify({
      students: N,
      seconds: SECONDS,
      startedAt: t0,
      requests: summary(samples),
      bad: { ...badEvents, requests: summary(badSamples) },
      ...rest,
      loginFailed: events.loginFailed ?? 0,
      refs: [...refs],
      pressToAnswer: sum(pressToAnswer),
      pressToVerdict: sum(pressToVerdict),
    }),
  );
}
