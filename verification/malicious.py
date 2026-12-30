"""Malicious submissions, formally: TLC tries every program against the judging.

    python3 malicious.py     # under a minute

JudgeAdversary.tla: the worker judging one submission, against a program that, per
compile, per case and per attempt, ends however it likes (the right output, another,
too much, out of CPU time, waiting until the wall clock, out of memory, crashed, or
taking go-judge down with it). SubmitQueue.tla: the site taking submissions and the
worker's queue, with students sending many requests at once.

That the sandbox enforces the limits and keeps the program in (no network, one
process, its own files) is assumed here and tried with real programs by
sandbox_attacks.py. "proved": TLC checked every state. "reproduced": the check
breaks, shown step by step. Needs Java 11+ and tla2tools.jar, as outage.py.
"""

import re

import tlc
from tlc import source

JUDGE = "worker/src/judge.rs"
MAIN = "worker/src/main.rs"
ACTIONS = "web/src/app/(app)/problems/[id]/actions.ts"

JUDGE_ANCHORS = {
    JUDGE: [
        "let cpu = problem.time_limit_ms as u64 * 1_000_000;",
        "cpu_limit: cpu,\n                    clock_limit: cpu * 3 + SEC,",  # Clock = 3T + 1 s
        "proc_limit: 1,",
        'if r.overflowed("stdout") {\n        return Ok(Some("OLE"));',      # flood: OLE, never AC
        "if same_output(stdout, expected) {",                                # AC only for the answer
        'let passed = cases.iter().filter(|c| c.verdict == Some("AC")).count();',
        "score: Some((passed * 100 / total) as i16),",
        # budget: waiting adds up over the cases; past it those left aren't run, and are TLE
        "r.run_time\n        .saturating_sub(r.time)\n        .saturating_sub(queued)",
        "cpu_limit * 2 + SEC",  # Budget
        "idled += idle(&r, queued);\n        if !is_check && idled >= idle_budget(cpu) {",
        "results.extend(cases[results.len()..]",
        "clock_limit: 30 * SEC,",                                           # CompileClock
    ],
    MAIN: [
        "const MAX_ATTEMPTS: i16 = 3;",
        "!gojudge::dropped_mid_request(&error)",  # a dropped run counts against the submission
    ],
}

ALL = '{"nap", "doze", "right", "wrong", "garbage", "spin", "wait", "flood", "floodStuck", "hog", "crash", "killSandbox"}'
STARVED = '{"right", "wrong", "spin", "hog", "crash", "starved"}'


def judge(design, outcomes, n=5):
    return dict(N=n, T=1, Clock=4, CompileClock=30, MaxAttempts=3, Outcomes=outcomes, Budget=3, Design=f'"{design}"')


NAPS = '{"right", "nap", "doze"}'
JUDGE_RUNS = [
    (judge("budget", ALL, 3), ["TypeOK", "NoUnearnedPoints", "SlotBound", "TotalBound", "HonestNotCut"], ["Ends"], "pass",
     "the code, any program: points only for right output, it ends (≤ 3 attempts), and it holds a slot"
     " no longer than the slowest honest one (+ the waiting budget and one clock limit)"),
    (judge("budget", NAPS, 9), ["SlotBound", "TotalBound"], [], "pass",
     "the code, many cases: waking up in time doesn't help"),
    (judge("budget", STARVED), ["HonestNotCut"], [], "pass",
     "the code, an honest program short of CPU on a busy host: never cut short"),
    (judge("earlyStop", STARVED), ["HonestNotCut"], [], "HonestNotCut",
     "before, the same: it was cut short"),
    (judge("earlyStop", NAPS, 9), ["SlotBound"], [], "SlotBound",
     "before: a program that woke up just before the clock limit held the slot in every case"),
    (judge("now", ALL, 3), ["TypeOK", "NoUnearnedPoints"], ["Ends"], "pass",
     "first of all: the points were right too, and every submission ended"),
    (judge("now", '{"right", "wait"}', 9), ["SlotBound"], [], "SlotBound",
     "first of all, a program that waits (sleep) in every case: the slot for far longer"),
]


def describe_judge(action, v):
    ran = ", ".join(re.findall(r'"(\w+)"', v.get("ran", "")))
    line = f"attempt {v.get('attempts')} | cases [{ran}] | running them: {v.get('runCost')}"
    if v.get("phase") == '"done"':
        line += f" | {v.get('verdict', '').strip(chr(34))} {v.get('score')}"
    return line


QUEUE_ANCHORS = {
    ACTIONS: [
        # locked: counted and inserted in one transaction, under a lock per student
        "const decided = \"ok\" in checked ? checked : ((await throttled(tx, checked)) ?? checked);",
        "await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUBMIT_LOCK}, ${userId})`);",
        'inArray(submissions.verdict, ["PENDING", "JUDGING"]),',
        "if (queued >= MAX_QUEUED_PER_USER) return",
    ],
    "web/src/lib/verdicts.ts": ["export const MAX_QUEUED_PER_USER = 5;"],
    # weighted: the oldest first, sent later by the penalty, which has a cap
    "worker/src/db.rs": [
        "s.created_at + make_interval(secs => LEAST($4,\n               $5 * COALESCE(used.seconds, 0)::float8\n               + $6 * (",
        "             s.id\n           FOR UPDATE",
        ".bind(MAX_PENALTY.as_secs_f64())\n    .bind(USAGE_WEIGHT)\n    .bind(AHEAD_PENALTY.as_secs_f64())",
        "FOR UPDATE OF s SKIP LOCKED LIMIT 1",
        # limited: another slot only if one stays free; the heavy have one each, and leave one
        "let _one_at_a_time = CLAIMING.lock().await;",
        "WHEN COALESCE(used.seconds, 0) < $7 THEN",
        "OR (SELECT count(*) FROM running) + 2 <= $8",
        "AND (SELECT count(*) FROM running WHERE heavy AND NOT is_check) < GREATEST(1, $8 - 1)",
    ],
}


