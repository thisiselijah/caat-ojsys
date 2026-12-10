// Who may do what. Every Server Action is called as every kind of user, with
// arguments that work for whoever is allowed: a refusal has to change nothing.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { sleep, startDatabase, startWeb, tempDir, webRequire } from "./harness.mjs";

const { encodeReply } = webRequire("next/dist/compiled/react-server-dom-turbopack/client.node");
const { SignJWT } = webRequire("jose");
const { Client } = webRequire("pg");
const secret = randomBytes(32).toString("hex");
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

let db, tmp, web;
let serial = 0;

before(async () => {
  db = await startDatabase();
  tmp = tempDir();
  web = await startWeb(tmp.dir, {
    DATABASE_URL: db.url,
    SESSION_SECRET: secret,
    SMTP_URL: "smtp://127.0.0.1:9", // nothing listens
    MAIL_FROM: "OJ <oj@example.test>",
    STUDENT_EMAIL_DOMAIN: "school.test",
    GO_JUDGE_URL: "http://127.0.0.1:9",
  });
});

after(async () => {
  web?.stop();
  await db?.close();
  tmp?.remove();
});

const id = async (sql, params) => (await db.one(`${sql} returning id`, params)).id;
const ref = async (sql, params) => (await db.one(`${sql} returning ref`, params)).ref;

