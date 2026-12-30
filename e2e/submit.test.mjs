// Browser-style submit (Server Action) → worker → go-judge → result pages.
// Builds a copy of web/ in a temp directory, so a running `next dev` is untouched.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { WEB, buildWorker, freePort, onExit, startDatabase, startProxy, startWorker, tempDir, until, webRequire } from "./harness.mjs";

const { encodeReply } = webRequire("next/dist/compiled/react-server-dom-turbopack/client.node");
const { SignJWT } = webRequire("jose");
const secret = randomBytes(32).toString("hex");
const AC = '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}\n';
const WA = '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<(int)((unsigned)a+b)<<"\\n";}\n';

let db, proxy, tmp, app, worker, stopServer, base, actionId, students, teacher, other, pid, cid, open, ended, foreign;

before(async () => {
  buildWorker();
  db = await startDatabase();
  proxy = await startProxy();
  tmp = tempDir();
  app = path.join(tmp.dir, "web");
  fs.cpSync(WEB, app, {
    recursive: true,
    verbatimSymlinks: true,
    mode: fs.constants.COPYFILE_FICLONE,
    filter: (src) => {
      const rel = path.relative(WEB, src);
      const top = rel.split(path.sep)[0];
      // Nor the offline C/C++ reference (npm run cppreference): 350 MB the tests don't read.
      if (rel === path.join("public", "cppreference") || rel.startsWith(path.join("public", "cppreference."))) return false;
      return top !== ".next" && !top.startsWith(".env") && top !== "tsconfig.tsbuildinfo";
    },
  });
  const env = { ...process.env, NODE_ENV: "production", DATABASE_URL: db.url, SESSION_SECRET: secret };
  delete env.NODE_TEST_CONTEXT;
  execFileSync("npm", ["run", "build"], { cwd: app, env, stdio: ["ignore", "ignore", "inherit"] });

  const manifest = JSON.parse(fs.readFileSync(path.join(app, ".next/server/server-reference-manifest.json"), "utf8"));
  actionId = Object.entries(manifest.node).find(([, v]) => v.exportedName === "submitSolution")[0];

  const port = await freePort();
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: app, env, stdio: "ignore" });
  stopServer = onExit(() => server.kill());
  base = `http://127.0.0.1:${port}`;
  await until("web server", () => fetch(base).then((r) => r.ok, () => false), 60_000);

  worker = startWorker({ databaseUrl: db.url, goJudgeUrl: proxy.url, cwd: tmp.dir });
  await worker.ready();

  const id = async (sql, params) => (await db.one(`${sql} returning id`, params)).id;
  const user = async (account, identity) => {
    const userId = await id("insert into users (account, password, identity) values ($1, 'x', $2)", [account, identity]);
    const jwt = await new SignJWT({ userId }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(secret));
    return { userId, cookie: `session=${jwt}` };
  };
  students = await user("student", "student");
  other = await user("other", "student");
  teacher = await user("teacher", "teacher");
  pid = await id("insert into problems (title) values ('A+B')");
  await db.rows("insert into testcases (problem_id, position, input, output, is_sample) values ($1,1,'1 2','3',true), ($1,2,'40 2','42',false), ($1,3,'2000000000 2000000000','4000000000',false)", [pid]);
  cid = await id("insert into courses (name_zh, name_en, year, semester) values ('課','C',115,1)");
  const cid2 = await id("insert into courses (name_zh, name_en, year, semester) values ('別課','D',115,1)");
  await db.rows("insert into course_members (course_id, user_id) values ($1, $2)", [cid, students.userId]);
  const assignment = async (course, from, to) => {
    const aid = await id("insert into assignments (course_id, title, starts_at, ends_at) values ($1, 'hw', now() + $2::interval, now() + $3::interval)", [course, from, to]);
    await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 1, 50)", [aid, pid]);
    return aid;
  };
  open = await assignment(cid, "-1 hour", "1 day");
  ended = await assignment(cid, "-2 days", "-1 day");
  foreign = await assignment(cid2, "-1 hour", "1 day");
});

