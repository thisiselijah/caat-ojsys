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
        # earlyStop: killed by the wall clock with CPU time left, the cases left aren't run, and are TLE
        'r.status == "Time Limit Exceeded" && r.time < cpu_limit',
        "if !is_check && waited(&r, cpu) {\n            results.extend(cases[results.len()..]",
        "clock_limit: 30 * SEC,",                                           # CompileClock
    ],
    MAIN: [
        "const MAX_ATTEMPTS: i16 = 3;",
        "!gojudge::dropped_mid_request(&error)",  # a dropped run counts against the submission
    ],
}

ALL = '{"right", "wrong", "garbage", "spin", "wait", "flood", "floodStuck", "hog", "crash", "killSandbox"}'
HONEST = '{"right", "wrong", "spin", "hog", "crash"}'
STARVED = '{"right", "wrong", "spin", "hog", "crash", "starved"}'


def judge(design, outcomes):
    return dict(N=3, T=1, Clock=4, CompileClock=30, MaxAttempts=3, Outcomes=outcomes, Design=f'"{design}"')


JUDGE_RUNS = [
    (judge("earlyStop", ALL), ["TypeOK", "NoUnearnedPoints", "SlotBound", "TotalBound", "HonestNotCut"], ["Ends"], "pass",
     "the code, any program: points only for right output, it ends (≤ 3 attempts), and it holds a slot"
     " no longer than the slowest honest one (+ one clock limit)"),
    (judge("earlyStop", STARVED), ["HonestNotCut"], [], "HonestNotCut",
     "its assumption: an honest program starved of CPU (an overloaded host) would be cut short"),
    (judge("now", ALL), ["TypeOK", "NoUnearnedPoints"], ["Ends"], "pass",
     "before: the points were right too, and every submission ended"),
    (judge("now", HONEST), ["SlotBound", "TotalBound"], [], "pass",
     "before, honest programs: within the same bound"),
    (judge("now", ALL), ["SlotBound"], [], "SlotBound",
     "before, a program that waits (sleep) in every case: the slot for far longer"),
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
    "web/src/lib/verdicts.ts": ["export const MAX_QUEUED_PER_USER = 3;"],
    # fair: the student served longest ago first, never first of all, then the oldest
    "worker/src/db.rs": [
        "(SELECT max(t.judge_started_at) FROM submissions t WHERE t.user_id = s.user_id) NULLS FIRST,\n             s.id\n",
        "FOR UPDATE OF s SKIP LOCKED LIMIT 1",
    ],
}


def queue(design, claim, attackers='{"m"}', wait=3, slots=1):
    return dict(Honest='"h"', Attackers=attackers, MaxQueued=2, Burst=3, MaxSends=4, Slots=slots, Big=3,
                Wait=wait, Design=f'"{design}"', Claim=f'"{claim}"')


QUEUE_RUNS = [
    (queue("locked", "fair"), ["TypeOK", "QueueCap", "HonestWait"], "pass",
     "the code: never more than the cap, and at most one slow submission ahead of the honest one"),
    (queue("locked", "fair", '{"m1", "m2"}', 6), ["TypeOK", "QueueCap", "HonestWait"], "pass",
     "the code, two attackers: at most one slow submission per other student ahead"),
    (queue("locked", "fair", '{"m1", "m2"}', 3, 2), ["TypeOK", "QueueCap", "HonestWait"], "pass",
     "the code, two attackers and two slots: half the wait"),
    (queue("now", "fifo"), ["QueueCap"], "QueueCap",
     "before: requests sent together all passed the check before any was inserted: more than the cap queued"),
    (queue("locked", "fifo"), ["HonestWait"], "HonestWait",
     "before (fifo): the honest submission waited behind every one the attacker queued first"),
    (queue("locked", "fifo", '{"m1", "m2"}', 6), ["HonestWait"], "HonestWait",
     "before (fifo), two attackers: past one slow submission per other student"),
    (queue("now", "fair"), ["HonestWait"], "pass",
     "turns alone, without the lock: the extra submissions only wait behind their own"),
]


def describe_queue(action, v):
    running = ", ".join(f"{u}({left})" for u, left in re.findall(r'u \|-> "(\w+)", left \|-> (\d+)', v.get("running", "")))
    queued = " ".join(re.findall(r'"(\w+)"', v.get("queue", "")))
    deciding = " ".join(f"{u}:{n}" for u, n in re.findall(r'(\w+) \|-> (\d+)', v.get("deciding", "")) if n != "0")
    return (f"judging [{running}] queue [{queued}]" + (f" | decided, not inserted: {deciding}" if deciding else "")
            + f" | honest waited {v.get('waited')}")


def main():
    # Going back to the queue must not make a student look unserved (they would go first again).
    extra = [] if "judge_started_at = NULL" not in source("worker/src/db.rs") else [
        "worker/src/db.rs: judge_started_at is cleared: a requeued submission forgets its student's turn"]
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