async function user({ identity = "student", verified = false, account = `U${100000 + serial++}` } = {}) {
  const userId = await id("insert into users (account, password, identity, email_verified) values ($1, 'x', $2, $3)", [account, identity, verified]);
  const jwt = await new SignJWT({ userId, version: 0 }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  return { id: userId, account, cookie: `session=${jwt}` };
}

const member = (course, who, role = "student") =>
  db.rows("insert into course_members (course_id, user_id, role) values ($1, $2, $3)", [course, who.id, role]);

const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

async function act(who, url, name, args) {
  const action = web.actions.find((a) => a.name === name);
  assert.ok(action, `no action ${name}`);
  const res = await fetch(web.url + url, {
    method: "POST",
    body: await encodeReply(args),
    redirect: "manual",
    headers: { "Next-Action": action.id, Accept: "text/x-component", Origin: web.url, Cookie: who?.cookie ?? "" },
  });
  const text = await res.text();
  assert.ok(res.status < 400, `${name}: ${res.status} ${text.slice(0, 300)}`);
  const location = res.headers.get("x-action-redirect")?.split(";")[0] ?? null;
  const line = location === null && text.split("\n").find((l) => l.startsWith("1:"));
  let value = line ? JSON.parse(line.slice(2)) : undefined;
  if (value === "$undefined") value = undefined;
  return { location, value, text };
}

/** The page as HTML, and as the payloads of a client navigation and of a prefetch. */
async function views(who, url) {
  const get = async (headers) =>
    (await (await fetch(web.url + url, { headers: { Cookie: who?.cookie ?? "", ...headers } })).text()).replaceAll("<!-- -->", "");
  return [await get({}), (await get({ RSC: "1" })) + (await get({ RSC: "1", "Next-Router-Prefetch": "1" }))];
}
const html = async (who, url) => (await views(who, url))[0];

/** A fingerprint of all data (but the login counters). */
async function state() {
  const tables = await db.rows("select table_name t from information_schema.tables where table_schema = 'public' and table_name <> 'login_throttles' order by 1");
  const sums = [];
  for (const { t } of tables) sums.push(await db.one(`select '${t}' t, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x`));
  return JSON.stringify(sums);
}

/** Two courses, each with its people and an assignment. */
async function world() {
  const n = serial++;
  const w = { n };
  w.teacher = await user({ identity: "teacher" });
  w.ta = await user(); // of A
  w.taB = await user(); // of B only
  w.both = await user(); // TA of B, student in A
  w.student = await user({ verified: true }); // in A
  w.otherTa = await user(); // also of A
  w.outsider = await user();
  w.a = await id("insert into courses (name_zh, name_en, year, semester, join_token) values ($1, 'A', 115, 1, $2)", [`課程A${n}`, `join-a-${n}`]);
  w.b = await id("insert into courses (name_zh, name_en, year, semester) values ($1, 'B', 115, 1)", [`課程B${n}`]);
  await member(w.a, w.ta, "ta");
  await member(w.a, w.otherTa, "ta");
  await member(w.b, w.taB, "ta");
  await member(w.b, w.both, "ta");
  await member(w.a, w.both);
  await member(w.a, w.student);
  const assignment = (course, title, from, to) =>
    id("insert into assignments (course_id, title, starts_at, ends_at) values ($1, $2, date_trunc('minute', now() + $3::interval), date_trunc('minute', now() + $4::interval))", [course, `${title}${n}`, from, to]);
  w.hw = await assignment(w.a, "作業A", "-1 hour", "1 day");
  w.soon = await assignment(w.a, "未來A", "1 hour", "2 days");
  w.empty = await assignment(w.a, "空A", "-1 hour", "1 day");
  w.hwB = await assignment(w.b, "作業B", "-1 hour", "1 day");
  const problem = (title) =>
    id("insert into problems (title, reference_code, reference_language) values ($1, 'REFERENCE_SECRET', 'cpp')", [`${title}${n}`]);
  w.p = await problem("題目P");
  w.hidden = await problem("未公開題H");
  w.free = await problem("閒置題F");
  await db.rows("insert into assignment_problems (assignment_id, problem_id, position, score) values ($1, $2, 1, 100), ($3, $4, 1, 100), ($5, $2, 1, 100)", [w.hw, w.p, w.soon, w.hidden, w.hwB]);
  w.answered = await id("insert into testcases (problem_id, position, input, output) values ($1, 1, 'INPUT_SECRET', 'OUTPUT_SECRET')", [w.p]);
  w.unanswered = await id("insert into testcases (problem_id, position, input) values ($1, 2, 'INPUT_SECRET')", [w.p]);
  const { r } = await db.one("select judge_revision r from problems where id = $1", [w.p]);
  w.check = await id("insert into submissions (user_id, problem_id, language, code, check_revision, verdict, judged_at) values ($1, $2, 'cpp', 'REFERENCE_SECRET', $3, 'AC', now())", [w.teacher.id, w.p, r]);
  await db.rows("insert into submission_results (submission_id, position, testcase_id, verdict, time_ms, memory_kb, actual_output) values ($1, 2, $2, null, 1, 1, 'ACTUAL_SECRET')", [w.check, w.unanswered]);
  await db.rows("insert into course_invitations (course_id, account) values ($1, $2)", [w.a, `INV${n}`]);
  await db.rows("insert into course_invitations (course_id, account, role) values ($1, $2, 'ta')", [w.a, `INVTA${n}`]);
  return w;
}

const A = (w) => `/dashboard/courses/${w.a}`;
const HW = (w) => `${A(w)}/assignments/${w.hw}`;
const P = (w) => `/dashboard/problems/${w.p}`;
const taipei = (date) => new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 16);
const assignmentForm = async (w) => {
  const a = await db.one("select * from assignments where id = $1", [w.hw]);
  return form({ kind: a.kind, title: "改名", description: "", startsAt: taipei(a.starts_at), endsAt: taipei(a.ends_at), version: a.updated_at.toISOString() });
};
const caseVersion = async (w) => (await db.one("select md5(input) || coalesce(md5(output), '-') v from testcases where id = $1", [w.answered])).v;
const csv = () => form({ file: new File(["學號\nC12345678\n"], "list.csv", { type: "text/csv" }) });