after(async () => {
  if (worker) await worker.stop();
  stopServer?.();
  await proxy?.down();
  await db?.close();
  tmp?.remove();
});

async function submit(who, overrides = {}) {
  const args = { key: randomUUID(), problemId: pid, language: "cpp", assignmentId: open, code: AC, ...overrides };
  const res = await fetch(`${base}/problems/${pid}`, {
    method: "POST",
    body: await encodeReply([args]),
    headers: { "Next-Action": actionId, Accept: "text/x-component", Origin: base, Cookie: who?.cookie ?? "" },
  });
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("1:"));
  assert.ok(line, text.slice(0, 300));
  return JSON.parse(line.slice(2));
}

const page = async (who, url) => (await (await fetch(base + url, { headers: { Cookie: who.cookie } })).text()).replaceAll("<!-- -->", "");
const skipCooldown = () => db.rows("update submissions set created_at = now() - interval '1 minute'");
// By the public ref that submitting returns (submissions.ref).
const judged = (ref) =>
  until(`submission ${ref}`, async () => {
    const s = await db.one("select * from submissions where ref = $1", [ref]);
    return !["PENDING", "JUDGING"].includes(s.verdict) && s;
  }, 60_000);

test("the editor links to the C/C++ reference only once it is installed", async () => {
  // The editor is drawn in the browser; its props, the link among them, are in the page.
  assert.doesNotMatch(await page(students, `/problems/${pid}`), /cppreference/, "no link to pages that aren't there");
  const reference = path.join(app, "public", "cppreference");
  fs.mkdirSync(path.join(reference, "en"), { recursive: true });
  fs.writeFileSync(path.join(reference, "en", "cpp.html"), "<title>C++ reference</title>");
  fs.writeFileSync(path.join(reference, "VERSION"), "test\n"); // written last by scripts/cppreference.ts
  try {
    assert.match(await page(students, `/problems/${pid}`), /\/cppreference\/en\/cpp\.html/);
  } finally {
    fs.rmSync(reference, { recursive: true, force: true });
  }
});

test("invalid submissions are rejected and not stored", async () => {
  const rejected = async (who, overrides, error) => assert.deepEqual(await submit(who, overrides), { ok: false, error });
  await rejected(students, { assignmentId: ended }, "作業已截止");
  await rejected(students, { assignmentId: foreign }, "你不能提交到這份作業");
  await rejected(students, { assignmentId: null }, "請選擇要提交的作業");
  await rejected(students, { code: "  " }, "程式碼是空的");
  await rejected(students, { language: "java" }, "不支援的語言");
  // The assignment's languages: C only here.
  const { id: cOnly } = await db.one("insert into assignments (course_id, title, starts_at, ends_at, languages) values ($1, 'C only', now() - interval '1 hour', now() + interval '1 day', '{c}') returning id", [cid]);
  await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 1, 50)", [cOnly, pid]);
  await rejected(students, { assignmentId: cOnly }, "這份作業只接受 C11");
  await rejected(students, { problemId: "1; drop" }, "參數錯誤");
  await rejected(null, {}, "請先登入");
  assert.equal((await db.rows("select id from submissions")).length, 0);
});

test("sent all at once, the cooldown and the cap still hold", async () => {
  const burst = async (who, overrides) => {
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => submit(who, { code: `${AC}// ${i}\n`, ...overrides })));
    return [answers.filter((a) => a.ok).length, [...new Set(answers.filter((a) => !a.ok).map((a) => a.error))]];
  };
  assert.deepEqual(await burst(students), [1, ["這題提交太頻繁，請 10 秒後再試"]]);
  // Practice has no cooldown, only the cap. Kept waiting, so that none makes room for another.
  await db.rows("alter table submissions alter column next_attempt_at set default now() + interval '1 hour'");
  try {
    assert.deepEqual(await burst(teacher, { assignmentId: null }), [5, ["還有提交在等待 Judge，請稍候"]]);
  } finally {
    await db.rows("alter table submissions alter column next_attempt_at drop default");
    await db.rows("delete from submit_keys");
    await db.rows("delete from submissions");
  }
});

