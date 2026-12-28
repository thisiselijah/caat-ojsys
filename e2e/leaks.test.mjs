// What reaches somebody who isn't supposed to know it, over every page and API at once.
//
// 1. Marks. Every text column of the database holds a value of its own, with who may see it
//    and when. Every address of the site (from the files in web/src/app, with every id there
//    is) is opened as every kind of user, before, during and after an exam: a response with
//    a value its reader may not see fails. A new column, page or API without a rule fails too.
// 2. Twins. What a student may not know is changed (values, and facts such as "this problem
//    is in the coming exam"): every response must stay the same, word for word. This finds
//    what has no mark: counts, lists, error messages that differ.
//
// Not covered: how long an answer takes, and what a student's own program can tell through
// its verdicts, time and memory (docs/dev/testing.md#外洩測試).
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { startDatabase, startWeb, tempDir, WEB, webRequire } from "./harness.mjs";

const { encodeReply } = webRequire("next/dist/compiled/react-server-dom-turbopack/client.node");
const { SignJWT } = webRequire("jose");
const secret = randomBytes(32).toString("hex");

let db, tmp, web, w;

// ── who may see what ──────────────────────────────────────────────────────────
// student: of course A. both: student of A and TA of B. taB: TA of B only.
// outsider: an account in no course. visitor: not signed in. Teachers and A's TAs may see
// all of A, so there is nothing to find with them.
const VIEWERS = ["student", "both", "taB", "outsider", "visitor"];
// The exam: not started, going on (in the room, and from elsewhere), over, results out.
const PHASES = ["before", "during", "elsewhere", "hidden", "released"];

const inA = (v) => v === "student" || v === "both";
const locked = (v, p) => inA(v) && (p === "during" || p === "elsewhere");
/** The dashboard of B, and the bank all staff share: not while taking an exam. */
const staff = (v, p) => (v === "both" || v === "taB") && !locked(v, p);
const signedIn = (v) => v !== "visitor";
const nobody = () => false;
const only = (name) => (v) => v === name;
/** Homework that has started: for A, unless they are in the exam; and for staff, from the bank. */
const homework = (v, p) => (inA(v) && !locked(v, p)) || staff(v, p);
/** The exam's problems: from the start, in the room; B's TA has them from the bank. `both` is a student first. */
const examProblem = (v, p) => (inA(v) ? p !== "before" && p !== "elsewhere" : staff(v, p));

const marks = []; // { label, token, may }
/** A value found nowhere else. `label`: "table.column", then which one. */
function mark(label, may, length = 0) {
  const token = `Q${marks.length + 1000}x${randomBytes(4).toString("hex")}`.padEnd(length, "0");
  marks.push({ label, token, may });
  return token;
}
/** The same for numbers: long, so that they mean nothing else in a page. */
function markNumber(label, may) {
  const token = 1_100_000_001 + marks.length * 7919;
  marks.push({ label, token: String(token), may });
  return token;
}

/** Text columns with nothing to hide, and why. */
const NO_MARK = {
  "testcases.group_name": "the subtask's name: subtasks.name is marked",
  "submissions.lease_token": "the worker's, on a row it is judging",
  "submit_keys.key": "made by the browser that holds it",
};

const insert = async (table, values, returning = "id") => {
  const cols = Object.keys(values);
  const row = await db.one(
    `insert into ${table} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning ${returning}`,
    Object.values(values),
  );
  return row[returning];
};
const ago = (hours) => new Date(Date.now() - hours * 3600_000);

