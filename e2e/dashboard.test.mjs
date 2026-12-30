// The dashboard's Server Actions and pages: protected deletes, editing assignments,
// passwords and the monitor. Builds a copy of web/, like submit.test.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { WEB, buildWorker, freePort, onExit, sleep, startDatabase, startProxy, startWorker, tempDir, until, webRequire } from "./harness.mjs";

const { encodeReply } = webRequire("next/dist/compiled/react-server-dom-turbopack/client.node");
const { SignJWT } = webRequire("jose");
const { Client } = webRequire("pg");
const secret = randomBytes(32).toString("hex");

let db, proxy, smtp, tmp, stopServer, base, manifest, teacher, ta;
let serial = 0;

/** An SMTP server that keeps what it is sent. `fail` refuses every mail. */
async function startSmtp() {
  const box = { mails: [], fail: false };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.write("220 sink\r\n");
    let buffer = "";
    let mail = null;
    socket.on("data", (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (mail?.data) {
          if (line === ".") {
            box.mails.push({ to: mail.to, body: mail.lines.join("\n").replace(/=\n/g, "").replace(/=3D/g, "=") });
            mail = null;
            socket.write("250 ok\r\n");
          } else mail.lines.push(line);
        } else if (/^MAIL/i.test(line)) {
          mail = { lines: [] };
          socket.write(box.fail ? "550 no\r\n" : "250 ok\r\n");
        } else if (/^RCPT/i.test(line)) {
          mail.to = line.match(/<(.*)>/)[1];
          socket.write("250 ok\r\n");
        } else if (/^DATA/i.test(line)) {
          mail.data = true;
          socket.write("354 go\r\n");
        } else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  box.port = server.address().port;
  box.close = () => {
    for (const s of sockets) s.destroy();
    server.close();
  };
  return box;
}

before(async () => {
  buildWorker();
  db = await startDatabase();
  proxy = await startProxy();
  smtp = await startSmtp();
  tmp = tempDir();
  const app = path.join(tmp.dir, "web");
  fs.cpSync(WEB, app, {
    recursive: true,
    verbatimSymlinks: true,
    mode: fs.constants.COPYFILE_FICLONE,
    filter: (src) => {
      const top = path.relative(WEB, src).split(path.sep)[0];
      return top !== ".next" && !top.startsWith(".env") && top !== "tsconfig.tsbuildinfo";
    },
  });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    NODE_ENV: "production",
    DATABASE_URL: db.url,
    SESSION_SECRET: secret,
    APP_URL: base,
    GO_JUDGE_URL: proxy.url,
    SMTP_URL: `smtp://127.0.0.1:${smtp.port}`,
    MAIL_FROM: "OJ <oj@example.test>",
    STUDENT_EMAIL_DOMAIN: "school.test",
  };
  delete env.NODE_TEST_CONTEXT;
  execFileSync("npm", ["run", "build"], { cwd: app, env, stdio: ["ignore", "ignore", "inherit"] });
  manifest = Object.entries(JSON.parse(fs.readFileSync(path.join(app, ".next/server/server-reference-manifest.json"), "utf8")).node);

  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: app, env, stdio: "ignore" });
  stopServer = onExit(() => server.kill());
  await until("web server", () => fetch(base).then((r) => r.ok, () => false), 60_000);

  teacher = await user("teacher");
  ta = await taUser();
});

after(async () => {
  stopServer?.();
  smtp?.close();
  await proxy?.down();
  await db?.close();
  tmp?.remove();
});

const id = async (sql, params) => (await db.one(`${sql} returning id`, params)).id;
const n = async (sql, params) => Number((await db.one(`select count(*) as n from ${sql}`, params)).n);

async function token(payload) {
  return new SignJWT(payload).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
}

async function user(identity, account = `${identity === "student" ? "S" : identity}${10000 + serial++}`) {
  const userId = await id("insert into users (account, password, identity) values ($1, 'x', $2)", [account, identity]);
  // No version, like the sessions issued before there were versions.
  return { id: userId, account, cookie: `session=${await token({ userId })}` };
}

/** A TA: an ordinary account with the role in a course. */
async function taUser(courseId) {
  const who = await user("student", `ta${10000 + serial++}`);
  const course = courseId ?? (await id("insert into courses (name_zh, name_en, year, semester) values ('助教的課', 'T', 115, 1)"));
  await db.rows("insert into course_members (course_id, user_id, role) values ($1, $2, 'ta')", [course, who.id]);
  return who;
}

const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

/** Calls a Server Action like the browser does. */
async function act(cookie, url, name, args) {
  const entry = manifest.find(([, v]) => v.exportedName === name);
  assert.ok(entry, `no action ${name}`);
  const res = await fetch(base + url, {
    method: "POST",
    body: await encodeReply(args),
    redirect: "manual",
    headers: { "Next-Action": entry[0], Accept: "text/x-component", Origin: base, Cookie: cookie ?? "" },
  });
  const text = await res.text();
  assert.ok(res.status < 400, `${name}: ${res.status} ${text.slice(0, 300)}`);
  const location = res.headers.get("x-action-redirect")?.split(";")[0] ?? null;
  // After a redirect the body is the next page, with no result in it.
  const line = location === null && text.split("\n").find((l) => l.startsWith("1:"));
  let value = line ? JSON.parse(line.slice(2)) : undefined;
  if (value === "$undefined") value = undefined;
  const cookies = Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(";")[0].split(/=(.*)/s).slice(0, 2)));
  return { value, cookies, location, text };
}

const page = async (cookie, url) =>
  (await (await fetch(base + url, { headers: { Cookie: cookie ?? "" } })).text()).replaceAll("<!-- -->", "");

/** A course with an open assignment holding one problem, and a student in it. */
async function fixture() {
  const course = await id("insert into courses (name_zh, name_en, year, semester) values ('課', 'C', 115, 1)");
  const assignment = await id(
    "insert into assignments (course_id, title, starts_at, ends_at) values ($1, 'hw', date_trunc('minute', now()) - interval '1 hour' + interval '37 seconds', now() + interval '1 day')",
    [course],
  );
  const problem = await id("insert into problems (title) values ('p')");
  await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 1, 100)", [assignment, problem]);
  const student = await user("student");
  await db.rows("insert into course_members (course_id, user_id) values ($1, $2)", [course, student.id]);
  const url = `/dashboard/courses/${course}/assignments`;
  return { course, assignment, problem, student, url };
}

// Judged AC, with one passed case: grades are computed from the per-case results.
const submission = async ({ assignment, problem, student }) => {
  const sub = await id("insert into submissions (user_id, problem_id, assignment_id, language, code, verdict, score, judged_at) values ($1, $2, $3, 'cpp', 'x', 'AC', 100, now())", [student.id, problem, assignment]);
  await db.rows("insert into submission_results (submission_id, position, verdict, time_ms, memory_kb) values ($1, 1, 'AC', 1, 1)", [sub]);
  return sub;
};

