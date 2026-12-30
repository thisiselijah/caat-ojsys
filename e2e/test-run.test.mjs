// 測試 in the editor: right or wrong on the samples, time aside, and where a wrong answer
// differs. It has to agree with the worker, so the same programs go through both.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { buildWorker, sleep, startDatabase, startProxy, startWeb, startWorker, tempDir, until, webRequire } from "./harness.mjs";

const { SignJWT } = webRequire("jose");
const secret = randomBytes(32).toString("hex");
const B = "#include <bits/stdc++.h>\n";
const main = (body, top = "") => `${B}${top}int main(){long long a,b;std::cin>>a>>b;${body}}\n`;
const ADD = main("std::cout<<a+b<<'\\n';");
const DRIVER = '#include "solution.cpp"\n// DRIVER_SECRET\nint main(){int a,b;cin>>a>>b;cout<<Solution().add(a,b);}\n';
const solution = (body, top = "") => `${top}class Solution{public:int add(int a,int b){${body}}};\n`;
const SOLUTION = solution("return a+b;");
// The same function problem in C and in Python: a driver of their own each.
const C_DRIVER = '#include "solution.c"\n// DRIVER_SECRET\nint main(void){int a,b;scanf("%d %d",&a,&b);printf("%d",add(a,b));return 0;}\n';
const C_SOLUTION = "int add(int a,int b){return a+b;}\n";
const PY_DRIVER = "from solution import *\n# DRIVER_SECRET\na, b = map(int, input().split())\nprint(add(a, b))\n";
const PY_SOLUTION = "def add(a, b):\n    return a + b\n";
const DRIVERS = { cpp: [DRIVER, solution("return 0;")], c: [C_DRIVER, "int add(int a,int b){return 0;}\n"], python: [PY_DRIVER, "def add(a, b):\n    return 0\n"] };
const SAMPLES = [["1 2\n", "3\n"], ["40 2\n", "42\n"]];
const AS_SUBMITTED = { AC: "pass", WA: "wrong", RE: "error", MLE: "memory", OLE: "output" };

let db, proxy, tmp, web, worker, serial = 0;

before(async () => {
  buildWorker();
  db = await startDatabase();
  proxy = await startProxy();
  tmp = tempDir();
  web = await startWeb(tmp.dir, { DATABASE_URL: db.url, SESSION_SECRET: secret, GO_JUDGE_URL: proxy.url, JUDGE_PARALLELISM: "3" });
  worker = startWorker({ databaseUrl: db.url, goJudgeUrl: proxy.url, cwd: tmp.dir });
  await worker.ready();
});

beforeEach(() => proxy.reset());

after(async () => {
  await worker?.stop();
  web?.stop();
  await proxy?.down();
  await db?.close();
  tmp?.remove();
});

const id = async (sql, params) => (await db.one(`${sql} returning id`, params)).id;