async function user(label, may, identity = "student") {
  const sid = mark(`users.active_session ${label}`, nobody);
  const account = mark(`users.account ${label}`, may);
  const id = await insert("users", { account, password: mark(`users.password ${label}`, nobody), identity, active_session: sid });
  const jwt = await new SignJWT({ userId: id, version: 0, sid }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  return { id, account, cookie: `session=${jwt}` };
}

/** A problem with something in every field. `see`: who may open it; `result`: who has a submission to it whose results are out. */
async function problem(label, see, { fn = false, result = nobody } = {}) {
  // Whoever is a student of the exam's course never sees these, TA elsewhere or not, while the problem is held back.
  const inside = (v, p) => staff(v, p) && see(v, p);
  const id = await insert("problems", {
    title: mark(`problems.title ${label}`, see),
    description: mark(`problems.description ${label}`, see),
    mode: fn ? "function" : "program",
    ...(fn ? {} : { reference_language: "cpp", reference_code: mark(`problems.reference_code ${label}`, inside) }),
  });
  if (fn) {
    await insert("problem_languages", {
      problem_id: id, language: "cpp",
      starter_code: mark(`problem_languages.starter_code ${label}`, see),
      driver_code: mark(`problem_languages.driver_code ${label}`, inside),
      reference_code: mark(`problem_languages.reference_code ${label}`, inside),
    }, "problem_id");
  }
  const cases = [];
  for (const [position, sample] of [[1, true], [2, false], [3, false]]) {
    const who = sample ? see : inside;
    const kind = `${label} ${sample ? "sample" : "hidden"} ${position}`;
    // A subtask of its own each. Whoever sees how a submission did sees its subtasks, by name.
    const subtask = mark(`subtasks.name ${kind}`, (v, p) => inside(v, p) || result(v, p));
    await insert("subtasks", { problem_id: id, name: subtask, position }, "problem_id");
    cases.push(await insert("testcases", {
      problem_id: id, position, is_sample: sample,
      input: mark(`testcases.input ${kind}`, who), output: mark(`testcases.output ${kind}`, who),
      group_name: subtask, name: mark(`testcases.name ${kind}`, inside),
    }));
  }
  // The staff's check of the reference: only in the workbench.
  const { r } = await db.one("select judge_revision r from problems where id = $1", [id]);
  const check = await insert("submissions", { user_id: w.teacher.id, problem_id: id, language: "cpp", code: mark(`submissions.code check ${label}`, inside), check_revision: r, verdict: "WA", judged_at: new Date(), message: mark(`submissions.message check ${label}`, inside) });
  w.checks.push((await db.one("select ref from submissions where id = $1", [check])).ref);
  await insert("submission_results", {
    submission_id: check, position: 1, testcase_id: cases[1], verdict: "WA", time_ms: 1, memory_kb: 1,
    actual_output: mark(`submission_results.actual_output ${label}`, inside), stderr: mark(`submission_results.stderr ${label}`, inside),
  }, "position");
  return id;
}

async function assignment(course, label, kind, from, to, problems, { title, description, more = {} }) {
  const id = await insert("assignments", {
    course_id: course, kind, title: mark(`assignments.title ${label}`, title), description: mark(`assignments.description ${label}`, description),
    starts_at: ago(from), ends_at: ago(to), ...more,
  });
  for (const [i, p] of problems.entries()) await insert("assignment_problems", { assignment_id: id, problem_id: p, position: i + 1, score: 100 }, "problem_id");
  return id;
}

/** A judged submission. `mine`: who may see it; `result`: who may see what adds up to a score. */
async function submission(label, who, problemId, assignmentId, mine, result, extra = {}) {
  const id = await insert("submissions", {
    user_id: who.id, problem_id: problemId, assignment_id: assignmentId, language: "cpp", verdict: "WA", judged_at: ago(1), created_at: ago(1),
    code: mark(`submissions.code ${label}`, mine), message: mark(`submissions.message ${label}`, mine),
    time_ms: markNumber(`submissions.time_ms ${label}`, result), memory_kb: 2048, ...extra,
  });
  for (const [position, verdict] of [[1, "AC"], [2, "WA"], [3, "WA"]]) {
    await insert("submission_results", { submission_id: id, position, verdict, time_ms: markNumber(`submission_results.time_ms ${label} ${position}`, result), memory_kb: 2048 }, "position");
  }
  const { ref } = await db.one("select ref from submissions where id = $1", [id]);
  marks.push({ label: `submissions.ref ${label}`, token: ref, may: mine });
  w.refs.push(ref);
  return id;
}

async function build() {
  w = { refs: [], checks: [] };
  w.teacher = await user("teacher", nobody, "teacher");
  w.student = await user("student", only("student"));
  w.both = await user("both", (v, p) => v === "both" || (v === "taB" && staff(v, p))); // taB: on B's member list
  w.taB = await user("taB", (v, p) => v === "taB" || (v === "both" && staff(v, p)));
  w.outsider = await user("outsider", only("outsider"));
  w.classmate = await user("classmate of A", nobody);
  w.studentB = await user("student of B", staff);
  w.visitor = {};

  // Staff see from the bank which assignments use a problem, those of other courses too.
  const course = (label, name) => insert("courses", {
    name_zh: mark(`courses.name_zh ${label}`, name), name_en: mark(`courses.name_en ${label}`, name), year: 115, semester: 1,
    join_token: mark(`courses.join_token ${label}`, label === "B" ? staff : nobody),
  });
  w.a = await course("A", (v, p) => inA(v) || staff(v, p));
  w.b = await course("B", staff);
  for (const [c, u, role] of [[w.a, w.student, "student"], [w.a, w.both, "student"], [w.a, w.classmate, "student"], [w.b, w.both, "ta"], [w.b, w.taB, "ta"], [w.b, w.studentB, "student"]]) {
    await insert("course_members", { course_id: c, user_id: u.id, role }, "user_id");
  }
  for (const [c, label, who] of [[w.a, "A", nobody], [w.b, "B", staff]]) {
    await insert("course_invitations", { course_id: c, account: mark(`course_invitations.account ${label}`, who), token_hash: mark(`course_invitations.token_hash ${label}`, nobody), expires_at: ago(-24), email_sent_at: ago(1) }, "account");
  }

  const own = (v, p) => v === "student" && !locked(v, p);
  w.open = await problem("open", homework, { result: own });
  w.fn = await problem("function", homework, { fn: true, result: own });
  w.examP = await problem("exam", examProblem, { result: (v, p) => v === "student" && p === "released" });
  w.examFn = await problem("exam function", examProblem, { fn: true });
  // Homework not started: a student doesn't see it; a TA has it from the bank, `both` too (documented: heldBackSql).
  w.next = await problem("next homework", staff);
  w.ofB = await problem("B's", staff);
  w.unused = await problem("unused", staff);
  w.unusedFn = await problem("unused function", staff, { fn: true });

  // Titles of what is coming are shown, its problems aren't. The description is, too.
  const listed = (v, p) => (inA(v) && !locked(v, p)) || staff(v, p);
  const text = (v, p) => inA(v) && !locked(v, p);
  w.hw = await assignment(w.a, "homework", "homework", 48, -48, [w.open, w.fn], { title: listed, description: text });
  w.soon = await assignment(w.a, "next homework", "homework", -72, -96, [w.next], { title: listed, description: text });
  w.exam = await assignment(w.a, "exam", "exam", 1, -1, [w.examP, w.examFn], {
    title: (v, p) => inA(v) || staff(v, p), description: inA, more: { allowed_ips: "203.0.113.0/24" },
  });
  // The rules of the exam's room are in no page of a student: a mark that is a comment.
  await db.rows("update assignments set allowed_ips = allowed_ips || ' # ' || $2 where id = $1", [w.exam, mark("assignments.allowed_ips exam", nobody)]);
  w.hwB = await assignment(w.b, "B's", "homework", 48, -48, [w.ofB], { title: staff, description: staff });

  await submission("own homework", w.student, w.open, w.hw, own, own);
  await submission("own function", w.student, w.fn, w.hw, own, own);
  w.examSubmission = await submission("own exam", w.student, w.examP, w.exam, only("student"), (v, p) => v === "student" && p === "released");
  await submission("classmate homework", w.classmate, w.open, w.hw, nobody, nobody);
  const theirs = await submission("classmate exam", w.classmate, w.examP, w.exam, nobody, nobody);
  w.examSubmissions = [[w.examSubmission, w.student], [theirs, w.classmate]];
  await submission("B's homework", w.studentB, w.ofB, w.hwB, staff, staff);
  await submission("teacher's practice", w.teacher, w.examP, null, nobody, nobody, { practice: true });

  await insert("announcements", { title: mark("announcements.title now", (v, p) => signedIn(v) && !locked(v, p)), body: mark("announcements.body now", (v, p) => signedIn(v) && !locked(v, p)), starts_at: ago(1), created_by: w.teacher.id });
  w.announcement = await insert("announcements", { title: mark("announcements.title scheduled", nobody), body: mark("announcements.body scheduled", nobody), starts_at: ago(-24) });
  await insert("password_resets", { token_hash: mark("password_resets.token_hash", nobody), user_id: w.student.id, emailed: true, expires_at: ago(-1) }, "user_id");
  await insert("revoked_sessions", { sid: mark("revoked_sessions.sid", nobody), expires_at: ago(-1) }, "sid");
  await insert("login_throttles", { key: mark("login_throttles.key", nobody), attempts: 1 }, "key");
  await insert("submit_keys", { key: randomUUID(), user_id: w.classmate.id, error: mark("submit_keys.error", nobody) }, "key");
  await insert("system_settings", { key: "smtp_password", value: mark("system_settings.value", nobody) }, "key");
  await insert("system_settings", { key: mark("system_settings.key", nobody), value: "x" }, "key");
}

const IN_ROOM = { "X-Real-IP": "203.0.113.5" };
const AT_HOME = { "X-Real-IP": "198.51.100.7" };
let phase;
async function enter(p) {
  phase = p;
  const [from, to] = { before: [-3, -5], during: [1, -1], elsewhere: [1, -1], hidden: [5, 3], released: [5, 3] }[p];
  await db.rows("update assignments set starts_at = $2, ends_at = $3, results_released_at = $4 where id = $1", [w.exam, ago(from), ago(to), p === "released" ? ago(1) : null]);
  // Before the exam nobody has submitted to it: until then those rows are the teacher's practice.
  for (const [id, who] of w.examSubmissions) {
    if (p === "before") await db.rows("update submissions set assignment_id = null, practice = true, user_id = $2 where id = $1", [id, w.teacher.id]);
    else await db.rows("update submissions set assignment_id = $3, practice = false, user_id = $2, created_at = $4 where id = $1", [id, who.id, w.exam, ago(p === "during" || p === "elsewhere" ? 0.5 : 4)]);
  }
}

// ── every address there is ────────────────────────────────────────────────────

/** Every value of each dynamic part, by the folder's name and where it is. */
const parts = () => {
  const courses = [w.a, w.b, 999999];
  const problems = [w.open, w.fn, w.examP, w.examFn, w.next, w.ofB, w.unused, w.unusedFn, 999999];
  const assignments = [w.hw, w.soon, w.exam, w.hwB, 999999];
  const tokens = ["0".repeat(43)];
  return {
    "/courses/[courseId]": courses,
    "/courses/[courseId]/assignments/[assignmentId]": assignments,
    "/problems/[id]": problems,
    "/submissions/[ref]": [...w.refs, ...w.checks, "AAAAAAAA"],
    "/dashboard/problems/[id]": problems,
    "/dashboard/courses/[id]": courses,
    "/dashboard/courses/[id]/assignments/[assignmentId]": assignments,
    "/dashboard/announcements/[id]": [w.announcement, 999999],
    "/join/[token]": tokens, // whoever has the token may see the course: that is what it is for
    "/join/verify/[token]": tokens,
    "/reset/[token]": tokens,
    "/tikz/[file]": [`${"0".repeat(64)}.svg`], // by the hash of its source: e2e/tikz.test.mjs
  };
};
/** What a page or an API takes after the "?". */
const QUERIES = {
  "/problems/[id]": () => [`?a=${w.exam}`, `?a=${w.soon}`],
  "/api/submissions": () => parts()["/problems/[id]"].map((p) => `?problemId=${p}`),
  "/dashboard/courses/[id]/assignments/[assignmentId]/submissions": () => [`?problem=${w.examP}`, `?user=${w.classmate.id}`],
};
/** Not opened with GET. */
const POSTED = ["/api/test"];

function routes() {
  const app = path.join(WEB, "src/app");
  return fs.readdirSync(app, { recursive: true })
    .filter((f) => /(^|\/)(page\.tsx|route\.ts)$/.test(f))
    .map((f) => `/${path.dirname(f)}`.replace(/\/\([^)]+\)/g, "").replace(/^\/\.$/, "/") || "/")
    .sort();
}