test("the cooldown is per problem, the cap over all of them", async () => {
  const more = [];
  for (let i = 0; i < 5; i++) {
    const { id } = await db.one("insert into problems (title) values ($1) returning id", [`P${i}`]);
    await db.rows("insert into testcases (problem_id, position, input, output) values ($1, 1, '1 2', '3')", [id]);
    await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, $3, 10)", [open, id, i + 2]);
    more.push(id);
  }
  await db.rows("alter table submissions alter column next_attempt_at set default now() + interval '1 hour'");
  try {
    assert.equal((await submit(students)).ok, true);
    assert.deepEqual(await submit(students, { code: WA }), { ok: false, error: "這題提交太頻繁，請 10 秒後再試" });
    // The other problems at once, together: four more fit under the cap, whichever they are.
    const answers = await Promise.all(more.map((problemId) => submit(students, { problemId })));
    assert.equal(answers.filter((a) => a.ok).length, 4, JSON.stringify(answers));
    assert.deepEqual(answers.find((a) => !a.ok), { ok: false, error: "還有提交在等待 Judge，請稍候" });
    assert.equal((await submit(other, { problemId: more[0] })).ok, false, "not in the course");
  } finally {
    await db.rows("alter table submissions alter column next_attempt_at drop default");
    await db.rows("delete from submit_keys");
    await db.rows("delete from submissions");
    await db.rows("delete from assignment_problems where problem_id = any($1)", [more]);
    await db.rows("delete from problems where id = any($1)", [more]);
  }
});

test("the same code again only once the latest is judged, or after another", async () => {
  const same = { ok: false, error: "這份程式已經送出，正在等待評測，不用重交" };
  const practise = (code, more) => submit(teacher, { assignmentId: null, code, ...more });
  // Kept waiting, so that nothing is judged in between.
  await db.rows("alter table submissions alter column next_attempt_at set default now() + interval '1 hour'");
  try {
    const answers = await Promise.all(Array.from({ length: 5 }, () => practise(AC)));
    assert.equal(answers.filter((a) => a.ok).length, 1, "sent all at once: one");
    assert.deepEqual(answers.find((a) => !a.ok), same);
    assert.deepEqual(await practise(AC.replaceAll("\n", "\r\n")), same, "line endings don't make it another");
    assert.equal((await practise(WA)).ok, true, "changed code");
    assert.equal((await practise(AC)).ok, true, "back to the first: the last one counts in an exam");
    await db.rows("update submissions set verdict = 'JUDGING', lease_token = gen_random_uuid(), lease_expires_at = now() + interval '10 minutes'");
    assert.deepEqual(await practise(AC), same, "being judged");
    await db.rows("update submissions set verdict = 'AC', judged_at = now(), lease_token = null, lease_expires_at = null");
    assert.equal((await practise(AC)).ok, true, "judged");
    // Someone else's, and for a grade: the cooldown aside, the same rule.
    assert.equal((await submit(students)).ok, true, "another student's doesn't matter");
    await skipCooldown();
    assert.deepEqual(await submit(students), same);
  } finally {
    await db.rows("alter table submissions alter column next_attempt_at drop default");
    await db.rows("delete from submit_keys");
    await db.rows("delete from submissions");
  }
});