async function user(identity = "student") {
  const userId = await id("insert into users (account, password, identity) values ($1, 'x', $2)", [`T${100000 + serial++}`, identity]);
  const jwt = await new SignJWT({ userId, version: 0 }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  return { id: userId, cookie: `session=${jwt}` };
}

/** A problem in an assignment. `hidden` cases are in it, and never in a test. */
async function problem({ mode = "program", samples = SAMPLES, hidden = [], verified = false, from = "-1 hour", to = "1 day", languages = ["cpp", "c", "python"] } = {}) {
  const fn = mode === "function";
  const p = await id("insert into problems (title, mode, time_limit_ms, memory_limit_kb) values ('p', $1, 1000, 65536)", [mode]);
  for (const language of fn ? languages : []) {
    const [driver, starter] = DRIVERS[language];
    await db.rows("insert into problem_languages (problem_id, language, starter_code, driver_code) values ($1, $2, $3, $4)", [p, language, starter, driver]);
  }
  for (const [i, [input, output, sample]] of [...samples.map((c) => [...c, true]), ...hidden.map((c) => [...c, false])].entries()) {
    await db.rows("insert into testcases (problem_id, position, input, output, is_sample) values ($1, $2, $3, $4, $5)", [p, i + 1, input, output, sample]);
  }
  if (verified) {
    const author = await user("teacher");
    const { r } = await db.one("select judge_revision r from problems where id = $1", [p]);
    // Each language's reference passed.
    for (const language of fn ? languages : ["cpp"]) {
      await db.rows("insert into submissions (user_id, problem_id, language, code, check_revision, verdict, score, judged_at) values ($1, $2, $4, 'x', $3, 'AC', 100, now())", [author.id, p, r, language]);
    }
  }
  const course = await id("insert into courses (name_zh, name_en, year, semester) values ('c', 'C', 115, 1)");
  const assignment = await id("insert into assignments (course_id, title, starts_at, ends_at) values ($1, 'hw', now() + $2::interval, now() + $3::interval)", [course, from, to]);
  await db.rows("insert into assignment_problems (assignment_id, problem_id, position) values ($1, $2, 1)", [assignment, p]);
  const student = await user();
  await db.rows("insert into course_members (course_id, user_id) values ($1, $2)", [course, student.id]);
  return { id: p, course, assignment, student };
}

async function post(who, body, headers = {}) {
  const res = await fetch(`${web.url}/api/test`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: who?.cookie ?? "", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: text ? JSON.parse(text) : null, caching: res.headers.get("cache-control") };
}
const run = (p, code, who = p.student, language = "cpp") => post(who, { problemId: p.id, language, code });

/** The same code as a real submission, judged by the worker. */
async function submitted(p, code, language = "cpp") {
  const s = await id("insert into submissions (user_id, problem_id, assignment_id, language, code) values ($1, $2, $3, $4, $5)", [p.student.id, p.id, p.assignment, language, code]);
  const row = await until(`submission ${s}`, async () => {
    const r = await db.one("select * from submissions where id = $1", [s]);
    return !["PENDING", "JUDGING"].includes(r.verdict) && r;
  }, 90_000);
  const cases = await db.rows("select verdict, actual_output, stderr from submission_results where submission_id = $1 order by position", [s]);
  // Submitting never keeps what the program printed: only 測試 shows where it differs.
  assert.ok(cases.every((c) => c.actual_output === null && c.stderr === null), "a submission keeps no output");
  return { verdict: row.verdict, message: row.message, samples: cases.map((c) => AS_SUBMITTED[c.verdict] ?? c.verdict) };
}

describe("the same answer as submitting", () => {
  const PROGRAMS = {
    right: [ADD],
    "wrong on both": [main("std::cout<<a-b;")],
    "wrong on one": [main("std::cout<<(a==1?3:0);")],
    "blanks and empty lines at the end": [main("std::cout<<a+b<<\" \\t\\r\\n\\n\\n\";")],
    "a blank in front counts": [main("std::cout<<' '<<a+b;")],
    "an empty line in front counts": [main("std::cout<<'\\n'<<a+b;")],
    "prints nothing": [main("")],
    "exit code": [main("std::cout<<a+b;return 3;")],
    crash: [main("std::cout<<a+b<<std::flush;volatile int*p=nullptr;*p=1;")],
    "out of memory": [main("size_t n=200u<<20;char*m=(char*)malloc(n);for(size_t i=0;i<n;i+=4096)((volatile char*)m)[i]=1;std::cout<<a+b;")],
    "too much output": [main("std::string s(1<<20,'y');for(int i=0;i<4;i++)std::cout<<s;")],
    "a noisy stderr is fine": [main("std::cerr<<std::string(100000,'e');std::cout<<a+b;")],
    "not UTF-8": [main("std::cout<<char(255)<<char(254);")],
    "ONLINE_JUDGE is defined": [main("\n#ifdef ONLINE_JUDGE\nstd::cout<<a+b;\n#endif\n")],
    "C++17": [main("auto [x, y] = std::pair(a, b);if constexpr (true) std::cout<<x+y;")],
    "C++20 is not C++17": [main("std::cout<<add(a,b);", "#include <concepts>\nstd::integral auto add(std::integral auto x,std::integral auto y){return x+y;}\n")],
    "doesn't compile": ["int main(){ return x; }\n"],
    "function: right": [SOLUTION, "function"],
    "function: wrong": [solution("return a*b;"), "function"],
    "function: doesn't compile alone": [solution("return nope;"), "function"],
    "function: another signature, verified problem": ["class Solution{public:int sum(int a,int b){return a+b;}};\n", "function", true],
    "function: its own main, verified problem": [`${SOLUTION}int main(){}\n`, "function", true],
    "C function: right": [C_SOLUTION, "function", false, "c"],
    "C function: wrong": ["int add(int a,int b){return a*b;}\n", "function", false, "c"],
    "C function: doesn't compile alone": ["int add(int a,int b){return nope;}\n", "function", false, "c"],
    "C function: another signature, verified problem": ["int sum(int a,int b){return a+b;}\n", "function", true, "c"],
    "C function: C, not C++": ["int add(int a,int b){std::cout<<a;return a+b;}\n", "function", false, "c"],
    "Python function: right": [PY_SOLUTION, "function", false, "python"],
    "Python function: wrong": ["def add(a, b):\n    return a * b\n", "function", false, "python"],
    "Python function: a syntax error is a compile error": ["def add(a, b):\n    return a +\n", "function", false, "python"],
    "Python function: another name is a runtime error": ["def total(a, b):\n    return a + b\n", "function", true, "python"],
    "C: right": ["#include <stdio.h>\nint main(void){long long a,b;scanf(\"%lld %lld\",&a,&b);printf(\"%lld\\n\",a+b);return 0;}\n", "program", false, "c"],
    "C: the math library is linked": ["#include <math.h>\n#include <stdio.h>\nint main(void){double a,b;scanf(\"%lf %lf\",&a,&b);printf(\"%.0f\\n\",sqrt((a+b)*(a+b)));return 0;}\n", "program", false, "c"],
    "C: C11, not C++": ["#include <stdio.h>\nint main(void){int a,b;std::cin>>a>>b;}\n", "program", false, "c"],
    "C: wrong": ["#include <stdio.h>\nint main(void){int a,b;scanf(\"%d %d\",&a,&b);printf(\"%d\\n\",a*b);return 0;}\n", "program", false, "c"],
    "Python: right": ["a, b = map(int, input().split())\nprint(a + b)\n", "program", false, "python"],
    "Python: wrong": ["a, b = map(int, input().split())\nprint(a - b)\n", "program", false, "python"],
    "Python: a syntax error is a compile error": ["print(1 +\n", "program", false, "python"],
    "Python: an exception is a runtime error": ["a, b = map(int, input().split())\nprint(a + b)\nraise SystemExit(3)\n", "program", false, "python"],
    "Python: 3.12": ["import sys\nassert sys.version_info[:2] == (3, 12), sys.version\na, b = map(int, input().split())\nprint(a + b)\n", "program", false, "python"],
  };

  // Beyond agreeing: what each language's cases must come out as when submitted.
  const EXPECTED = {
    "C function: right": "AC",
    "C function: wrong": "WA",
    "C function: doesn't compile alone": "CE",
    "C function: another signature, verified problem": "CE",
    "C function: C, not C++": "CE",
    "Python function: right": "AC",
    "Python function: wrong": "WA",
    "Python function: a syntax error is a compile error": "CE",
    "Python function: another name is a runtime error": "RE",
    "C++17": "AC",
    "C++20 is not C++17": "CE",
    "C: right": "AC",
    "C: the math library is linked": "AC",
    "C: C11, not C++": "CE",
    "C: wrong": "WA",
    "Python: right": "AC",
    "Python: wrong": "WA",
    "Python: a syntax error is a compile error": "CE",
    "Python: an exception is a runtime error": "RE",
    "Python: 3.12": "AC",
  };

  for (const [name, [code, mode, verified, language = "cpp"]] of Object.entries(PROGRAMS)) {
    test(name, async () => {
      const p = await problem({ mode, verified });
      const { status, json } = await run(p, code, p.student, language);
      assert.equal(status, 200, JSON.stringify(json));
      const real = await submitted(p, code, language);
      if (EXPECTED[name]) assert.equal(real.verdict, EXPECTED[name], real.message ?? "");
      // No message, from either, quotes the hidden driver.
      assert.doesNotMatch(JSON.stringify(json) + (real.message ?? ""), /DRIVER_SECRET/);
      if (real.verdict === "CE") assert.deepEqual(json, { status: "compile_error", message: real.message });
      else {
        assert.deepEqual([json.status, json.samples], ["done", real.samples]);
        assert.deepEqual(json.diffs.map((d) => d !== null), real.samples.map((v) => v === "wrong"), "a difference for each wrong answer");
      }
    });
  }

  test("function problems take the languages they have a driver in", async () => {
    const p = await problem({ mode: "function", verified: true, languages: ["cpp"] });
    for (const language of ["c", "python"]) {
      const { status, json } = await run(p, "print(1)\n", p.student, language);
      assert.deepEqual([status, json], [400, { error: "這題只能用 C++17" }], language);
    }
    // A language taken out after the code was sent: nobody's fault.
    const s = await id("insert into submissions (user_id, problem_id, assignment_id, language, code) values ($1, $2, $3, 'python', 'x')", [p.student.id, p.id, p.assignment]);
    const judged = await until("submission", async () => {
      const r = await db.one("select verdict, message from submissions where id = $1", [s]);
      return !["PENDING", "JUDGING"].includes(r.verdict) && r;
    }, 60_000);
    assert.deepEqual([judged.verdict, judged.message], ["SE", "此題不支援 Python 3.12"]);
  });

  test("function: one language verified says nothing of another", async () => {
    const p = await problem({ mode: "function", languages: ["cpp", "c"] });
    const { r } = await db.one("select judge_revision r from problems where id = $1", [p.id]);
    await db.rows("insert into submissions (user_id, problem_id, language, code, check_revision, verdict, score, judged_at) values ($1, $2, 'cpp', 'x', $3, 'AC', 100, now())", [p.student.id, p.id, r]);
    const code = "int sum(int a,int b){return a+b;}\n";
    const { json } = await run(p, code, p.student, "c");
    const real = await submitted(p, code, "c");
    assert.deepEqual([json.status, real.verdict], ["unavailable", "SE"]);
  });

  test("function: not verified yet is nobody's fault", async () => {
    const p = await problem({ mode: "function" });
    const code = "class Solution{public:int sum(int a,int b){return a+b;}};\n";
    const { json } = await run(p, code);
    const real = await submitted(p, code);
    assert.deepEqual([json.status, json.message, real.verdict], ["unavailable", real.message, "SE"]);
  });
});

describe("time doesn't count", () => {
  test("slower than the time limit is still right, where submitting says TLE", async () => {
    const p = await problem({ samples: [SAMPLES[0]] });
    const slow = main("auto s=clock();while(double(clock()-s)/CLOCKS_PER_SEC<1.8){}std::cout<<a+b;");
    assert.deepEqual((await run(p, slow)).json.samples, ["pass"]);
    assert.equal((await submitted(p, slow)).verdict, "TLE");
  });

  for (const [kind, body] of [["spinning", "volatile long n=0;for(;;)n=n+1;"], ["sleeping", "for(;;)std::this_thread::sleep_for(std::chrono::seconds(1));"]]) {
    test(`a ${kind} program is stopped, and the other samples are skipped`, async () => {
      const p = await problem();
      const from = Date.now();
      assert.deepEqual((await run(p, main(body))).json.samples, ["endless", "skipped"]);
      assert.ok(Date.now() - from < 30_000);
      assert.equal(proxy.count("case"), 1);
      await until("the program to be freed", () => proxy.cached.size === 0);
    });
  }
});

describe("what it gives away", () => {
  test("hidden cases aren't loaded, and don't count", async () => {
    const p = await problem({ hidden: [["777001 777002\n", "HIDDEN_ANSWER\n"]] });
    assert.deepEqual((await run(p, ADD)).json.samples, ["pass", "pass"]);
    assert.equal(proxy.count("case"), 2);
    assert.ok(!JSON.stringify(proxy.seen).match(/777001|HIDDEN_ANSWER/));
  });

  test("a sample without an answer isn't run", async () => {
    const p = await problem();
    await db.rows("insert into testcases (problem_id, position, input, is_sample) values ($1, 9, '5 5', true)", [p.id]);
    assert.equal((await run(p, ADD)).json.samples.length, 2);
  });

  test("a solution that prints the driver shows none of it", async () => {
    const p = await problem({ mode: "function" });
    const grab = solution(
      "return a+b;",
      'extern "C" const char d0[], d1[];\nasm(".pushsection .rodata\\n.global d0\\nd0: .incbin \\"main.cpp\\"\\n.global d1\\nd1:\\n.popsection");\nstruct P{P(){cout.write(d0,d1-d0);cerr.write(d0,d1-d0);}}printer;\n',
    );
    const res = await run(p, grab);
    // There is no main.cpp where the solution compiles, so the build fails; alone (syntax
    // only, no assembler) it is fine, and the problem isn't verified: nobody's fault.
    assert.equal(res.json.status, "unavailable");
    assert.doesNotMatch(res.text, /DRIVER_SECRET|int main/);
  });

  test("the solution can't find the driver while it compiles", async () => {
    const p = await problem({ mode: "function" });
    const probe = solution("return a+b;", '#if __has_include("main.cpp")\n#error found\n#endif\n');
    assert.deepEqual((await run(p, probe)).json.samples, ["pass", "pass"]);
  });

  test("nor does compiler output", async () => {
    const p = await problem({ mode: "function", verified: true });
    for (const code of [`${SOLUTION}#include "main.cpp"\n`, "class Solution{};\n", `${SOLUTION}#define cout nope\n`]) {
      assert.doesNotMatch((await run(p, code)).text, /DRIVER_SECRET|cin>>a>>b/, code);
      await sleep(2100);
    }
  });

  test("nothing is stored, and nothing is left in the sandbox", async () => {
    const p = await problem();
    const state = () => db.one("select (select count(*) from submissions) s, (select count(*) from submission_results) r, (select max(id) from submissions) m, (select md5(string_agg(x::text, ',')) from problems x) p");
    const before = await state();
    const res = await run(p, ADD);
    assert.equal(res.json.status, "done");
    assert.equal(res.caching, "no-store");
    assert.deepEqual(await state(), before);
    await until("the program to be freed", () => proxy.cached.size === 0);
  });

  test("a huge line of blanks is compared quickly", async () => {
    const p = await problem({ samples: [SAMPLES[0]] });
    const from = Date.now();
    assert.deepEqual((await run(p, main("std::cout<<std::string(900000,' ')<<'x';"))).json.samples, ["wrong"]);
    assert.ok(Date.now() - from < 8000);
  });
});

describe("the student's own cases", () => {
  const own = (p, code, cases, language = "cpp") => post(p.student, { problemId: p.id, language, code, cases });

  test("compared with what is expected, or else the output is shown; after the samples", async () => {
    const p = await problem();
    const { json } = await own(p, ADD, [{ input: "5 6\r\n", expected: "11\r\n" }, { input: "5 6", expected: "12" }, { input: "7 8", expected: null }]);
    assert.deepEqual(json.samples, ["pass", "pass"]);
    assert.deepEqual(json.custom.map((c) => c.verdict), ["pass", "wrong", "ran"]);
    assert.deepEqual(json.custom.map((c) => c.output), [null, null, { text: "15\n", cut: false }]);
    assert.deepEqual([json.custom[0].diff, json.custom[1].diff.actual.mark, json.custom[2].diff], [null, "1", null]);
    assert.equal(proxy.count("case"), 5);
  });

  test("a long output is cut, and a crash keeps what was printed", async () => {
    const p = await problem({ samples: [] });
    const code = main("std::cout<<std::string(a,'y')<<std::flush;if(b)return 3;");
    const { json } = await own(p, code, [{ input: "5000 0", expected: null }, { input: "2 1", expected: null }]);
    assert.deepEqual(json.samples, []);
    assert.deepEqual(json.custom[0], { verdict: "ran", diff: null, output: { text: "y".repeat(4096), cut: true } });
    assert.deepEqual(json.custom[1], { verdict: "error", diff: null, output: { text: "yy", cut: false } });
  });

  test("a function problem never shows the output: an expected one is needed", async () => {
    const p = await problem({ mode: "function" });
    const spill = "import sys\nprint(open('main.py').read())\ndef add(a, b):\n    return a + b\n";
    assert.deepEqual([(await own(p, spill, [{ input: "1 2", expected: null }], "python")).status, proxy.count("case")], [400, 0]);
    const { json } = await own(p, spill, [{ input: "1 2", expected: "3" }], "python");
    assert.equal(json.custom[0].verdict, "wrong");
    assert.equal(json.custom[0].output, null);
    const { actual } = json.custom[0].diff;
    assert.ok((actual.head + actual.mark + actual.tail).length <= 80);
  });

  test("one endless program stops them too", async () => {
    const p = await problem({ samples: [SAMPLES[0]] });
    const { json } = await own(p, main("for(;a==9;)b++;std::cout<<a+b;"), [{ input: "9 1", expected: null }, { input: "1 1", expected: "2" }]);
    assert.deepEqual([json.samples, json.custom.map((c) => c.verdict)], [["pass"], ["endless", "skipped"]]);
  });

  test("too many, too large or malformed ones are refused before anything runs", async () => {
    const p = await problem();
    const c = { input: "1 2", expected: "3" };
    for (const cases of [Array(6).fill(c), [{ ...c, input: "x".repeat(16 * 1024 + 1) }], [{ ...c, expected: "x".repeat(16 * 1024 + 1) }], [{ input: 1, expected: null }], [{ input: "1" }], [null], {}, null]) {
      assert.equal((await own(p, ADD, cases)).status, 400, JSON.stringify(cases)?.slice(0, 80));
    }
    assert.equal(proxy.count("case"), 0);
  });
});

describe("where a wrong answer differs", () => {
  const piece = (head, mark, tail = "", cutStart = false, cutEnd = false) => ({ head, mark, tail, cutStart, cutEnd });
  const SUM = [["1 2\n", "sum 3\nok\n"]];

  test("the first line that differs, and the part of it that does", async () => {
    const p = await problem({ samples: [...SUM, SAMPLES[0]] });
    const { json } = await run(p, main('std::cout<<"sum "<<a+b+1<<"\\nok\\n";'));
    assert.deepEqual(json.samples, ["wrong", "wrong"]);
    assert.deepEqual(json.diffs[0], { line: 1, expected: piece("sum ", "3"), actual: piece("sum ", "4"), expectedLines: 2, actualLines: 2 });
  });

  test("blanks at the end of a line don't count, as in judging", async () => {
    const p = await problem({ samples: SUM });
    const { json } = await run(p, main('std::cout<<"sum 3  \\nko\\n";'));
    assert.deepEqual(json.diffs, [{ line: 2, expected: piece("", "ok"), actual: piece("", "ko"), expectedLines: 2, actualLines: 2 }]);
  });

  test("a line missing, one too many, and no output at all", async () => {
    const p = await problem({ samples: SUM });
    const missing = (await run(p, main('std::cout<<"sum 3";'))).json.diffs[0];
    assert.deepEqual(missing, { line: 2, expected: piece("", "ok"), actual: null, expectedLines: 2, actualLines: 1 });
    await sleep(2100);
    const extra = (await run(p, main('std::cout<<"sum 3\\nok\\nmore";'))).json.diffs[0];
    assert.deepEqual(extra, { line: 3, expected: null, actual: piece("", "more"), expectedLines: 2, actualLines: 3 });
    await sleep(2100);
    const none = (await run(p, main(""))).json.diffs[0];
    assert.deepEqual(none, { line: 1, expected: piece("", "sum 3"), actual: null, expectedLines: 2, actualLines: 0 });
  });

  test("only a short piece of a long line", async () => {
    const long = "a".repeat(400);
    const p = await problem({ samples: [["1 2\n", `${long}\n`]] });
    const res = await run(p, main('std::cout<<std::string(200,\'a\')<<\'b\'<<std::string(199,\'a\');'));
    assert.deepEqual(res.json.diffs[0].actual, piece("a".repeat(20), "b", "a".repeat(59), true, true));
    assert.deepEqual(res.json.diffs[0].expected, piece("a".repeat(20), "a", "a".repeat(59), true, true));
    await sleep(2100);
    // All of what is extra is marked, but only a piece of it is sent.
    const huge = await run(p, main('std::cout<<std::string(200,\'a\')<<\'b\'<<std::string(100000,\'a\');'));
    assert.deepEqual(huge.json.diffs[0].actual, piece("a".repeat(20), "b" + "a".repeat(59), "", true, true));
    assert.ok(huge.text.length < 2000, "what the program printed isn't sent whole");
  });

  test("a function problem's solution can't print much through it", async () => {
    const p = await problem({ mode: "function", verified: true });
    // Its own machine code, driver and all: only a piece of one line comes back.
    const dump = solution("return a+b;", "struct P{P(){cout.write((const char*)&P::dummy, 256);}static void dummy(){}}printer;\n");
    const res = await run(p, dump);
    assert.deepEqual(res.json.samples, ["wrong", "wrong"], res.text.slice(0, 300));
    for (const d of res.json.diffs.filter(Boolean)) {
      for (const side of [d.actual, d.expected].filter(Boolean)) assert.ok(side.head.length + side.mark.length + side.tail.length <= 80);
    }
    assert.ok(res.text.length < 4000);
  });
});

describe("who may test", () => {
  test("whoever sees the problem, deadline or not", async () => {
    const open = await problem();
    assert.equal((await run(open, ADD)).status, 200);
    const ended = await problem({ from: "-2 days", to: "-1 day" });
    assert.equal((await run(ended, ADD)).status, 200, "after the deadline");
    assert.equal((await run(open, ADD, await user("teacher"))).status, 200);
    const ta = await user();
    await db.rows("insert into course_members (course_id, user_id, role) values ($1, $2, 'ta')", [ended.course, ta.id]);
    assert.equal((await run(open, ADD, ta)).status, 200, "the bank is shared");
  });

  test("nobody else, and the sandbox isn't touched for them", async () => {
    const p = await problem();
    const upcoming = await problem({ from: "1 hour", to: "2 days" });
    assert.equal((await post(null, { problemId: p.id, language: "cpp", code: ADD })).status, 401);
    assert.equal((await run(p, ADD, await user())).status, 404, "not in the course");
    assert.equal((await run(upcoming, ADD)).status, 404, "not started");
    assert.equal((await run({ id: 999999999, student: p.student }, ADD)).status, 404);
    assert.equal(proxy.seen.length, 0);
  });

  test("bad requests", async () => {
    const p = await problem();
    const good = { problemId: p.id, language: "cpp", code: ADD };
    for (const [body, status] of [
      [{ ...good, problemId: String(p.id) }, 400],
      [{ ...good, problemId: 2 ** 40 }, 400],
      [{ ...good, language: "java" }, 400],
      [{ ...good, code: " " }, 400],
      [{ ...good, code: ["x"] }, 400],
      [{ ...good, code: "x".repeat(64 * 1024 + 1) }, 400],
      [{ ...good, code: "x".repeat(1_500_000) }, 413],
      ["null", 400],
      ["{", 400],
    ]) {
      assert.equal((await post(p.student, body)).status, status, JSON.stringify(body).slice(0, 90));
    }
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "text/plain; application/json"]) {
      assert.equal((await post(p.student, JSON.stringify(good), { "content-type": type })).status, 415, type);
    }
    assert.equal(proxy.seen.length, 0);
  });

  test("a problem without samples says so", async () => {
    const p = await problem({ samples: [], hidden: SAMPLES });
    assert.equal((await run(p, ADD)).json.status, "unavailable");
    assert.equal(proxy.seen.length, 0);
  });
});