function addresses() {
  const known = parts();
  const urls = [];
  for (const route of routes()) {
    if (POSTED.includes(route)) continue;
    let found = [""];
    let at = "";
    for (const part of route.split("/").slice(1)) {
      at += `/${part}`;
      if (part.startsWith("[")) assert.ok(known[at], `${at}: a new kind of address, say which ids to try (parts)`);
      const values = part.startsWith("[") ? known[at] : [part];
      found = found.flatMap((url) => values.map((v) => `${url}/${v}`));
    }
    urls.push(...found, ...(QUERIES[route] ? found.flatMap((u) => QUERIES[route]().map((q) => u + q)) : []));
  }
  return urls;
}

// As the browser asks: the page, a click on a link, and what it fetches ahead.
const FORMS = {
  document: {},
  navigation: { RSC: "1" },
  prefetch: { RSC: "1", "Next-Router-Prefetch": "1" },
  segments: { RSC: "1", "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": "/_tree" },
};

const ip = () => (phase === "elsewhere" ? AT_HOME : IN_ROOM);
async function open(who, url, form) {
  const headers = { Cookie: who.cookie ?? "", ...ip(), ...FORMS[form] };
  let res = await fetch(web.url + url, { headers, redirect: "manual" });
  // Next.js first sends such a request to its own address (?_rsc=<hash of the headers>).
  const to = res.headers.get("location");
  if (headers.RSC && to?.includes("_rsc")) res = await fetch(new URL(to, web.url + url), { headers, redirect: "manual" });
  const text = (await res.text()).replaceAll("<!-- -->", "");
  assert.ok(res.status < 500, `${res.status} at ${url}`);
  return `${res.status} ${res.headers.get("location") ?? ""}\n${text}`;
}

