"""Runs TLC on ExamDrafts.tla: the code a student types during an exam is never lost in the
browser, across tabs, reloads, the idle logout and logging in again.

    python3 exam_drafts.py     # a few seconds

"proved": TLC checked every state. "reproduced": the check breaks, shown step by step. The
code is the "noIdleInExam" design (checked below); "now" is how it was before, "keepInExam"
the other fix that was on the table. Needs Java
11+ and tla2tools.jar, as outage.py.
"""

import re
import sys

import tlc
from tlc import source

EDITOR = "web/src/app/(app)/problems/[id]/editor-panel.tsx"

# The "noIdleInExam" design, in the code: if one of these goes, the code has moved on from the model.
ANCHORS = {
    EDITOR: [
        "save(keyOf(lang), value);",                       # every edit saves the whole text
        "return load(keyOf(lang)) ?? templateFor(lang);",  # a page that opens loads the draft
        # syncTabs: another tab's save is shown here, from a listener added once (never replaced)
        "if (e.storageArea !== localStorage || e.key !== keyOf(lang)) return;",
        'window.addEventListener("storage", onStorage);\n    return () => window.removeEventListener("storage", onStorage);\n  }, []);',
    ],
    # no idle logout during an exam: the countdown holds it off until the end, through outages too
    "web/src/app/(app)/exam-countdown.tsx": ["useEffect(() => holdIdleLogoutUntil(Date.now() + msLeft), [msLeft]);"],
    "web/src/components/idle-logout.tsx": [
        "if (idleLogoutHeld()) {",
        "clearDrafts(); // the login screen does too",  # otherwise it still clears every draft
    ],
    "web/src/app/(app)/layout.tsx": ["<ExamBanner />"],  # the countdown is on every page during an exam
}

PROPS = ["TypeOK", "NoLostWork", "OneCopy"]
ONE, TWO = '{"t1"}', '{"t1", "t2"}'


def design(d, **consts):
    return {**consts, "Design": f'"{d}"'}


RUNS = [
    (design("noIdleInExam", Tabs=TWO, MaxEdits=3, MaxLogouts=2), PROPS, "pass",
     "now: tabs in step, no idle logout during the exam; nothing lost, the draft has all of it"),
    (design("noIdleInExam", Tabs='{"t1", "t2", "t3"}', MaxEdits=3, MaxLogouts=1), PROPS, "pass",
     "now, three tabs"),
    (design("now", Tabs=ONE, MaxEdits=2, MaxLogouts=1), ["NoLostWork"], "NoLostWork",
     "before, one tab: ten minutes without touching mouse or keyboard, and the code was gone"),
    (design("now", Tabs=TWO, MaxEdits=2, MaxLogouts=0), ["NoLostWork"], "NoLostWork",
     "before, the problem open in two tabs: typing in the older tab overwrote the other's work"),
    (design("syncTabs", Tabs=ONE, MaxEdits=2, MaxLogouts=1), ["NoLostWork"], "NoLostWork",
     "tabs in step alone isn't enough: the idle logout still clears it"),
    (design("keepInExam", Tabs=TWO, MaxEdits=3, MaxLogouts=2), PROPS, "pass",
     "the other fix (not taken): keep the drafts through an idle logout during the exam"),
]


def describe(action, v):
    tabs = re.findall(r"t(\d) \|-> (\{[^}]*\})", v.get("mem", ""))
    opened = dict(re.findall(r"t(\d) \|-> (TRUE|FALSE)", v.get("open", "")))
    shown = " ".join(f"t{t}={'closed' if opened.get(t) == 'FALSE' else s}" for t, s in tabs)
    return (f"typed={v.get('typed')} draft={v.get('disk')} | {shown}"
            + ("" if v.get("loggedIn") == "TRUE" else " | logged out"))


def main():
    tlc.anchored(ANCHORS)
    print("Exam drafts in the browser: tabs, reloads, idle logout, logging in again (TLC)")
    tlc.check("ExamDrafts", RUNS, describe)
    if tlc.failed:
        print(f"{tlc.failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
