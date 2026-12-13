// Exam mode (web/src/lib/exam.ts): while an exam is open its students are locked
// into it, see no results until they are released, may use one session only and,
// if the exam says so, only from the allowed IPs. Results are written straight
// into the database: no worker is needed.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { startDatabase, startWeb, tempDir, webRequire } from "./harness.mjs";

const { encodeReply } = webRequire("next/dist/compiled/react-server-dom-turbopack/client.node");
const { SignJWT } = webRequire("jose");
const secret = randomBytes(32).toString("hex");

let db, tmp, web, w;
let serial = 0;

const id = async (sql, params) => (await db.one(`${sql} returning id`, params)).id;
const token = (userId, sid) =>
  new SignJWT({ userId, version: 0, ...(sid ? { sid } : {}) }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));

async function user(identity = "student") {
  const account = `${identity === "student" ? "S" : "T"}${100 + serial++}`;
  const userId = await id("insert into users (account, password, identity) values ($1, 'x', $2)", [account, identity]);
  return { id: userId, account, cookie: `session=${await token(userId)}` };
}

const form = (fields) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

async function get(who, path, headers = {}) {
  const res = await fetch(web.url + path, { headers: { Cookie: who?.cookie ?? "", ...headers }, redirect: "manual" });
  const html = (await res.text()).replaceAll("<!-- -->", "");
  // A redirect before the page started streaming is a 3xx; after, a meta refresh in the page.
  const to = res.headers.get("location") ?? html.match(/id="__next-page-redirect" http-equiv="refresh" content="\d+;url=([^"]+)"/)?.[1] ?? null;
  return { status: res.status, html, to };
}

async function act(who, path, name, args, headers = {}) {
  const action = web.actions.find((a) => a.name === name);
  assert.ok(action, `no action ${name}`);
  const res = await fetch(web.url + path, {
    method: "POST",
    body: await encodeReply(args),
    redirect: "manual",
    headers: { "Next-Action": action.id, Accept: "text/x-component", Origin: web.url, Cookie: who?.cookie ?? "", ...headers },
  });
  const text = await res.text();
  const location = res.headers.get("x-action-redirect")?.split(";")[0] ?? null;
  // After a redirect the body is the next page, with no result in it.
  const line = location === null && text.split("\n").find((l) => l.startsWith("1:"));
  const cookies = Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(";")[0].split(/=(.*)/s).slice(0, 2)));
  return { value: line ? JSON.parse(line.slice(2)) : undefined, cookies, location };
}

before(async () => {
  db = await startDatabase();
  tmp = tempDir();
  web = await startWeb(tmp.dir, { DATABASE_URL: db.url, SESSION_SECRET: secret, GO_JUDGE_URL: "http://127.0.0.1:9" });
});

after(async () => {
  web?.stop();
  await db?.close();
  tmp?.remove();
});

// A course with an open exam (problem `inExam`) and an open homework (problem `elsewhere`).
beforeEach(async () => {
  const course = await id("insert into courses (name_zh, name_en, year, semester) values ('演算法', 'Algo', 115, 1)");
  const problem = async (title) => {
    const pid = await id("insert into problems (title) values ($1)", [title]);
    await db.rows("insert into testcases (problem_id, position, input, output, is_sample) values ($1, 1, '1', '1', true), ($1, 2, 'HIDDEN_INPUT', '2', false)", [pid]);
    return pid;
  };
  const inExam = await problem(`考題${serial}`);
  const elsewhere = await problem(`作業題${serial}`);
  const assignment = async (kind, title, pid) => {
    const aid = await id("insert into assignments (course_id, kind, title, starts_at, ends_at) values ($1, $2, $3, now() - interval '10 minutes', now() + interval '1 hour')", [course, kind, title]);
    await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 1, 100)", [aid, pid]);
    return aid;
  };
  const exam = await assignment("exam", `期中考${serial}`, inExam);
  const hw = await assignment("homework", `作業${serial}`, elsewhere);
  const student = await user();
  const ta = await user();
  const teacher = await user("teacher");
  await db.rows("insert into course_members (course_id, user_id, role) values ($1, $2, 'student'), ($1, $3, 'ta')", [course, student.id, ta.id]);
  w = { course, exam, hw, inExam, elsewhere, student, ta, teacher, examPage: `/courses/${course}/assignments/${exam}` };
});