test("submit, get judged, see the result", async () => {
  const first = await submit(students, { code: WA });
  assert.match(first.ref, /^[2-9A-HJKMNP-TV-Z]{8}$/);
  assert.equal(first.submissionId, undefined, "no id: it tells how many submissions there are");
  const wa = await judged(first.ref);
  assert.deepEqual([wa.verdict, wa.score], ["WA", 66]);
  assert.deepEqual(await submit(students), { ok: false, error: "這題提交太頻繁，請 10 秒後再試" });
  await skipCooldown();
  const ac = await judged((await submit(students)).ref);
  assert.equal(ac.verdict, "AC");

  const api = JSON.parse(await page(students, `/api/submissions?problemId=${pid}`));
  // The problem is worth 50 in this assignment: WA passed 2 of 3 cases.
  assert.deepEqual(
    api.map((s) => [s.ref, s.verdict, s.passed, s.total, s.maxPoints, s.scoring]),
    [[ac.ref, "AC", 3, 3, 50, "proportional"], [wa.ref, "WA", 2, 3, 50, "proportional"]],
  );
  assert.ok(api.every((s) => !("id" in s)));
  assert.deepEqual(JSON.parse(await page(other, `/api/submissions?problemId=${pid}`)), []);
  assert.equal((await fetch(`${base}/api/submissions?problemId=${pid}`)).status, 401);

  const detail = await page(students, `/submissions/${wa.ref}`);
  assert.ok(detail.includes(`${wa.ref.slice(0, 4)}-${wa.ref.slice(4)}`), "shown as XXXX-XXXX");
  assert.ok((await page(students, `/submissions/${wa.ref.slice(0, 4)}-${wa.ref.slice(4).toLowerCase()}`)).includes("Wrong Answer：答案錯誤"), "dash and case don't matter");
  assert.ok(!(await page(students, `/submissions/${wa.id}`)).includes("Wrong Answer：答案錯誤"), "the id is not an address");
  for (const text of ["Wrong Answer：答案錯誤", "33.33／50 分", "通過 2／3 筆測資", "範例"]) assert.ok(detail.includes(text), text);
  assert.ok(!detail.includes("66 分"), "not the share of cases as a score");
  assert.ok(!detail.includes("4000000000"), "hidden test data is not exposed");
  assert.match(await page(other, `/submissions/${wa.ref}`), /name="robots" content="noindex"/);
  assert.match(await page(teacher, `/submissions/${wa.ref}`), /Wrong Answer：答案錯誤/);

  const assignment = await page(students, `/courses/${cid}/assignments/${open}`);
  assert.match(assignment, /50<\/span>\s*<span[^>]*>／50/);
  const list = await page(students, "/submissions");
  assert.ok(list.includes(`/submissions/${ac.ref}`) && list.includes(`/submissions/${wa.ref}`));
  assert.ok(list.includes("50／50 分") && list.includes("33.33／50 分"));
});

test("a compile error reaches the result page", async () => {
  await skipCooldown();
  const { ref } = await submit(students, { code: "int main(){ return x; }" });
  assert.equal((await judged(ref)).verdict, "CE");
  assert.match(await page(students, `/submissions/${ref}`), /was not declared/);
});

test("at most 5 submissions waiting per student", async () => {
  await skipCooldown();
  await db.rows(
    `insert into submissions (user_id, problem_id, assignment_id, language, code, verdict, created_at, lease_token, lease_expires_at)
     select $1, $2, $3, 'cpp', 'x', 'JUDGING', now() - interval '1 minute', gen_random_uuid(), now() + interval '10 minutes'
     from generate_series(1, 5)`,
    [students.userId, pid, open],
  );
  assert.deepEqual(await submit(students), { ok: false, error: "還有提交在等待 Judge，請稍候" });
});

test("staff can practise, without cooldown", async () => {
  const a = await submit(teacher, { assignmentId: null });
  const b = await submit(teacher, { assignmentId: null, code: `${AC}// again\n` });
  assert.equal((await judged(a.ref)).verdict, "AC");
  assert.equal((await judged(b.ref)).verdict, "AC");
  // Practice has no points, only how many cases passed.
  const detail = await page(teacher, `/submissions/${a.ref}`);
  assert.ok(detail.includes("通過 3／3 筆測資") && !/\d+／\d+ 分/.test(detail));
});