/** The APIs and actions a student may call, with what they may not. */
async function ask(who) {
  const answers = {};
  const problems = parts()["/problems/[id]"];
  for (const problemId of problems) for (const language of ["cpp", "c"]) {
    const res = await fetch(`${web.url}/api/test`, {
      method: "POST", headers: { "content-type": "application/json", Cookie: who.cookie ?? "", ...ip() },
      body: JSON.stringify({ problemId, language, code: "int main(){}" }),
    });
    // Nothing listens at the sandbox's address: 503, or 429 while resting from that. Either way it was let in.
    answers[`test ${problemId} ${language}`] = res.status === 503 || res.status === 429 ? "let in" : `${res.status} ${await res.text()}`;
    for (const assignmentId of [w.soon, w.exam, w.hwB, null]) {
      if (assignmentId === w.exam && phase === "during") continue; // would be accepted
      answers[`submit ${problemId} ${language} to ${assignmentId}`] = await submit(who, { problemId, assignmentId, language });
    }
  }
  return answers;
}
async function submit(who, input) {
  const action = web.actions.find((a) => a.name === "submitSolution");
  const res = await fetch(`${web.url}/courses`, {
    method: "POST", redirect: "manual",
    body: await encodeReply([{ key: randomUUID(), code: "int main(){}", ...input }]),
    headers: { "Next-Action": action.id, Accept: "text/x-component", Origin: web.url, Cookie: who.cookie ?? "", ...ip() },
  });
  return (await res.text()).split("\n").find((l) => l.startsWith("1:")) ?? String(res.status);
}