// `who` may call it; `reads`: allowed calls don't change data but return this.
const ACTIONS = {
  // Teachers only
  createAccount: { who: "teacher", url: () => "/dashboard/accounts", args: (w) => [undefined, form({ account: `NEW${w.n}`, password: "password 123", identity: "student" })] },
  deleteAccount: { who: "teacher", url: () => "/dashboard/accounts", args: (w) => [w.outsider.id] },
  createResetLink: { who: "teacher", url: () => "/dashboard/accounts", args: (w) => [w.student.id] },
  createCourse: { who: "teacher", url: () => "/dashboard/courses", args: () => [undefined, form({ nameZh: "新課", nameEn: "New", year: "115", semester: "2" })] },
  deleteCourse: { who: "teacher", url: () => "/dashboard/courses", args: (w) => [w.a] },
  assignTa: { who: "teacher", url: (w) => `${A(w)}/members`, args: (w) => [w.a, undefined, form({ account: w.outsider.account })] },
  setMemberRole: { who: "teacher", url: (w) => `${A(w)}/members`, args: (w) => [w.a, w.student.id, "ta"] },
  saveSettings: { who: "teacher", url: () => "/dashboard/settings", args: () => [undefined, form({ student_email_domain: "school.test" })] },
  sendTestMail: { who: "teacher", url: () => "/dashboard/settings", args: () => [undefined, form({ to: "x@example.test" })], reads: /寄送失敗/ },

  // The course's teachers and TAs
  createAssignment: { who: "course", url: (w) => `${A(w)}/assignments`, args: (w) => [w.a, undefined, form({ kind: "homework", title: "新作業", description: "", startsAt: "2030-01-01T10:00", endsAt: "2030-01-02T10:00" })] },
  updateAssignment: { who: "course", url: HW, args: async (w) => [w.a, w.hw, undefined, await assignmentForm(w)] },
  deleteAssignment: { who: "course", url: (w) => `${A(w)}/assignments`, args: (w) => [w.a, w.empty] },
  deleteAssignmentAndLeave: { who: "course", url: (w) => `${A(w)}/assignments/${w.empty}`, args: (w) => [w.a, w.empty] },
  deleteStudent: { who: "course", url: (w) => `${A(w)}/members`, args: (w) => [w.a, w.student.id] },
  addAssignmentProblem: { who: "course", url: HW, args: (w) => [w.hw, undefined, form({ problemId: String(w.free), score: "10" })] },
  removeAssignmentProblem: { who: "course", url: HW, args: (w) => [w.hw, w.p] },
  updateProblemScore: { who: "course", url: HW, args: (w) => [w.hw, w.p, 100, 55] },
  setResultsReleased: { who: "course", url: HW, args: (w) => [w.hw, true] },
  inviteOne: { who: "course", url: (w) => `${A(w)}/members`, args: (w) => [w.a, undefined, form({ account: `NEWINV${w.n}`, role: "student" })] },
  importInviteCsv: { who: "course", url: (w) => `${A(w)}/members`, args: (w) => [w.a, undefined, csv()] },
  removeMember: { who: "course", url: (w) => `${A(w)}/members`, args: (w) => [w.a, w.student.id] },
  generateJoinLink: { who: "course", url: (w) => `${A(w)}/members`, args: (w) => [w.a] },
  disableJoinLink: { who: "course", url: (w) => `${A(w)}/members`, args: (w) => [w.a] },
  cancelInvitation: { who: "course", url: (w) => `${A(w)}/members`, args: (w) => [w.a, `INV${w.n}`] },

  // Every teacher and TA: the bank is shared
  createProblem: { who: "staff", url: () => "/dashboard/problems/new", args: () => [undefined, form({ title: "新題", description: "", timeLimitMs: "1000", memoryLimitMb: "256" })] },
  deleteProblem: { who: "staff", url: (w) => `/dashboard/problems/${w.free}`, args: (w) => [w.free] },
  addTestcase: { who: "staff", url: P, args: (w) => [w.p, undefined, form({ input: "1", output: "1" })] },
  deleteTestcase: { who: "staff", url: P, args: (w) => [w.p, w.answered] },
  setSample: { who: "staff", url: P, args: (w) => [w.p, w.answered, true] },
  saveWorkbench: { who: "staff", url: P, args: (w) => [w.p, { title: { from: `題目P${w.n}`, to: "改題名" } }, false] },
  acceptAnswers: { who: "staff", url: P, args: (w) => [w.p, w.check, [w.unanswered]] },
  loadCheckOutput: { who: "staff", url: P, args: (w) => [w.p, w.check, 2], reads: /ACTUAL_SECRET/ },
  loadTestcase: { who: "staff", url: P, args: (w) => [w.p, w.answered], reads: /OUTPUT_SECRET/ },
  updateTestcase: { who: "staff", url: P, args: async (w) => [w.p, w.answered, await caseVersion(w), form({ input: "9", output: "9" })] },
};
// For anyone, or for whoever holds the password or the link: tested by themselves.
const OPEN = ["login", "logout", "idleLogout", "changePassword", "requestJoin", "completeJoin", "requestPasswordReset", "completeReset", "submitSolution"];