describe("deleting: teachers take everything, TAs only what nobody submitted to", () => {
  const purged = async (f) => {
    for (const [table, where, value] of [
      ["submissions", "user_id", f.student.id],
      ["submission_results", "submission_id", f.sub],
    ]) {
      assert.equal(await n(`${table} where ${where} = $1`, [value]), 0, table);
    }
  };

  test("a TA can't delete what students submitted to, and the pages say who can", async () => {
    const f = await fixture();
    f.sub = await submission(f);
    const ta = await taUser(f.course);
    const onlyTeachers = async (url, name, args) =>
      assert.match((await act(ta.cookie, url, name, args)).value.error, /只有老師/, name);
    await onlyTeachers(f.url, "deleteAssignment", [f.course, f.assignment]);
    await onlyTeachers(`${f.url}/${f.assignment}`, "deleteAssignmentAndLeave", [f.course, f.assignment]);
    await onlyTeachers(`/dashboard/problems/${f.problem}`, "deleteProblem", [f.problem]);
    // Courses and the account list are teachers' alone.
    assert.equal((await act(ta.cookie, "/dashboard/courses", "deleteCourse", [f.course])).location, "/");
    assert.equal((await act(ta.cookie, "/dashboard/accounts", "deleteAccount", [f.student.id])).location, "/");
    await onlyTeachers(`${f.url}/${f.assignment}`, "removeAssignmentProblem", [f.assignment, f.problem]);
    assert.equal(await n("submissions where id = $1", [f.sub]), 1);
    for (const [table, value] of [["assignments", f.assignment], ["courses", f.course], ["users", f.student.id], ["problems", f.problem]]) {
      assert.equal(await n(`${table} where id = $1`, [value]), 1, table);
    }

    assert.match(await page(ta.cookie, f.url), /有 1 筆提交，只有老師可以刪除/);
    assert.match(await page(ta.cookie, `/dashboard/problems/${f.problem}`), /已有 1 筆學生提交，只有老師可以刪除/);
    assert.doesNotMatch(await page(teacher.cookie, `/dashboard/courses/${f.course}/members`), /刪除帳號/, "accounts are deleted in 帳號管理, not here");
    assert.match(await page(ta.cookie, `${f.url}/${f.assignment}`), /1 筆提交，只有老師可以移除/);
    // A teacher gets the button, and a warning that says what goes.
    const list = await page(teacher.cookie, f.url);
    assert.doesNotMatch(list, /只有老師/);
    assert.match(list, /1 位學生的 1 筆提交紀錄與成績/);
    assert.match(await page(teacher.cookie, "/dashboard/courses"), /1 筆提交紀錄與它們的成績/);
  });

  test("without submissions a TA can delete the assignment and the problem", async () => {
    const f = await fixture();
    const ta = await taUser(f.course);
    // Still in an assignment: take it out first.
    assert.match((await act(ta.cookie, `/dashboard/problems/${f.problem}`, "deleteProblem", [f.problem])).value.error, /仍被作業使用/);
    assert.equal((await act(ta.cookie, `${f.url}/${f.assignment}`, "removeAssignmentProblem", [f.assignment, f.problem])).value, undefined);
    assert.equal((await act(ta.cookie, `/dashboard/problems/${f.problem}`, "deleteProblem", [f.problem])).location, "/dashboard/problems");
    assert.equal(
      (await act(ta.cookie, `${f.url}/${f.assignment}`, "deleteAssignmentAndLeave", [f.course, f.assignment])).location,
      f.url,
    );
    for (const [table, value] of [["assignments", f.assignment], ["problems", f.problem]]) {
      assert.equal(await n(`${table} where id = $1`, [value]), 0, table);
    }
  });

  for (const [what, url, name, args, gone] of [
    ["an assignment", (f) => f.url, "deleteAssignment", (f) => [f.course, f.assignment], (f) => ["assignments", f.assignment]],
    ["an exam, from its page", (f) => `${f.url}/${f.assignment}`, "deleteAssignmentAndLeave", (f) => [f.course, f.assignment], (f) => ["assignments", f.assignment]],
    ["a course", () => "/dashboard/courses", "deleteCourse", (f) => [f.course], (f) => ["courses", f.course]],
    ["an account", () => "/dashboard/accounts", "deleteAccount", (f) => [f.student.id], (f) => ["users", f.student.id]],
    ["a problem", (f) => `/dashboard/problems/${f.problem}`, "deleteProblem", (f) => [f.problem], (f) => ["problems", f.problem]],
  ]) {
    test(`a teacher deleting ${what} takes the submissions with it`, async () => {
      const f = await fixture();
      await db.rows("update assignments set kind = 'exam' where id = $1", [f.assignment]);
      f.sub = await submission(f);
      const res = await act(teacher.cookie, url(f), name, args(f));
      assert.equal(res.value?.error, undefined, JSON.stringify(res.value));
      const [table, value] = gone(f);
      assert.equal(await n(`${table} where id = $1`, [value]), 0, table);
      await purged(f);
      if (name === "deleteProblem") assert.equal(await n("assignment_problems where problem_id = $1", [f.problem]), 0);
      if (name === "deleteCourse") assert.equal(await n("assignments where id = $1", [f.assignment]), 0);
    });
  }

  test("a teacher taking a problem out of an assignment takes its submissions there, and only those", async () => {
    const f = await fixture();
    f.sub = await submission(f);
    const other = await id("insert into problems (title) values ('q')");
    await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 2, 50)", [f.assignment, other]);
    const stays = await submission({ ...f, problem: other });
    const url = `${f.url}/${f.assignment}`;
    assert.match(await page(teacher.cookie, url), /1 位學生在這題的 1 筆提交紀錄與成績/);
    assert.equal((await act(teacher.cookie, url, "removeAssignmentProblem", [f.assignment, f.problem])).value, undefined);
    assert.equal(await n("assignment_problems where assignment_id = $1 and problem_id = $2", [f.assignment, f.problem]), 0);
    assert.equal(await n("submissions where id = $1", [f.sub]), 0);
    assert.equal(await n("submission_results where submission_id = $1", [f.sub]), 0);
    assert.equal(await n("submissions where id = $1", [stays]), 1);
    assert.equal(await n("problems where id = $1", [f.problem]), 1, "the problem stays in the bank");
    await db.rows("delete from submissions where id = $1", [stays]);
  });

  test("practice runs and checks of staff go with the problem or the account", async () => {
    const staff = await taUser();
    const run = async () => {
      const problem = await id("insert into problems (title) values ('scratch')");
      await db.rows("insert into submissions (user_id, problem_id, language, code, check_revision, practice) values ($1, $2, 'cpp', 'x', null, true), ($1, $2, 'cpp', 'x', 1, false)", [staff.id, problem]);
      return problem;
    };
    const first = await run();
    assert.equal((await act(staff.cookie, `/dashboard/problems/${first}`, "deleteProblem", [first])).location, "/dashboard/problems");
    await run();
    assert.equal((await act(teacher.cookie, "/dashboard/accounts", "deleteAccount", [staff.id])).value, undefined);
    assert.equal(await n("users where id = $1", [staff.id]), 0);
  });

  test("a student's submission outside an assignment stops a TA too, and a refused delete removes nothing", async () => {
    const problem = await id("insert into problems (title) values ('old')");
    const student = await user("student");
    const ta = await taUser();
    const practice = await id("insert into submissions (user_id, problem_id, language, code, practice) values ($1, $2, 'cpp', 'x', true)", [teacher.id, problem]);
    await db.rows("insert into submissions (user_id, problem_id, language, code) values ($1, $2, 'cpp', 'x')", [student.id, problem]);
    assert.match((await act(ta.cookie, `/dashboard/problems/${problem}`, "deleteProblem", [problem])).value.error, /只有老師/);
    assert.equal(await n("submissions where id = $1", [practice]), 1);
    await db.rows("delete from submissions where problem_id = $1", [problem]);
  });

  // A submission sent while the delete runs: the delete waits for it (row locks), then a
  // TA's is refused and a teacher's takes it too. Never a submission left behind half-deleted.
  for (const [what, name, args, where] of [
    ["an assignment", "deleteAssignment", (f) => [f.course, f.assignment], (f) => f.url],
    ["a problem in an assignment", "removeAssignmentProblem", (f) => [f.assignment, f.problem], (f) => `${f.url}/${f.assignment}`],
  ]) {
    for (const who of ["ta", "teacher"]) {
      test(`a submission arriving while a ${who} deletes ${what}`, async () => {
        const f = await fixture();
        const ta = await taUser(f.course);
        const client = new Client({ connectionString: db.url });
        await client.connect();
        try {
          await client.query("begin");
          await client.query("insert into submissions (user_id, problem_id, assignment_id, language, code) values ($1, $2, $3, 'cpp', 'x')", [f.student.id, f.problem, f.assignment]);
          const deleting = act((who === "ta" ? ta : teacher).cookie, where(f), name, args(f));
          await sleep(700);
          await client.query("commit");
          const res = await deleting;
          if (who === "ta") {
            assert.match(res.value.error, /提交|只有老師/);
            assert.equal(await n("submissions where user_id = $1", [f.student.id]), 1);
          } else {
            assert.equal(res.value?.error, undefined);
            assert.equal(await n("submissions where user_id = $1", [f.student.id]), 0);
          }
        } finally {
          await client.end();
        }
        await db.rows("delete from submissions where user_id = $1", [f.student.id]);
      });
    }
  }
});

describe("editing an assignment", () => {
  const taipei = (date) => new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 16);
  const read = (f) => db.one("select * from assignments where id = $1", [f.assignment]);
  const edit = async (f, changes, who = teacher, version) => {
    const a = await read(f);
    const fields = { kind: a.kind, title: a.title, description: a.description, startsAt: taipei(a.starts_at), endsAt: taipei(a.ends_at), version: version ?? a.updated_at.toISOString(), ...changes };
    return (await act(who.cookie, `${f.url}/${f.assignment}`, "updateAssignment", [f.course, f.assignment, undefined, form(fields)])).value;
  };

  test("every field, and a time nobody touched keeps its seconds", async () => {
    const f = await fixture();
    const before = await read(f);
    const end = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 9 * 86400_000);
    assert.equal((await edit(f, { kind: "exam", title: "期中考", description: "說明", endsAt: taipei(end) })).status, "success");
    const a = await read(f);
    assert.deepEqual([a.kind, a.title, a.description, a.ends_at.getTime(), a.starts_at.getTime()], ["exam", "期中考", "說明", end.getTime(), before.starts_at.getTime()]);
  });

  test("scoring: proportional or all-or-nothing, kept when not sent, and the student's score follows", async () => {
    const f = await fixture();
    const sub = await id("insert into submissions (user_id, problem_id, assignment_id, language, code, verdict, judged_at) values ($1, $2, $3, 'cpp', 'x', 'WA', now())", [f.student.id, f.problem, f.assignment]);
    await db.rows("insert into submission_results (submission_id, position, verdict, time_ms, memory_kb) values ($1, 1, 'AC', 1, 1), ($1, 2, 'WA', 1, 1)", [sub]);
    const score = async () => (await page(f.student.cookie, `/courses/${f.course}/assignments/${f.assignment}`)).match(/>([\d.]+)<\/span>\s*<span[^>]*>／100/)?.[1];

    assert.equal((await read(f)).scoring, "proportional");
    assert.equal(await score(), "50", "1 of 2 cases");
    assert.equal((await edit(f, { scoring: "all_or_nothing" })).status, "success");
    assert.equal((await read(f)).scoring, "all_or_nothing");
    assert.equal(await score(), "0");
    assert.match(await page(f.student.cookie, `/courses/${f.course}/assignments/${f.assignment}`), /全對才給分/);
    assert.equal((await edit(f, { title: "renamed" })).status, "success", "a form without the field");
    assert.equal((await read(f)).scoring, "all_or_nothing", "keeps it");
    assert.equal((await edit(f, { scoring: "best_effort" })).status, "error");

    const create = (fields) =>
      act(teacher.cookie, f.url, "createAssignment", [f.course, undefined, form({ kind: "exam", title: `t${fields.scoring}`, description: "", startsAt: "2030-01-01T09:00", endsAt: "2030-01-01T12:00", ...fields })]);
    // Creating goes on to the new assignment, to add its problems.
    const made = await create({ scoring: "all_or_nothing" });
    const row = await db.one("select id, scoring from assignments where title = 'tall_or_nothing'");
    assert.equal(made.location, `/dashboard/courses/${f.course}/assignments/${row.id}?created=1`);
    assert.equal(row.scoring, "all_or_nothing");
    assert.match(await page(teacher.cookie, made.location), /已建立考試。下一步：在下方「題目」加入題目/);
    assert.ok((await create({})).location);
    assert.equal((await db.one("select scoring from assignments where title = 'tundefined'")).scoring, "proportional", "default");
    const bad = (await create({ scoring: "x" })).value;
    assert.deepEqual([bad.status, bad.field], ["error", "scoring"], "the error names its field");
  });

  test("an ended assignment can be extended, and then takes submissions again", async () => {
    const f = await fixture();
    await submission(f);
    await db.rows("update assignments set ends_at = now() - interval '1 minute', starts_at = now() - interval '2 days' where id = $1", [f.assignment]);
    assert.equal((await edit(f, { endsAt: taipei(new Date(Date.now() + 86400_000)) })).status, "success");
    assert.equal((await db.one("select ends_at > now() as open from assignments where id = $1", [f.assignment])).open, true);
  });

  test("a stale form is refused", async () => {
    const f = await fixture();
    const version = (await read(f)).updated_at.toISOString();
    assert.equal((await edit(f, { title: "first" }, teacher, version)).status, "success");
    const second = await edit(f, { title: "second" }, await taUser(f.course), version);
    assert.equal(second.status, "error");
    assert.equal(second.field, undefined, "about the whole form");
    assert.match(second.message, /已被其他人修改/);
    assert.equal(second.version, version);
    assert.equal((await read(f)).title, "first");
  });

  test("with submissions the start can't move into the future; without, it can", async () => {
    const f = await fixture();
    const later = taipei(new Date(Date.now() + 2 * 3600_000));
    assert.equal((await edit(f, { startsAt: later })).status, "success");
    const g = await fixture();
    await submission(g);
    const refused = await edit(g, { startsAt: later });
    assert.match(refused.message, /已有提交/);
    assert.equal(refused.field, "startsAt");
  });

  test("bad input is refused", async () => {
    const f = await fixture();
    for (const bad of [{ title: " " }, { kind: "quiz" }, { endsAt: "2026-02-30T10:00" }, { endsAt: "2000-01-01T00:00" }, { title: "a\0b" }, { allowedIps: "nope" }]) {
      const res = await edit(f, bad);
      assert.equal(res.status, "error", JSON.stringify(bad));
      assert.equal(res.field, Object.keys(bad)[0], `the error is shown at its field: ${JSON.stringify(bad)}`);
    }
    assert.equal((await read(f)).title, "hw");
  });

  test("a score changes what the same submission is worth; a stale one is refused", async () => {
    const f = await fixture();
    await submission(f);
    const set = async (from, to) => (await act(teacher.cookie, `${f.url}/${f.assignment}`, "updateProblemScore", [f.assignment, f.problem, from, to])).value;
    assert.equal(await set(100, 40), undefined);
    assert.match((await set(100, 70)).error, /其他人/);
    assert.match((await set(40, 1001)).error, /配分/);
    assert.match(await page(f.student.cookie, `/courses/${f.course}/assignments/${f.assignment}`), /40<\/span>\s*<span[^>]*>／40/);
  });

  test("students can't", async () => {
    const f = await fixture();
    const before = await read(f);
    await edit(f, { title: "pwned" }, f.student);
    await act(f.student.cookie, `${f.url}/${f.assignment}`, "updateProblemScore", [f.assignment, f.problem, 100, 0]);
    assert.deepEqual(await read(f), before);
    assert.equal((await db.one("select score from assignment_problems where assignment_id = $1", [f.assignment])).score, 100);
  });
});

