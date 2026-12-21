"""Runs TLC on ExamClock.tla: what an open page shows about the exam (not started, the time
left, over) against the server, with nobody touching the page: its timers, router.refresh,
the network going away, the teacher moving the end.

    python3 exam_clock.py     # a few seconds

"proved": TLC checked every state, and every behaviour for the temporal properties.
"reproduced": the check breaks, shown step by step. Needs Java 11+ and tla2tools.jar, as outage.py.
"""

import re
import sys

import tlc
from tlc import source

START = "web/src/app/(app)/refresh-at-exam-start.tsx"
COUNTDOWN = "web/src/app/(app)/exam-countdown.tsx"

ANCHORS = {
    START: ["const timer = setTimeout(() => router.refresh(), soonest + examJitter());"],  # one refresh at the start
    COUNTDOWN: [
        "if (now <= refreshAt && !refreshed) {\n        refreshed = true;\n        router.refresh();",  # one at zero
        "}, [msLeft, router]);",  # a new render (a new msLeft) is a new countdown
    ],
    "web/src/app/(app)/layout.tsx": ["<ExamBanner />"],  # the countdown is on every page
}
# The pages with a timer for the start (Kind "aware"); every other page is "other".
AWARE = ["courses/page.tsx", "courses/[courseId]/page.tsx", "courses/[courseId]/assignments/[assignmentId]/page.tsx"]

LIVE = ["IntoExam", "OutOfExam"]


def run(kind="aware", auto="TRUE", outages=1, moves="{}"):
    return dict(Kind=f'"{kind}"', AutoReload=auto, MaxOutages=outages, Moves=moves)


RUNS = [
    (run(), ["TypeOK", "HonestCountdown"], LIVE, "pass",
     "course or assignment page, Chrome, the network away once: into the exam and out by itself"),
    (run(moves='{"later"}'), ["TypeOK", "HonestCountdown"], LIVE, "pass",
     "... and the teacher gives more time: the page counts to the new end"),
    (run(moves='{"sooner"}'), ["HonestCountdown"], [], "HonestCountdown",
     "the teacher ends it sooner: the page counts down time that isn't there"),
    (run(moves='{"sooner"}'), ["TypeOK"], LIVE, "pass",
     "... though the page still leaves the exam, at the old end"),
    (run(auto="FALSE"), [], ["OutOfExam"], "OutOfExam",
     "a browser that doesn't reload its offline page: the network gone at the end, it stays there"),
    (run(kind="other", outages=0), [], ["IntoExam"], "IntoExam",
     "waiting on another page (a problem, the submissions): nothing takes the student into the exam"),
]


def describe(action, v):
    return (f"server={v.get('srv')} page={v.get('shows')}"
            + (f" countdown-end={v.get('endAt')}" if v.get("shows") == '"during"' else "")
            + ("" if v.get("net") == "TRUE" else " | offline"))


def main():
    app = "web/src/app/(app)/"
    with_timer = sorted(p for p in AWARE if "<RefreshAtExamStart" in source(app + p))
    extra = [] if with_timer == sorted(AWARE) else [f"RefreshAtExamStart is on {with_timer}, the model says {AWARE}"]
    tlc.anchored(ANCHORS, extra)
    print("The exam's start and end on an open page: timers, refresh, network, the teacher (TLC)")
    tlc.check("ExamClock", RUNS, describe)
    if tlc.failed:
        print(f"{tlc.failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
