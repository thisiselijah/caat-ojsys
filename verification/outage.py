"""Runs TLC on Outage.tla: the fixed design must satisfy every property; the earlier designs
must break the ones they are kept for (so the model can tell good from bad).

    python3 outage.py            # all of it (about 3 minutes)
    python3 outage.py --quick    # only the counterexamples (seconds)

Needs Java 11+ and tla2tools.jar: TLA2TOOLS=/path/to/tla2tools.jar, or in .tla/ here
(https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar).
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from common import source

HERE = Path(__file__).resolve().parent
JAR = Path(os.environ.get("TLA2TOOLS", HERE / ".tla" / "tla2tools.jar"))

# What the fixed design stands for, in the code: if one of these goes, the model is wrong.
ANCHORS = {
    "web/src/app/(app)/problems/[id]/actions.ts": [
        "onConflictDoNothing",          # the key's row is the lock; a second request finds the answer
        "set({ error: decided.error })", # rejections are kept with the key
    ],
    "web/src/lib/pending-submissions.ts": ["localStorage"],
    "web/src/components/pending-submissions.tsx": ["submitSolution("],
    "web/src/app/layout.tsx": ["<PendingSubmissions"],
    "web/src/app/(app)/problems/[id]/recent-submissions.tsx": ["stale"],
    "web/src/components/error-view.tsx": ["startRetry(retry)"],
    "web/src/app/dashboard/monitor/page.tsx": ["isDatabaseUnavailable"],
}

SAFETY = ["TypeOK", "NoDuplicate", "HonestAccepted", "HonestRejected", "NeverUnsure", "HonestList", "MonitorUp"]
LIVENESS = ["EveryPressAnswered", "AllJudgedAndShown", "PagesBack", "MonitorBack"]

# (design, constants, invariants, properties, expected: "pass" or the property that breaks, what it shows)
RUNS = [
    ("fixed", dict(Tabs='{"t1", "t2"}', Slots="{1}", MaxOutages=1, MaxLosses=1), SAFETY, LIVENESS, "pass",
     "two tabs, one outage, one lost answer: every property"),
    ("fixed", dict(Tabs='{"t1"}', Slots="{1, 2}", MaxOutages=2, MaxLosses=2), SAFETY, LIVENESS, "pass",
     "one tab, two outages, two lost answers, a stale request beside its retry: every property"),
    ("old", dict(Tabs='{"t1"}', Slots="{1}", MaxOutages=1, MaxLosses=1), ["NeverUnsure"], [], "NeverUnsure",
     "before: the editor leaves it to the student (不確定是否已送出)"),
    ("old", dict(Tabs='{"t1"}', Slots="{1}", MaxOutages=1, MaxLosses=1), ["NoDuplicate"], [], "NoDuplicate",
     "before: pressing again as told makes a second submission"),
    ("old", dict(Tabs='{"t1"}', Slots="{1}", MaxOutages=1, MaxLosses=0), [], ["EveryPressAnswered"], "EveryPressAnswered",
     "before: a submit during an outage is never sent"),
    ("old", dict(Tabs='{"t1"}', Slots="{1}", MaxOutages=1, MaxLosses=0), ["HonestList"], [], "HonestList",
     "before: the submission list goes stale without saying so"),
    ("old", dict(Tabs='{"t1"}', Slots="{1}", MaxOutages=1, MaxLosses=0), ["MonitorUp"], [], "MonitorUp",
     "before: the monitor turns into the error page"),
    ("old", dict(Tabs='{"t1"}', Slots="{1}", MaxOutages=1, MaxLosses=0), [], ["MonitorBack"], "MonitorBack",
     "before: ... and stays there"),
    ("retry", dict(Tabs='{"t1"}', Slots="{1, 2}", MaxOutages=1, MaxLosses=1), ["NoDuplicate"], [], "NoDuplicate",
     "retrying alone: a lost answer, then the retry, makes two submissions"),
    ("keyedRows", dict(Tabs='{"t1"}', Slots="{1, 2}", MaxOutages=1, MaxLosses=1), ["HonestRejected"], [], "HonestRejected",
     "a key on the row only: the retry is refused, then the stale request gets in"),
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
    """The counterexample's steps, as action names."""
    steps = re.findall(r"^State \d+: <(\w+)[ (]", output, re.M)
    lasso = " → (and so on forever)" if re.search(r"Back to state|Stuttering", output) else ""
    return " → ".join(steps) + lasso


def run(design, consts, invariants, properties, expected, what, work):
    global failed
    (work / "MC.cfg").write_text(cfg(design, consts, invariants, properties))
    out = subprocess.run(
        ["java", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-config", "MC.cfg", "-workers", "auto",
         "-deadlock", "-metadir", str(work / "meta"), "Outage.tla"],
        cwd=work, capture_output=True, text=True).stdout
    shutil.rmtree(work / "meta", ignore_errors=True)
    states = re.findall(r"([\d,]+) distinct states found, 0 states left on queue", out)
    states = states[-1] if states else "?"
    broken = re.search(r"Invariant (\w+) is violated", out)
    broken = broken.group(1) if broken else ("<temporal>" if "Temporal properties were violated" in out else None)
    ok = "Model checking completed. No error has been found." in out
    if expected == "pass" and ok:
        print(f"  proved      {design}: {what} ({states} states)")
    elif expected != "pass" and broken in (expected, "<temporal>") and not ok:
        print(f"  reproduced  {what}\n              {story(out)}")
    else:
        failed += 1
        print(f"  FAILED      {design}: {what} (expected {expected}, got {broken or ('pass' if ok else 'an error')})")
        print("\n".join(out.splitlines()[-40:]))


def main():
    if not JAR.exists():
        sys.exit(f"tla2tools.jar not found at {JAR} (see the top of {Path(__file__).name})")
    missing = [f"{f}: {n}" for f, needles in ANCHORS.items() for n in needles if n not in source(f)]
    if missing:
        sys.exit("the code no longer matches the model:\n  " + "\n  ".join(missing))
    quick = "--quick" in sys.argv
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        shutil.copy(HERE / "Outage.tla", work)
        print("outage: browser tabs, monitor, server, database and worker together (TLC)")
        for r in RUNS:
            if quick and r[4] == "pass":
                continue
            run(*r, work)
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