describe("the languages of an assignment", () => {
  // Ticked boxes: one `languages` value each, and the marker that the field was in the form.
  const withLanguages = (fields, languages) => {
    const data = form(fields);
    if (languages) {
      data.set("languagesShown", "1");
      for (const l of languages) data.append("languages", l);
    }
    return data;
  };
  const create = (f, languages, title = `lang${serial++}`) =>
    act(teacher.cookie, f.url, "createAssignment", [
      f.course,
      undefined,
      withLanguages({ kind: "homework", title, description: "", startsAt: "2030-01-01T09:00", endsAt: "2030-01-02T09:00" }, languages),
    ]);
  const stored = async (title) => (await db.one("select languages from assignments where title = $1", [title])).languages;

  test("chosen when creating, all when the form has no such field, and some are required", async () => {
    const f = await fixture();
    assert.ok((await create(f, ["python", "c"], "c-and-python")).location);
    assert.equal(await stored("c-and-python"), "{c,python}", "kept in the listed order");
    assert.ok((await create(f, null, "old-form")).location);
    assert.equal(await stored("old-form"), "{cpp,c,python}");
    for (const bad of [[], ["java"], ["cpp", "cpp", "ruby"]]) {
      const res = await create(f, bad);
      assert.equal(res.value.field, "languages", JSON.stringify(bad));
    }
    // The database says so too.
    await assert.rejects(db.rows("update assignments set languages = '{}' where id = $1", [f.assignment]), /assignments_languages_check/);
    await assert.rejects(db.rows("update assignments set languages = '{java}' where id = $1", [f.assignment]), /assignments_languages_check/);
  });

  test("a function problem keeps C++ in its assignment, both ways round", async () => {
    const f = await fixture();
    const fn = await id("insert into problems (title, mode) values ('函式', 'function')");
    await db.rows("insert into problem_languages (problem_id, language, starter_code, driver_code) values ($1, 'cpp', 'int f();', 'int main(){}')", [fn]);
    const url = `${f.url}/${f.assignment}`;
    const edit = async (languages) => {
      const a = await db.one("select * from assignments where id = $1", [f.assignment]);
      const fields = { kind: a.kind, title: a.title, description: a.description, startsAt: "2026-01-01T09:00", endsAt: "2036-01-01T09:00", version: a.updated_at.toISOString() };
      return (await act(teacher.cookie, url, "updateAssignment", [f.course, f.assignment, undefined, withLanguages(fields, languages)])).value;
    };
    // Whole programs only: any one language will do.
    assert.equal((await edit(["c"])).status, "success");
    assert.equal((await db.one("select languages from assignments where id = $1", [f.assignment])).languages, "{c}");

    const add = await act(teacher.cookie, url, "addAssignmentProblem", [f.assignment, undefined, form({ problemId: String(fn), score: "10" })]);
    assert.equal(add.value.status, "error");
    assert.match(add.value.message, /這題只能用 C\+\+17，這份作業開放的是 C11/);
    assert.match(await page(teacher.cookie, url), /只能用 C\+\+17，本作業沒開放/, "said in the picker");

    assert.equal((await edit(["c", "cpp"])).status, "success");
    assert.equal((await act(teacher.cookie, url, "addAssignmentProblem", [f.assignment, undefined, form({ problemId: String(fn), score: "10" })])).value.status, "success");
    const refused = await edit(["c"]);
    assert.equal(refused.field, "languages");
    assert.match(refused.message, /#\d+「函式」只能用 C\+\+17/);
    assert.equal((await db.one("select languages from assignments where id = $1", [f.assignment])).languages, "{cpp,c}", "unchanged");

    // A form without the field leaves the languages as they are.
    const a = await db.one("select * from assignments where id = $1", [f.assignment]);
    assert.equal((await act(teacher.cookie, url, "updateAssignment", [f.course, f.assignment, undefined, form({ kind: a.kind, title: "renamed", description: "", startsAt: "2026-01-01T09:00", endsAt: "2036-01-01T09:00", version: a.updated_at.toISOString() })])).value.status, "success");
    assert.equal((await db.one("select languages from assignments where id = $1", [f.assignment])).languages, "{cpp,c}");

    // Students see them, and which problem takes fewer.
    const student = await page(f.student.cookie, `/courses/${f.course}/assignments/${f.assignment}`);
    assert.match(student, /語言：<span[^>]*>C\+\+17、C11<\/span>/);
    assert.match(student, /函式<\/a><span[^>]*>只能用 C\+\+17<\/span>/);
  });

  test("a problem made a function problem after being added is flagged", async () => {
    const f = await fixture();
    await db.rows("update assignments set languages = '{python}' where id = $1", [f.assignment]);
    await db.rows("update problems set mode = 'function' where id = $1", [f.problem]);
    await db.rows("insert into problem_languages (problem_id, language, starter_code, driver_code) values ($1, 'cpp', 'x', 'y')", [f.problem]);
    assert.match(await page(teacher.cookie, `${f.url}/${f.assignment}`), /只能用 C\+\+17，不在本作業的可用語言中：學生無法提交/);
  });
});

describe("accounts and passwords", () => {
  const PASSWORD = "correct horse 1";
  const login = async (account, password, cookie) => act(cookie, "/", "login", [undefined, form({ account, password })]);
  const jar = (cookies) => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  const signedIn = async (cookie) => !(await page(cookie, "/")).includes("尚未登入") && (await page(cookie, "/")).includes("登出");
  const change = async (cookie, current, password, confirm = password) =>
    act(cookie, "/password", "changePassword", [undefined, form({ current, password, confirm })]);

  // "student" here has proved their mailbox; "ta" was made by a teacher and appointed.
  async function account(role = "student", name = `${role === "student" ? "e" : "staff_"}${70000 + serial++}`) {
    const made = (await act(teacher.cookie, "/dashboard/accounts", "createAccount", [undefined, form({ account: name, password: PASSWORD, identity: "student" })])).value;
    assert.equal(made.status, "success");
    const { id: userId } = await db.one("select id from users where lower(account) = lower($1)", [name]);
    if (role === "student") await db.rows("update users set email_verified = true where id = $1", [userId]);
    else {
      const course = await id("insert into courses (name_zh, name_en, year, semester) values ('c', 'c', 115, 1)");
      await db.rows("insert into course_members (course_id, user_id, role) values ($1, $2, 'ta')", [course, userId]);
    }
    return db.one("select id, account from users where lower(account) = lower($1)", [name]);
  }

  test("case doesn't make a second account, and any case signs in", async () => {
    const a = await account("student", "e88880001");
    assert.equal(a.account, "E88880001");
    const again = await act(teacher.cookie, "/dashboard/accounts", "createAccount", [undefined, form({ account: "E88880001", password: PASSWORD, identity: "teacher" })]);
    assert.equal(again.value.status, "error");
    for (const typed of ["e88880001", "E88880001"]) assert.equal((await login(typed, PASSWORD)).location, "/courses", typed);
    const staff = await account("ta", "Mixed_Case1");
    assert.equal(staff.account, "Mixed_Case1");
    assert.equal((await login("mixed_case1", PASSWORD)).location, "/");
  });

  test("the account list shows the last login, not a failed one", async () => {
    const a = await account();
    const row = async () => (await page(teacher.cookie, "/dashboard/accounts")).match(new RegExp(`<tr>(?:(?!</tr>).)*>${a.account}<.*?</tr>`, "s"))[0];
    const at = async () => (await db.one("select last_login_at as t from users where id = $1", [a.id])).t;
    assert.ok((await login(a.account, "wrong password")).value.error);
    assert.equal(await at(), null);
    assert.match(await row(), /沒有登入紀錄/);
    assert.equal((await login(a.account, PASSWORD)).location, "/courses");
    assert.ok(Math.abs(Date.now() - (await at()).getTime()) < 60_000);
    await db.rows("update users set last_login_at = '2026-01-05T09:05:00+08:00' where id = $1", [a.id]);
    assert.match(await row(), /2026\/01\/05\s09:05/);
    // Again: the newer one.
    await login(a.account, PASSWORD);
    assert.doesNotMatch(await row(), /2026\/01\/05|沒有登入紀錄/);
  });

  test("new passwords: not common, not the account, longer for teachers; wherever one is set", async () => {
    const create = async (name, password, identity) =>
      (await act(teacher.cookie, "/dashboard/accounts", "createAccount", [undefined, form({ account: name, password, identity })])).value;
    for (const [name, password, identity, why] of [
      ["E77770001", "short 1", "student", /8–256/],
      ["E77770001", "PassWord", "student", /太常見/], // any case
      ["E77770001", "１２３４５６７８", "student", /太常見/], // full width: hashed as 12345678
      ["E77770001", "e77770001", "student", /包含帳號/],
      ["E77770001", "my-e77770001!", "student", /包含帳號/],
      ["E77770001", "77770001", "student", /帳號的一部分/],
      ["weak_teacher", "elevenchars", "teacher", /教師.*12–256/],
      ["weak_teacher", "password1234", "teacher", /太常見/],
    ]) {
      const res = await create(name, password, identity);
      assert.equal(res.status, "error", password);
      assert.match(res.message, why, password);
    }
    assert.equal(await n("users where account in ('E77770001', 'weak_teacher')"), 0);
    assert.equal((await create("weak_teacher", "twelve chars", "teacher")).status, "success");
    // A short account name turns up in a good password by chance.
    assert.equal((await create("abc", "xabcx horse 1", "student")).status, "success");

    const t = await db.one("select id from users where account = 'weak_teacher'");
    const cookie = jar((await login("weak_teacher", "twelve chars")).cookies);
    assert.match((await change(cookie, "twelve chars", "elevenchars")).value.message, /12–256/);
    assert.match((await change(cookie, "twelve chars", "my weak_teacher")).value.message, /包含帳號/);

    // Refused on the reset page: the link stays usable.
    const made = (await act(teacher.cookie, "/dashboard/accounts", "createResetLink", [t.id])).value;
    const raw = made.url.split("/reset/")[1];
    const reset = (password) => act(null, `/reset/${raw}`, "completeReset", [raw, undefined, form({ password, confirm: password })]);
    assert.match((await reset("elevenchars")).value.message, /12–256/);
    assert.equal((await reset("twelve chars 2")).location, "/?reset=1");
  });

  test("the invite list template, with English headers, imports as it is", async () => {
    const f = await fixture();
    const file = new File([fs.readFileSync(path.join(WEB, "public/templates/invite-list.csv"))], "invite-list.csv", { type: "text/csv" });
    const res = (await act(teacher.cookie, `/dashboard/courses/${f.course}/members`, "importInviteCsv", [f.course, undefined, form({ file })])).value;
    assert.equal(res.status, "success", res.message);
    const rows = await db.rows("select account, role from course_invitations where course_id = $1 order by account", [f.course]);
    assert.deepEqual(rows.map((r) => `${r.account} ${r.role}`), ["E24101234 student", "E24101235 student", "P76101234 ta"]);
  });

  test("accounts straight from the invite list: default password, no email, existing ones untouched", async () => {
    const f = await fixture();
    const url = `/dashboard/courses/${f.course}/members`;
    const fresh = `N${80000 + serial++}`;
    const old = await account("student"); // has its own password
    const staff = await user("teacher");
    const invite = (account, role = "student") =>
      db.rows("insert into course_invitations (course_id, account, role) values ($1, $2, $3)", [f.course, account, role]);
    await invite(fresh);
    await invite(old.account.toUpperCase());
    await invite(staff.account.toUpperCase());
    await invite(`TA${80000 + serial++}`, "ta");
    const mails = smtp.mails.length;

    assert.equal((await act(ta.cookie, url, "createListedAccounts", [f.course])).location, "/", "TAs can't");
    const made = (await act(teacher.cookie, url, "createListedAccounts", [f.course])).value;
    assert.equal(made.status, "success", made.message);
    const password = createHash("sha256").update(fresh).digest("hex").slice(0, 8);
    assert.deepEqual(made.created, [{ account: fresh, password }]);
    assert.match(made.message, /新建 1 個帳號/);
    assert.match(made.message, /1 個已有帳號直接加入/);
    assert.match(made.message, new RegExp(`略過 ${staff.account.toUpperCase()}`));
    assert.equal(smtp.mails.length, mails, "no email");

    const created = await db.one("select id, identity, email_verified from users where account = $1", [fresh]);
    assert.deepEqual([created.identity, created.email_verified], ["student", false]);
    for (const who of [created.id, old.id]) {
      assert.equal(await n("course_members where course_id = $1 and user_id = $2 and role = 'student'", [f.course, who]), 1);
    }
    assert.equal((await login(fresh.toLowerCase(), password)).location, "/courses");
    assert.equal((await login(old.account, PASSWORD)).location, "/courses", "its password is unchanged");
    assert.equal(await n("course_members where course_id = $1 and user_id = $2", [f.course, staff.id]), 0);
    // Left on the list: the teacher and the TA.
    const left = (await db.rows("select role from course_invitations where course_id = $1 order by role", [f.course])).map((r) => r.role);
    assert.deepEqual(left, ["student", "ta"]);

    assert.equal((await act(teacher.cookie, url, "createListedAccounts", [f.course])).value.created.length, 0, "again: nothing new");
  });

  test("accounts straight from the invite list: one registered meanwhile joins, the rest are still made", async () => {
    const f = await fixture();
    const url = `/dashboard/courses/${f.course}/members`;
    const [racing, other] = [`N${80000 + serial++}`, `N${80000 + serial++}`];
    for (const account of [racing, other]) {
      await db.rows("insert into course_invitations (course_id, account) values ($1, $2)", [f.course, account]);
    }
    const client = new Client({ connectionString: db.url });
    await client.connect();
    try {
      // Another transaction registers one of them and commits only after the action has tried.
      await client.query("begin");
      await client.query("insert into users (account, password, identity) values ($1, 'x', 'student')", [racing]);
      const making = act(teacher.cookie, url, "createListedAccounts", [f.course]);
      await sleep(1500);
      await client.query("commit");
      const made = (await making).value;
      assert.equal(made.status, "success", made.message);
      assert.deepEqual(made.created.map((c) => c.account), [other]);
      assert.match(made.message, /1 個已有帳號直接加入/);
    } finally {
      await client.end();
    }
    assert.equal(await n("course_members m join users u on u.id = m.user_id where m.course_id = $1 and u.account in ($2, $3)", [f.course, racing, other]), 2);
    assert.equal((await db.one("select password from users where account = $1", [racing])).password, "x", "the other registration stands");
  });

  test("an invitation in capitals finds the account in lower case", async () => {
    const f = await fixture();
    const old = await user("student", "x99990001");
    await db.rows("update users set email_verified = true where id = $1", [old.id]);
    const raw = randomBytes(16).toString("hex");
    await db.rows("insert into course_invitations (course_id, account, token_hash, expires_at) values ($1, 'X99990001', $2, now() + interval '1 hour')", [f.course, createHash("sha256").update(raw).digest("hex")]);
    assert.equal((await act(null, `/join/verify/${raw}`, "completeJoin", [raw, undefined, form({})])).location, "/?joined=1");
    assert.equal(await n("users where lower(account) = 'x99990001'"), 1);
    assert.equal(await n("course_members where course_id = $1 and user_id = $2", [f.course, old.id]), 1);
    const invite = await act(teacher.cookie, `/dashboard/courses/${f.course}/members`, "inviteOne", [f.course, undefined, form({ account: "X99990001", role: "student" })]);
    assert.match(invite.value.message, /已是課程成員/);
  });

  test("logging out ends the session on the server: a copy of the cookie stops working", async () => {
    const a = await account();
    const here = jar((await login(a.account, PASSWORD)).cookies);
    const other = jar((await login(a.account, PASSWORD)).cookies);
    assert.ok(await signedIn(here));
    const copy = here;

    const out = await act(here, "/", "logout", []);
    assert.equal(out.location, "/");
    assert.equal(out.cookies.session, "", "the cookie is cleared");
    assert.equal(await signedIn(copy), false, "the copied cookie is dead");
    assert.equal(await signedIn(other), true, "another login of the account isn't touched");
    assert.equal(await n("revoked_sessions"), 1);

    // After 20 idle minutes the page calls idleLogout: the same, and the login says why.
    const idle = await act(other, "/courses", "idleLogout", []);
    assert.equal(idle.location, "/?idle=1");
    assert.equal(await signedIn(other), false);
    assert.match(await page(null, "/?idle=1"), /已超過 20 分鐘沒有操作/);
    // Logging out without a session is harmless.
    assert.equal((await act(null, "/", "logout", [])).location, "/");
  });

  test("changing the password signs out everywhere else, not here", async () => {
    const a = await account();
    const here = (await login(a.account, PASSWORD)).cookies;
    const there = (await login(a.account, PASSWORD)).cookies;
    assert.ok((await signedIn(jar(here))) && (await signedIn(jar(there))));

    assert.match((await change(jar(here), "wrong password", "new password 1")).value.message, /目前的密碼錯誤/);
    assert.equal((await change(jar(here), PASSWORD, "short")).value.status, "error");
    assert.equal((await change(jar(here), PASSWORD, "new password 1", "different 12")).value.status, "error");
    const changed = await change(jar(here), PASSWORD, "new password 1");
    assert.equal(changed.value.status, "success");

    assert.equal(await signedIn(jar({ ...here, ...changed.cookies })), true);
    assert.equal(await signedIn(jar(there)), false);
    assert.equal(await signedIn(jar(here)), false);
    assert.equal((await login(a.account, PASSWORD)).location, null);
    assert.equal((await login(a.account, "new password 1")).location, "/courses");
  });

  test("a session from before versions works until the password changes", async () => {
    const a = await account();
    const old = `session=${await token({ userId: a.id })}`;
    assert.equal(await signedIn(old), true);
    await db.rows("update users set session_version = 1 where id = $1", [a.id]);
    assert.equal(await signedIn(old), false);
  });

  test("the device cookie is no session, and the session is no device", async () => {
    const a = await account();
    const { session, device } = (await login(a.account, PASSWORD)).cookies;
    assert.ok(session && device);
    assert.equal(await signedIn(`session=${device}`), false);
    for (let i = 0; i < 10; i++) await login(a.account, "wrong password");
    assert.match((await login(a.account, PASSWORD, `device=${session}`)).value.error, /次數過多/);
  });

  test("10 attempts, however parallel; unknown accounts look the same", async () => {
    const a = await account();
    for (const name of [a.account, "NOBODY12345"]) {
      const all = await Promise.all(Array.from({ length: 14 }, () => login(name, "wrong password")));
      const errors = all.map((r) => r.value.error);
      assert.equal(errors.filter((e) => e === "帳號或密碼錯誤").length, 10, name);
      assert.equal(errors.filter((e) => /次數過多/.test(e)).length, 4, name);
    }
    assert.match((await login(a.account.toLowerCase(), PASSWORD)).value.error, /次數過多/, "case is no way around it");
    await db.rows("update login_throttles set started_at = now() - interval '16 minutes'");
    assert.equal((await login(a.account, PASSWORD)).location, "/courses");
  });

  test("a success starts the count again", async () => {
    const a = await account();
    for (let i = 0; i < 9; i++) await login(a.account, "wrong password");
    assert.equal((await login(a.account, PASSWORD)).location, "/courses");
    assert.equal((await login(a.account, "wrong password")).value.error, "帳號或密碼錯誤");
  });

  test("guessing from elsewhere doesn't lock the owner's own browser out", async () => {
    const a = await account();
    const { device } = (await login(a.account, PASSWORD)).cookies;
    for (let i = 0; i < 11; i++) await login(a.account, "wrong password");
    assert.match((await login(a.account, PASSWORD)).value.error, /次數過多/);
    assert.equal((await login(a.account, PASSWORD, `device=${device}`)).location, "/courses");
    const victim = await account();
    for (let i = 0; i < 10; i++) await login(victim.account, "wrong password");
    assert.match((await login(victim.account, PASSWORD, `device=${device}`)).value.error, /次數過多/, "someone else's device");
  });

  test("the current-password box is limited too", async () => {
    const a = await account();
    const cookie = jar((await login(a.account, PASSWORD)).cookies);
    for (let i = 0; i < 10; i++) await change(cookie, "wrong password", "new password 1");
    assert.match((await change(cookie, PASSWORD, "new password 1")).value.message, /次數過多/);
  });

  const forgot = async (studentId) => (await act(null, "/", "requestPasswordReset", [studentId])).value;
  const mailsTo = (a) => smtp.mails.filter((m) => m.to === `${a.account.toLowerCase()}@school.test`);
  const reset = (raw, password = "reset password 1") => act(null, `/reset/${raw}`, "completeReset", [raw, undefined, form({ password, confirm: password })]);

  test("a student resets through the school mailbox, once", async () => {
    const a = await account();
    const session = jar((await login(a.account, PASSWORD)).cookies);
    for (let i = 0; i < 10; i++) await login(a.account, "wrong password");

    assert.equal((await forgot(a.account.toLowerCase())).ok, true);
    await until("the mail", () => mailsTo(a).length === 1);
    const raw = mailsTo(a)[0].body.match(/\/reset\/([A-Za-z0-9_-]{43})/)[1];
    assert.equal(await n("password_resets where token_hash = $1", [raw]), 0, "never stored as sent");
    assert.match(await page(null, `/reset/${raw}`), new RegExp(a.account));
    assert.equal(await n("password_resets where user_id = $1", [a.id]), 1, "opening changes nothing");

    assert.equal((await reset(raw)).location, "/?reset=1");
    assert.equal(await signedIn(session), false);
    assert.equal((await login(a.account, "reset password 1")).location, "/courses", "the lock is lifted");
    assert.equal((await login(a.account, PASSWORD)).location, null);
    assert.match((await reset(raw, "another password 2")).value.message, /已使用過/);
  });

  test("one mail per 5 minutes; a failed mail doesn't count", async () => {
    const a = await account();
    smtp.fail = true;
    await forgot(a.account);
    await sleep(1200);
    assert.equal(await n("password_resets where user_id = $1", [a.id]), 0);
    smtp.fail = false;
    await forgot(a.account);
    await until("the mail", () => mailsTo(a).length === 1);
    await forgot(a.account);
    await sleep(1200);
    assert.equal(mailsTo(a).length, 1);
  });

  test("unknown accounts and staff get the same answer and no mail", async () => {
    const student = await account();
    // ID-shaped names, so that only the rules keep the mail back.
    const staff = await account("ta", `t${80000 + serial++}`);
    const madeByTeacher = await account("student", `u${80000 + serial++}`);
    await db.rows("update users set email_verified = false where id = $1", [madeByTeacher.id]);
    const aTeacher = await user("teacher", `P${80000 + serial++}`);
    await db.rows("update users set email_verified = true where id = $1", [aTeacher.id]);
    const before = smtp.mails.length;
    const answers = [await forgot("Z12345678"), await forgot(staff.account), await forgot(madeByTeacher.account), await forgot(aTeacher.account)];
    await sleep(1200);
    assert.equal(smtp.mails.length, before);
    answers.push(await forgot(student.account));
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
    assert.equal(await n("password_resets where user_id = $1", [staff.id]), 0);
    assert.equal((await forgot("a@b.c")).ok, false);
  });

  test("an expired link does nothing", async () => {
    const a = await account();
    const raw = randomBytes(32).toString("base64url");
    await db.rows("insert into password_resets (token_hash, user_id, emailed, expires_at) values ($1, $2, true, now() - interval '1 second')", [createHash("sha256").update(raw).digest("hex"), a.id]);
    assert.match(await page(null, `/reset/${raw}`), /連結無效/);
    assert.match((await reset(raw)).value.message, /已過期/);
    assert.equal((await login(a.account, PASSWORD)).location, "/courses");
  });

  test("the same link used twice at once works once", async () => {
    const a = await account();
    const made = (await act(teacher.cookie, "/dashboard/accounts", "createResetLink", [a.id])).value;
    const raw = made.url.split("/reset/")[1];
    const both = await Promise.all([reset(raw, "password number 1"), reset(raw, "password number 2")]);
    assert.equal(both.filter((r) => r.location).length, 1);
  });

  test("only teachers make reset links, and the newest one counts", async () => {
    const target = await account("ta");
    const student = await user("student");
    for (const who of [ta, student]) {
      assert.equal((await act(who.cookie, "/dashboard/accounts", "createResetLink", [target.id])).value?.url, undefined);
    }
    assert.equal(await n("password_resets where user_id = $1", [target.id]), 0);
    assert.doesNotMatch(await page(ta.cookie, "/dashboard/accounts"), /重設密碼連結/);
    assert.match(await page(teacher.cookie, "/dashboard/accounts"), /重設密碼連結/);
    assert.equal((await act(teacher.cookie, "/dashboard/accounts", "createResetLink", [teacher.id])).value.status, "error");

    const link = async () => (await act(teacher.cookie, "/dashboard/accounts", "createResetLink", [target.id])).value.url.split("/reset/")[1];
    const first = await link();
    const second = await link();
    assert.match((await reset(first)).value.message, /無效/);
    assert.equal((await reset(second)).location, "/?reset=1");
    assert.equal((await login(target.account, "reset password 1")).location, "/");
  });
});

describe("monitor", () => {
  before(() => db.rows("delete from submissions"));

  const states = async () => [...(await page(teacher.cookie, "/dashboard/monitor")).matchAll(/data-state="(\w+)"/g)].map((m) => m[1]).slice(0, 3);

  const overall = async () => (await page(teacher.cookie, "/dashboard/monitor")).match(/data-overall="(\w+)"/)?.[1];

  test("no worker: everything says nothing gets judged, and what to run", async () => {
    assert.deepEqual(await states(), ["down", "ok", "down"], "an empty queue isn't fine without a worker");
    const html = await page(teacher.cookie, "/dashboard/monitor");
    assert.equal(await overall(), "down");
    assert.match(html, /目前無法 Judge：Judge worker 未連線/);
    assert.doesNotMatch(html, /Judge queue 停擺/, "the queue only follows from the worker");
    assert.match(html, /sudo docker compose up -d worker/);
  });

  test("a worker whose listener sqlx reconnected still counts", async () => {
    // After the database restarts, sqlx listens again by itself, with a semicolon.
    const worker = new Client({ connectionString: db.url });
    await worker.connect();
    await worker.query('LISTEN "submissions";');
    try {
      assert.equal((await states())[0], "ok");
    } finally {
      await worker.end();
    }
  });

  test("a stuck queue, a retry, a lost lease, a slow queue and a system error show", async () => {
    // What the monitor takes for a worker: a connection whose last statement is this.
    const worker = new Client({ connectionString: db.url });
    await worker.connect();
    await worker.query('LISTEN "submissions"');
    try {
      assert.deepEqual(await states(), ["ok", "ok", "ok"]);
      assert.equal(await overall(), "ok");
      const f = await fixture();
      const queued = await submission(f);
      await db.rows("update submissions set verdict = 'PENDING', judged_at = null, score = null, created_at = now() - interval '45 seconds' where id = $1", [queued]);
      assert.deepEqual(await states(), ["ok", "ok", "down"]);
      assert.match(await page(teacher.cookie, "/dashboard/monitor"), /沒有在處理/);

      await db.rows("update submissions set next_attempt_at = now() + interval '20 seconds' where id = $1", [queued]);
      assert.match(await page(teacher.cookie, "/dashboard/monitor"), /秒後重試/);
      await db.rows("update submissions set verdict = 'JUDGING', next_attempt_at = null, lease_expires_at = now() - interval '1 second' where id = $1", [queued]);
      assert.match(await page(teacher.cookie, "/dashboard/monitor"), /Judge 中斷/);

      // Slow but moving: amber, not red.
      const slow = await submission(f);
      await db.rows("update submissions set verdict = 'PENDING', judged_at = null, score = null, created_at = now() - interval '3 minutes' where id = $1", [slow]);
      await db.rows("update submissions set lease_expires_at = now() + interval '1 minute' where id = $1", [queued]);
      assert.deepEqual(await states(), ["ok", "ok", "warn"]);
      assert.equal(await overall(), "warn");
      await db.rows("delete from submissions where id = $1", [slow]);

      await db.rows("update submissions set verdict = 'SE', judged_at = now(), message = 'INJECTED_REASON' where id = $1", [queued]);
      const html = await page(teacher.cookie, "/dashboard/monitor");
      assert.match(html, /INJECTED_REASON/);
      assert.ok(html.includes(`/submissions/${(await db.one("select ref from submissions where id = $1", [queued])).ref}`));
      assert.doesNotMatch(await page(ta.cookie, "/dashboard/monitor"), /INJECTED_REASON|data-state=/, "teachers only");
    } finally {
      await worker.end();
    }
  });

  test("exams on now or within the hour, with who has sent something and what waits", async () => {
    const f = await fixture();
    await db.rows("update assignments set kind = 'exam', title = 'MONITORED_EXAM' where id = $1", [f.assignment]);
    const other = await user("student");
    await db.rows("insert into course_members (course_id, user_id) values ($1, $2)", [f.course, other.id]);
    const sent = await submission(f);
    await db.rows("update submissions set verdict = 'PENDING', judged_at = null, score = null where id = $1", [sent]);
    let html = await page(teacher.cookie, "/dashboard/monitor");
    assert.match(html, /MONITORED_EXAM/);
    assert.match(html, /進行中，剩/);
    assert.match(html, /1<!-- -->／<!-- -->2<!-- --> 人|1／2 人/, "one of two students");
    assert.ok(html.includes(`/dashboard/courses/${f.course}/assignments/${f.assignment}/submissions`));

    await db.rows("update assignments set starts_at = now() + interval '30 minutes', ends_at = now() + interval '2 hours' where id = $1", [f.assignment]);
    assert.match(await page(teacher.cookie, "/dashboard/monitor"), /30 分<!-- -->後開始|30 分後開始/);
    await db.rows("update assignments set starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' where id = $1", [f.assignment]);
    // The page itself: the sidebar lists a teacher every exam, whenever it is.
    const main = (await page(teacher.cookie, "/dashboard/monitor")).replace(/<aside[^]*?<\/aside>/g, "").replace(/<script[^]*?<\/script>/g, "");
    assert.match(main, /管理後台/);
    assert.doesNotMatch(main, /MONITORED_EXAM/, "not yet");
    await db.rows("delete from submissions where id = $1", [sent]);
  });

  test("suspicious submissions: one row a student, students only, never the code", async () => {
    const f = await fixture();
    const show = async (who = teacher) => (await page(who.cookie, "/dashboard/monitor")).replaceAll("<!-- -->", "");
    const send = async (code, set = "") => {
      const sent = await submission(f);
      await db.rows(`update submissions set code = $2, judged_at = now(), created_at = now() ${set} where id = $1`, [sent, code]);
      return db.one("select s.id, s.ref, s.user_id, u.account from submissions s join users u on u.id = s.user_id where s.id = $1", [sent]);
    };
    const NAP = "#include <unistd.h>\n// CODE_NOT_SENT\nint main(){sleep(5);}";
    const made = [];
    // Exams that other tests left on: the section would be there for them.
    await db.rows("update assignments set starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' where kind = 'exam' and ends_at > now()");
    try {
      made.push(await send("int main(){} // sleep(1)"), await send(NAP, "- interval '4 hours'"));
      assert.doesNotMatch(await show(), /可疑的提交/, "a comment, or long ago: nothing to list, no exam");
      made.push(await send(NAP), await send(NAP.replace("sleep", "usleep")));
      const last = made.at(-1);
      let html = await show();
      assert.equal(html.match(/使用 \w*sleep</g)?.length, 1, "one row");
      assert.match(html, /使用 usleep</, "the latest");
      assert.match(html, />1 人</);
      assert.match(html, />2 筆</);
      assert.ok(html.includes(last.account) && html.includes(`/submissions/${last.ref}`));
      assert.ok(!html.includes("CODE_NOT_SENT"));
      assert.doesNotMatch(await show(ta), /可疑的提交/, "teachers only");

      await db.rows(
        `with u as (insert into users (account, password, identity) select 'MANY' || i, 'x', 'student' from generate_series(1, 104) i returning id)
         insert into submissions (user_id, problem_id, language, code, practice, verdict, score, judged_at) select id, $1, 'cpp', $2, true, 'TLE', 0, now() from u`,
        [f.problem, NAP],
      );
      html = await show();
      assert.match(html, />105 人</, "all are counted");
      assert.match(html, /只列最新的 100 人/);
      assert.equal(html.match(/使用 \w*sleep</g).length, 100);
      await db.rows("delete from submissions where user_id in (select id from users where account like 'MANY%')");
      await db.rows("delete from users where account like 'MANY%'");

      await db.rows("update users set identity = 'teacher' where id = $1", [last.user_id]);
      assert.doesNotMatch(await show(), /可疑的提交/, "a teacher trying something");
      await db.rows("update assignments set kind = 'exam' where id = $1", [f.assignment]);
      html = await show();
      assert.match(html, /可疑的提交[\s\S]*?沒有。/, "during an exam it says there are none");
    } finally {
      for (const s of made) await db.rows("update users set identity = 'student' where id = $1", [s.user_id]);
      await db.rows("delete from submissions where id = any($1)", [made.map((s) => s.id)]);
    }
  });

  test("the last hour, minute by minute: submissions counted, checks left out", async () => {
    await db.rows("delete from submissions");
    const f = await fixture();
    await submission(f);
    await submission(f);
    await db.rows("insert into submissions (user_id, problem_id, language, code, check_revision, verdict, judged_at) values ($1, $2, 'cpp', 'x', 1, 'AC', now())", [teacher.id, f.problem]);
    const html = await page(teacher.cookie, "/dashboard/monitor");
    assert.match(html, /這 <!-- -->60<!-- --> 分鐘共 <!-- -->2<!-- --> 筆提交|這 60 分鐘共 2 筆提交/);
  });

  test("a check links to the workbench, not to a submission", async () => {
    const problem = await id("insert into problems (title) values ('checked')");
    const run = await id("insert into submissions (user_id, problem_id, language, code, check_revision, verdict, judged_at, message) values ($1, $2, 'cpp', 'REFERENCE_SECRET', 1, 'SE', now(), 'boom')", [teacher.id, problem]);
    const html = await page(teacher.cookie, "/dashboard/monitor");
    const { ref } = await db.one("select ref from submissions where id = $1", [run]);
    assert.ok(html.includes(`/dashboard/problems/${problem}`) && !html.includes(`/submissions/${ref}`));
    assert.doesNotMatch(html, /REFERENCE_SECRET/);
  });

  test("many accounts on one IP are listed as a shared network", async () => {
    // Nginx sets X-Real-IP (scripts/templates/nginx.conf); here nothing is in between.
    const from = async (ip, n) => {
      const accounts = [];
      for (let i = 0; i < n; i++) {
        const s = await user("student");
        await fetch(`${base}/courses`, { headers: { Cookie: s.cookie, "X-Real-IP": ip } }).then((r) => r.text());
        accounts.push(s.account);
      }
      return accounts;
    };
    const shared = await from("203.0.113.7", 5);
    const few = await from("198.51.100.9", 4);
    const html = await page(teacher.cookie, "/dashboard/monitor");
    assert.match(html, /共用網路/);
    assert.match(html, /203\.0\.113\.7<\/td><td[^>]*>5</, "five accounts: listed");
    assert.ok(html.includes(shared.join("、")), "by name, in order");
    assert.doesNotMatch(html, /198\.51\.100\.9/, "four: not yet");
    for (const account of few) assert.ok(!html.includes(account), `${account}: not listed`);
  });

  test("a whole class on one IP: the first accounts, the rest behind a toggle", async () => {
    const accounts = [];
    for (let i = 0; i < 12; i++) {
      const s = await user("student");
      await fetch(`${base}/courses`, { headers: { Cookie: s.cookie, "X-Real-IP": "192.0.2.44" } }).then((r) => r.text());
      accounts.push(s.account);
    }
    const html = await page(teacher.cookie, "/dashboard/monitor");
    const row = html.slice(html.indexOf("192.0.2.44"), html.indexOf("</tr>", html.indexOf("192.0.2.44")));
    assert.ok(row.includes(accounts.slice(0, 8).join("、")) && row.includes(accounts.slice(8).join("、")), "all twelve, in two parts");
    assert.match(row, /<details[\s\S]*另外 (<!-- -->)?4(<!-- -->)? 個/);
  });

  test("students and visitors see none of it", async () => {
    const student = await user("student");
    for (const cookie of [student.cookie, null]) {
      assert.doesNotMatch(await page(cookie, "/dashboard/monitor"), /INJECTED_REASON|data-state=/);
    }
  });

  test("a running worker is seen, and its absence once it stops", async () => {
    await db.rows("delete from submissions");
    const worker = startWorker({ databaseUrl: db.url, goJudgeUrl: proxy.url, cwd: tmp.dir });
    try {
      await worker.ready();
      await until("the worker to show", async () => (await states())[0] === "ok");
      assert.deepEqual(await states(), ["ok", "ok", "ok"]);
    } finally {
      await worker.stop();
    }
    await until("the worker to disappear", async () => (await states())[0] === "down");
  });

  test("a dead sandbox shows", async () => {
    await proxy.down();
    assert.equal((await states())[1], "down");
  });
});

describe("authoring guards (bugs postponed on 2026-11-22)", () => {
  const P = (p) => `/dashboard/problems/${p}`;
  const newCase = async (problem, sample = false) =>
    id("insert into testcases (problem_id, position, input, output, is_sample) values ($1, 1, '1', '1', $2)", [problem, sample]);
  const isSample = async (tc) => (await db.one("select is_sample from testcases where id = $1", [tc])).is_sample;

  test("setSample sets, never flips: a stale 「取消」 can't publish a case", async () => {
    const problem = await id("insert into problems (title) values ('samples')");
    const tc = await newCase(problem);
    const set = (value) => act(teacher.cookie, P(problem), "setSample", [problem, tc, value]);
    await set(true);
    await set(true);
    assert.equal(await isSample(tc), true, "publishing twice is still published");
    await set(false);
    await set(false); // the second tab, still showing the case as a sample
    assert.equal(await isSample(tc), false, "hiding twice is still hidden");
    assert.equal((await set("true")).value.error, "參數錯誤");
    assert.equal(await isSample(tc), false);
  });

  test("a NUL character in a test case or a new problem is refused, not a 500", async () => {
    const problem = await id("insert into problems (title) values ('nul')");
    const add = (fields) => act(teacher.cookie, P(problem), "addTestcase", [problem, undefined, form(fields)]);
    assert.match((await add({ input: "a\0b", output: "1" })).value.message, /NUL/);
    const binary = new File([new Uint8Array([0x31, 0x00, 0x32])], "1.in");
    assert.match((await add({ input: "", inputFile: binary, output: "1" })).value.message, /NUL/);
    assert.equal((await db.one("select count(*)::int n from testcases where problem_id = $1", [problem])).n, 0);
    assert.equal((await add({ input: "1 2", output: "3" })).value.status, "success");

    const create = (fields) =>
      act(teacher.cookie, "/dashboard/problems/new", "createProblem", [undefined, form({ title: "t", description: "", timeLimitMs: "1000", memoryLimitMb: "256", ...fields })]);
    assert.match((await create({ title: "a\0b" })).value.message, /NUL/);
    assert.match((await create({ description: "x\0" })).value.message, /NUL/);
  });

  test("any whole number of ms is a time limit, in the form as on the server", async () => {
    const html = await page(teacher.cookie, "/dashboard/problems/new");
    const input = html.match(/<input[^>]*name="timeLimitMs"[^>]*>/)?.[0];
    assert.ok(input, "the time limit field is rendered");
    assert.match(input, / step="1"/);
    const res = await act(teacher.cookie, "/dashboard/problems/new", "createProblem", [undefined, form({ title: "150ms", description: "", timeLimitMs: "150", memoryLimitMb: "256" })]);
    assert.match(res.location ?? "", /^\/dashboard\/problems\/\d+$/);
    assert.equal((await db.one("select time_limit_ms from problems where title = '150ms'")).time_limit_ms, 150);
  });

  test("a problem nobody can be judged on is flagged when added to an assignment", async () => {
    const f = await fixture();
    const bare = await id("insert into problems (title) values ('還沒有測資')");
    await id("insert into testcases (problem_id, position, input) values ($1, 1, 'no answer yet')", [bare]);
    const url = `${f.url}/${f.assignment}`;
    assert.match(await page(teacher.cookie, url), /還沒有測資（沒有可 Judge 的測資）/);
    const added = await act(teacher.cookie, url, "addAssignmentProblem", [f.assignment, undefined, form({ problemId: String(bare), score: "10" })]);
    assert.equal(added.value.status, "success");
    assert.match(added.value.message, /還沒有可 Judge 的測資/);
    assert.match(await page(teacher.cookie, url), /沒有可 Judge 的測資，提交都會是 0 分/);

    const ready = await id("insert into problems (title) values ('有測資')");
    await newCase(ready);
    const fine = await act(teacher.cookie, url, "addAssignmentProblem", [f.assignment, undefined, form({ problemId: String(ready), score: "10" })]);
    assert.equal(fine.value.message, `已加入題目 #${ready}`);
  });

  test("importing files: in order after the last case, each batch all or nothing", async () => {
    const problem = await id("insert into problems (title) values ('import')");
    await db.rows("insert into testcases (problem_id, position, input, output) values ($1, 7, 'old', 'old')", [problem]);
    const send = async (fields) => (await act(teacher.cookie, P(problem), "importTestcases", [problem, form(fields)])).value;
    const file = (text, name) => new File([text], name);
    const rows = () => db.rows("select position, input, output, is_sample from testcases where problem_id = $1 order by position", [problem]);

    const ok = await send({ input0: file("1\r\n2\r\n", "1.in"), output0: file("3\n", "1.out"), input1: file("5\n", "2.in"), sample: "0" });
    assert.deepEqual(ok, { message: "已匯入 2 筆測資" });
    const after = [
      { position: 7, input: "old", output: "old", is_sample: false },
      { position: 8, input: "1\n2\n", output: "3\n", is_sample: true },
      { position: 9, input: "5\n", output: null, is_sample: false },
    ];
    assert.deepEqual(await rows(), after);

    assert.match((await send({ input0: file("1", "3.in"), input1: file(new Uint8Array([255, 254]), "4.in") })).error, /「4\.in」不是 UTF-8/);
    assert.match((await send({ input0: file("1", "3.in"), output0: file("a\0b", "3.out") })).error, /「3\.out」含有 NUL/);
    assert.match((await send({ input0: file("x".repeat(3 * 1024 * 1024 + 1), "5.in") })).error, /超過 3 MB/);
    assert.match((await send({ input0: "text" })).error, /參數錯誤/);
    assert.match((await send({ sample: "0" })).error, /沒有可匯入/);
    await db.rows("insert into testcases (problem_id, position, input) select $1, g, 'x' from generate_series(10, 105) g", [problem]); // 99 now
    assert.match((await send({ input0: file("1", "1.in"), input1: file("1", "2.in") })).error, /最多 100 筆/);
    assert.equal(await n("testcases where problem_id = $1", [problem]), 99);
  });

  test("subtasks: add, rename, weigh, order, fill and delete", async () => {
    const problem = await id("insert into problems (title) values ('subtasks')");
    const tc = await newCase(problem);
    const call = async (name, ...args) => (await act(teacher.cookie, P(problem), name, [problem, ...args])).value?.error ?? null;
    const now = async () => (await db.rows("select name, weight from subtasks where problem_id = $1 order by position", [problem])).map((s) => `${s.name}:${s.weight}`);

    assert.equal(await call("addSubtask", " a ", 30), null);
    assert.equal(await call("addSubtask", "b", 70), null);
    assert.match(await call("addSubtask", "a", 1), /已經有子題/);
    for (const [name, weight, why] of [["", 1, /名稱長度/], ["x".repeat(51), 1, /名稱長度/], ["n\0", 1, /名稱長度/], ["c", 0, /比重/], ["c", 1.5, /比重/], ["c", 1001, /比重/], [5, 1, /參數錯誤/]]) {
      assert.match(await call("addSubtask", name, weight), why);
    }
    assert.equal(await call("setTestcaseSubtask", tc, "a"), null);
    assert.match(await call("setTestcaseSubtask", tc, "nope"), /已被刪除或改名/);
    assert.match(await call("updateSubtask", "a", { name: "b", weight: 1 }), /已經有子題/);
    assert.equal(await call("updateSubtask", "a", { name: "基本", weight: 20 }), null);
    assert.equal((await db.one("select group_name g from testcases where id = $1", [tc])).g, "基本", "its case follows");
    assert.match(await call("deleteSubtask", "基本"), /還有 1 筆測資/);
    assert.equal(await call("moveSubtask", "b", true), null);
    assert.equal(await call("moveSubtask", "b", true), null); // first already
    assert.deepEqual(await now(), ["b:70", "基本:20"]);
    const html = await page(teacher.cookie, P(problem));
    assert.ok(html.includes("占 100%") && html.includes("沒有可評測的測資，不計分"));
    assert.equal(await call("setTestcaseSubtask", tc, null), null);
    assert.equal(await call("deleteSubtask", "基本"), null);

    // Importing makes those that are missing.
    const file = (name) => new File(["1"], name);
    const sent = await act(teacher.cookie, P(problem), "importTestcases", [problem, form({ input0: file("10-1.in"), name0: "10-1", subtask0: "10", input1: file("2-1.in"), name1: "2-1", subtask1: "2", input2: file("x.in"), name2: "x", subtask2: "b" })]);
    assert.deepEqual(sent.value, { message: "已匯入 3 筆測資" });
    assert.deepEqual(await now(), ["b:70", "2:1", "10:1"]);
    assert.deepEqual((await db.rows("select name, group_name g from testcases where problem_id = $1 and name is not null order by position", [problem])).map((r) => [r.name, r.g]), [["10-1", "10"], ["2-1", "2"], ["x", "b"]]);

    assert.doesNotMatch(await page(teacher.cookie, P(problem)), /我知道會影響成績/);
  });

  test("two test cases added at once can't pass the limit or share a position", async () => {
    const problem = await id("insert into problems (title) values ('limit')");
    await db.rows("insert into testcases (problem_id, position, input, output) select $1, g, '1', '1' from generate_series(1, 98) g", [problem]);
    const add = () => act(teacher.cookie, P(problem), "addTestcase", [problem, undefined, form({ input: "1", output: "1" })]);
    const results = await Promise.all([add(), add(), add(), add()]);
    assert.equal(results.filter((r) => r.value.status === "success").length, 2);
    assert.match(results.find((r) => r.value.status === "error").value.message, /最多 100 筆/);
    const { total, positions } = await db.one("select count(*)::int total, count(distinct position)::int positions from testcases where problem_id = $1", [problem]);
    assert.deepEqual({ total, positions }, { total: 100, positions: 100 });
  });
});

describe("appearance", () => {
  test("the dashboard has the sidebar, and the workbench doesn't", async () => {
    const html = await page(teacher.cookie, "/dashboard/problems");
    assert.match(html, /aria-label="側邊欄"/);
    assert.match(html, /aria-label="管理後台"/);
    const problem = await id("insert into problems (title) values ('no sidebar')");
    assert.doesNotMatch(await page(teacher.cookie, `/dashboard/problems/${problem}`), /aria-label="側邊欄"/);
  });

  test("the toggle is on every page but the home page and the password forms, and the theme is set before the page is painted", async () => {
    const teacher = await user("teacher");
    const f = await fixture();
    const problem = await id("insert into problems (title) values ('theme')");
    for (const url of ["/", "/password", "/dashboard/problems", `/dashboard/problems/${problem}`, `/courses/${f.course}`]) {
      const html = await page(teacher.cookie, url);
      // Once: on the student pages in the sidebar, not in the footer as well. None on the
      // home page (the login screen, and the menu once signed in) or the password form:
      // they follow the last choice.
      const none = url === "/" || url === "/password";
      assert.equal(html.match(/role="group" aria-label="外觀"/g)?.length ?? 0, none ? 0 : 1, url);
      // In <head>, ahead of the styles' use: no white flash on a dark page.
      const head = html.slice(0, html.indexOf("</head>"));
      assert.match(head, /<script>[^<]*__setTheme/, url);
      // The server can't know the choice: no button claims to be it.
      assert.doesNotMatch(html, /aria-label="(跟隨系統|淺色|深色)" aria-pressed=/, url);
    }
  });
});

describe("the problem page", () => {
  test("three panes: the statement beside the editor is resizable, from the server's first answer", async () => {
    const f = await fixture();
    const html = await page(f.student.cookie, `/problems/${f.problem}`);
    assert.match(html, /role="separator"[^>]*aria-label="調整題目與編輯器的寬度"/);
    // The default until the browser reads the saved size.
    assert.match(html, /--split:50%/);
  });
});

describe("the problem bank", () => {
  let teacher;
  before(async () => {
    teacher = await user("teacher");
  });
  const bank = (query = "") => page(teacher.cookie, `/dashboard/problems${query}`);
  // The row of one problem, from its title to the end of the row.
  const row = (html, title) => html.slice(html.indexOf(`>${title}</a>`)).split("</tr>")[0];

  test("a problem that can't be used as is shows why; a ready one shows nothing", async () => {
    const tag = `bank${serial++}`;
    const empty = await id(`insert into problems (title) values ('${tag}-empty')`);
    const unanswered = await id(`insert into problems (title, reference_language, reference_code) values ('${tag}-unanswered', 'cpp', 'x')`);
    await db.rows("insert into testcases (problem_id, position, input, output) values ($1, 1, '1', '1'), ($1, 2, '2', null)", [unanswered]);
    const stale = await id(`insert into problems (title, reference_language, reference_code) values ('${tag}-stale', 'cpp', 'x')`);
    const ready = await id(`insert into problems (title, reference_language, reference_code) values ('${tag}-ready', 'cpp', 'x')`);
    const failing = await id(`insert into problems (title, reference_language, reference_code) values ('${tag}-failing', 'cpp', 'x')`);
    for (const p of [stale, ready, failing]) await db.rows("insert into testcases (problem_id, position, input, output) values ($1, 1, '1', '1')", [p]);
    // A check of the problem as it is now (adding a case moved its revision on), or of the one before.
    const check = (p, verdict, behind = 0) =>
      db.rows(
        "insert into submissions (user_id, problem_id, language, code, verdict, score, check_revision) select $1, id, 'cpp', 'x', $3, $4, judge_revision - $5 from problems where id = $2",
        [teacher.id, p, verdict, verdict === "AC" ? 100 : 0, behind],
      );
    await check(stale, "AC", 1);
    await check(ready, "WA");
    await check(ready, "AC"); // the latest check counts
    await check(failing, "WA");

    const html = await bank(`?q=${tag}`);
    assert.match(row(html, `${tag}-empty`), /還沒有測資/);
    assert.match(row(html, `${tag}-empty`), /沒有參考解/);
    assert.match(row(html, `${tag}-unanswered`), /1 筆測資沒有答案/);
    assert.match(row(html, `${tag}-unanswered`), /參考解還沒驗證過/);
    assert.match(row(html, `${tag}-stale`), /題目改過，參考解還沒重新驗證/);
    assert.match(row(html, `${tag}-failing`), /參考解驗證沒有通過（WA）/);
    assert.doesNotMatch(row(html, `${tag}-ready`), /role="tooltip"/);
    assert.ok(empty && unanswered);

    const issues = await bank(`?q=${tag}&show=issues`);
    assert.doesNotMatch(issues, new RegExp(`${tag}-ready`));
    assert.match(issues, new RegExp(`${tag}-failing`));
    assert.match(issues, /符合 4／\d+ 題/);
  });

  test("search by number or name, filter by use; the filter is in the address", async () => {
    const tag = `find${serial++}`;
    const used = await id(`insert into problems (title) values ('${tag} Used')`);
    const idle = await id(`insert into problems (title) values ('${tag} Idle')`);
    const f = await fixture();
    await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 2, 10)", [f.assignment, used]);

    assert.match(await bank(`?q=%23${idle}`), new RegExp(`${tag} Idle`));
    assert.doesNotMatch(await bank(`?q=%23${idle}`), new RegExp(`${tag} Used`));
    assert.match(await bank(`?q=${tag.toUpperCase()}+used`), new RegExp(`${tag} Used`));
    const unused = await bank(`?q=${tag}&show=unused`);
    assert.match(unused, new RegExp(`${tag} Idle`));
    assert.doesNotMatch(unused, new RegExp(`${tag} Used`));
    assert.match(await bank(`?q=${tag}&show=used`), new RegExp(`${tag} Used`));
    assert.match(await bank("?q=nothing-matches-this"), /沒有符合的題目/);
    // Junk in the address is the plain list, not an error.
    assert.match(await bank("?show=junk"), /共 \d+ 題/);
  });

  test("where a problem is used, and an exam in progress, show in the list", async () => {
    const tag = `use${serial++}`;
    const problem = await id(`insert into problems (title) values ('${tag}')`);
    const f = await fixture();
    const exam = await id(
      "insert into assignments (course_id, title, kind, starts_at, ends_at) values ($1, '期中考', 'exam', now() - interval '10 minutes', now() + interval '1 hour')",
      [f.course],
    );
    await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $3, 2, 10), ($2, $3, 1, 10)", [f.assignment, exam, problem]);
    const html = row(await bank(`?q=${tag}`), tag);
    assert.match(html, /2 份作業/);
    assert.match(html, /考試「期中考」/);
    assert.match(html, new RegExp(`href="/dashboard/courses/${f.course}/assignments/${exam}"`));
    assert.match(html, /考試進行中/);

    await db.rows("update assignments set ends_at = now() - interval '1 minute', starts_at = now() - interval '2 hours' where id = $1", [exam]);
    assert.doesNotMatch(row(await bank(`?q=${tag}`), tag), /考試進行中/);
  });

  test("the new-problem form names the field it refuses", async () => {
    const create = (fields) =>
      act(teacher.cookie, "/dashboard/problems/new", "createProblem", [undefined, form({ title: "t", description: "", timeLimitMs: "1000", memoryLimitMb: "256", ...fields })]);
    const cases = [
      [{ title: " " }, "title"],
      [{ title: "a\0b" }, "title"],
      [{ timeLimitMs: "1.5" }, "timeLimitMs"],
      [{ memoryLimitMb: "8" }, "memoryLimitMb"],
      [{ description: "x\0" }, "description"],
      // Several wrong: the first in the form.
      [{ title: "", memoryLimitMb: "0" }, "title"],
    ];
    for (const [fields, field] of cases) {
      const res = await create(fields);
      assert.equal(res.value?.field, field, JSON.stringify(fields));
      assert.equal(res.value.status, "error");
    }
    const html = await page(teacher.cookie, "/dashboard/problems/new");
    assert.match(html, /插入範本/);
    assert.match(html, />預覽</);
  });
});