const judged = async (who, pid, aid, verdict, cases) => {
  const { id: sid, ref } = await db.one(
    "insert into submissions (user_id, problem_id, assignment_id, language, code, verdict, time_ms, memory_kb, judged_at, message) values ($1, $2, $3, 'cpp', 'x', $4, 7, 777, now(), $5) returning id, ref",
    [who.id, pid, aid, verdict, verdict === "CE" ? "error: COMPILER_SAYS" : null],
  );
  for (const [i, v] of cases.entries()) {
    await db.rows("insert into submission_results (submission_id, position, verdict, time_ms, memory_kb) values ($1, $2, $3, 5, 555)", [sid, i + 1, v]);
  }
  return ref;
};

describe("locked into the exam", () => {
  test("a student is sent back to it from anywhere else", async () => {
    for (const path of ["/", "/courses", `/courses/${w.course}`, "/problems", `/problems/${w.elsewhere}`, `/courses/${w.course}/assignments/${w.hw}`]) {
      assert.equal((await get(w.student, path)).to, w.examPage, path);
    }
    for (const path of [w.examPage, `/problems/${w.inExam}?a=${w.exam}`, "/submissions"]) {
      assert.equal((await get(w.student, path)).to, null, path);
    }
  });

  test("the banner names the exam and counts down", async () => {
    const { html } = await get(w.student, `/problems/${w.inExam}`);
    assert.match(html, new RegExp(`考試中：演算法 · 期中考`));
    assert.match(html, /role="timer"[^>]*>(00|01):\d\d:\d\d</);
  });

  test("teachers and the course's TAs aren't locked", async () => {
    for (const who of [w.teacher, w.ta]) assert.equal((await get(who, "/courses")).to, null);
    assert.doesNotMatch((await get(w.ta, "/courses")).html, /考試中：/);
  });

  test("submitting or testing anything but the exam is refused", async () => {
    const submit = (aid, pid) => act(w.student, `/problems/${pid}`, "submitSolution", [{ key: crypto.randomUUID(), problemId: pid, assignmentId: aid, language: "cpp", code: "int main(){}" }]);
    assert.deepEqual((await submit(w.hw, w.elsewhere)).value, { ok: false, error: "考試期間只能提交這場考試的題目" });
    assert.equal((await submit(w.exam, w.inExam)).value.ok, true);
    const test = await fetch(`${web.url}/api/test`, {
      method: "POST",
      headers: { Cookie: w.student.cookie, "content-type": "application/json" },
      body: JSON.stringify({ problemId: w.elsewhere, language: "cpp", code: "int main(){}" }),
    });
    assert.equal(test.status, 403);
    const list = await fetch(`${web.url}/api/submissions?problemId=${w.elsewhere}`, { headers: { Cookie: w.student.cookie } });
    assert.equal(list.status, 403);
  });

  test("after the exam the lock is gone", async () => {
    await db.rows("update assignments set ends_at = now() - interval '1 second' where id = $1", [w.exam]);
    assert.equal((await get(w.student, "/courses")).to, null);
  });
});

