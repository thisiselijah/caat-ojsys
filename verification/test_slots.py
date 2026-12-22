"""Runs TLC on TestSlots.tla: the queue for 測試 (web/src/lib/test-slots.ts), every order
in which requests, timers and finished tests can come.

    python3 test_slots.py

"proved": TLC checked every state, and every behaviour for AllAnswered. "reproduced":
a deliberately broken variant breaks the check it should (so the checks can tell), shown
step by step. Needs Java 11+ and tla2tools.jar, as outage.py.
"""

import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from common import number, source
from outage import JAR

HERE = Path(__file__).resolve().parent
SLOTS = "web/src/lib/test-slots.ts"
GO_JUDGE = "web/src/lib/go-judge.ts"

# What the model stands for, in the code: if one of these goes, the model is wrong.
ANCHORS = {
    SLOTS: [
        'if (state.busy.has(userId)) return { refused: "上一次測試還在進行，請稍候" };',
        "const until = state.resting.get(userId);\n  if (until !== undefined) {\n    return { refused:",
        "state.busy.add(userId);\n  try {\n    if (!(await takeSlot()))",
        # the inner finally (cooldown, passSlotOn), then the outer one (busy.delete)
        "return await work(meter);\n    } finally {",
        "state.resting.set(userId, Date.now() + rest);\n      setTimeout(() => state.resting.delete(userId), rest);",
        "passSlotOn();\n    }\n  } finally {\n    state.busy.delete(userId);\n  }",
        "if (state.running < MAX_RUNNING) {\n    state.running++;\n    return Promise.resolve(true);",
        "if (state.waiting.length >= MAX_WAITING) return Promise.resolve(false);",
        "clearTimeout(timer);",  # handed the slot: its timeout can't fire any more
        "state.waiting.splice(state.waiting.indexOf(turn), 1);\n      resolve(false);",
        "const next = state.waiting.shift();\n  if (next) next(true);\n  else state.running--;",
    ],
    "web/src/app/api/test/route.ts": ["await withTestSlot(user.id, async (meter) => {"],
}

NOW = ["TypeOK", "SlotsMatch", "Bounded", "OnePerUser", "QueueHonest", "NoCutIn"]

# (design, constants, invariants, properties, expected: "pass" or the one that breaks, what it shows)
RUNS = [
    ("now", dict(Users='{"u1", "u2", "u3"}', Max=1, MaxWait=1), NOW, ["AllAnswered"], "pass",
     "three users, one slot, one place in the queue"),
    ("now", dict(Users='{"u1", "u2", "u3"}', Max=2, MaxWait=1), NOW, ["AllAnswered"], "pass",
     "three users, two slots"),
    ("now", dict(Users='{"u1", "u2", "u3", "u4"}', Max=2, MaxWait=2), NOW, ["AllAnswered"], "pass",
     "four users, two slots, two places in the queue"),
    ("now", dict(Users='{"u1", "u2", "u3", "u4", "u5", "u6"}', Max=3, MaxWait=2), NOW, ["AllAnswered"], "pass",
     "six users, three slots, two places in the queue"),
    ("decrement", dict(Users='{"u1", "u2", "u3"}', Max=1, MaxWait=1), ["NoCutIn"], [], "NoCutIn",
     "freeing the slot and taking it again: a newcomer slips in between"),
    ("noFinally", dict(Users='{"u1", "u2"}', Max=1, MaxWait=1), ["SlotsMatch"], [], "SlotsMatch",
     "the slot given back only on success: a failed test keeps it for ever"),
    ("noBusy", dict(Users='{"u1", "u2"}', Max=2, MaxWait=1), ["OnePerUser"], [], "OnePerUser",
     "without busy: two tests of one user at once"),
]

failed = 0


def cfg(design, consts, invariants, properties):
    lines = ["CONSTANTS " + " ".join(f"{k} = {v}" for k, v in {**consts, "Design": f'"{design}"'}.items()),
             "SPECIFICATION Spec"]
    if invariants:
        lines.append("INVARIANTS " + " ".join(invariants))
    if properties:
        lines.append("PROPERTIES " + " ".join(properties))
    return "\n".join(lines) + "\n"