describe("announcements", () => {
  const URL = "/dashboard/announcements";
  const send = (cookie, fields, name = "createAnnouncement", bound = []) =>
    act(cookie, URL, name, [...bound, undefined, form({ title: "", body: "", startsAt: "", endsAt: "", ...fields })]);
  // Each test starts from none: the board shows every announcement.
  const clear = () => db.rows("delete from announcements");

  test("only teachers publish, edit and delete them", async () => {
    await clear();
    const student = await user("student");
    for (const who of [ta, student]) {
      assert.equal((await send(who.cookie, { title: "NOT_MINE" })).location, "/");
      assert.doesNotMatch(await page(who.cookie, URL), /發布公告/);
    }
    assert.equal(await n("announcements"), 0);
    // The tab: teachers only.
    assert.match(await page(teacher.cookie, "/dashboard/courses"), />系統公告</);
    assert.doesNotMatch(await page(ta.cookie, "/dashboard/courses"), />系統公告</);

    const made = (await send(teacher.cookie, { title: " FIRST_NOTICE ", body: "line\n\n", pinned: "on" })).value;
    assert.equal(made.status, "success");
    const row = await db.one("select * from announcements where id = $1", [made.id]);
    assert.deepEqual([row.title, row.body, row.pinned, row.ends_at, row.created_by], ["FIRST_NOTICE", "line", true, null, teacher.id]);
    assert.ok(Math.abs(row.starts_at - Date.now()) < 60_000, "starts now when left empty");

    // Edited from its own page, back to the list once saved.
    assert.match(await page(teacher.cookie, `${URL}/${made.id}`), /value="FIRST_NOTICE"/);
    assert.equal((await send(ta.cookie, { title: "TA_EDIT" }, "updateAnnouncement", [made.id])).location, "/");
    const saved = await send(teacher.cookie, { title: "EDITED", startsAt: "2030-01-01T09:00", endsAt: "2030-01-02T09:00" }, "updateAnnouncement", [made.id]);
    assert.equal(saved.location, URL);
    const edited = await db.one("select * from announcements where id = $1", [made.id]);
    assert.deepEqual([edited.title, edited.pinned, edited.starts_at.toISOString(), edited.ends_at.toISOString()], ["EDITED", false, "2030-01-01T01:00:00.000Z", "2030-01-02T01:00:00.000Z"]);
    const list = await page(teacher.cookie, URL);
    assert.match(list, /尚未開始/);
    assert.match(list, /EDITED/);

    assert.equal((await act(ta.cookie, URL, "deleteAnnouncement", [made.id])).location, "/");
    assert.equal(await n("announcements"), 1);
    assert.equal((await act(teacher.cookie, URL, "deleteAnnouncement", [made.id])).value, undefined);
    assert.equal(await n("announcements"), 0);
    assert.match(await page(teacher.cookie, `${URL}/${made.id}`), /找不到這則公告/);
    assert.equal((await send(teacher.cookie, { title: "GONE" }, "updateAnnouncement", [made.id])).value.message, "這則公告已被刪除");
  });

  test("refused: no title, a bad time, ending before it starts; what was typed comes back", async () => {
    await clear();
    const cases = [
      [{ title: "  " }, /標題/],
      [{ title: "t", startsAt: "2030-02-30T10:00" }, /開始時間格式/],
      [{ title: "t", endsAt: "tomorrow" }, /結束時間格式/],
      [{ title: "t", startsAt: "2030-01-02T10:00", endsAt: "2030-01-02T10:00" }, /晚於開始/],
    ];
    for (const [fields, message] of cases) {
      const { value } = await send(teacher.cookie, { body: "kept", ...fields });
      assert.equal(value.status, "error", JSON.stringify(fields).slice(0, 80));
      assert.match(value.message, message);
      assert.equal(value.startsAt, fields.startsAt ?? "");
    }
    // Too long: the answer carries the text back, too long for one line of it.
    assert.match((await send(teacher.cookie, { title: "t", body: "x".repeat(20_001) })).text, /內容最多 20,000 字/);
    assert.equal(await n("announcements"), 0);
  });

  test("on the home menu and 總覽 while they show: pinned first, then the newest; Markdown, never HTML", async () => {
    await clear();
    const student = await user("student");
    const at = (fields) =>
      id(
        `insert into announcements (title, body, pinned, starts_at, ends_at) values ($1, $2, $3, now() + $4::interval, now() + $5::interval)`,
        [fields.title, fields.body ?? "", fields.pinned ?? false, fields.from, fields.to ?? null],
      );
    const older = await at({ title: "OLDER_ONE", from: "-2 hours" });
    const newer = await at({ title: "NEWER_ONE", body: "**bold** and $x^2$\n\n<script>alert(1)</script>", from: "-1 hour" });
    const pinned = await at({ title: "PINNED_ONE", pinned: true, from: "-3 days", to: "1 day" });
    await at({ title: "LATER_ONE", from: "1 hour" });
    await at({ title: "ENDED_ONE", from: "-2 days", to: "-1 minute" });

    const board = await page(student.cookie, "/courses");
    const order = ["PINNED_ONE", "NEWER_ONE", "OLDER_ONE"].map((t) => board.indexOf(t));
    assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), `order ${order}`);
    assert.doesNotMatch(board, /LATER_ONE|ENDED_ONE/);
    assert.match(board, new RegExp(`id="announcement-${newer}"`));
    assert.match(board, /<strong>bold<\/strong>/);
    assert.match(board, /class="katex/);
    assert.doesNotMatch(board, /<script>alert/);

    const menu = await page(student.cookie, "/");
    for (const a of [pinned, newer, older]) assert.match(menu, new RegExp(`href="/courses#announcement-${a}"`));
    assert.match(menu, /\[置頂\] <\/span>PINNED_ONE/);
    assert.doesNotMatch(menu, /LATER_ONE|ENDED_ONE|還有/);
    // Three titles fit the window; the rest are a link away.
    await at({ title: "FOURTH_ONE", from: "-1 minute" });
    const more = await page(student.cookie, "/");
    assert.match(more, /還有 1 則/);
    assert.doesNotMatch(more, /OLDER_ONE/);
    // Teachers see them too; nobody signed out does.
    assert.match(await page(teacher.cookie, "/"), /PINNED_ONE/);
    assert.doesNotMatch(await page(null, "/"), /PINNED_ONE/);

    await clear();
    assert.doesNotMatch(await page(student.cookie, "/courses"), /aria-labelledby="announcements"/);
    assert.doesNotMatch(await page(student.cookie, "/"), /tui-announcements/);
  });
});

describe("the account list", () => {
  test("has a search box, and every account is in the page to search", async () => {
    const a = await user("student");
    const html = await page(teacher.cookie, "/dashboard/accounts");
    assert.match(html, /type="search"[^>]*aria-label="搜尋帳號"/);
    assert.ok(html.includes(`>${a.account}`));
  });
});
