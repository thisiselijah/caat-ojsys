// The judge worker against real PostgreSQL and real go-judge, including failures.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { buildWorker, sleep, startDatabase, startProxy, startWorker, tempDir, until } from "./harness.mjs";

const B = "#include <bits/stdc++.h>\n";
const ADD = `${B}int main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}\n`;
const internalError = { status: 200, json: [{ status: "Internal Error", error: "injected" }] };
const only = (kind, fault) => (r) => (r.kind === kind ? fault : undefined);

let db, proxy, tmp, userId, problemId;
let workers = [];

before(async () => {
  buildWorker();
  db = await startDatabase();
  proxy = await startProxy();
  tmp = tempDir();
  userId = (await db.one("insert into users (account, password, identity) values ('student', 'x', 'student') returning id")).id;
  problemId = await problem([["1 2\n", "3\n"], ["40 2\n", "42\n"]]);
});

after(async () => {
  await proxy?.down();
  await db?.close();
  tmp?.remove();
});

beforeEach(async () => {
  await proxy.reset();
  await db.rows("delete from submissions");
});

afterEach(async () => {
  const running = workers.filter((w) => w.child.exitCode === null && w.child.signalCode === null);
  workers = [];
  await Promise.all(running.map((w) => w.stop()));
});

async function worker(concurrency = 2) {
  const w = startWorker({ databaseUrl: db.url, goJudgeUrl: proxy.url, concurrency, cwd: tmp.dir });
  workers.push(w);
  await w.ready();
  return w;
}

async function problem(cases, timeMs = 1000) {
  const { id } = await db.one("insert into problems (title, time_limit_ms, memory_limit_kb) values ('p', $1, 65536) returning id", [timeMs]);
  for (const [i, [input, output]] of cases.entries()) {
    await db.rows("insert into testcases (problem_id, position, input, output) values ($1, $2, $3, $4)", [id, i + 1, input, output]);
  }
  return id;
}

const submit = async (code = ADD, problem = problemId, language = "cpp") =>
  (await db.one("insert into submissions (user_id, problem_id, language, code) values ($1, $2, $3, $4) returning id", [userId, problem, language, code])).id;

const get = (id) => db.one("select *, lease_expires_at > now() as leased from submissions where id = $1", [id]);

const judged = (id, timeoutMs = 60_000) =>
  until(`submission ${id} judged`, async () => {
    const s = await get(id);
    return s.verdict !== "PENDING" && s.verdict !== "JUDGING" && s;
  }, timeoutMs);

const judging = (id, kind = "case") => until(`${kind} running`, async () => proxy.count(kind) > 0 && (await get(id)).verdict === "JUDGING");

describe("verdicts", () => {
  const table = [
    ["correct", ADD, "AC", 100],
    ["wrong", `${B}int main(){std::cout<<3;}`, "WA", 50],
    ["trailing whitespace", `${B}int main(){int a,b;std::cin>>a>>b;std::cout<<a+b<<"   \\n\\n\\n";}`, "AC", 100],
    ["compile error", "int main(){ return x; }", "CE", 0],
    ["time limit", "int main(){volatile long long i=0;for(;;)i=i+1;}", "TLE", 0],
    ["memory limit", `${B}int main(){std::vector<char> v(256<<20,1);std::cout<<int(v[5]);}`, "MLE", 0],
    ["non-zero exit", "int main(){return 3;}", "RE", 0],
    ["segfault", `${B}int main(){raise(SIGSEGV);}`, "RE", 0],
    ["stdout overflow", `${B}int main(){std::string s(3000000,'a');std::cout<<s;}`, "OLE", 0],
    ["correct, chatty on stderr", `${B}int main(){int a,b;std::cin>>a>>b;for(int i=0;i<5000;i++)std::cerr<<"dbg\\n";std::cout<<a+b;}`, "AC", 100],
    ["correct, warnings over 64 KB", Array.from({ length: 900 }, (_, i) => `#warning "w${i} ${"x".repeat(40)}"\n`).join("") + ADD, "AC", 100],
    ["invalid UTF-8 is WA, not OLE", `${B}int main(){std::string s(500000,char(0xff));std::cout<<s;}`, "WA", 0],
  ];
  for (const [name, code, verdict, score] of table) {
    test(name, async () => {
      await worker();
      const id = await submit(code);
      const s = await judged(id);
      assert.deepEqual([s.verdict, s.score], [verdict, score]);
      assert.deepEqual([s.attempts, s.lease_token, s.lease_expires_at, s.next_attempt_at], [0, null, null, null]);
      const results = await db.rows("select * from submission_results where submission_id = $1", [id]);
      assert.equal(results.length, verdict === "CE" ? 0 : 2);
      if (verdict === "CE") assert.match(s.message, /not declared/);
    });
  }

  test("no test cases is SE", async () => {
    await worker();
    const s = await judged(await submit(ADD, await problem([])));
    assert.deepEqual([s.verdict, s.score, s.message], ["SE", null, "此題目還沒有測資"]);
  });

  test("unsupported language is SE", async () => {
    await worker();
    assert.equal((await judged(await submit("print(3)", problemId, "python"))).verdict, "SE");
  });

  test("NUL in compiler output can still be saved", async () => {
    proxy.fault = only("compile", { status: 200, json: [{ status: "Nonzero Exit Status", exitStatus: 1, files: { stderr: "bad\u0000code" } }] });
    await worker();
    const s = await judged(await submit());
    assert.deepEqual([s.verdict, s.message], ["CE", "badcode"]);
  });
});