def queue(design, claim, attackers='{"m"}', wait=3, slots=1, cap=12, big=3, past=0,
          queued=2, burst=3, sends=4):
    return dict(Honest='"h"', Attackers=attackers, MaxQueued=queued, Burst=burst, MaxSends=sends, Slots=slots, Big=big,
                Wait=wait, Design=f'"{design}"', Claim=f'"{claim}"', UsageWeight=2, AheadPenalty=4, Cap=cap, HeavyUse=5, Past=past)


QUEUE_RULES = ["TypeOK", "QueueCap", "HonestWait", "NoStarvation", "NeverStuck", "NeverAll"]
QUEUE_RUNS = [
    (queue("locked", "limited", '{"m1", "m2"}', 0, 2, past=5), QUEUE_RULES, "pass",
     "the code, two slots, two attackers who used much before: they leave a slot, the honest one never waits"),
    (queue("locked", "weighted", '{"m1", "m2"}', 0, 2, past=5), ["HonestWait"], "HonestWait",
     "without the limits: they have both slots when the honest one comes"),
    (queue("locked", "weighted", slots=2), ["NeverAll"], "NeverAll",
     "without the limits: one attacker has all the slots"),
    (queue("locked", "limited", '{"m1", "m2"}', 3, 2), QUEUE_RULES, "pass",
     "the code, two slots, two attackers who used nothing yet: one slow submission at most"),
    (queue("locked", "limited"), QUEUE_RULES, "pass",
     "the code, one slot: at most one slow submission ahead of the honest one"),
    (queue("locked", "limited", '{"m1", "m2"}', 6), QUEUE_RULES, "pass",
     "the code, one slot, two attackers: at most one slow submission per other student ahead"),
    # The cap of the code (above it is 2, to keep the state space small).
    (queue("locked", "limited", queued=5, burst=6, sends=6), QUEUE_RULES, "pass",
     "the code, one slot, the cap as it is (5): still at most one slow submission ahead of the honest one"),
    (queue("locked", "limited", wait=0, slots=2, past=5, queued=5, burst=5, sends=5), QUEUE_RULES, "pass",
     "the code, two slots, 5 from one who used much before: a slot is left, the honest one never waits"),
    (queue("now", "fifo"), ["QueueCap"], "QueueCap",
     "before: requests sent together all passed the check before any was inserted: more than the cap queued"),
    (queue("locked", "fifo"), ["HonestWait"], "HonestWait",
     "before (fifo): the honest submission waited behind every one the attacker queued first"),
    (queue("locked", "fifo", '{"m1", "m2"}', 6), ["HonestWait"], "HonestWait",
     "before (fifo), two attackers: past one slow submission per other student"),
    (queue("locked", "limited", '{"m1", "m2"}', cap=2), ["TypeOK", "QueueCap", "NoStarvation"], "pass",
     "the code, a heavy user under a small cap: overtaken only by what was sent within the cap after"),
    (queue("locked", "uncapped", '{"m1", "m2"}', cap=2), ["NoStarvation"], "NoStarvation",
     "without the cap: later submissions keep going first"),
    (queue("now", "weighted"), ["HonestWait"], "pass",
     "the order alone, without the lock: the extra submissions only wait behind their own"),
]


def describe_queue(action, v):
    running = ", ".join(f"{u}({left})" for u, left in re.findall(r'u \|-> "(\w+)", left \|-> (\d+)', v.get("running", "")))
    queued = " ".join(f"{u}@{at}" for u, at in re.findall(r'u \|-> "(\w+)", at \|-> (\d+)', v.get("queue", "")))
    deciding = " ".join(f"{u}:{n}" for u, n in re.findall(r'(\w+) \|-> (\d+)', v.get("deciding", "")) if n != "0")
    return (f"t={v.get('now')} judging [{running}] queue [{queued}]" + (f" | decided, not inserted: {deciding}" if deciding else "")
            + f" | honest waited {v.get('waited')}")


def main():
    extra = []
    code = source(ACTIONS)
    if "count()" in code[code.index("async function decide("):code.index("async function throttled(")]:
        extra.append(f"{ACTIONS}: decide() counts submissions, outside the lock")
    tlc.anchored(JUDGE_ANCHORS, extra)
    print("Judging one submission, against any program (JudgeAdversary.tla, TLC)")
    tlc.check("JudgeAdversary", JUDGE_RUNS, describe_judge)
    tlc.anchored(QUEUE_ANCHORS)
    print("Taking submissions and the queue, against students sending many at once (SubmitQueue.tla, TLC)")
    tlc.check("SubmitQueue", QUEUE_RUNS, describe_queue)
    tlc.done()


if __name__ == "__main__":
    main()