describe("results wait for the release", () => {
  test("a judged submission shows its verdict, nothing that adds up to a score; a compile error shows in full", async () => {
    const wa = await judged(w.student, w.inExam, w.exam, "WA", ["AC", "WA"]);
    const ce = await judged(w.student, w.inExam, w.exam, "CE", []);
    const api = await (await fetch(`${web.url}/api/submissions?problemId=${w.inExam}`, { headers: { Cookie: w.student.cookie } })).json();
    assert.deepEqual(api.map((s) => [s.ref, s.verdict, s.passed, s.total, s.timeMs, s.memoryKb]), [
      [ce, "CE", 0, 0, null, null],
      [wa, "WA", 0, 0, null, null],
    ]);
    assert.ok(api.every((s) => s.maxPoints === null && s.scoring === null), "no points either");

    const detail = (await get(w.student, `/submissions/${wa}`)).html;
    assert.ok(detail.includes("Wrong Answer：答案錯誤") && detail.includes("分數與每筆測資的結果於成績公布後顯示"));
    // Time and memory as the page writes them (7 ms, 777 KB; per case 5 ms, 555 KB): bare digits
    // turn up in the hashes of script names.
    for (const leak of ["測資結果", "7 ms", "0.8 MB", "0.5 MB", "通過 1", "／100 分"]) assert.ok(!detail.includes(leak), leak);
    assert.ok((await get(w.student, `/submissions/${ce}`)).html.includes("COMPILER_SAYS"));

    const page = (await get(w.student, w.examPage)).html;
    assert.ok(page.includes("成績將於公布後顯示"));
    assert.ok(!page.includes("我的得分"));
    // The staff see everything.
    assert.ok((await get(w.ta, `/submissions/${wa}`)).html.includes("Wrong Answer：答案錯誤"));
  });

  test("released by the staff, the student sees it all, even during the exam", async () => {
    const wa = await judged(w.student, w.inExam, w.exam, "WA", ["AC", "WA"]);
    const grades = `/dashboard/courses/${w.course}/assignments/${w.exam}/grades`;
    assert.ok((await get(w.teacher, grades)).html.includes("尚未公布成績"));
    assert.equal((await act(w.student, grades, "setResultsReleased", [w.exam, true])).location, "/", "students can't");
    await act(w.ta, grades, "setResultsReleased", [w.exam, true]);
    assert.ok((await get(w.teacher, grades)).html.includes("已公布成績"));
    const detail = (await get(w.student, `/submissions/${wa}`)).html;
    assert.ok(detail.includes("Wrong Answer：答案錯誤") && detail.includes("50／100 分"));
    // What the hidden page is checked for, so that check can't pass by looking for the wrong text.
    for (const shown of ["測資結果", "7 ms", "0.8 MB", "0.5 MB"]) assert.ok(detail.includes(shown), shown);
    assert.match((await get(w.student, w.examPage)).html, /我的得分/);

    await act(w.teacher, grades, "setResultsReleased", [w.exam, false]);
    assert.ok((await get(w.student, `/submissions/${wa}`)).html.includes("分數與每筆測資的結果於成績公布後顯示"));
  });

  test("homework is never hidden", async () => {
    await db.rows("update assignments set ends_at = now() - interval '1 second' where id = $1", [w.exam]); // out of the lock
    const wa = await judged(w.student, w.elsewhere, w.hw, "WA", ["AC", "WA"]);
    assert.ok((await get(w.student, `/submissions/${wa}`)).html.includes("Wrong Answer：答案錯誤"));
  });
});