describe("sandbox failures are never the student's fault", () => {
  for (const kind of ["compile", "case"]) {
    test(`Internal Error while running ${kind}: 3 attempts, then SE (not CE / 0)`, async () => {
      proxy.fault = only(kind, internalError);
      await worker();
      const started = Date.now();
      const id = await submit();
      const s = await judged(id, 70_000);
      assert.deepEqual([s.verdict, s.score, s.attempts], ["SE", null, 0]);
      assert.match(s.message, /請聯絡助教/);
      assert.doesNotMatch(s.message, /injected|127\.0\.0\.1/, "internals are not shown to students");
      assert.equal(proxy.count("compile"), 3);
      assert.ok(Date.now() - started >= 24_000, "retries back off (5 s + 20 s)");
    });
  }

  test("a single failure is retried and then judged", async () => {
    let failures = 1;
    proxy.fault = (r) => (r.kind === "case" && failures-- > 0 ? { status: 500, json: "boom" } : undefined);
    await worker();
    assert.equal((await judged(await submit())).verdict, "AC");
    assert.equal(proxy.count("compile"), 2);
  });

  test("connection dropped mid-run counts, so a sandbox killer ends as SE", async () => {
    proxy.fault = only("case", "drop");
    await worker();
    assert.equal((await judged(await submit(), 70_000)).verdict, "SE");
  });

  test("a failing submission doesn't block the others", async () => {
    proxy.fault = (r) => (r.kind === "compile" && r.code.includes("POISON") ? internalError : undefined);
    await worker(1);
    const bad = await submit(`// POISON\n${ADD}`);
    const good = await submit();
    assert.equal((await judged(good, 15_000)).verdict, "AC");
    assert.notEqual((await get(bad)).verdict, "AC");
  });

  test("go-judge down: waits without using attempts, then recovers", async () => {
    await proxy.down();
    await worker();
    const id = await submit();
    await sleep(22_000);
    let s = await get(id);
    assert.deepEqual([s.verdict, s.attempts], ["PENDING", 0]);
    await proxy.up();
    s = await judged(id, 20_000);
    assert.equal(s.verdict, "AC");
  });

  test("broken sandbox answering HTTP 200: nothing is claimed", async () => {
    proxy.fault = () => internalError;
    await worker();
    const id = await submit();
    await sleep(12_000);
    const s = await get(id);
    assert.deepEqual([s.verdict, s.attempts, proxy.count("compile")], ["PENDING", 0, 0]);
  });

  test("outage in the middle of judging refunds the attempt", async () => {
    let broken = false;
    proxy.fault = (r) => {
      if (r.kind === "case") broken = true;
      return broken ? internalError : undefined;
    };
    await worker();
    const id = await submit();
    const s = await until("re-queued", async () => {
      const row = await get(id);
      return broken && row.verdict === "PENDING" && row;
    });
    assert.equal(s.attempts, 0);
    proxy.fault = () => undefined;
    assert.equal((await judged(id, 20_000)).verdict, "AC");
  });

  test("hung go-judge: the request times out and the slot recovers", async () => {
    let hung = false;
    proxy.fault = (r) => {
      if (r.kind === "case") hung = true;
      return hung ? "hang" : undefined;
    };
    await worker(1);
    const id = await submit();
    const s = await until("timed out and re-queued", async () => {
      const row = await get(id);
      return hung && row.verdict === "PENDING" && row;
    }, 100_000);
    assert.equal(s.attempts, 0);
    proxy.fault = () => undefined;
    assert.equal((await judged(id, 30_000)).verdict, "AC");
  });
});