const GROUPS = {
  teacher: { allowed: ["teacher"], refused: ["ta", "taB", "both", "student", "visitor"] },
  course: { allowed: ["teacher", "ta"], refused: ["taB", "both", "student", "visitor"] },
  staff: { allowed: ["teacher", "ta", "taB", "both"], refused: ["student", "outsider", "visitor"] },
};

// "use cache" functions are in the same manifest and can be called the same way, by anyone:
// one that turns up here needs its return value to be public.
test("every function callable over HTTP has a rule here", () => {
  const built = [...new Set(web.actions.map((a) => a.name))].sort();
  assert.deepEqual(built, [...Object.keys(ACTIONS), ...OPEN].sort());
});

describe("actions", () => {
  for (const [name, { who, url, args, reads }] of Object.entries(ACTIONS)) {
    test(`${name}: ${who}`, async () => {
      const { allowed, refused } = GROUPS[who];
      const w = await world();
      const call = await args(w);
      const before = await state();
      for (const role of refused) {
        const res = await act(w[role], url(w), name, call); // w.visitor: undefined, nobody
        assert.equal(res.location, "/", `${role} is sent away`);
        assert.doesNotMatch(res.text, /_SECRET/, role);
        assert.equal(await state(), before, `${role} changed something`);
      }
      for (const role of allowed) {
        const fresh = await world();
        const before = await state();
        const res = await act(fresh[role], url(fresh), name, await args(fresh));
        assert.notEqual(res.location, "/", `${role} is let in`);
        if (reads) assert.match(res.text, reads, role);
        else assert.notEqual(await state(), before, `${role} should have changed something: ${JSON.stringify(res.value)}`);
      }
    });
  }

  test("ids of another course can't be smuggled in next to one's own", async () => {
    const w = await world();
    const data = await assignmentForm(w);
    const before = await state();
    const url = `/dashboard/courses/${w.b}/assignments`;
    await act(w.taB, url, "updateAssignment", [w.b, w.hw, undefined, data]);
    await act(w.taB, url, "deleteAssignment", [w.b, w.empty]);
    await act(w.taB, url, "deleteAssignmentAndLeave", [w.b, w.empty]);
    await act(w.taB, url, "deleteStudent", [w.b, w.student.id]);
    await act(w.taB, url, "removeMember", [w.b, w.student.id]);
    await act(w.taB, url, "cancelInvitation", [w.b, `INV${w.n}`]);
    for (const bad of [String(w.hw), [w.hw], null, 1.5, 999999999]) {
      assert.equal((await act(w.taB, url, "updateProblemScore", [bad, w.p, 100, 1])).location, "/", JSON.stringify(bad));
    }
    for (const bad of [String(w.b), [w.b], null]) {
      assert.equal((await act(w.taB, url, "generateJoinLink", [bad])).location, "/", JSON.stringify(bad));
    }
    assert.equal(await state(), before);
  });
});

