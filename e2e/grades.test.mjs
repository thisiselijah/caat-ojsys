// Grades: the staff's grades table, its CSV, the submissions list, and the
// student's own score, all from the same scoring (web/src/lib/grades.ts).
// Results are written straight into the database: no worker is needed.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { startDatabase, startWeb, tempDir, webRequire } from "./harness.mjs";

const { SignJWT } = webRequire("jose");
const secret = randomBytes(32).toString("hex");

let db, tmp, web, w;

const id = async (sql, params) => (await db.one(`${sql} returning id`, params)).id;

async function user(account, identity = "student") {
  const userId = await id("insert into users (account, password, identity) values ($1, 'x', $2)", [account, identity]);
  const jwt = await new SignJWT({ userId, version: 0 }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  return { id: userId, account, cookie: `session=${jwt}` };
}

/** A submission with per-case verdicts (null = still PENDING, "CE" = no cases at all). Returns its public ref. */
async function submit(who, problem, cases) {
  const verdict = cases === null ? "PENDING" : cases === "CE" || cases === "SE" ? cases : cases.every((v) => v === "AC") ? "AC" : cases.find((v) => v !== "AC");
  const { id: subId, ref } = await db.one(
    "insert into submissions (user_id, problem_id, assignment_id, language, code, verdict) values ($1, $2, $3, 'cpp', 'int main(){}', $4) returning id, ref",
    [who.id, problem.id, w.assignment, verdict],
  );
  if (Array.isArray(cases)) {
    for (const [i, v] of cases.entries()) {
      await db.rows(
        "insert into submission_results (submission_id, position, testcase_id, verdict, time_ms, memory_kb) values ($1, $2, $3, $4, 1, 1)",
        [subId, i + 1, problem.cases[i], v],
      );
    }
  }
  return ref;
}

const get = (who, path) =>
  fetch(web.url + path, { headers: { Cookie: who?.cookie ?? "" }, redirect: "manual" });

before(async () => {
  db = await startDatabase();
  tmp = tempDir();
  // A short statement timeout, to see it work without waiting 30 seconds ("the database connection" below).
  web = await startWeb(tmp.dir, { DATABASE_URL: db.url, SESSION_SECRET: secret, GO_JUDGE_URL: "http://127.0.0.1:9", DATABASE_STATEMENT_TIMEOUT_MS: "4000" });

  const course = await id("insert into courses (name_zh, name_en, year, semester) values ('演算法','Algo',115,1)");
  const other = await id("insert into courses (name_zh, name_en, year, semester) values ('別課','Other',115,1)");
  const problem = async (title, n) => {
    const pid = await id("insert into problems (title) values ($1)", [title]);
    const cases = [];
    for (let i = 1; i <= n; i++) {
      cases.push(await id("insert into testcases (problem_id, position, input, output, is_sample) values ($1, $2, 'x', 'y', $3)", [pid, i, i === 1]));
    }
    return { id: pid, cases };
  };
  const p1 = await problem("Sort", 3);
  const p2 = await problem("=SUM(1)", 2);
  const assignment = await id("insert into assignments (course_id, title, starts_at, ends_at) values ($1, 'HW 1', now() - interval '1 hour', now() + interval '1 day')", [course]);
  await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 1, 10), ($1, $3, 2, 100)", [assignment, p1.id, p2.id]);

  w = { course, assignment, p1, p2 };
  const member = (who, c = course, role = "student") => db.rows("insert into course_members (course_id, user_id, role) values ($1, $2, $3)", [c, who.id, role]);

  w.teacher = await user("teacher", "teacher");
  w.ta = await user("ta1");
  await member(w.ta, course, "ta");
  w.otherTa = await user("ta2");
  await member(w.otherTa, other, "ta");
  w.s1 = await user("S001");
  w.s2 = await user("S002");
  w.s3 = await user("S003");
  w.s4 = await user("S004");
  w.gone = await user("=HYPERLINK(1)");
  for (const s of [w.s1, w.s2, w.s3, w.s4]) await member(s);

  // S001, homework: the best one counts: 10 (not the later 3.33) + 50 (not the later CE's 0).
  // In an exam the last one would: 3.33 + 0 (see "exams count the last submission").
  w.s1Full = await submit(w.s1, p1, ["AC", "AC", "AC"]);
  w.s1Last = await submit(w.s1, p1, ["AC", "WA", "WA"]);
  await submit(w.s1, p2, ["AC", "WA"]);
  await submit(w.s1, p2, "CE");
  // S002: 2 of 3 cases of a 10-point problem is 6.67, not 6 (submissions.score would say 66).
  // A system error isn't the student's and never counts, in either rule → 100.
  await submit(w.s2, p1, ["AC", "AC", "TLE"]);
  await submit(w.s2, p2, "CE");
  await submit(w.s2, p2, ["AC", "AC"]);
  await submit(w.s2, p2, "SE");
  // S003: nothing. S004: still in the queue.
  await submit(w.s4, p2, null);
  // Left the course after submitting (never a member here): still graded.
  await submit(w.gone, p1, ["WA", "AC", "WA"]);
  // The course's TA tried the problem: not a student, not graded.
  w.taSub = await submit(w.ta, p1, ["AC", "AC", "AC"]);
});

