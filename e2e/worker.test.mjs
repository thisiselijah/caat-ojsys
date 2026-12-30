// The judge worker against real PostgreSQL and real go-judge, including failures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { buildWorker, sleep, startDatabase, startDbProxy, startProxy, startWorker, tempDir, until } from "./harness.mjs";

const B = "#include <bits/stdc++.h>\n";
// Waits in a way the sandbox's rules can't refuse (worker/go-judge-seccomp.yaml).
const NAP = "#include <sys/syscall.h>\n#include <unistd.h>\nvoid nap(long ms){timespec t{ms/1000,ms%1000*1000000};syscall(SYS_nanosleep,&t,nullptr);}\n";
const ADD = `${B}int main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}\n`;
const internalError = { status: 200, json: [{ status: "Internal Error", error: "injected" }] };
const only = (kind, fault) => (r) => (r.kind === kind ? fault : undefined);

let db, proxy, dbProxy, tmp, userId, problemId;
let workers = [];

before(async () => {
  buildWorker();
  db = await startDatabase();
  proxy = await startProxy();
  dbProxy = await startDbProxy(db.url);
  tmp = tempDir();
  userId = (await db.one("insert into users (account, password, identity) values ('student', 'x', 'student') returning id")).id;
  problemId = await problem([["1 2\n", "3\n"], ["40 2\n", "42\n"]]);
});

after(async () => {
  await proxy?.down();
  await dbProxy?.down();
  await db?.close();
  tmp?.remove();
});

beforeEach(async () => {
  await proxy.reset();
  dbProxy.heal();
  await db.rows("delete from submissions");
});

afterEach(async () => {
  const running = workers.filter((w) => w.child.exitCode === null && w.child.signalCode === null);
  workers = [];
  await Promise.all(running.map((w) => w.stop()));
});

async function worker(concurrency = 2, { databaseUrl = db.url, env } = {}) {
  const w = startWorker({ databaseUrl, env, goJudgeUrl: proxy.url, concurrency, cwd: tmp.dir });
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
  test("test cases kept in memory: a change is seen by the next submission", async () => {
    const w = await worker(1);
    try {
      const p = await problem([["1 2", "3"], ["2 2", "4"]]);
      const judged = async () => {
        const id = await submit(ADD, p);
        return until("a verdict", () => db.one("select verdict, score from submissions where id = $1 and judged_at is not null", [id]));
      };
      assert.deepEqual(await judged(), { verdict: "AC", score: 100 });
      assert.deepEqual(await judged(), { verdict: "AC", score: 100 }, "from memory");
      await db.rows("update testcases set output = '5' where problem_id = $1 and position = 2", [p]);
      assert.deepEqual(await judged(), { verdict: "WA", score: 50 }, "an answer changed");
      await db.rows("delete from testcases where problem_id = $1 and position = 2", [p]);
      assert.deepEqual(await judged(), { verdict: "AC", score: 100 }, "a case deleted");
    } finally {
      await w.stop?.();
    }
  });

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
    assert.equal((await judged(await submit("class Main {}", problemId, "java"))).verdict, "SE");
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
    }, 130_000); // the case's 64 s, then the health check's 40 s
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