describe("pages fetch themselves again when an exam starts", () => {
  // The refresher renders nothing; its props travel in the page's payload (escaped in a script).
  const waits = (html) => {
    const m = html.match(/msUntil\\?":\[([^\]]*)\]/);
    return m ? m[1].split(",").filter(Boolean).map(Number) : null;
  };

  test("an exam that hasn't started: when, by the database's clock, on every page that shows it", async () => {
    await db.rows("update assignments set starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' where id = $1", [w.exam]);
    // Homework starting later doesn't count: nothing locks, a reload is enough.
    await db.rows("update assignments set starts_at = now() + interval '30 minutes' where id = $1", [w.hw]);
    for (const path of ["/courses", `/courses/${w.course}`, w.examPage]) {
      const ms = waits((await get(w.student, path)).html);
      assert.equal(ms?.length, 1, path);
      assert.ok(ms[0] > 59 * 60_000 && ms[0] <= 60 * 60_000, `${path}: ${ms[0]}`);
    }
  });

  test("once it has started, nothing is waited for", async () => {
    // The exam is open (the world's default): the student is in it, the countdown has the end.
    assert.deepEqual(waits((await get(w.student, w.examPage)).html), []);
    assert.match((await get(w.student, w.examPage)).html, /role="timer"/);
  });
});

describe("one session", () => {
  test("during an exam only the latest login counts; otherwise all do", async () => {
    const first = { cookie: `session=${await token(w.student.id, randomUUID())}` };
    const latest = randomUUID();
    const second = { cookie: `session=${await token(w.student.id, latest)}` };
    await db.rows("update users set active_session = $1 where id = $2", [latest, w.student.id]);
    const signedIn = async (who) => (await fetch(`${web.url}/api/submissions?problemId=${w.inExam}`, { headers: { Cookie: who.cookie } })).status !== 401;

    assert.equal(await signedIn(second), true);
    assert.equal(await signedIn(first), false, "the older session is out");
    await db.rows("update assignments set ends_at = now() - interval '1 second' where id = $1", [w.exam]);
    assert.equal(await signedIn(first), true, "no exam, no single session");
  });

  test("logging in again signs the other device out", async () => {
    const password = "correct horse 9";
    const account = `E${700 + serial++}`;
    const made = await act(w.teacher, "/dashboard/accounts", "createAccount", [undefined, form({ account, password, identity: "student" })]);
    assert.equal(made.value.status, "success");
    const { id: uid } = await db.one("select id from users where account = $1", [account]);
    await db.rows("insert into course_members (course_id, user_id) values ($1, $2)", [w.course, uid]);
    const login = async () => {
      const res = await act(null, "/", "login", [undefined, form({ account, password })]);
      assert.ok(res.cookies.session, JSON.stringify(res.value));
      return { cookie: `session=${res.cookies.session}` };
    };
    const laptop = await login();
    assert.equal((await get(laptop, w.examPage)).to, null);
    const phone = await login();
    assert.equal((await get(phone, w.examPage)).to, null);
    assert.equal((await get(laptop, w.examPage)).to, "/", "signed out");
  });
});

describe("allowed IPs", () => {
  const from = (ip) => (ip ? { "X-Real-IP": ip } : {});

  test("only from the exam's ranges: pages, submitting and testing", async () => {
    await db.rows("update assignments set allowed_ips = $1 where id = $2", ["10.1.0.0/16\n2001:db8::1", w.exam]);
    const problem = `/problems/${w.inExam}`;
    for (const ip of ["10.1.2.3", "2001:db8::1"]) {
      const { html } = await get(w.student, problem, from(ip));
      assert.ok(!html.includes("只能在指定的考場電腦作答"), ip);
    }
    for (const ip of ["192.168.0.1", "10.2.0.1", null]) {
      const { html } = await get(w.student, problem, from(ip));
      assert.ok(html.includes("只能在指定的考場電腦作答"), `${ip}`);
      assert.ok(!html.includes("HIDDEN_INPUT") && !html.includes("考題"), "no statement");
      assert.ok((await get(w.student, w.examPage, from(ip))).html.includes("只能在指定的考場電腦作答"));
    }
    assert.ok((await get(w.student, problem, from("192.168.0.1"))).html.includes("192.168.0.1"), "shows the address");

    const submit = (ip) => act(w.student, problem, "submitSolution", [{ key: crypto.randomUUID(), problemId: w.inExam, assignmentId: w.exam, language: "cpp", code: "int main(){}" }], from(ip));
    assert.deepEqual((await submit("192.168.0.1")).value, { ok: false, error: "這場考試只能在指定的考場電腦作答" });
    assert.equal((await submit("10.1.2.3")).value.ok, true);
    const test = await fetch(`${web.url}/api/test`, {
      method: "POST",
      headers: { Cookie: w.student.cookie, "content-type": "application/json", "X-Real-IP": "192.168.0.1" },
      body: JSON.stringify({ problemId: w.inExam, language: "cpp", code: "int main(){}" }),
    });
    assert.equal(test.status, 403);
  });

  test("「使用我目前的網路」 offers the network the staff member is on", async () => {
    const settings = `/dashboard/courses/${w.course}/assignments/${w.exam}`;
    for (const [ip, network] of [
      ["140.116.82.7", "140.116.82.0/24"],
      ["2001:db8:abcd:12::7", "2001:db8:abcd:12::/64"],
      ["2001:0db8:0000:0001:0000:0000:0000:0001", "2001:db8:0:1::/64"],
    ]) {
      const { html } = await get(w.teacher, settings, from(ip));
      assert.ok(html.includes(`使用我目前的網路（${network}）`), `${ip} → ${network}`);
    }
    assert.ok((await get(w.teacher, settings)).html.includes("偵測不到你目前的 IP"), "no Nginx in front");
    assert.ok((await get(w.teacher, `/dashboard/courses/${w.course}/assignments`, from("10.9.8.7"))).html.includes("10.9.8.0/24"), "when creating, too");
  });

  test("the form refuses what isn't an IP or a range", async () => {
    const a = await db.one("select * from assignments where id = $1", [w.exam]);
    const taipei = (d) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16);
    const edit = (allowedIps) =>
      act(w.teacher, `/dashboard/courses/${w.course}/assignments/${w.exam}`, "updateAssignment", [
        w.course,
        w.exam,
        undefined,
        form({ kind: "exam", title: a.title, description: "", startsAt: taipei(a.starts_at), endsAt: taipei(a.ends_at), version: a.updated_at.toISOString(), allowedIps }),
      ]);
    assert.match((await edit("10.0.0.0/33")).value.message, /考場 IP 格式不正確/);
    assert.match((await edit("not-an-ip")).value.message, /考場 IP 格式不正確/);
    assert.equal((await edit(" 10.0.0.0/8 \r\n\r\n140.116.1.1 ")).value.status, "success");
    assert.equal((await db.one("select allowed_ips from assignments where id = $1", [w.exam])).allowed_ips, "10.0.0.0/8\n140.116.1.1");
  });
});