describe("who is a TA is up to teachers", () => {
  test("a TA can't add, remove or un-invite a TA, themselves included", async () => {
    const w = await world();
    const url = `${A(w)}/members`;
    const before = await state();
    const refused = async (name, args) => {
      const { value } = await act(w.ta, url, name, args);
      assert.match(value.error ?? value.message, /只有教師/, name);
    };
    await refused("inviteOne", [w.a, undefined, form({ account: `NEWTA${w.n}`, role: "ta" })]);
    await refused("importInviteCsv", [w.a, undefined, form({ file: new File(["學號,角色\nC1111111,學生\nC2222222,助教\n"], "l.csv") })]);
    await refused("removeMember", [w.a, w.otherTa.id]);
    await refused("removeMember", [w.a, w.ta.id]);
    await refused("cancelInvitation", [w.a, `INVTA${w.n}`]);
    assert.equal(await state(), before);
  });

  test("a student promoted while a TA removes them stays", async () => {
    const w = await world();
    const client = new Client({ connectionString: db.url });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("update course_members set role = 'ta' where course_id = $1 and user_id = $2", [w.a, w.student.id]);
      const removing = act(w.ta, `${A(w)}/members`, "removeMember", [w.a, w.student.id]);
      await sleep(700);
      await client.query("commit");
      assert.match((await removing).value.error, /只有教師/);
    } finally {
      await client.end();
    }
    assert.equal((await db.one("select role from course_members where course_id = $1 and user_id = $2", [w.a, w.student.id])).role, "ta");
  });

  test("appointing and demoting count from the next request, without signing in again", async () => {
    const w = await world();
    const url = `${A(w)}/members`;
    assert.doesNotMatch(await html(w.student, url), /邀請連結/);
    await act(w.teacher, url, "setMemberRole", [w.a, w.student.id, "ta"]);
    assert.match(await html(w.student, url), /邀請連結/);
    await act(w.teacher, url, "setMemberRole", [w.a, w.student.id, "student"]);
    assert.doesNotMatch(await html(w.student, url), /邀請連結/);
    assert.equal((await act(w.student, url, "generateJoinLink", [w.a])).location, "/");
  });

  test("assignTa: any case, replaces a pending invitation, refuses teachers and unknowns", async () => {
    const w = await world();
    const url = `${A(w)}/members`;
    const assign = async (account) => (await act(w.teacher, url, "assignTa", [w.a, undefined, form({ account })])).value;
    await db.rows("insert into course_invitations (course_id, account) values ($1, $2)", [w.a, w.outsider.account]);
    assert.equal((await assign(w.outsider.account.toLowerCase())).status, "success");
    assert.equal((await db.rows("select 1 from course_invitations where course_id = $1 and account = $2", [w.a, w.outsider.account])).length, 0);
    assert.equal((await assign(w.student.account)).status, "success", "a student member is promoted");
    assert.equal((await db.one("select role from course_members where course_id = $1 and user_id = $2", [w.a, w.student.id])).role, "ta");
    assert.match((await assign(w.teacher.account)).message, /教師/);
    assert.match((await assign("no_such_user")).message, /沒有這個帳號/);
  });

  test("'ta' is no identity any more", async () => {
    const w = await world();
    const { value } = await act(w.teacher, "/dashboard/accounts", "createAccount", [undefined, form({ account: `T${w.n}`, password: "password 123", identity: "ta" })]);
    assert.equal(value.status, "error");
  });
});