/** Everything `viewer` can get, by what was asked. */
async function everything(viewer, forms = Object.keys(FORMS)) {
  const who = w[viewer];
  const jobs = addresses().flatMap((url) => forms.map((form) => [url, form]));
  const seen = {};
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let job; (job = jobs.pop()); ) seen[`${job[1]} ${job[0]}`] = await open(who, ...job);
  }));
  // Staff may practise on any problem: that is no secret to them, and it would add submissions.
  if (viewer !== "taB" && viewer !== "both") Object.assign(seen, await ask(who));
  return seen;
}

before(async () => {
  db = await startDatabase();
  tmp = tempDir();
  await build();
  web = await startWeb(tmp.dir, { DATABASE_URL: db.url, SESSION_SECRET: secret, GO_JUDGE_URL: "http://127.0.0.1:9", TIKZ_URL: "http://127.0.0.1:9" });
});
after(async () => {
  web?.stop();
  await db?.close();
  tmp?.remove();
});

test("every text column has a mark, or a reason not to", async () => {
  const columns = (await db.rows(
    "select table_name || '.' || column_name c from information_schema.columns where table_schema = 'public' and data_type in ('text', 'uuid', 'character varying', 'json', 'jsonb', 'bytea') order by 1",
  )).map((r) => r.c);
  const marked = new Set(marks.map((m) => m.label.split(" ")[0]));
  assert.deepEqual(columns.filter((c) => !marked.has(c) && !NO_MARK[c]), [], "say who may see these");
});