describe("截止時自動公布成績", () => {
  const taipei = (d) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16);
  const settings = () => `/dashboard/courses/${w.course}/assignments/${w.exam}`;
  const row = () => db.one("select ends_at, results_released_at from assignments where id = $1", [w.exam]);
  /** Saves the exam's form as it is, with these changes; autoRelease: true/false ticks or not, undefined leaves it out. */
  const save = async ({ autoRelease, endsAt } = {}) => {
    const a = await db.one("select * from assignments where id = $1", [w.exam]);
    const fields = { kind: "exam", title: a.title, description: "", startsAt: taipei(a.starts_at), endsAt: endsAt ?? taipei(a.ends_at), version: a.updated_at.toISOString() };
    if (autoRelease !== undefined) Object.assign(fields, { autoReleaseShown: "1" }, autoRelease && { autoRelease: "1" });
    return (await act(w.teacher, settings(), "updateAssignment", [w.course, w.exam, undefined, form(fields)])).value;
  };

  test("creating with the box: released at the end; without: not", async () => {
    const make = async (title, extra) => {
      await act(w.teacher, `/dashboard/courses/${w.course}/assignments`, "createAssignment", [
        w.course, undefined, form({ kind: "exam", title, description: "", startsAt: "2030-01-01T09:00", endsAt: "2030-01-01T12:00", ...extra }),
      ]);
      return db.one("select ends_at, results_released_at from assignments where title = $1", [title]);
    };
    const auto = await make("auto", { autoReleaseShown: "1", autoRelease: "1" });
    assert.equal(auto.results_released_at?.getTime(), auto.ends_at.getTime());
    assert.equal((await make("manual", { autoReleaseShown: "1" })).results_released_at, null);
    // Homework never hides results: nothing to schedule.
    const hw = await make("hw", { kind: "homework", autoReleaseShown: "1", autoRelease: "1" });
    assert.equal(hw.results_released_at, null);
  });

  test("hidden until the end, then out without anyone releasing them", async () => {
    const wa = await judged(w.student, w.inExam, w.exam, "WA", ["AC", "WA"]);
    assert.equal((await save({ autoRelease: true })).status, "success");
    const r = await row();
    assert.equal(r.results_released_at.getTime(), r.ends_at.getTime(), "the end, to the second");
    assert.ok((await get(w.student, `/submissions/${wa}`)).html.includes("分數與每筆測資的結果於成績公布後顯示"));
    const grades = (await get(w.teacher, `${settings()}/grades`)).html;
    assert.ok(grades.includes("截止時自動公布成績") && grades.includes("不要自動公布"));
    assert.match((await get(w.teacher, settings())).html, /name="autoRelease"[^>]*checked/);

    // The end comes.
    await db.rows("update assignments set ends_at = now() - interval '1 second', results_released_at = now() - interval '1 second' where id = $1", [w.exam]);
    assert.ok((await get(w.student, `/submissions/${wa}`)).html.includes("50／100 分"));
    assert.ok((await get(w.teacher, `${settings()}/grades`)).html.includes("已公布成績"));
    // Out already: the form doesn't offer it, and saving leaves it out.
    assert.ok((await get(w.teacher, settings())).html.includes("成績已公布。要收回"));
    const before = (await row()).results_released_at.getTime();
    assert.equal((await save({ autoRelease: false })).status, "success");
    assert.equal((await row()).results_released_at?.getTime(), before, "unticking can't take back released results");
  });

  test("extending the end moves the release; unticking cancels it; leaving it out keeps it", async () => {
    await save({ autoRelease: true });
    const later = new Date(Date.now() + 3 * 3600_000);
    assert.equal((await save({ autoRelease: true, endsAt: taipei(later) })).status, "success");
    let r = await row();
    assert.equal(r.results_released_at.getTime(), r.ends_at.getTime());
    assert.equal(taipei(r.ends_at), taipei(later));
    await save(); // not in the form (an old page, or the kind switched)
    assert.equal((await row()).results_released_at?.getTime(), r.ends_at.getTime());
    await save({ autoRelease: false });
    assert.equal((await row()).results_released_at, null);

    // 不要自動公布 and 現在公布 on the grades page.
    await save({ autoRelease: true });
    await act(w.ta, `${settings()}/grades`, "setResultsReleased", [w.exam, false]);
    assert.equal((await row()).results_released_at, null);
    await save({ autoRelease: true });
    await act(w.ta, `${settings()}/grades`, "setResultsReleased", [w.exam, true]);
    r = await row();
    assert.ok(r.results_released_at.getTime() <= Date.now() + 1000 && r.results_released_at < r.ends_at, "now, not at the end");
  });
});

