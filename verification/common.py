"""Small helpers shared by the Z3 checks in this folder."""

import re
import sys
from pathlib import Path

import z3

ROOT = Path(__file__).resolve().parent.parent
_failed = 0


def source(path: str) -> str:
    """A file of the repo, so a check reads the real constants instead of copies."""
    return (ROOT / path).read_text(encoding="utf-8")


def number(text: str, pattern: str) -> int:
    """The first group of `pattern` in `text`, as an integer (underscores allowed: 10_000)."""
    m = re.search(pattern, text, re.S)
    if not m:
        sys.exit(f"pattern not found: {pattern}")
    return int(m.group(1).replace("_", ""))


def prove(name: str, claim: z3.BoolRef, timeout_ms: int = 60_000) -> bool:
    """Proved = the negation has no model. Prints a counterexample otherwise."""
    global _failed
    s = z3.Solver()
    s.set("timeout", timeout_ms)
    s.add(z3.Not(claim))
    r = s.check()
    if r == z3.unsat:
        print(f"  proved      {name}")
        return True
    _failed += 1
    if r == z3.sat:
        print(f"  FAILED      {name}\n              counterexample: {s.model()}")
    else:
        print(f"  UNKNOWN     {name} ({s.reason_unknown()})")
    return False


def counterexample(name: str, bad: z3.BoolRef, expect: bool = True, show=None):
    """For the old behaviour: shows that `bad` can happen (the bug), with an example
    (only the terms in `show`, if given: a list, or a dict of names to terms)."""
    global _failed
    s = z3.Solver()
    s.add(bad)
    r = s.check()
    if r == z3.sat and expect:
        m = s.model()
        if show is None:
            print(f"  reproduced  {name}\n              e.g. {m}")
        else:
            print(f"  reproduced  {name}")
            if show:
                pairs = show.items() if isinstance(show, dict) else ((t, t) for t in show)
                print("              e.g. " + ", ".join(f"{k} = {m.eval(t, model_completion=True)}" for k, t in pairs))
        return m
    if r == z3.unsat and not expect:
        print(f"  impossible  {name}")
        return None
    _failed += 1
    print(f"  UNEXPECTED  {name}: {r}")
    return None


def done() -> None:
    if _failed:
        print(f"{_failed} check(s) failed")
        sys.exit(1)
