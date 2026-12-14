"""Runs TLC on IdleLogout.tla: the idle logout, every tab of a browser, the server and
faults (database down, a lost request) together.

    python3 idle_logout.py

Each run says what it shows: "proved" (TLC checked every state, every behaviour for the
temporal ones) or "reproduced" (TLC found the expected counterexample, printed step by
step). Needs Java 11+ and tla2tools.jar, as outage.py.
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
IDLE = "web/src/components/idle-logout.tsx"

# What the model stands for, in the code: if one of these goes, the model is wrong.
ANCHORS = {
    IDLE: [
        "const ACTIVITY = [\"pointerdown\", \"pointermove\", \"keydown\", \"wheel\", \"scroll\", \"touchstart\"] as const;",
        "if (last - shared < SHARE_EVERY_MS) return;",           # Share: a write at most this often
        "return Math.min(Math.max(last, stored), Date.now());",  # Idle: the later of the tab's and the shared one
        # done (`calling`): no check until the call fails or RETRY_AFTER_MS passes (design fixed)
        "if (calling !== null && Date.now() - calling < RETRY_AFTER_MS) return;",
        "unstable_rethrow(error); // the redirect to the login page: it worked",
        "if (calling === call) calling = null; // failed: the next check decides again",
        "setScreen(idle >= IDLE_LIMIT_MS - IDLE_WARNING_MS ?",
        "touch(); // opening a page is activity",
        'document.addEventListener("visibilitychange", check);',
        "const timer = setInterval(check, 1000);",              # a tick
    ],
    "web/src/components/idle-logout-gate.tsx": ["(await getSession()) ? <IdleLogout /> : null"],
    "web/src/app/layout.tsx": ["<IdleLogoutGate />"],
    "web/src/app/actions/auth.ts": ['export async function idleLogout(): Promise<void> {\n  await deleteSession();\n  redirect("/?idle=1");'],
    # Revoked first (the database), then the cookie: a throw leaves both.
    "web/src/lib/session.ts": ["if (session?.sid) {", ".insert(revokedSessions)", '(await cookies()).set(COOKIE_NAME, "", { ...COOKIE_OPTIONS, maxAge: 0 });'],
}

SAFETY = ["TypeOK", "NoEarlyBound", "WarnedFirst"]
SMALL = dict(Limit=4, Warn=2, Share=2)
WIDER = dict(Limit=5, Warn=3, Share=3)
TWO = '{"t1", "t2"}'
ONE = '{"t1"}'

# (design, constants, invariants, properties, expected: "pass" or the one that breaks, what it shows)
RUNS = [
    ("fixed", dict(Tabs=TWO, **SMALL, MaxLogins=1, MaxFaults=0), SAFETY, [], "pass",
     "two tabs: never logged out sooner than Limit - Share + 1 after the last activity, and the tab on the screen shows the countdown first"),
    ("fixed", dict(Tabs=TWO, **WIDER, MaxLogins=1, MaxFaults=0), SAFETY, [], "pass",
     "... with other constants: the same bound, Limit - Share + 1"),
    ("fixed", dict(Tabs=TWO, **SMALL, MaxLogins=1, MaxFaults=0), ["NoEarlyExact"], [], "NoEarlyExact",
     "... but not a full Limit: activity within Share of a tab's last write stays in that tab"),
    ("old", dict(Tabs=TWO, **SMALL, MaxLogins=1, MaxFaults=0), [], ["EndsWhenAway"], "pass",
     "before the fix, nothing going wrong: the person leaves, the session ends"),
    ("old", dict(Tabs=ONE, **SMALL, MaxLogins=1, MaxFaults=1), [], ["EndsWhenAway"], "EndsWhenAway",
     "before the fix, the call fails once (database down, or no network): the session never ends"),
    ("fixed", dict(Tabs=TWO, **SMALL, MaxLogins=2, MaxFaults=0), ["NoEarlyBound"], [], "NoEarlyBound",
     "logged out in one tab, in again: a hidden tab that checks before the new page mounts ends the new session"),
    ("fixed", dict(Tabs=TWO, **SMALL, MaxLogins=1, MaxFaults=2), SAFETY, ["EndsWhenAway"], "pass",
     "a failed or unanswered call is decided again: two tabs, two faults, the session ends, and not sooner"),
    ("fixed", dict(Tabs=ONE, **WIDER, MaxLogins=1, MaxFaults=3), SAFETY, ["EndsWhenAway"], "pass",
     "... one tab, three faults, other constants"),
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
    """The counterexample, one line a step: the action, then what matters."""
    lines = []
    for m in re.finditer(r"^State (\d+): <(\w+)(?:\(([^)]*)\))?[^\n]*\n(.*?)(?=^State \d+:|^Back to state|\Z)", output, re.M | re.S):
        n, action, _, body = m.groups()
        body = body.split("\n\n")[0]
        get = lambda name: " ".join((re.search(rf"^/\\ {name} = (.*?)(?=^/\\ |\Z)", body, re.M | re.S) or [None, "?"])[1].split())
        tabs = []
        for t, rec in re.findall(r'(t\d) \|-> \[(.*?)\]', get("tab")):
            f = dict(re.findall(r'(\w+) \|-> ("?[\w]+"?)', rec))
            view = f.get("view", "?").strip('"')
            if view == "closed":
                continue
            flags = ("done " if f.get("done") == "TRUE" else "") + ("warn " if f.get("warn") == "TRUE" else "")
            tabs.append(f"{t}:{view} {flags}last={f.get('last')}")
        lines.append(f"{'Init' if action == 'Initial' else action:9} front={get('front').strip(chr(34))} "
                     f"store={get('store')} actAge={get('actAge')} cookie={get('cookie')} live={get('live')} "
                     f"db={get('db').strip(chr(34))} reqs={get('reqs')} {'away ' if get('away') == 'TRUE' else ''}| "
                     + ", ".join(tabs))
    if re.search(r"^Back to state", output, re.M):
        lines.append("(and so on forever)")
    elif re.search(r"^State \d+: Stuttering", output, re.M):
        lines.append("(nothing more happens, ever)")
    return "\n".join("              " + l for l in lines)


def run(design, consts, invariants, properties, expected, what, work):
    global failed
    (work / "MC.cfg").write_text(cfg(design, consts, invariants, properties))
    out = subprocess.run(
        ["java", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-config", "MC.cfg", "-workers", "auto",
         "-deadlock", "-metadir", str(work / "meta"), "IdleLogout.tla"],
        cwd=work, capture_output=True, text=True).stdout
    shutil.rmtree(work / "meta", ignore_errors=True)
    states = re.findall(r"([\d,]+) distinct states found, 0 states left on queue", out)
    states = states[-1] if states else "?"
    broken = re.search(r"Invariant (\w+) is violated", out)
    broken = broken.group(1) if broken else ("EndsWhenAway" if "Temporal properties were violated" in out else None)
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
    if missing:
        sys.exit("the code no longer matches the model:\n  " + "\n  ".join(missing))
    code = source(IDLE)
    limit = number(code, r"IDLE_LIMIT_MS = (\d+) \* 60 \* 1000;") * 60
    warn = number(code, r"IDLE_WARNING_MS = (\d+) \* 1000;")
    share = number(code, r"SHARE_EVERY_MS = (\d+);") / 1000
    print("idle logout: every tab, the server and faults together (TLC)")
    print(f"  in the code: Limit {limit} s, Warn {warn} s, Share {share:g} s, a tick 1 s;"
          f" Limit - Share + 1 ticks: more than {limit - share:g} s; the countdown: more than {warn - share:g} s")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        shutil.copy(HERE / "IdleLogout.tla", work)
        for r in RUNS:
            run(*r, work)
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