// A student of the exam's course who is also a TA of another course sees the shared bank,
// but the exam's problems only as a student: verification/ExamVisibility.tla, whose
// counterexamples these were before the fix.
describe("a TA of another course who takes the exam", () => {
  const STATEMENT = "EXAM_STATEMENT_TEXT";
  let both, otherTa, other, otherHw, bankOnly, hidden;

  beforeEach(async () => {
    await db.rows("update problems set description = $1 where id = $2", [STATEMENT, w.inExam]);
    other = await id("insert into courses (name_zh, name_en, year, semester) values ('資料結構', 'DS', 115, 1)");
    otherHw = await id("insert into assignments (course_id, title, starts_at, ends_at) values ($1, '資結作業', now() + interval '1 day', now() + interval '2 days')", [other]);
    bankOnly = await id("insert into problems (title) values ($1)", [`題庫題${serial}`]);
    both = await user();
    otherTa = await user();
    await db.rows("insert into course_members (course_id, user_id, role) values ($1, $2, 'student'), ($3, $2, 'ta'), ($3, $4, 'ta')", [w.course, both.id, other, otherTa.id]);
    hidden = (await db.one("select id from testcases where problem_id = $1 and not is_sample", [w.inExam])).id;
  });

  const shows = (html) => html.includes(STATEMENT) || html.includes("HIDDEN_INPUT");
  const notYet = () => db.rows("update assignments set starts_at = now() + interval '1 day', ends_at = now() + interval '2 days' where id = $1", [w.exam]);

  test("before the exam: kept from them, everywhere a TA could read it", async () => {
    await notYet();
    assert.ok(!shows((await get(both, `/problems/${w.inExam}`)).html), "the problem page");
    assert.ok(!shows((await get(both, `/dashboard/problems/${w.inExam}`)).html), "the workbench");
    const bank = (await get(both, "/dashboard/problems")).html;
    const { title } = await db.one("select title from problems where id = $1", [w.inExam]);
    const bankTitle = (await db.one("select title from problems where id = $1", [bankOnly])).title;
    assert.ok(bank.includes(bankTitle) && !bank.includes(`>${title}<`), "the bank lists the rest, not it");
    // Its test data through the workbench's actions, and into an assignment of their own course.
    assert.equal((await act(both, `/dashboard/problems/${w.inExam}`, "loadTestcase", [w.inExam, hidden])).location, "/");
    assert.equal((await act(both, `/dashboard/problems/${bankOnly}`, "loadTestcase", [bankOnly, hidden])).location, null, "other problems: as before");
    const add = await act(both, `/dashboard/courses/${other}/assignments/${otherHw}`, "addAssignmentProblem", [otherHw, undefined, form({ problemId: String(w.inExam), score: "10" })]);
    assert.equal(add.value.status, "error");
    assert.equal((await db.one("select count(*)::int as n from assignment_problems where assignment_id = $1", [otherHw])).n, 0);
    const named = new RegExp(`${title}(?!\\d)`);
    assert.doesNotMatch((await get(both, `/dashboard/courses/${other}/assignments/${otherHw}`)).html, named, "not offered for their assignment");
    // Nor judged as practice: the verdicts would tell about its hidden test data.
    const practice = await act(both, `/problems/${w.inExam}`, "submitSolution", [{ key: randomUUID(), problemId: w.inExam, assignmentId: null, language: "cpp", code: "int main(){}" }]);
    assert.equal(practice.value.ok, false);
    assert.equal((await db.one("select count(*)::int as n from submissions where user_id = $1", [both.id])).n, 0);
    // A TA who doesn't take the course still sees the whole bank.
    assert.ok((await get(otherTa, `/problems/${w.inExam}`)).html.includes(STATEMENT));
    assert.ok(shows((await get(otherTa, `/dashboard/problems/${w.inExam}`)).html));
  });

  test("during the exam: no dashboard, and the problem only from the allowed IPs", async () => {
    await db.rows("update assignments set allowed_ips = '10.1.0.0/16' where id = $1", [w.exam]);
    const outside = { "X-Real-IP": "192.0.2.1" };
    for (const path of ["/dashboard/courses", "/dashboard/problems", `/dashboard/problems/${w.inExam}`, `/dashboard/courses/${other}/members`]) {
      const res = await get(both, path, outside);
      assert.equal(res.to, w.examPage, path);
      assert.ok(!shows(res.html), path);
    }
    assert.equal((await act(both, `/dashboard/problems/${w.inExam}`, "loadTestcase", [w.inExam, hidden], outside)).location, w.examPage);
    assert.ok(!shows((await get(both, `/problems/${w.inExam}`, outside)).html), "outside the room");
    const inside = await get(both, `/problems/${w.inExam}`, { "X-Real-IP": "10.1.2.3" });
    assert.ok(inside.html.includes(STATEMENT), "in the room, as a student");
    assert.ok(!inside.html.includes("管理後台"), "the sidebar doesn't lead away from the exam");
  });

  test("after the exam: the bank and the dashboard as before", async () => {
    await db.rows("update assignments set ends_at = now() - interval '1 second' where id = $1", [w.exam]);
    assert.ok((await get(both, `/problems/${w.inExam}`)).html.includes(STATEMENT));
    assert.equal((await get(both, `/dashboard/problems/${w.inExam}`)).to, null);
  });
});

describe("a TA made a student of the course", () => {
  test("the next request goes by the new role", async () => {
    await db.rows("update problems set description = 'EXAM_STATEMENT_TEXT' where id = $1", [w.inExam]);
    await db.rows("update assignments set starts_at = now() + interval '1 day', ends_at = now() + interval '2 days' where id = $1", [w.exam]);
    assert.ok((await get(w.ta, `/problems/${w.inExam}`)).html.includes("EXAM_STATEMENT_TEXT"), "as a TA");
    await db.rows("update course_members set role = 'student' where course_id = $1 and user_id = $2", [w.course, w.ta.id]);
    assert.ok(!(await get(w.ta, `/problems/${w.inExam}`)).html.includes("EXAM_STATEMENT_TEXT"), "as a student");
    const bench = await get(w.ta, `/dashboard/problems/${w.inExam}`);
    assert.equal(bench.to, "/");
    assert.ok(!bench.html.includes("HIDDEN_INPUT"));
  });
});