describe("function problems on the web", () => {
  const starter = "class Solution {\npublic:\n    int STARTER_VISIBLE(int a, int b) {\n        return 0;\n    }\n};\n";
  const driver = '#include "solution.cpp"\n// DRIVER_SECRET\nint main(){int a,b;cin>>a>>b;cout<<Solution().STARTER_VISIBLE(a,b);}\n';
  const reference = starter.replace("return 0;", "return a + b; // REFERENCE_SECRET");
  let fn, checkId, checkRef, caseId;

  async function action(who, name, args) {
    const manifest = JSON.parse(fs.readFileSync(path.join(tmp.dir, "web/.next/server/server-reference-manifest.json"), "utf8"));
    const id = Object.entries(manifest.node).find(([, v]) => v.exportedName === name)[0];
    const res = await fetch(`${base}/dashboard/problems/${fn}`, {
      method: "POST",
      body: await encodeReply(args),
      redirect: "manual",
      headers: { "Next-Action": id, Accept: "text/x-component", Origin: base, Cookie: who.cookie },
    });
    return res.text();
  }

  before(async () => {
    fn = (await db.one("insert into problems (title, mode) values ('fn', 'function') returning id")).id;
    await db.rows(
      "insert into problem_languages (problem_id, language, starter_code, driver_code, reference_code) values ($1, 'cpp', $2, $3, $4)",
      [fn, starter, driver, reference],
    );
    await db.rows("insert into testcases (problem_id, position, input, output, is_sample) values ($1, 1, '1 2', '3', true), ($1, 2, '70000 7', null, true)", [fn]);
    await db.rows("insert into assignment_problems (assignment_id, problem_id, position) values ($1, $2, 2)", [open, fn]);
    caseId = (await db.one("select id from testcases where problem_id = $1 and output is null", [fn])).id;
    await action(teacher, "saveWorkbench", [fn, {}, true]);
    const check = await db.one("select id, ref from submissions where problem_id = $1 and check_revision is not null", [fn]);
    checkId = check.id;
    checkRef = check.ref;
    await judged(checkRef);
  });

  test("students get the signature, never the driver, the reference or an unanswered case", async () => {
    const html = await page(students, `/problems/${fn}`);
    assert.ok(html.includes("STARTER_VISIBLE"));
    assert.doesNotMatch(html, /DRIVER_SECRET|REFERENCE_SECRET|70000/);
    assert.doesNotMatch(await page(students, `/dashboard/problems/${fn}`), /DRIVER_SECRET|REFERENCE_SECRET|70000/);
  });

  test("checks don't show up as submissions, not even for whoever ran them", async () => {
    assert.deepEqual(JSON.parse(await page(teacher, `/api/submissions?problemId=${fn}`)), []);
    assert.ok(!(await page(teacher, "/submissions")).includes(`/submissions/${checkRef}`));
    for (const who of [students, teacher]) {
      assert.doesNotMatch(await page(who, `/submissions/${checkRef}`), /REFERENCE_SECRET|70007/);
    }
  });

  test("students can't call the workbench's actions", async () => {
    const state = () =>
      db.one(
        `select (select to_jsonb(p) from problems p where p.id = $1) as problem,
                (select jsonb_agg(l order by l.language) from problem_languages l where l.problem_id = $1) as languages,
                (select jsonb_agg(t order by t.id) from testcases t where t.problem_id = $1) as cases,
                (select count(*) from submissions where problem_id = $1) as submissions`,
        [fn],
      );
    const before = await state();
    const calls = [
      ["saveWorkbench", [fn, { title: { from: "fn", to: "pwned" } }, true]],
      ["saveWorkbench", [fn, { languages: { from: "cpp", to: "cpp,python" }, "driver:python": { from: "", to: "import solution" } }, false]],
      ["acceptAnswers", [fn, checkId, [caseId]]],
      ["loadCheckOutput", [fn, checkId, 2]],
      ["loadTestcase", [fn, caseId]],
      ["updateTestcase", [fn, caseId, "x", new FormData()]],
    ];
    for (const [name, args] of calls) {
      assert.doesNotMatch(await action(students, name, args), /70000|70007|DRIVER_SECRET|REFERENCE_SECRET/, name);
    }
    assert.deepEqual(await state(), before);
  });

  test("a stale save is refused, field by field", async () => {
    assert.match(await action(teacher, "saveWorkbench", [fn, { title: { from: "not what is stored", to: "x" } }, false]), /已被其他人修改/);
    assert.equal((await db.one("select title from problems where id = $1", [fn])).title, "fn");
    assert.match(await action(teacher, "saveWorkbench", [fn, { judgeRevision: { from: "1", to: "9" } }, false]), /參數錯誤/);
  });

  test("accepting the reference's output fills the answer and checks again", async () => {
    await action(teacher, "acceptAnswers", [fn, checkId, [caseId]]);
    assert.equal((await db.one("select output from testcases where id = $1", [caseId])).output, "70007");
    const again = await judged((await db.one("select ref from submissions where problem_id = $1 order by id desc limit 1", [fn])).ref);
    assert.deepEqual([again.verdict, again.score], ["AC", 100]);
    assert.match(await action(teacher, "acceptAnswers", [fn, checkId, [caseId]]), /重新驗證/);
  });

  test("a function is submitted and judged; a check in the queue doesn't count against it", async () => {
    await db.rows("update submissions set verdict = 'AC' where user_id = $1 and verdict = 'JUDGING'", [students.userId]);
    await skipCooldown();
    for (const language of ["c", "python"]) {
      assert.deepEqual(await submit(students, { problemId: fn, language, code: "print(1)" }), { ok: false, error: "這題只能用 C++17" }, language);
    }
    const sent = await submit(students, { problemId: fn, code: reference });
    assert.equal((await judged(sent.ref)).score, 100);
  });

  test("another language: its own starter, driver and reference, each checked", async () => {
    const pyStarter = "def STARTER_PY(a, b):\n    return 0\n";
    const pyDriver = "from solution import *\n# DRIVER_PY_SECRET\na, b = map(int, input().split())\nprint(STARTER_PY(a, b))\n";
    const pyReference = "def STARTER_PY(a, b):\n    return a + b  # REFERENCE_PY_SECRET\n";
    const add = (driver) => ({
      languages: { from: "cpp", to: "cpp,python" },
      "starter:python": { from: "", to: pyStarter },
      "driver:python": { from: "", to: driver },
      "reference:python": { from: "", to: pyReference },
    });
    // The driver has to take the solution in.
    assert.match(await action(teacher, "saveWorkbench", [fn, add("print(1)\n"), false]), /Python 3\.12 的 Judge main 需要有一行 from solution import \*/);
    assert.equal((await db.rows("select 1 from problem_languages where problem_id = $1", [fn])).length, 1);

    const { judge_revision: before } = await db.one("select judge_revision from problems where id = $1", [fn]);
    await action(teacher, "saveWorkbench", [fn, add(pyDriver), true]);
    assert.ok((await db.one("select judge_revision from problems where id = $1", [fn])).judge_revision > before, "a new language invalidates the checks");
    // One check per language, both at the new revision, both passing.
    const checks = await db.rows(
      "select ref, language from submissions where problem_id = $1 and check_revision = (select judge_revision from problems where id = $1) order by language",
      [fn],
    );
    assert.deepEqual(checks.map((c) => c.language), ["cpp", "python"]);
    for (const c of checks) assert.deepEqual([(await judged(c.ref)).verdict, (await judged(c.ref)).score], ["AC", 100], c.language);

    // Students: both signatures, the language menu, never a driver or a reference.
    const html = await page(students, `/problems/${fn}`);
    assert.ok(html.includes("STARTER_VISIBLE") && html.includes("STARTER_PY"));
    assert.doesNotMatch(html, /DRIVER_SECRET|DRIVER_PY_SECRET|REFERENCE_SECRET|REFERENCE_PY_SECRET/);
    await skipCooldown();
    const sent = await submit(students, { problemId: fn, language: "python", code: pyReference.replace("# REFERENCE_PY_SECRET", "") });
    assert.equal((await judged(sent.ref)).score, 100);
    await skipCooldown();
    assert.deepEqual(await submit(students, { problemId: fn, language: "c", code: "int x;" }), { ok: false, error: "這題只能用 C++17、Python 3.12" });

    // Taken out again: its row goes, and with it the language.
    const workbench = await page(teacher, `/dashboard/problems/${fn}`);
    assert.match(workbench, /函式題語言/);
    assert.match(await action(teacher, "saveWorkbench", [fn, { languages: { from: "cpp,python", to: "" } }, false]), /函式題至少要有一種語言/);
    await action(teacher, "saveWorkbench", [fn, { languages: { from: "cpp,python", to: "cpp" } }, false]);
    assert.deepEqual((await db.rows("select language from problem_languages where problem_id = $1", [fn])).map((r) => r.language), ["cpp"]);
    await skipCooldown();
    assert.deepEqual(await submit(students, { problemId: fn, language: "python", code: "x = 1" }), { ok: false, error: "這題只能用 C++17" });
  });
});