describe("database outages", () => {
  // The worker reaches the database through dbProxy; the test itself goes direct.
  const viaProxy = { databaseUrl: undefined };
  before(() => (viaProxy.databaseUrl = dbProxy.url));

  test("a verdict reached while the database is down is written when it is back, uncounted", async () => {
    proxy.fault = only("case", { delay: 3000 });
    const w = await worker(1, viaProxy);
    const id = await submit();
    await judging(id);
    dbProxy.cut();
    await until("judged, held", () => w.log.includes("holding the result until it is back"), 20_000);
    assert.equal((await get(id)).verdict, "JUDGING");
    dbProxy.heal();
    assert.equal((await judged(id, 20_000)).verdict, "AC");
    assert.ok(w.log.includes("written back, the database is back"));
    assert.equal(proxy.count("compile"), 1, "judged once");
  });

  test("paused for longer than the lease: nothing is taken over or judged twice", async () => {
    proxy.fault = only("case", { delay: 3000 });
    const w = await worker(1, viaProxy);
    const id = await submit();
    await judging(id);
    dbProxy.hang();
    await sleep(75_000); // the lease (60 s) ran out meanwhile
    dbProxy.heal();
    assert.equal((await judged(id, 30_000)).verdict, "AC");
    assert.equal(proxy.count("compile"), 1, "judged once");
    assert.ok(!w.log.includes("handled expired leases"), w.log);
  });

  test("started while the database is down, it waits and then judges", async () => {
    dbProxy.cut();
    const w = await worker(1, viaProxy);
    const id = await submit();
    await until("noticed", () => w.log.includes("not taking submissions"));
    assert.equal(w.child.exitCode, null, "still running");
    dbProxy.heal();
    assert.equal((await judged(id, 20_000)).verdict, "AC");
    assert.ok(w.log.includes("taking submissions again"));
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

  test("a program that waits is stopped after one case, and every case still counts", async () => {
    const p = await problem([["1 2\n", "3\n"], ["40 2\n", "42\n"], ["1 1\n", "2\n"], ["2 2\n", "4\n"]]);
    await worker(1);
    const id = await submit(`${B}${NAP}int main(){int a,b;std::cin>>a>>b;if(a==40)nap(100000);std::cout<<a+b;}`, p);
    const s = await judged(id);
    assert.deepEqual([s.verdict, s.score], ["TLE", 25]);
    const results = await db.rows("select verdict, testcase_id from submission_results where submission_id = $1 order by position", [id]);
    assert.deepEqual(results.map((r) => r.verdict), ["AC", "TLE", "TLE", "TLE"]);
    assert.equal(new Set(results.map((r) => r.testcase_id)).size, 4);
    assert.equal(proxy.count("case"), 2, "the last two were not run");
  });

  const NAPS = `${B}${NAP}int main(){int a,b;std::cin>>a>>b;nap(2500);std::cout<<a+b;}`;
  const six = () => problem(Array.from({ length: 6 }, (_, i) => [`${i} 1\n`, `${i + 1}\n`]));

  test("waking up before the limit doesn't help: the waiting adds up", async () => {
    const w = await worker(1);
    const id = await submit(NAPS, await six());
    const s = await judged(id);
    assert.deepEqual([s.verdict, s.score], ["TLE", 33]);
    assert.equal(proxy.count("case"), 2, "2.5 s each, with a budget of 3 s");
    assert.match(w.log, /waits instead of computing/);
  });

  test("on a busy host the same isn't held against the program", async () => {
    // As /proc would say it: a program waited for a CPU all the time.
    const dir = path.join(tmp.dir, "proc");
    fs.mkdirSync(dir, { recursive: true });
    const write = () => {
      const file = path.join(dir, "schedstat");
      fs.writeFileSync(`${file}.new`, `version 15\ncpu0 0 0 0 0 0 0 1 ${Math.round(performance.now() * 1e6)} 1\n`);
      fs.renameSync(`${file}.new`, file);
    };
    fs.writeFileSync(path.join(dir, "stat"), "cpu  1 1 1 1 1 1 1 0 0 0\n");
    write();
    const timer = setInterval(write, 5);
    try {
      await worker(1, { env: { HOST_PROC: dir } });
      const s = await judged(await submit(NAPS, await six()), 60_000);
      assert.deepEqual([s.verdict, s.score], ["AC", 100]);
      assert.equal(proxy.count("case"), 6);
    } finally {
      clearInterval(timer);
    }
  });

  test("out of CPU time in one case: the others are still run", async () => {
    const id = await submit(`${B}int main(){int a,b;std::cin>>a>>b;volatile long i=0;if(a==1)for(;;)i=i+1;std::cout<<a+b;}`);
    await worker(1);
    const s = await judged(id);
    assert.deepEqual([s.verdict, s.score], ["TLE", 50]);
  });

  for (const concurrency of [1, 2]) {
    test(`one student's pile doesn't hold up the others (${concurrency} at a time)`, async () => {
      const other = (await db.one("insert into users (account, password, identity) values ($1, 'x', 'student') returning id", [`turn${concurrency}`])).id;
      const pile = [];
      for (let i = 0; i < 4; i++) pile.push(await submit(`// pile ${i}\n${ADD}`));
      const one = await submit(`// other\n${ADD}`);
      await db.rows("update submissions set user_id = $1 where id = $2", [other, one]);
      await worker(concurrency);
      for (const id of [...pile, one]) await judged(id);
      const order = (await db.rows("select id from submissions order by judge_started_at, id")).map((r) => r.id);
      assert.ok(order.indexOf(one) <= 1, `order: ${order} (the other student's: ${one})`);
      assert.deepEqual(order.filter((id) => id !== one), pile, "a student's own, in order");
    });
  }

  describe("the order of the queue", () => {
    // Everything is queued before the worker starts; one at a time, so judge_started_at is the order.
    let n = 0;
    const student = async () => (await db.one("insert into users (account, password, identity) values ($1, 'x', 'student') returning id", [`order${n++}`])).id;
    /** A submission of `user`, sent `ago` seconds ago. */
    const sent = async (user, ago, more = "") => {
      const id = await submit(`// ${n++}\n${ADD}`);
      await db.rows(`update submissions set user_id = $1, created_at = now() - make_interval(secs => $2) ${more} where id = $3`, [user, ago, id]);
      return id;
    };
    /** `user` had `seconds` of judging that ended `ago` seconds ago. */
    const used = (user, seconds, ago = 60, verdict = "TLE") =>
      sent(user, 7200, `, verdict = '${verdict}', judged_at = now() - interval '${ago} seconds', judge_started_at = now() - interval '${ago + seconds} seconds'`);
    const order = async (ids) => {
      await worker(1);
      for (const id of ids) await judged(id);
      return (await db.rows("select id from submissions where id = any($1) order by judge_started_at", [ids])).map((r) => r.id);
    };

    test("the same use: first sent, first judged", async () => {
      const [a, b, c] = [await sent(await student(), 10), await sent(await student(), 30), await sent(await student(), 20)];
      assert.deepEqual(await order([a, b, c]), [b, c, a]);
    });

    test("who used more judging time goes later, by its weight", async () => {
      const [heavy, light, fresh] = [await student(), await student(), await student()];
      await used(heavy, 40); // 200 s later
      await used(light, 4); // 20 s later
      const [h, l, f] = [await sent(heavy, 100), await sent(light, 90), await sent(fresh, 80)];
      assert.deepEqual(await order([h, l, f]), [f, l, h]);
    });

    test("no starvation: after the longest penalty the heaviest user goes first", async () => {
      const heavy = await student();
      await used(heavy, 1500);
      const [h, before, after] = [await sent(heavy, 700), await sent(await student(), 110), await sent(await student(), 90)];
      assert.deepEqual(await order([h, before, after]), [before, h, after]);
    });

    test("use long ago, and system errors, don't count", async () => {
      const [old, unlucky] = [await student(), await student()];
      await used(old, 100, 1900);
      await used(unlucky, 100, 60, "SE");
      const [a, b, c] = [await sent(old, 40), await sent(unlucky, 30), await sent(await student(), 20)];
      assert.deepEqual(await order([a, b, c]), [a, b, c]);
    });

    test("judged again by hand: after what is new", async () => {
      const again = await student();
      const old = await used(again, 1);
      await db.rows("update submissions set verdict = 'PENDING' where id = $1", [old]);
      const mine = await sent(again, 20);
      const other = await sent(await student(), 10);
      assert.deepEqual(await order([old, mine, other]), [mine, other, old]);
    });
  });

  describe("how many of one student's are judged at once", () => {
    const BUSY = `${B}int main(){while(clock()<0.7*CLOCKS_PER_SEC);int a,b;std::cin>>a>>b;std::cout<<a+b;}`; // 1.4 s in two cases
    let n = 0;
    const student = async (seconds = 0) => {
      const { id } = await db.one("insert into users (account, password, identity) values ($1, 'x', 'student') returning id", [`atonce${n++}`]);
      if (seconds) {
        const past = await submit(`// ${n++}\n${ADD}`);
        await db.rows("update submissions set user_id = $1, verdict = 'TLE', judged_at = now() - interval '60 s', judge_started_at = now() - make_interval(secs => 60 + $2) where id = $3", [id, seconds, past]);
      }
      return id;
    };
    /** `count` submissions of each user, all there at the same moment. */
    const send = async (users, count, more = "null") =>
      (await db.rows(`insert into submissions (user_id, problem_id, language, code, check_revision)
                      select u, $2, 'cpp', $3, ${more}::int from unnest($1::int[]) u, generate_series(1, $4) returning id`, [users, problemId, BUSY, count])).map((r) => r.id);
    /** The most of `ids` that were being judged at the same moment. */
    const atOnce = async (ids) => {
      for (const id of ids) await judged(id);
      return (await db.one(`select max(c)::int as most from (
        select (select count(*) from submissions o where o.id = any($1) and o.judge_started_at <= s.judge_started_at and o.judged_at > s.judge_started_at) c
        from submissions s where s.id = any($1)) t`, [ids])).most;
    };

    test("a second slot only if one is left for the others", async () => {
      const ids = await send([await student()], 5);
      await worker(3);
      assert.equal(await atOnce(ids), 2);
    });

    test("a heavy user has one", async () => {
      const ids = await send([await student(130)], 3);
      await worker(3);
      assert.equal(await atOnce(ids), 1);
    });

    test("heavy users together leave a slot, and all get their turn", async () => {
      const heavy = [];
      for (let i = 0; i < 4; i++) heavy.push(await student(130));
      const ids = await send(heavy, 2);
      await worker(3);
      await until("the heavy have theirs", async () => (await db.one("select count(*)::int as c from submissions where verdict = 'JUDGING'")).c === 2);
      await sleep(500);
      const [one] = await send([await student()], 1);
      await judged(one);
      const { waited } = await db.one("select extract(epoch from judge_started_at - created_at)::float8 as waited from submissions where id = $1", [one]);
      assert.ok(waited < 0.5, `waited ${waited} s`);
      assert.equal(await atOnce(ids), 2);
    });

    test("one slot: heavy users are judged too", async () => {
      const ids = await send([await student(130), await student(130)], 1);
      await worker(1);
      assert.equal(await atOnce(ids), 1);
    });

    test("the staff's checks are not limited", async () => {
      const ids = await send([await student(130)], 3, "1");
      await worker(3);
      assert.equal(await atOnce(ids), 3);
    });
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

describe("function problems and checks", () => {
  const STARTER = "class Solution {\npublic:\n    int add(int a, int b) {\n        return 0;\n    }\n};\n";
  const SOLUTION = "class Solution {\npublic:\n    int add(int a, int b) { return a + b; }\n};\n";
  const DRIVER = '#include "solution.cpp"\n// DRIVER_SECRET\nint main(){int a,b;cin>>a>>b;cout<<Solution().add(a,b)<<endl;}\n';

  async function fnProblem(cases = [["1 2", "3"], ["40 2", "42"]], { driver = DRIVER, starter = STARTER } = {}) {
    const id = await problem(cases);
    await db.rows("update problems set mode = 'function' where id = $1", [id]);
    await db.rows("insert into problem_languages (problem_id, language, starter_code, driver_code, reference_code) values ($1, 'cpp', $3, $2, $4)", [id, driver, starter, SOLUTION]);
    return id;
  }
  const revision = async (id) => (await db.one("select judge_revision from problems where id = $1", [id])).judge_revision;
  const check = async (id, code = SOLUTION) =>
    (await db.one("insert into submissions (user_id, problem_id, language, code, check_revision) values ($1, $2, 'cpp', $3, $4) returning id", [userId, id, code, await revision(id)])).id;
  const results = (id) => db.rows("select * from submission_results where submission_id = $1 order by position", [id]);

  test("a function without main or headers is judged through the driver", async () => {
    await worker();
    const p = await fnProblem();
    const ac = await judged(await submit(SOLUTION, p));
    assert.deepEqual([ac.verdict, ac.score], ["AC", 100]);
    assert.deepEqual([(await judged(await submit(STARTER, p))).verdict], ["WA"]);
  });

  test("the solution's own compile error is shown, without the driver", async () => {
    await worker();
    const s = await judged(await submit(SOLUTION.replace("a + b", "nope"), await fnProblem()));
    assert.equal(s.verdict, "CE");
    assert.match(s.message, /solution\.cpp.*\n?[\s\S]*not declared/);
    assert.doesNotMatch(s.message, /DRIVER_SECRET|main\.cpp|cout/);
  });

  for (const [name, code] of [
    ["changed signature", SOLUTION.replace("int add(int a, int b)", "int sum(int a, int b)")],
    ["own main", `${SOLUTION}int main(){}`],
  ]) {
    test(`${name}: CE if the driver is verified, SE if not; never shows the driver`, async () => {
      await worker();
      const p = await fnProblem();
      const before = await judged(await submit(code, p));
      assert.deepEqual([before.verdict, before.score], ["SE", null]);
      assert.equal((await judged(await check(p))).score, 100);
      const after = await judged(await submit(code, p));
      assert.deepEqual([after.verdict, after.score], ["CE", 0]);
      assert.match(after.message, /函式簽名/);
      for (const s of [before, after]) assert.doesNotMatch(s.message, /DRIVER_SECRET|main\.cpp|cout|Solution\(\)/);
    });
  }

  test("including the driver doesn't reveal it", async () => {
    await worker();
    const p = await fnProblem();
    await judged(await check(p));
    for (const code of ['#include "main.cpp"\n', `${SOLUTION}#include "main.cpp"\n`]) {
      assert.doesNotMatch((await judged(await submit(code, p))).message ?? "", /DRIVER_SECRET|cout|Solution\(\)/);
    }
  });

  test("the solution can't read the driver while it compiles", async () => {
    await worker();
    const p = await fnProblem();
    await judged(await check(p));
    // Found, it would be a compile error; not found, the solution is right.
    const probe = `#if __has_include("main.cpp")\n#error found\n#endif\n${SOLUTION}`;
    assert.equal((await judged(await submit(probe, p))).verdict, "AC");
    const grab = `asm(".pushsection .rodata\\n.incbin \\"main.cpp\\"\\n.popsection");\n${SOLUTION}`;
    const s = await judged(await submit(grab, p));
    assert.equal(s.verdict, "CE");
    assert.doesNotMatch(s.message ?? "", /DRIVER_SECRET|cout/);
  });

  test("a check catches a starter that doesn't fit the driver", async () => {
    await worker();
    const s = await judged(await check(await fnProblem(undefined, { starter: STARTER.replace("int add", "int plus_") })));
    assert.equal(s.verdict, "CE");
    assert.match(s.message, /學生起始碼[\s\S]*main\.cpp/);
  });

  test("a check with a broken driver shows the staff why", async () => {
    await worker();
    const s = await judged(await check(await fnProblem(undefined, { driver: `${DRIVER}oops;` })));
    assert.equal(s.verdict, "CE");
    assert.match(s.message, /oops/);
  });

  test("a check without test cases still compiles", async () => {
    await worker();
    const ok = await judged(await check(await fnProblem([])));
    assert.deepEqual([ok.verdict, ok.message], ["SE", "編譯成功，但還沒有測資"]);
    assert.equal((await judged(await check(await fnProblem([]), "int x = ;"))).verdict, "CE");
  });

  test("cases without an answer: run by checks, skipped for students", async () => {
    await worker();
    const p = await fnProblem([["1 2", "3"], ["5 6", null]]);
    const c = await judged(await check(p));
    assert.deepEqual([c.verdict, c.score], ["AC", 50]);
    assert.deepEqual((await results(c.id)).map((r) => [r.verdict, r.actual_output]), [["AC", null], [null, "11\n"]]);

    const s = await judged(await submit(SOLUTION, p));
    assert.deepEqual([s.verdict, s.score], ["AC", 100]);
    assert.equal((await results(s.id)).length, 1);
    assert.equal((await judged(await submit(SOLUTION, await fnProblem([["1 2", null]])))).message, "此題目還沒有測資");
  });

  test("outputs and stderr are kept for checks only", async () => {
    await worker();
    const p = await fnProblem([["1 2", "4"]]);
    const noisy = SOLUTION.replace("return a + b;", 'cerr<<"debug";return a+b;');
    const [c] = await results((await judged(await check(p, noisy))).id);
    assert.deepEqual([c.verdict, c.actual_output, c.stderr], ["WA", "3\n", "debug"]);
    const [s] = await results((await judged(await submit(noisy, p))).id);
    assert.deepEqual([s.verdict, s.actual_output, s.stderr], ["WA", null, null]);
  });

  test("output with NUL can't become an answer, and can still be saved", async () => {
    await worker();
    const p = await problem([["", null], ["", "x"]]);
    const c = await judged(await check(p, `${B}int main(){std::cout<<'a'<<char(0)<<'b';}`));
    assert.deepEqual((await results(c.id)).map((r) => [r.verdict, r.actual_output]), [[null, null], ["WA", "a␀b"]]);
  });

  test("a whole-program problem is checked the same way", async () => {
    await worker();
    const p = await problem([["1 2", "3"]]);
    assert.equal((await judged(await check(p, ADD))).score, 100);
  });

  test("the revision follows what matters for judging, and only that", async () => {
    const p = await fnProblem();
    const bumps = async (sql, expected) => {
      const before = await revision(p);
      await db.rows(sql, [p]);
      assert.equal((await revision(p)) > before, expected, sql);
    };
    await bumps("update problems set title = 't', description = 'd' where id = $1", false);
    await bumps("update testcases set is_sample = true where problem_id = $1", false);
    // Subtasks: how the cases count, not how they are judged.
    await bumps("insert into subtasks (problem_id, name, position) values ($1, 'a', 1)", false);
    await bumps("update testcases set group_name = 'a', name = 'x' where problem_id = $1", false);
    await bumps("update subtasks set name = 'b', weight = 3 where problem_id = $1", false);
    assert.deepEqual((await db.rows("select distinct group_name g from testcases where problem_id = $1", [p])).map((r) => r.g), ["b"], "renamed along");
    await bumps("update problems set time_limit_ms = 1500 where id = $1", true);
    await bumps("update problem_languages set driver_code = driver_code || ' ' where problem_id = $1", true);
    await bumps("update problem_languages set starter_code = starter_code || ' ' where problem_id = $1", true);
    await bumps("update problem_languages set reference_code = reference_code || ' ' where problem_id = $1", true);
    await bumps("update problem_languages set driver_code = driver_code where problem_id = $1", false);
    await bumps("insert into problem_languages (problem_id, language, starter_code, driver_code) values ($1, 'python', 'x', 'y')", true);
    await bumps("delete from problem_languages where problem_id = $1 and language = 'python'", true);
    await bumps("update problems set reference_code = 'x' where id = $1", true);
    await bumps("update problems set mode = 'program' where id = $1", true);
    await bumps("update testcases set output = '9' where problem_id = $1", true);
    await bumps("insert into testcases (problem_id, position, input, output) values ($1, 9, '', '')", true);
    await bumps("delete from testcases where problem_id = $1", true);
  });

  test("a problem with test cases can be deleted once its checks are", async () => {
    await worker();
    const p = await fnProblem();
    await db.rows("insert into subtasks (problem_id, name, position) values ($1, 'a', 1)", [p]);
    await db.rows("update testcases set group_name = 'a' where problem_id = $1", [p]);
    await judged(await check(p));
    // Submissions never go along silently (ON DELETE RESTRICT); the web app drops checks first.
    await assert.rejects(db.rows("delete from problems where id = $1", [p]), (e) => ["23503", "23001"].includes(e.code));
    await db.rows("delete from submissions where problem_id = $1 and check_revision is not null", [p]);
    await db.rows("delete from problems where id = $1", [p]);
    assert.equal((await db.rows("select 1 from testcases where problem_id = $1 union all select 1 from subtasks where problem_id = $1", [p])).length, 0);
  });
});
