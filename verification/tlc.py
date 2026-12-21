"""Runs TLC for the runners of this folder (sessions.py, guessing.py): proves a design,
or reproduces the counterexample a broken one should have, told step by step.
Needs Java 11+ and tla2tools.jar, as outage.py.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
# As outage.py, without importing it (and Z3 with it): a TLC runner needs Java alone.
JAR = Path(os.environ.get("TLA2TOOLS", HERE / ".tla" / "tla2tools.jar"))
failed = 0


def source(path: str) -> str:
    """A file of the repo, as common.source (which needs Z3)."""
    return (ROOT / path).read_text(encoding="utf-8")


def anchored(anchors: dict[str, list[str]], extra: list[str] = ()) -> None:
    """Stops unless every anchor is still in its file: the code still matches the model."""
    if not JAR.exists():
        sys.exit(f"tla2tools.jar not found at {JAR} (see the top of outage.py)")
    missing = [f"{f}: {n!r}" for f, needles in anchors.items() for n in needles if n not in source(f)]
    missing += list(extra)
    if missing:
        sys.exit("the code no longer matches the model:\n  " + "\n  ".join(missing))


def states(output):
    """The counterexample: (action, {variable: value as TLC prints it}) a step."""
    steps = []
    for m in re.finditer(r"^State \d+: <(\w+)[^\n]*\n(.*?)(?=^State \d+:|\Z)", output, re.M | re.S):
        action, body = m.groups()
        body = body.split("\n\n")[0]
        values = {k: " ".join(v.split()) for k, v in re.findall(r"^/\\ (\w+) = (.*?)(?=^/\\ |\Z)", body, re.M | re.S)}
        steps.append(("Init" if action == "Initial" else action, values))
    return steps


def check(spec, runs, describe):
    """runs: (consts, invariants, expected: "pass" or the invariant that breaks, what), or
    (consts, invariants, properties, expected, what) with temporal properties too (a broken
    one is named when it is the only one checked). describe(action, values) -> one line of the story."""
    global failed
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        shutil.copy(HERE / f"{spec}.tla", work)
        for run in runs:
            consts, invariants, properties, expected, what = run if len(run) == 5 else (run[0], run[1], [], *run[2:])
            cfg = ("CONSTANTS " + " ".join(f"{k} = {v}" for k, v in consts.items()) + "\n"
                   "SPECIFICATION Spec\n"
                   + (f"INVARIANTS {' '.join(invariants)}\n" if invariants else "")
                   + (f"PROPERTIES {' '.join(properties)}\n" if properties else ""))
            (work / "MC.cfg").write_text(cfg)
            out = subprocess.run(
                ["java", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-config", "MC.cfg", "-workers", "auto",
                 "-deadlock", "-metadir", str(work / "meta"), f"{spec}.tla"],
                cwd=work, capture_output=True, text=True).stdout
            shutil.rmtree(work / "meta", ignore_errors=True)
            found = re.findall(r"([\d,]+) distinct states found, 0 states left on queue", out)
            broken = re.search(r"Invariant (\w+) is violated", out)
            broken = broken.group(1) if broken else None
            if broken is None and "Temporal properties were violated" in out:
                broken = properties[0] if len(properties) == 1 else "a temporal property"
            ok = "Model checking completed. No error has been found." in out
            if expected == "pass" and ok:
                print(f"  proved      {what} ({found[-1] if found else '?'} states)")
            elif expected != "pass" and broken == expected:
                print(f"  reproduced  {what}")
                for action, values in states(out):
                    print(f"              {action:13} {describe(action, values)}")
            else:
                failed += 1
                print(f"  FAILED      {what} (expected {expected}, got {broken or ('pass' if ok else 'an error')})")
                print("\n".join(out.splitlines()[-40:]))


def anchors(found):
    """found: lines saying what is missing. Stops when the code no longer matches the model."""
    if not JAR.exists():
        sys.exit(f"tla2tools.jar not found at {JAR} (see the top of outage.py)")
    if found:
        sys.exit("the code no longer matches the model:\n  " + "\n  ".join(found))


def done():
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)