after(async () => {
  web?.stop();
  await db?.close();
  tmp?.remove();
});

const base = () => `/dashboard/courses/${w.course}/assignments/${w.assignment}`;

function parseCsv(text) {
  // Enough for this file: quoted fields without newlines.
  return text
    .trimEnd()
    .split("\r\n")
    .map((line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].slice(0, -1).map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"')));
}

describe("grades.csv", () => {
  test("the grader's format, with exact scores", async () => {
    const res = await get(w.teacher, `${base()}/grades.csv`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/csv/);
    assert.match(res.headers.get("content-disposition"), /^attachment; filename="grades-\d+\.csv"; filename\*=UTF-8''/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "BOM for Excel");
    const [header, ...rows] = parseCsv(new TextDecoder().decode(bytes)); // drops the BOM
    assert.deepEqual(header, ["student_id", "score", "max_score", "passed", "total", "status", "A Sort", "B =SUM(1)", "submissions"]);

    const by = Object.fromEntries(rows.map((r) => [r[0], r]));
    assert.deepEqual(Object.keys(by).sort(), ["'=HYPERLINK(1)", "S001", "S002", "S003", "S004"], "students and leavers, no TA");
    assert.deepEqual(by.S001, ["S001", "60.00", "110.00", "4", "5", "ok", "10.00", "50.00", "4"]);
    assert.deepEqual(by.S002, ["S002", "106.67", "110.00", "4", "5", "ok", "6.67", "100.00", "4"]);
    assert.deepEqual(by.S003, ["S003", "0.00", "110.00", "0", "5", "no_submission", "0.00", "0.00", "0"]);
    assert.deepEqual(by.S004, ["S004", "0.00", "110.00", "0", "5", "judging", "0.00", "0.00", "1"]);
    assert.deepEqual(by["'=HYPERLINK(1)"], ["'=HYPERLINK(1)", "3.33", "110.00", "1", "5", "left_course", "3.33", "0.00", "1"]);
  });

  test("all-or-nothing: a problem's points only when every case passed", async () => {
    await db.rows("update assignments set scoring = 'all_or_nothing' where id = $1", [w.assignment]);
    try {
      const rows = parseCsv(new TextDecoder().decode(await (await get(w.teacher, `${base()}/grades.csv`)).arrayBuffer())).slice(1);
      const by = Object.fromEntries(rows.map((r) => [r[0], r]));
      // S001: Sort 3/3 → 10, =SUM(1) 1/2 → 0 (ties with the CE, but passed a larger share). S002: 2/3 → 0, 2/2 → 100.
      assert.deepEqual(by.S001.slice(1, 8), ["10.00", "110.00", "4", "5", "ok", "10.00", "0.00"]);
      assert.deepEqual(by.S002.slice(1, 8), ["100.00", "110.00", "4", "5", "ok", "0.00", "100.00"]);
      const html = await (await get(w.teacher, `${base()}/grades`)).text();
      assert.ok(html.includes("全對才給分"));
    } finally {
      await db.rows("update assignments set scoring = 'proportional' where id = $1", [w.assignment]);
    }
  });

  test("subtasks: a weight only for a whole group, everywhere the same, and past submissions follow", async () => {
    const { p1 } = w;
    const csv = async () => {
      const rows = parseCsv(new TextDecoder().decode(await (await get(w.teacher, `${base()}/grades.csv`)).arrayBuffer())).slice(1);
      return Object.fromEntries(rows.map((r) => [r[0], r[6]]));
    };
    const api = async () => (await (await get(w.s2, `/api/submissions?problemId=${p1.id}`)).json())[0];
    const group = (i, name) => db.rows("update testcases set group_name = $2 where id = $1", [p1.cases[i], name]);
    await db.rows("insert into subtasks (problem_id, name, position, weight) values ($1, 'SUB_ONE', 1, 3), ($1, 'SUB_TWO', 2, 1), ($1, 'SUB_EMPTY', 3, 50)", [p1.id]);
    try {
      assert.equal((await csv()).S002, "6.67", "no case in any: as before");
      // S002 passed 1 and 2 of 3; the leaver only 2.
      await group(0, "SUB_ONE");
      await group(1, "SUB_ONE");
      await group(2, "SUB_TWO");
      assert.deepEqual(await csv(), { S001: "10.00", S002: "7.50", S003: "0.00", S004: "0.00", "'=HYPERLINK(1)": "0.00" });
      assert.deepEqual((await api()).subtasks, [{ name: "SUB_ONE", weight: 3, passed: 2, total: 2 }, { name: "SUB_TWO", weight: 1, passed: 0, total: 1 }]);
      const { ref } = await api();
      const html = (await (await get(w.s2, `/submissions/${ref}`)).text()).replaceAll("<!-- -->", "");
      assert.match(html, /7\.50／10 分/);
      assert.ok(html.includes("7.50／7.50") && html.includes("0／2.50") && !html.includes("SUB_EMPTY"));
      assert.match((await (await get(w.teacher, `${base()}/submissions?student=S002&problem=${p1.id}`)).text()).replaceAll("<!-- -->", ""), />7\.50</);

      // The failed case out of every subtask: it no longer counts, though the verdict stays TLE.
      await group(2, null);
      assert.equal((await csv()).S002, "10.00");
      await db.rows("update assignments set scoring = 'all_or_nothing' where id = $1", [w.assignment]);
      assert.equal((await csv()).S002, "10.00", "every subtask passed");
      await group(2, "SUB_TWO");
      assert.equal((await csv()).S002, "0.00");

      // An exam whose results aren't out: nothing of it.
      await db.rows("update assignments set kind = 'exam', ends_at = now() - interval '1 second' where id = $1", [w.assignment]);
      const hidden = await api();
      assert.deepEqual([hidden.subtasks, hidden.total, hidden.maxPoints], [[], 0, null]);
      assert.doesNotMatch(await (await get(w.s2, `/submissions/${ref}`)).text(), /SUB_ONE/);
    } finally {
      await db.rows("update assignments set kind = 'homework', scoring = 'proportional', ends_at = now() + interval '1 day' where id = $1", [w.assignment]);
      await db.rows("update testcases set group_name = null where problem_id = $1", [p1.id]);
      await db.rows("delete from subtasks where problem_id = $1", [p1.id]);
    }
  });

  test("exams count the last submission, even when worse", async () => {
    await db.rows("update assignments set kind = 'exam' where id = $1", [w.assignment]);
    try {
      const rows = parseCsv(new TextDecoder().decode(await (await get(w.teacher, `${base()}/grades.csv`)).arrayBuffer())).slice(1);
      const by = Object.fromEntries(rows.map((r) => [r[0], r]));
      // S001: Sort's last is 1/3 → 3.33, =SUM(1)'s last is a CE → 0. S002: the SE is skipped either way.
      assert.deepEqual(by.S001, ["S001", "3.33", "110.00", "1", "5", "ok", "3.33", "0.00", "4"]);
      assert.deepEqual(by.S002.slice(1, 8), ["106.67", "110.00", "4", "5", "ok", "6.67", "100.00"]);
      const html = await (await get(w.teacher, `${base()}/grades`)).text();
      assert.ok(html.includes("每題以最後一次提交計分"));
      assert.ok(html.includes(`/submissions/${w.s1Last}"`) && !html.includes(`/submissions/${w.s1Full}"`), "links the last one");
    } finally {
      await db.rows("update assignments set kind = 'homework' where id = $1", [w.assignment]);
    }
  });

  test("an end brought forward: what came in after it doesn't count", async () => {
    // The end set to the moment S001's last Sort came in: it and everything after it are out.
    const [{ ends_at: end }] = await db.rows("select ends_at from assignments where id = $1", [w.assignment]);
    await db.rows("update assignments set kind = 'exam', ends_at = (select created_at from submissions where ref = $2) where id = $1", [w.assignment, w.s1Last]);
    try {
      const rows = parseCsv(new TextDecoder().decode(await (await get(w.teacher, `${base()}/grades.csv`)).arrayBuffer())).slice(1);
      const by = Object.fromEntries(rows.map((r) => [r[0], r]));
      // S001: only the full Sort (3/3) came in before; =SUM(1) none. S002 submitted after S001: nothing counts.
      assert.deepEqual(by.S001, ["S001", "10.00", "110.00", "3", "5", "ok", "10.00", "0.00", "1"]);
      assert.deepEqual(by.S002.slice(1, 9), ["0.00", "110.00", "0", "5", "no_submission", "0.00", "0.00", "0"]);
      // The submissions are still listed, marked.
      const list = await (await get(w.teacher, `${base()}/submissions?student=S001`)).text();
      assert.equal(list.match(/>（截止後，不計分）</g)?.length, 3, "the three after the end");
    } finally {
      await db.rows("update assignments set kind = 'homework', ends_at = $2 where id = $1", [w.assignment, end]);
    }
  });

  test("only the course's teachers and TAs", async () => {
    assert.equal((await get(w.ta, `${base()}/grades.csv`)).status, 200);
    for (const who of [w.otherTa, w.s1, null]) {
      const res = await get(who, `${base()}/grades.csv`);
      assert.notEqual(res.status, 200, who?.account ?? "anonymous");
      assert.doesNotMatch(await res.text(), /S001/);
    }
  });

  test("an assignment of another course is not found under this one", async () => {
    const other = await db.one("select id from courses where name_en = 'Other'");
    const res = await get(w.teacher, `/dashboard/courses/${other.id}/assignments/${w.assignment}/grades.csv`);
    assert.equal(res.status, 404);
  });
});

describe("grades page", () => {
  test("table, statistics and the system-error notice", async () => {
    const html = await (await get(w.teacher, `${base()}/grades`)).text();
    for (const s of ["S001", "S002", "S003", "S004", "6.67", "已退出課程", "未繳交", "Judge 中", "需要人工確認", "下載 CSV", "各測資通過率"]) {
      assert.ok(html.includes(s), s);
    }
    assert.ok(html.includes(`/submissions/${w.s1Full}"`), "links the best submission");
    assert.ok(!html.includes(`/submissions/${w.s1Last}"`), "not a later, worse one");
    assert.ok(html.includes("每題取得分最高的那次提交"));
    assert.ok(!html.includes(">ta1<"), "the TA is not a row");
  });

  test("hidden from other courses' TAs and students", async () => {
    for (const who of [w.otherTa, w.s1]) {
      const html = await (await get(who, `${base()}/grades`)).text();
      assert.ok(!html.includes("S002"), who.account);
    }
  });
});

describe("submissions page", () => {
  test("lists, filters and marks TAs", async () => {
    await db.rows("update submissions set code = $2 where id = $1", [(await db.one("select id from submissions where ref = $1", [w.taSub])).id, "#include <unistd.h>\n// CODE_NOT_SENT\nint main(){sleep(5);}"]);
    const all = await (await get(w.teacher, `${base()}/submissions`)).text();
    assert.equal(all.replaceAll("<!-- -->", "").match(/使用 sleep</g)?.length, 1, "marked, that one only");
    assert.ok(!all.includes("CODE_NOT_SENT"), "the code stays on the server");
    assert.ok(all.includes(`/submissions/${w.taSub}"`) && all.includes("（助教）"));
    assert.ok(all.includes("（已退出）"));

    const s1 = await (await get(w.ta, `${base()}/submissions?student=s00`)).text();
    assert.ok(s1.includes("S001") && s1.includes("S002"), "prefix, case-insensitive");
    const one = await (await get(w.ta, `${base()}/submissions?student=S001&problem=${w.p2.id}`)).text();
    assert.ok(one.includes("50") && !one.includes("S002"));
    const se = await (await get(w.teacher, `${base()}/submissions?verdict=SE`)).text();
    assert.ok(se.includes("S002") && !se.includes("S001"));
    const none = await (await get(w.teacher, `${base()}/submissions?student=%25`)).text();
    assert.ok(none.includes("沒有符合條件的提交"), "% is not a wildcard");
  });

  test("hidden from other courses' TAs", async () => {
    const html = await (await get(w.otherTa, `${base()}/submissions`)).text();
    assert.ok(!html.includes("S001"));
  });
});

test("the student sees the same score as the grades table", async () => {
  const html = await (await get(w.s2, `/courses/${w.course}/assignments/${w.assignment}`)).text();
  assert.match(html, /我的得分\D*106\.67/);
  const s1 = await (await get(w.s1, `/courses/${w.course}/assignments/${w.assignment}`)).text();
  assert.match(s1, /我的得分\D*60(?!\.)/, "the best submissions, not the worse later ones");
  assert.ok(s1.includes("每題取得分最高的那次提交"));
});

describe("the database connection", () => {
  const poll = (who) => get(who, `/api/submissions?problemId=${w.p1.id}`);

  test("the site outlives PostgreSQL dropping its connections", async () => {
    assert.equal((await poll(w.s1)).status, 200);
    // What a restart of PostgreSQL does to idle connections: the site must reconnect.
    const { n } = await db.one("select count(pg_terminate_backend(pid))::int as n from pg_stat_activity where application_name = 'caat-oj-web'");
    assert.ok(n >= 1, "the site's connections are named");
    await new Promise((r) => setTimeout(r, 500));
    assert.equal((await poll(w.s1)).status, 200, "still up, on new connections");
  });

  test("a query stuck behind a lock gives up instead of hanging the request", async () => {
    const { Client } = webRequire("pg");
    const locker = new Client({ connectionString: db.url });
    await locker.connect();
    try {
      await locker.query("begin; lock table users in access exclusive mode");
      const started = Date.now();
      const res = await poll(w.s1);
      const took = Date.now() - started;
      assert.equal(res.status, 500);
      assert.ok(took >= 3500 && took < 15_000, `gave up after the statement timeout (${took} ms)`);
    } finally {
      await locker.query("rollback").catch(() => {});
      await locker.end();
    }
    assert.equal((await poll(w.s1)).status, 200, "fine again once the lock is gone");
  });
});

test("the database gives every submission its own ref", async () => {
  const fresh = await startDatabase();
  try {
    const one = async (sql, params) => (await fresh.one(`${sql} returning id`, params)).id;
    const u = await one("insert into users (account, password) values ('old', 'x')");
    const p = await one("insert into problems (title) values ('old')");
    await fresh.rows("insert into submissions (user_id, problem_id, language, code, practice) select $1, $2, 'cpp', 'x', true from generate_series(1, 200)", [u, p]);

    const refs = (await fresh.rows("select ref from submissions")).map((r) => r.ref);
    assert.equal(refs.length, 200);
    assert.equal(new Set(refs).size, 200);
    for (const ref of refs) assert.match(ref, /^[2-9A-HJKMNP-TV-Z]{8}$/);
    await assert.rejects(fresh.rows("update submissions set ref = $1 where ref <> $1", [refs[0]]), /submissions_ref_unique/);
  } finally {
    await fresh.close();
  }
});