describe("marks: nobody gets a value they may not see", () => {
  for (const p of PHASES) {
    test(`the exam: ${p}`, async () => {
      await enter(p);
      const leaks = new Map();
      const shown = new Set();
      for (const viewer of VIEWERS) {
        for (const [asked, text] of Object.entries(await everything(viewer))) {
          for (const m of marks) {
            // A page may repeat the address it was asked for.
            if (!text.includes(m.token) || asked.includes(m.token)) continue;
            if (m.may(viewer, p)) shown.add(`${viewer} ${m.label}`), shown.add(asked.split(" ")[0]);
            else leaks.set(`${viewer} sees ${m.label}`, [...(leaks.get(`${viewer} sees ${m.label}`) ?? []), asked]);
          }
        }
      }
      assert.ok(leaks.size === 0, [...leaks].map(([what, where]) => `${what} at ${where[0]} (${where.length} in all)`).sort().join("\n"));
      // The search does find what is there, in every form a page is asked for.
      for (const form of ["document", "navigation", "prefetch"]) assert.ok(shown.has(form), `nothing found in any ${form}`);
      for (const v of ["student", "both", "taB"]) assert.ok([...shown].filter((s) => s.startsWith(`${v} `)).length >= 3, `${v} sees too little: ${[...shown]}`);
      if (p === "released") assert.ok(shown.has("student submission_results.time_ms own exam 1"));
      if (p === "during") assert.ok(shown.has("student problems.description exam"));
    });
  }
});

// ── twins ─────────────────────────────────────────────────────────────────────

/** The words of a response, without what differs from one request to the next: order of streaming, clocks, request ids. */
function words(text) {
  const clean = text.replace(/<script[\s\S]*?<\/script>/g, " ");
  return (clean.match(/[\p{L}\p{N}_./:?=&%$@-]+/gu) ?? [])
    .filter((x) => !/^[$@LBSP:]*[0-9a-f]{1,3}(:[A-Z]*)?$/i.test(x) && !/^:?-?\d+\.\d+$/.test(x) && !/^\d{1,3}(:\d{2})+$/.test(x) && !/^:?-?\d{6,8}$/.test(x) && !/^[\w-]{21}[mv]$/.test(x))
    .sort();
}
function difference(a, b) {
  const count = new Map();
  for (const x of a) count.set(x, (count.get(x) ?? 0) + 1);
  for (const x of b) count.set(x, (count.get(x) ?? 0) - 1);
  return [...count].filter(([, n]) => n !== 0).map(([x, n]) => `${n > 0 ? "-" : "+"}${x}`);
}
async function look(viewer) {
  const seen = await everything(viewer, ["document", "navigation"]);
  return Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, words(v)]));
}
function same(was, is, what) {
  const changed = Object.keys(was).map((k) => [k, difference(was[k], is[k])]).filter(([, d]) => d.length > 0);
  assert.ok(changed.length === 0, `${what}:\n${changed.map(([k, d]) => `${k}: ${d.slice(0, 8).join(" ")}`).join("\n")}`);
}