describe("limits", () => {
  test("one at a time each, then a short pause", async () => {
    const p = await problem();
    proxy.fault = (r) => (r.kind === "compile" ? { delay: 800 } : undefined);
    const first = run(p, ADD);
    await sleep(300);
    assert.equal((await run(p, ADD)).status, 429, "while one is running");
    assert.equal((await first).status, 200);
    assert.equal((await run(p, ADD)).status, 429, "right afterwards");
    await sleep(2100);
    assert.equal((await run(p, ADD)).status, 200);
  });

  test("one slot of the sandbox is left for judging, the others wait their turn", async () => {
    const all = await Promise.all(Array.from({ length: 7 }, () => problem()));
    proxy.fault = (r) => (r.kind === "compile" ? { delay: 2000 } : undefined);
    const results = all.map((p) => run(p, ADD));
    await sleep(1200);
    assert.equal(proxy.count("compile"), 2); // of JUDGE_PARALLELISM = 3
    for (const r of await Promise.all(results)) assert.deepEqual(r.json.samples, ["pass", "pass"]);
  });

  test("after a program that only waits, a rest as long as it ran", async () => {
    const p = await problem();
    const res = await run(p, main("timespec t{100, 0}; syscall(SYS_nanosleep, &t, 0);", "#include <sys/syscall.h>\n#include <unistd.h>\n"));
    assert.deepEqual(res.json.samples, ["endless", "skipped"]);
    await sleep(3000); // longer than the shortest rest
    const again = await run(p, ADD);
    assert.equal(again.status, 429);
    assert.match(again.json.error, /請稍候 1[0-5] 秒/);
    await sleep(14_000);
    assert.equal((await run(p, ADD)).status, 200);
  });

  test("waiting behind others isn't held against anyone", async () => {
    const p = await problem();
    // As a busy go-judge: longer than the 10 s that were once taken for a broken one.
    proxy.fault = (r) => (r.kind === "case" ? { delay: 27_000 } : undefined);
    const res = await run({ ...p }, ADD);
    assert.equal(res.status, 200);
    proxy.fault = () => undefined;
    await sleep(3000);
    assert.equal((await run(p, ADD)).status, 200);
  });

  test("a broken sandbox is an error of ours, and frees the turn", async () => {
    for (const fault of [{ status: 500, json: {} }, { status: 200, json: [{ status: "Internal Error", error: "injected" }] }, "drop"]) {
      const p = await problem();
      proxy.fault = () => fault;
      const res = await run(p, ADD);
      assert.equal(res.status, 503);
      assert.ok(!res.text.includes(proxy.url) && !res.text.includes("injected"));
      proxy.fault = () => undefined;
      await sleep(2100);
      assert.equal((await run(p, ADD)).status, 200);
    }
  });
});