describe("leases", () => {
  test("judging longer than the lease is not judged twice", async () => {
    proxy.fault = only("case", { delay: 40_000 });
    await worker(1);
    await worker(1);
    assert.equal((await judged(await submit(), 120_000)).verdict, "AC");
    assert.equal(proxy.count("compile"), 1);
  });

  test("the heartbeat extends the lease", async () => {
    proxy.fault = only("case", { delay: 14_000 });
    await worker(1);
    const id = await submit();
    await judging(id);
    const first = (await get(id)).lease_expires_at;
    await until("lease extended", async () => (await get(id)).lease_expires_at > first, 14_000);
  });

  test("a worker that lost its lease writes nothing", async () => {
    proxy.fault = only("case", { delay: 1500 });
    await worker(1);
    const id = await submit();
    await judging(id);
    await db.rows("update submissions set lease_token = gen_random_uuid() where id = $1", [id]);
    await sleep(6000); // finished judging by now
    const s = await get(id);
    assert.deepEqual([s.verdict, s.score], ["JUDGING", null]);
    assert.equal((await db.rows("select * from submission_results where submission_id = $1", [id])).length, 0);
  });

  test("losing the lease cancels a long judge", async () => {
    proxy.fault = only("case", { delay: 30_000 });
    const w = await worker(1);
    const id = await submit();
    await judging(id);
    await db.rows("update submissions set lease_token = gen_random_uuid() where id = $1", [id]);
    await until("abandoned", () => w.log.includes("lease lost, abandoned"), 15_000);
  });

  test("SIGKILL: taken over when the lease expires", async () => {
    proxy.fault = only("case", { delay: 4000 });
    const w = await worker(1);
    const id = await submit();
    await judging(id);
    await w.stop("SIGKILL");
    assert.equal((await get(id)).leased, true);
    await db.rows("update submissions set lease_expires_at = now() - interval '1 second' where id = $1", [id]);
    proxy.fault = () => undefined;
    await worker(1);
    assert.equal((await judged(id)).verdict, "AC");
  });

  test("a job that keeps killing the worker ends as SE, without stale results", async () => {
    const id = await submit();
    const tc = await db.one("select id from testcases where problem_id = $1 limit 1", [problemId]);
    await db.rows("insert into submission_results (submission_id, position, testcase_id, verdict, time_ms, memory_kb) values ($1, 1, $2, 'AC', 1, 1)", [id, tc.id]);
    await db.rows("update submissions set verdict = 'JUDGING', attempts = 3, lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second' where id = $1", [id]);
    await worker();
    assert.equal((await judged(id)).verdict, "SE");
    assert.equal((await db.rows("select * from submission_results where submission_id = $1", [id])).length, 0);
  });

  test("JUDGING rows from before migration 0014 are recovered", async () => {
    const id = await submit();
    await db.rows("update submissions set verdict = 'JUDGING', judge_started_at = now() where id = $1", [id]);
    await worker();
    assert.equal((await judged(id)).verdict, "AC");
  });
});

describe("process and queue", () => {
  for (const signal of ["SIGTERM", "SIGINT"]) {
    test(`${signal} hands work back at once, without counting an attempt`, async () => {
      proxy.fault = only("case", { delay: 20_000 });
      const w = await worker();
      const id = await submit();
      await judging(id);
      const started = Date.now();
      assert.deepEqual(await w.stop(signal), { code: 0, signal: null });
      assert.ok(Date.now() - started < 5000);
      const s = await get(id);
      assert.deepEqual([s.verdict, s.attempts, s.lease_token], ["PENDING", 0, null]);
    });
  }

  test("SIGTERM during an outage exits promptly", async () => {
    proxy.fault = () => "hang";
    const w = await worker();
    await submit();
    await until("health check sent", () => proxy.count("health") > 0);
    const started = Date.now();
    assert.equal((await w.stop()).code, 0);
    assert.ok(Date.now() - started < 3000);
  });

  test("NOTIFY wakes an idle worker", async () => {
    await worker();
    await sleep(1000);
    const started = Date.now();
    await submit();
    await until("picked up", () => proxy.count("health") > 0, 5000);
    assert.ok(Date.now() - started < 1500, "faster than the 5 s poll");
  });

  test("two workers judge every submission exactly once", async () => {
    await worker(3);
    await worker(3);
    const ids = [];
    for (let i = 0; i < 24; i++) ids.push(await submit(`// ${i}\n${ADD}`));
    for (const id of ids) assert.equal((await judged(id, 90_000)).verdict, "AC");
    const compiled = proxy.seen.filter((r) => r.kind === "compile").map((r) => r.code);
    assert.equal(compiled.length, 24);
    assert.equal(new Set(compiled).size, 24);
  });

  test("setting a verdict back to PENDING re-judges it", async () => {
    await worker();
    const id = await submit();
    await judged(id);
    await db.rows("update submissions set verdict = 'PENDING' where id = $1", [id]);
    await until("judged again", async () => proxy.count("compile") === 2 && (await get(id)).verdict === "AC");
  });

  test("survives losing every database connection", async () => {
    const w = await worker();
    await db.rows("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()");
    assert.equal((await judged(await submit(), 30_000)).verdict, "AC");
    assert.equal(w.child.exitCode, null);
  });

  test("cached programs are freed, also after a failed case", async () => {
    proxy.cached.clear();
    let failures = 1;
    proxy.fault = (r) => (r.kind === "case" && failures-- > 0 ? internalError : undefined);
    await worker();
    await judged(await submit());
    await until("cache empty", () => proxy.cached.size === 0, 5000);
  });
});