/** Facts a student isn't told, each with the change and its undoing. */
const FACTS = {
  "a problem they know is in the coming exam": {
    phases: ["before"],
    change: () => db.rows("update assignment_problems set problem_id = $3 where assignment_id = $1 and problem_id = $2", [w.exam, w.examP, w.open]),
    undo: () => db.rows("update assignment_problems set problem_id = $2 where assignment_id = $1 and problem_id = $3", [w.exam, w.examP, w.open]),
  },
  "a problem they know is in homework that hasn't started": {
    phases: ["before", "hidden"],
    change: () => db.rows("update assignment_problems set problem_id = $3 where assignment_id = $1 and problem_id = $2", [w.soon, w.next, w.open]),
    undo: () => db.rows("update assignment_problems set problem_id = $2 where assignment_id = $1 and problem_id = $3", [w.soon, w.next, w.open]),
  },
  "the kind and languages of problems they can't open": {
    phases: ["before", "during"],
    change: async () => {
      await db.rows("update problem_languages set language = 'c' where problem_id = $1", [w.unusedFn]);
      if (phase === "before") await db.rows("update problem_languages set language = 'c' where problem_id = $1", [w.examFn]);
    },
    undo: () => db.rows("update problem_languages set language = 'cpp' where problem_id = any($1)", [[w.unusedFn, w.examFn]]),
  },
  "which problems exist": {
    phases: ["before", "during"],
    change: async () => (w.extra = (await db.one("insert into problems (id, title) overriding system value values (999999, 'x') returning id")).id),
    undo: () => db.rows("delete from problems where id = 999999"),
  },
  "how their exam went, before the results are out": {
    phases: ["during", "hidden"],
    change: () => db.rows("update submission_results set verdict = 'AC', time_ms = 5, memory_kb = 99999 where submission_id = $1 and position < 3", [w.examSubmission]),
    undo: () => db.rows("update submission_results set verdict = 'WA' where submission_id = $1 and position = 2", [w.examSubmission]),
  },
  "what others submitted, and how it went": {
    phases: ["before", "during", "hidden", "released"],
    change: async () => (w.extra = await db.one("insert into submissions (user_id, problem_id, assignment_id, language, code, verdict, score, judged_at) values ($1, $2, $3, 'cpp', 'x', 'AC', 100, now()) returning id", [w.classmate.id, w.open, w.hw])),
    undo: () => db.rows("delete from submissions where id = $1", [w.extra.id]),
  },
  "who else is in the course, or invited": {
    phases: ["before", "released"],
    change: async () => {
      await db.rows("delete from course_members where course_id = $1 and user_id = $2", [w.a, w.classmate.id]);
      await db.rows("insert into course_invitations (course_id, account) values ($1, 'S99999999')", [w.a]);
    },
    undo: async () => {
      await db.rows("insert into course_members (course_id, user_id) values ($1, $2)", [w.a, w.classmate.id]);
      await db.rows("delete from course_invitations where account = 'S99999999'");
    },
  },
  "the text of everything they may not see": {
    phases: PHASES,
    change: async () => {
      for (const m of marks) {
        const [table, column] = m.label.split(" ")[0].split(".");
        // Not text of ours (numbers, refs in the addresses asked for), nor the session they are using.
        const rewritable = !/^\d+$/.test(m.token) && column !== "ref" && !(table === "users" && column === "active_session");
        if (m.may("student", phase) || !rewritable) continue;
        const next = m.token.replace("Q", "Z");
        const rows = await db.rows(`update ${table} set ${column} = replace(${column}, $1, $2) where strpos(${column}, $1) > 0 returning 1`, [m.token, next]);
        assert.equal(rows.length, 1, m.label);
        w.rewritten.push([table, column, m.token, next]);
      }
    },
    undo: async () => {
      for (const [table, column, was, now] of w.rewritten.splice(0)) await db.rows(`update ${table} set ${column} = replace(${column}, $1, $2) where strpos(${column}, $1) > 0`, [now, was]);
    },
  },
};

describe("twins: what a student isn't told changes nothing they get", () => {
  before(() => (w.rewritten = []));
  for (const p of PHASES) {
    test(`the exam: ${p}`, async (t) => {
      await enter(p);
      const was = await look("student");
      // Asking twice gives the same: any difference below comes from the change.
      same(was, await look("student"), "asked twice");
      for (const [what, fact] of Object.entries(FACTS)) {
        if (!fact.phases.includes(p)) continue;
        await t.test(what, async () => {
          await fact.change();
          try {
            same(was, await look("student"), what);
          } finally {
            await fact.undo();
          }
        });
      }
    });
  }
});
