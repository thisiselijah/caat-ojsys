"""Runs TLC on Deadline.tla: submissions at the deadline, and the teacher moving it.

    python3 deadline.py

"proved": TLC checked every state. "reproduced": the code before, or the obvious fix,
breaks the rule it should, shown step by step. Needs Java 11+ and tla2tools.jar, as
outage.py.
"""

import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from common import source
from outage import JAR

HERE = Path(__file__).resolve().parent
SUBMIT = "web/src/app/(app)/problems/[id]/actions.ts"

# What design "fixed" stands for, in the code: if one of these goes, the model is wrong.
ANCHORS = {
    SUBMIT: [
        "const at = await serverTime();",                        # one moment, taken first
        "const decided = await decide(user, input, at);",
        "const answer = await record(key, user.id, decided, at);",
        "getSubmitTargets(user, problemId as number, at)",       # Status at `at`
        'if (target.status === "ended") return { ok: false, error: "作業已截止" };',
        "const lock = await examLock(user.id, at);",              # Lock at `at`
        "if (!allowedHere(lock, assignmentId as number))",
        "if (!(await isLatestLogin(user.id)))",
        ".values({ ...decided, createdAt: sql`${at}::timestamptz` })",  # created_at = at
    ],
    "web/src/lib/submissions.ts": ["status: assignmentStatusAt(instant(at)),"],
    "web/src/lib/exam.ts": ["sql`${instant(at)} >= ${assignments.startsAt}`, sql`${instant(at)} < ${assignments.endsAt}`"],
    "web/src/lib/grades.ts": ["AND s.created_at < a.ends_at"],    # what counts, by the end as it is
}

ALL = ["TypeOK", "OnTimeCounts", "NothingLateCounts", "OnlyFromTheRoom"]
CONSTS = dict(Reqs='{"r1", "r2"}', MaxTime=4, Start=1, Ends="{1, 2, 3, 4}")

# (design, edits, invariants, expected: "pass" or the one that breaks, what it shows)
RUNS = [
    ("fixed", 0, ALL, "pass", "two requests, any timing: in before the deadline counts, nothing after does, only from the room"),
    ("fixed", 1, ALL, "pass", "... and the teacher moves the end once, at any moment (brought forward: what came after doesn't count)"),
    ("old", 0, ["OnTimeCounts"], "OnTimeCounts",
     "before: in before the deadline, refused (the check's own now() is past it)"),
    ("old", 0, ["OnlyFromTheRoom"], "OnlyFromTheRoom",
     "before: open by one query, no exam by the next: counted from outside the exam room"),
    ("old", 1, ["NothingLateCounts"], "NothingLateCounts",
     "before: the end brought forward, what came in after it still counts"),
    ("filter", 0, ["OnTimeCounts"], "OnTimeCounts",
     "the obvious fix alone (grades by created_at): in before the deadline, still not counted"),
    ("fixed", 2, ["OnlyFromTheRoom"], "OnlyFromTheRoom",
     "not covered: the end brought forward and back again within one request (milliseconds)"),
]

failed = 0


def cfg(design, edits, invariants):
    consts = {**CONSTS, "MaxEdits": edits, "Design": f'"{design}"'}
    return ("CONSTANTS " + " ".join(f"{k} = {v}" for k, v in consts.items()) + "\n"
            "SPECIFICATION Spec\n" f"INVARIANTS {' '.join(invariants)}\n")


def story(output):
    """The counterexample, one line a step: the action, the clock, the end, each request."""
    lines = []
    for m in re.finditer(r"^State \d+: <(\w+)(?:\(([^)]*)\))?[^\n]*\n(.*?)(?=^State \d+:|\Z)", output, re.M | re.S):
        action, _, body = m.groups()
        body = body.split("\n\n")[0]
        get = lambda name: " ".join((re.search(rf"^/\\ {name} = (.*?)(?=^/\\ |\Z)", body, re.M | re.S) or [None, "?"])[1].split())
        reqs = []
        for r, rec in re.findall(r'(r\d) \|-> \[(.*?)\]', get("req")):
            f = dict(re.findall(r'(\w+) \|-> ("?\w+"?)', rec))
            step = f.get("step", "?").strip('"')
            if step == "new":
                continue
            where = "考場內" if f.get("inRoom") == "TRUE" else "考場外"
            text = f"{r} {where} 到達 t={f.get('arr')}"
            if step in ("status", "locked", "done"):
                text += f", 開放={'是' if f.get('open') == 'TRUE' else '否'}"
            if step in ("locked", "done"):
                text += f", 考試中={'是' if f.get('examOn') == 'TRUE' else '否'}"
            if step == "done":
                text += f", {'接受 created=' + f.get('created', '?') if f.get('accepted') == 'TRUE' else '拒絕'}"
            reqs.append(text)
        lines.append(f"{'Init' if action == 'Initial' else action:7} now={get('now')} end={get('end')} | " + ("; ".join(reqs) or "-"))
    return "\n".join("              " + l for l in lines)


def run(design, edits, invariants, expected, what, work):
    global failed
    (work / "MC.cfg").write_text(cfg(design, edits, invariants))
    out = subprocess.run(
        ["java", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-config", "MC.cfg", "-workers", "auto",
         "-deadlock", "-metadir", str(work / "meta"), "Deadline.tla"],
        cwd=work, capture_output=True, text=True).stdout
    shutil.rmtree(work / "meta", ignore_errors=True)
    states = re.findall(r"([\d,]+) distinct states found, 0 states left on queue", out)
    states = states[-1] if states else "?"
    broken = re.search(r"Invariant (\w+) is violated", out)
    broken = broken.group(1) if broken else None
    ok = "Model checking completed. No error has been found." in out
    if expected == "pass" and ok:
        print(f"  proved      {what} ({states} states)")
    elif expected != "pass" and broken == expected:
        print(f"  reproduced  {what}\n{story(out)}")
    else:
        failed += 1
        print(f"  FAILED      {design}: {what} (expected {expected}, got {broken or ('pass' if ok else 'an error')})")
        print("\n".join(out.splitlines()[-40:]))


def main():
    if not JAR.exists():
        sys.exit(f"tla2tools.jar not found at {JAR} (see the top of outage.py)")
    missing = [f"{f}: {n!r}" for f, needles in ANCHORS.items() for n in needles if n not in source(f)]
    # decide() asks the clock for nothing else (the cooldown is not about the deadline).
    code = source(SUBMIT)
    body = code[code.index("async function decide("):]
    body = body[:body.index("\n}\n")]
    clocks = [l.strip() for l in body.splitlines() if "now()" in l and "SUBMIT_COOLDOWN_SECONDS" not in l]
    if clocks:
        missing.append(f"{SUBMIT}: decide() reads now() besides `at`: {clocks}")
    if missing:
        sys.exit("the code no longer matches the model:\n  " + "\n  ".join(missing))
    print("deadline: submissions at the end, the end moved, the exam room (TLC)")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        shutil.copy(HERE / "Deadline.tla", work)
        for r in RUNS:
            run(*r, work)
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