def story(output):
    """The counterexample, one line a step: the action, then the slots, the queue and each request."""
    lines = []
    for m in re.finditer(r"^State \d+: <(\w+)(?:\(([^)]*)\))?[^\n]*\n(.*?)(?=^State \d+:|^Back to state|\Z)", output, re.M | re.S):
        action, _, body = m.groups()
        body = body.split("\n\n")[0]
        get = lambda name: " ".join((re.search(rf"^/\\ {name} = (.*?)(?=^/\\ |\Z)", body, re.M | re.S) or [None, "?"])[1].split())
        reqs = [f"{u}#{n}:{p}" for u, n, p in re.findall(r'<<"(u\d)", (\d)>> :> "(\w+)"', get("phase")) if p != "idle"]
        queue = re.sub(r'<<"(u\d)", (\d)>>', r"\1#\2", get("queue"))
        lines.append(f"{'Init' if action == 'Initial' else action:8} running={get('running')} queue={queue} "
                     f"busy={get('busy')} | " + (", ".join(reqs) or "all idle"))
    return "\n".join("              " + l for l in lines)


def run(design, consts, invariants, properties, expected, what, work):
    global failed
    (work / "MC.cfg").write_text(cfg(design, consts, invariants, properties))
    out = subprocess.run(
        ["java", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-config", "MC.cfg", "-workers", "auto",
         "-deadlock", "-metadir", str(work / "meta"), "TestSlots.tla"],
        cwd=work, capture_output=True, text=True).stdout
    shutil.rmtree(work / "meta", ignore_errors=True)
    states = re.findall(r"([\d,]+) distinct states found, 0 states left on queue", out)
    states = states[-1] if states else "?"
    broken = re.search(r"Invariant (\w+) is violated", out)
    broken = broken.group(1) if broken else ("AllAnswered" if "Temporal properties were violated" in out else None)
    ok = "Model checking completed. No error has been found." in out
    if expected == "pass" and ok:
        print(f"  proved      {what} ({states} states)")
    elif expected != "pass" and broken == expected:
        print(f"  reproduced  {what}\n{story(out)}")
    else:
        failed += 1
        print(f"  FAILED      {design}: {what} (expected {expected}, got {broken or ('pass' if ok else 'an error')})")
        print("\n".join(out.splitlines()[-40:]))


def bounded_work():
    """work() settles (the model's fairness): every request to go-judge has a time limit."""
    code = source(GO_JUDGE)
    calls = [m.start() for m in re.finditer(r"\bfetch\(", code)]
    unbounded = [code[i:i + 80].split("\n")[0] for i in calls
                 if "signal: AbortSignal.timeout(" not in code[i:code.find("});", i)]]
    if not calls or unbounded:
        return [f"{GO_JUDGE}: a fetch without AbortSignal.timeout: {unbounded or 'none found'}"]
    if re.search(r"\bfetch\(", source("web/src/lib/sample-test.ts")):
        return ["web/src/lib/sample-test.ts: a fetch of its own (not through go-judge.ts)"]
    return []


def main():
    if not JAR.exists():
        sys.exit(f"tla2tools.jar not found at {JAR} (see the top of outage.py)")
    missing = [f"{f}: {n!r}" for f, needles in ANCHORS.items() for n in needles if n not in source(f)]
    missing += bounded_work()
    if missing:
        sys.exit("the code no longer matches the model:\n  " + "\n  ".join(missing))
    code = source(SLOTS)
    print("測試 queue: requests, timers and finished tests in every order (TLC)")
    print(f"  in the code: {number(code, r'MAX_RUNNING = Math.max\(1, Math.min\((\d+),')} at once at most, {number(code, r'MAX_WAITING = (\d+);')} waiting,"
          f" {number(code, r'MAX_WAIT_MS = ([\d_]+);') // 1000} s at most in the queue,"
          f" {number(code, r'COOLDOWN_MS = (\d+);') // 1000} s at least between a user's tests; the model uses smaller numbers")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        shutil.copy(HERE / "TestSlots.tla", work)
        for r in RUNS:
            run(*r, work)
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