describe("joining", () => {
  const PASSWORD = { password: "owner password 1", confirm: "owner password 1" };
  async function invite(course, account, role = "student") {
    const raw = randomBytes(16).toString("hex");
    await db.rows("insert into course_invitations (course_id, account, role, token_hash, expires_at) values ($1, $2, $3, $4, now() + interval '1 hour')", [course, account, role, sha256(raw)]);
    return raw;
  }
  const join = (raw, fields = {}) => act(null, `/join/verify/${raw}`, "completeJoin", [raw, undefined, form(fields)]);
  const row = (userId) => db.one("select password, session_version v, email_verified e from users where id = $1", [userId]);

  test("an invited TA manages that course, and only it", async () => {
    const w = await world();
    const account = `NEWTA${w.n}`;
    assert.equal((await join(await invite(w.a, account, "ta"), PASSWORD)).location, "/");
    const { id: userId } = await db.one("select id from users where account = $1", [account]);
    const jwt = await new SignJWT({ userId, version: 0 }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
    const invited = { cookie: `session=${jwt}` };
    assert.match(await html(invited, `${A(w)}/members`), /邀請連結/);
    assert.doesNotMatch(await html(invited, `/dashboard/courses/${w.b}/members`), /邀請連結/);
  });

  test("an account made for a student is taken over by the mailbox's owner", async () => {
    const w = await world();
    const raw = await invite(w.a, w.outsider.account);
    assert.match(await html(null, `/join/verify/${raw}`), /原本的密碼會失效/);
    assert.equal((await join(raw)).value.status, "error", "a password is required");
    assert.equal((await row(w.outsider.id)).password, "x");
    assert.equal((await join(raw, PASSWORD)).location, "/courses");
    const now = await row(w.outsider.id);
    assert.ok(now.password !== "x" && now.v === 1 && now.e);
    assert.doesNotMatch(await html(w.outsider, "/"), /登出/, "the maker's session is dead");
    assert.match((await join(raw, PASSWORD)).value.message, /無效/, "once");
  });

  test("never a teacher's, a TA's, or one whose mailbox is proved", async () => {
    const w = await world();
    const teacher = await user({ identity: "teacher" });
    const proved = await user({ verified: true });
    for (const who of [teacher, proved, w.taB]) {
      const raw = await invite(w.a, who.account);
      assert.doesNotMatch(await html(null, `/join/verify/${raw}`), /原本的密碼會失效/, who.account);
      assert.equal((await join(raw, PASSWORD)).location, "/?joined=1", who.account);
      assert.equal((await row(who.id)).password, "x", who.account);
    }
  });

  test("a link used twice at once works once", async () => {
    const w = await world();
    const raw = await invite(w.a, w.outsider.account);
    const both = await Promise.all([join(raw, PASSWORD), join(raw, PASSWORD)]);
    assert.equal(both.filter((r) => r.location).length, 1);
    assert.equal((await row(w.outsider.id)).v, 1);
  });

  test("appointed while the form is open: the account is not taken over", async () => {
    const w = await world();
    const raw = await invite(w.a, w.outsider.account);
    await member(w.b, w.outsider, "ta");
    assert.equal((await join(raw, PASSWORD)).location, "/?joined=1");
    assert.equal((await row(w.outsider.id)).password, "x");
  });
});

describe("pages", () => {
  // [url, something only the real page shows, who sees it]
  const PAGES = [
    [() => "/dashboard/accounts", () => "新增帳號", ["teacher"]],
    [() => "/dashboard/monitor", () => "data-state=", ["teacher"]],
    [() => "/dashboard/settings", () => "student_email_domain", ["teacher"]],
    [() => "/dashboard/courses", (w) => `課程A${w.n}`, ["teacher", "ta"]],
    [() => "/dashboard/courses", (w) => `課程B${w.n}`, ["teacher", "taB", "both"]],
    [(w) => `${A(w)}/assignments`, (w) => `作業A${w.n}`, ["teacher", "ta"]],
    [HW, (w) => `題目P${w.n}`, ["teacher", "ta"]],
    [(w) => `${A(w)}/members`, (w) => `INV${w.n}`, ["teacher", "ta"]],
    [() => "/dashboard/problems", (w) => `閒置題F${w.n}`, ["teacher", "ta", "taB", "both"]],
    [P, () => "REFERENCE_SECRET", ["teacher", "ta", "taB", "both"]],
    [() => "/courses", (w) => `課程A${w.n}`, ["teacher", "ta", "both", "student"]],
    [() => "/courses", (w) => `課程B${w.n}`, ["teacher", "taB", "both"]],
    [(w) => `/courses/${w.a}`, (w) => `作業A${w.n}`, ["teacher", "ta", "both", "student"]],
    [(w) => `/courses/${w.a}/assignments/${w.hw}`, (w) => `題目P${w.n}`, ["teacher", "ta", "both", "student"]],
    [(w) => `/courses/${w.a}/assignments/${w.soon}`, (w) => `未公開題H${w.n}`, ["teacher", "ta"]],
    [(w) => `/problems/${w.hidden}`, (w) => `未公開題H${w.n}`, ["teacher", "ta", "taB", "both"]],
    [(w) => `/submissions/${w.graded}`, () => "STUDENT_CODE", ["teacher", "ta", "student"]],
    [(w) => `/submissions/${w.practised}`, () => "PRACTICE_CODE", ["teacher", "taB"]],
    [(w) => `/submissions/${w.checkRef}`, () => "REFERENCE_SECRET", []],
  ];
  const EVERYONE = ["teacher", "ta", "taB", "both", "student", "outsider", "visitor"];

  for (const [i, [url, marker, seenBy]] of PAGES.entries()) {
    test(`page ${i + 1}: ${seenBy.join(", ") || "nobody"}`, async () => {
      const w = await world();
      // Pages take the public ref (submissions.ref), not the id.
      w.graded = await ref("insert into submissions (user_id, problem_id, assignment_id, language, code) values ($1, $2, $3, 'cpp', 'STUDENT_CODE')", [w.student.id, w.p, w.hw]);
      w.practised = await ref("insert into submissions (user_id, problem_id, language, code, practice) values ($1, $2, 'cpp', 'PRACTICE_CODE', true)", [w.taB.id, w.p]);
      w.checkRef = (await db.one("select ref from submissions where id = $1", [w.check])).ref;
      const text = marker(w);
      for (const role of EVERYONE) {
        const [document, payload] = await views(w[role], url(w));
        if (seenBy.includes(role)) assert.ok(document.includes(text), `${role} should see ${text} at ${url(w)}`);
        else assert.ok(!document.includes(text) && !payload.includes(text), `${role} must not see ${text} at ${url(w)}`);
      }
    });
  }

  test("the tabs, the menu and the first tab follow the role", async () => {
    const w = await world();
    const tabs = async (who) => {
      const page = await html(who, "/dashboard/courses");
      return ["帳號管理", "課程管理", "題目管理", "系統監控", "系統設定"].filter((t) => page.includes(`>${t}</a>`));
    };
    assert.deepEqual(await tabs(w.teacher), ["帳號管理", "課程管理", "題目管理", "系統監控", "系統設定"]);
    assert.deepEqual(await tabs(w.ta), ["課程管理", "題目管理"]);
    assert.deepEqual(await tabs(w.student), []);
    assert.match(await html(w.ta, "/"), /管理後台/);
    assert.doesNotMatch(await html(w.student, "/"), /管理後台/);
    assert.match(await html(w.ta, "/dashboard"), /\/dashboard\/courses/);
    assert.match(await html(w.teacher, "/dashboard"), /\/dashboard\/accounts/);
  });

  test("teacher-only controls aren't shown to TAs", async () => {
    const w = await world();
    const list = await html(w.ta, "/dashboard/courses");
    assert.doesNotMatch(list, /刪除課程|新增課程/);
    assert.doesNotMatch(await html(w.ta, `${A(w)}/members`), /指派助教|設為助教|改為學生/);
    assert.match(await html(w.teacher, `${A(w)}/members`), /指派助教/);
  });
});

describe("submitting", () => {
  const submit = async (who, w, assignmentId, problemId = w.p) =>
    (await act(who, `/problems/${problemId}`, "submitSolution", [{ problemId, assignmentId, language: "cpp", code: "int main(){}" }])).value;

  test("members submit to their course, TAs included; nobody else", async () => {
    const w = await world();
    assert.equal((await submit(w.ta, w, w.hw)).ok, true, "a TA to their own course");
    assert.equal((await submit(w.both, w, w.hw)).ok, true, "a TA who studies here");
    assert.equal((await submit(w.student, w, w.hw)).ok, true);
    assert.equal((await submit(w.taB, w, w.hw)).error, "你不能提交到這份作業");
    assert.equal((await submit(w.outsider, w, w.hw)).error, "你不能提交到這份作業");
    assert.equal((await submit(w.ta, w, w.soon, w.hidden)).error, "作業尚未開始");
    const { n } = await db.one("select count(*)::int n from submissions where assignment_id = $1 and not practice", [w.hw]);
    assert.equal(n, 3);
  });

  test("practice is for staff, and doesn't start the cooldown of a real submission", async () => {
    const w = await world();
    assert.equal((await submit(w.student, w, null)).error, "請選擇要提交的作業");
    const first = await submit(w.both, w, null);
    assert.equal(first.ok, true);
    assert.equal((await submit(w.both, w, null)).ok, true, "no cooldown");
    assert.equal((await db.one("select practice from submissions where ref = $1", [first.ref])).practice, true);
    assert.equal((await submit(w.both, w, w.hw)).ok, true);
    assert.match((await submit(w.both, w, w.hw)).error, /太頻繁|等待 Judge/);
  });

  test("a TA who studies a course gets their score there", async () => {
    const w = await world();
    await db.rows("insert into submissions (user_id, problem_id, assignment_id, language, code, verdict, score) values ($1, $2, $3, 'cpp', 'x', 'AC', 100)", [w.both.id, w.p, w.hw]);
    assert.match(await html(w.both, `/courses/${w.a}/assignments/${w.hw}`), /我的得分/);
  });

  test("a former TA's practice doesn't stop a TA's delete; a TA's own submission is taken only by a teacher's", async () => {
    const w = await world();
    await db.rows("insert into submissions (user_id, problem_id, language, code, practice) values ($1, $2, 'cpp', 'x', true)", [w.taB.id, w.free]);
    await db.rows("delete from course_members where user_id = $1", [w.taB.id]);
    assert.equal((await act(w.ta, `/dashboard/problems/${w.free}`, "deleteProblem", [w.free])).location, "/dashboard/problems");
    await db.rows("insert into submissions (user_id, problem_id, assignment_id, language, code) values ($1, $2, $3, 'cpp', 'x')", [w.ta.id, w.p, w.hw]);
    assert.match((await act(w.otherTa, `${A(w)}/assignments`, "deleteAssignment", [w.a, w.hw])).value.error, /只有老師/);
    assert.equal((await act(w.teacher, "/dashboard/accounts", "deleteAccount", [w.ta.id])).value, undefined);
    assert.equal((await db.one("select count(*)::int n from submissions where user_id = $1", [w.ta.id])).n, 0);
  });
});

test("migration 0018 carries the old global TAs over", async () => {
  const old = await startDatabase({ upTo: 17 });
  try {
    const add = async (account, identity) => (await old.one("insert into users (account, password, identity) values ($1, 'x', $2) returning id", [account, identity])).id;
    const t = await add("teacher", "teacher");
    const ta = await add("ta", "ta");
    const registered = await add("S1111", "student");
    const made = await add("S2222", "student");
    const invitedTa = await add("S3333", "student");
    const course = (await old.one("insert into courses (name_zh, name_en, year, semester) values ('c', 'c', 115, 1) returning id")).id;
    await old.rows("insert into course_members (course_id, user_id, role) values ($1, $2, 'student'), ($1, $3, 'ta')", [course, registered, invitedTa]);
    const problem = (await old.one("insert into problems (title) values ('p') returning id")).id;
    const sub = async (who, check = null) =>
      (await old.one("insert into submissions (user_id, problem_id, language, code, check_revision) values ($1, $2, 'cpp', 'x', $3) returning id", [who, problem, check])).id;
    const practised = await sub(ta);
    const checked = await sub(ta, 1);
    const orphan = await sub(registered);
    await old.rows("insert into password_resets (token_hash, user_id, emailed, expires_at) values ('mail', $1, true, now() + interval '1 hour')", [ta]);

    await old.migrateAll();

    const users = Object.fromEntries((await old.rows("select id, identity, email_verified e from users")).map((u) => [u.id, [u.identity, u.e]]));
    assert.deepEqual(
      [users[t][0], users[ta], users[registered], users[made], users[invitedTa]],
      ["teacher", ["student", false], ["student", true], ["student", false], ["student", true]],
    );
    const practice = Object.fromEntries((await old.rows("select id, practice from submissions")).map((s) => [s.id, s.practice]));
    assert.deepEqual([practice[practised], practice[checked], practice[orphan]], [true, false, false]);
    assert.equal((await old.rows("select 1 from password_resets")).length, 0);
    assert.equal((await old.rows("select 1 from course_members")).length, 2, "nobody is appointed by the migration");
    await assert.rejects(old.rows("update users set identity = 'ta'"), /invalid input value/);
    assert.equal((await old.one("insert into users (account, password) values ('S4444', 'x') returning email_verified e")).e, false);
  } finally {
    await old.close();
  }
});