describe("a press sent more than once (verification/Outage.tla)", () => {
  const rows = (key) => db.rows("select s.ref from submit_keys k join submissions s on s.id = k.submission_id where k.key = $1", [key]);
  after(() => skipCooldown()); // the tests below start from no recent submission

  test("the same key again: the same submission, not a second one", async () => {
    await skipCooldown();
    const key = randomUUID();
    const first = await submit(students, { key });
    assert.equal(first.ok, true, JSON.stringify(first));
    // Within the cooldown, and still the first answer rather than "提交太頻繁".
    assert.deepEqual(await submit(students, { key }), first);
    assert.equal((await rows(key)).length, 1);
    await judged(first.ref);
  });

  test("sent from two tabs at once: one submission, both told the same", async () => {
    await skipCooldown();
    const key = randomUUID();
    const [a, b] = await Promise.all([submit(students, { key }), submit(students, { key })]);
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.deepEqual(b, a);
    assert.equal((await db.rows("select id from submissions where ref = $1", [a.ref])).length, 1);
    await judged(a.ref);
  });

  test("a refusal stays: sent again after things changed, still refused, still nothing stored", async () => {
    await skipCooldown();
    const key = randomUUID();
    const before = (await db.rows("select id from submissions")).length;
    assert.deepEqual(await submit(students, { key, assignmentId: ended }), { ok: false, error: "作業已截止" });
    await db.rows("update assignments set ends_at = now() + interval '1 day' where id = $1", [ended]);
    try {
      assert.deepEqual(await submit(students, { key, assignmentId: ended }), { ok: false, error: "作業已截止" });
      assert.equal((await db.rows("select id from submissions")).length, before);
    } finally {
      await db.rows("update assignments set ends_at = now() - interval '1 day' where id = $1", [ended]);
    }
  });

  test("someone else's key, or none, is refused", async () => {
    await skipCooldown();
    const key = randomUUID();
    const mine = await submit(students, { key });
    assert.equal(mine.ok, true);
    assert.deepEqual(await submit(other, { key }), { ok: false, error: "參數錯誤" });
    assert.deepEqual(await submit(students, { key: undefined }), { ok: false, error: "參數錯誤" });
    assert.deepEqual(await submit(students, { key: "not-a-uuid" }), { ok: false, error: "參數錯誤" });
    await judged(mine.ref);
  });
});
