"""go-judge shared by judging and 測試, formally: can students' tests stop the judging?

    python3 shared_sandbox.py     # about 45 s

SharedSandbox.tla: every program takes any time up to its limit (so sleep, endless loops
and answers just in time are all in it), every order of worker and test commands. "proved":
TLC checked every state. "reproduced": the check breaks, shown step by step. The runs share
nothing, so they run at the same time. Needs Java 11+ and tla2tools.jar, as outage.py.
"""

import re
import subprocess
import sys

import tlc
from tlc import source

SLOTS = "web/src/lib/test-slots.ts"
WEB = "web/src/lib/go-judge.ts"
TESTS = "web/src/lib/sample-test.ts"
WORKER = "worker/src/gojudge.rs"

ANCHORS = {
    SLOTS: [
        "const MAX_RUNNING = Math.max(1, Math.min(4, judgeSlots() - 1));",  # MaxTests < Slots
        "Math.max(1, Math.min(os.availableParallelism() - 1, Math.floor(os.totalmem() / 2 ** 30) - 1))",
        "const rest = Math.max(COOLDOWN_MS, meter.ranMs);",                 # Rest = "asUsed"
    ],
    WEB: ["meter.ranMs += (result.runTime ?? 0) / 1e6;",
          "meter.ranMs += Math.max(fed.runTime ?? 0, result.runTime ?? 0) / 1e6;"],
    "worker/go-judge.Dockerfile": ["n=$((cpus - 1)); [ $n -le $((mem - 1)) ] || n=$((mem - 1)); [ $n -ge 1 ] || n=1;"],
    "worker/src/judge.rs": ["clock_limit: cpu * 3 + SEC,"],
}


def limits():
    """The waits allowed are longer than one round of the longest command (OneRound)."""
    def num(path, pattern):
        return float(re.search(pattern, source(path)).group(1).replace("_", ""))
    longest = num("web/src/app/dashboard/problems/constants.ts", r"TIME_LIMIT_MS = \{[^}]*max: ([\d_]+)") / 1000 * 3 + 1
    health = num(WORKER, r"HEALTH_TIMEOUT: Duration = Duration::from_secs\((\d+)\)")
    margin = num(WEB, r"RESPONSE_MARGIN_MS = ([\d_]+)") / 1000
    clock = num(TESTS, r"SAFETY_CLOCK_SECONDS = (\d+)")
    print(f"  in the code: a command runs {longest:.0f} s at most (one of a test {clock:.0f} s);"
          f" a health check may take {health:.0f} s, a test's command waits up to {margin:.0f} s")
    return [f"{name} is {value:.0f} s, within one round ({longest:.0f} s + 5 s to run)"
            for name, value in [("HEALTH_TIMEOUT", health), ("RESPONSE_MARGIN_MS", margin)] if value < longest + 5]


def procs(prefix, n):
    return "{" + ", ".join(f'"{prefix}{i}"' for i in range(1, n + 1)) + "}"


def setup(slots, judges, users, tests, wait, rest):
    return dict(Slots=slots, Judges=procs("j", judges), Users=procs("u", users), MaxTests=tests,
                HealthWait=wait, TestWait=wait, Rest=f'"{rest}"')


WAITS = ["BusyIsNotBroken", "TestsGetTheirTurn", "OneRound", "FairShare"]
RUNS = [
    (setup(3, 3, 2, 2, 4, "asUsed"), ["JudgingKeepsASlot", *WAITS], "pass",
     "the code, 4 CPUs (3 slots, 2 for tests): judging keeps a slot, busy is never taken for broken, half a slot each at most"),
    (setup(2, 2, 2, 1, 4, "asUsed"), ["JudgingKeepsASlot", *WAITS], "pass", "the code, 3 CPUs (2 slots, 1 for tests)"),
    (setup(1, 1, 2, 1, 4, "asUsed"), WAITS, "pass",
     "the code, 1 or 2 CPUs (a single slot): nothing to keep back, but judging waits for one command at most"),
    (setup(3, 1, 4, 4, 1, "fixed"), ["JudgingKeepsASlot"], "JudgingKeepsASlot",
     "before (4 tests at once): three students' tests take every slot"),
    (setup(3, 1, 4, 4, 1, "fixed"), ["BusyIsNotBroken"], "BusyIsNotBroken",
     "before: then the health check runs out of time, and the worker stops taking submissions"),
    (setup(3, 3, 2, 2, 1, "asUsed"), ["BusyIsNotBroken"], "BusyIsNotBroken",
     "a slot kept back but a health check of 10 s: slow submissions and one test are enough"),
    (setup(3, 3, 1, 4, 1, "fixed"), ["TestsGetTheirTurn"], "TestsGetTheirTurn",
     "before, nobody malicious: judging is busy, and a test is told the sandbox is broken"),
    (setup(2, 1, 1, 1, 4, "fixed"), ["FairShare"], "FairShare",
     "a fixed cooldown: one student holds a slot nearly all the time"),
]


def describe(_, v):
    now = lambda state: ", ".join(p for p, s in re.findall(r'(\w+) \|-> "(\w+)"', v["pc"]) if s == state) or "-"
    waited = ", ".join(f"{p} {n}" for p, n in re.findall(r"(\w+) \|-> (\d+)", v["age"]) if n != "0") or "-"
    return f"running: {now('running'):14} queue: {', '.join(re.findall(r'\"(\w+)\"', v['queue'])) or '-':14} waited (x10 s): {waited}"


def main():
    if len(sys.argv) > 1:
        tlc.check("SharedSandbox", [RUNS[int(sys.argv[1])]], describe)
        return tlc.done()
    print("go-judge shared by judging (j) and tests (u): every order, every running time (TLC)")
    tlc.anchored(ANCHORS, limits())
    running = [subprocess.Popen([sys.executable, __file__, str(i)], stdout=subprocess.PIPE, text=True) for i in range(len(RUNS))]
    failed = 0
    for p in running:
        print(p.communicate()[0], end="")
        failed += p.returncode != 0
    if failed:
        sys.exit(f"{failed} check(s) failed")


if __name__ == "__main__":
    main()
